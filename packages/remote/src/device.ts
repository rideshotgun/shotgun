import { MessageCodec } from './codec.js';
import { ConsoleCapture } from './console-capture.js';
import { toJsonValue } from './json.js';
import type { JsonValue } from './json.js';
import { createId, isCommandMessage, PROTOCOL_VERSION } from './protocol.js';
import type { CommandMessage, DeviceMessage, HelloData, LogEntry } from './protocol.js';
import { topicsFor } from './session-code.js';
import type { SessionTopics } from './session-code.js';
import { NtfyTransport } from './transport.js';
import type { RelayTransport, Subscription } from './transport.js';

/** Runs one command. Whatever it returns (or resolves to) is sent back as the result. */
export type CommandHandler = (args: JsonValue) => unknown;

export interface RemoteDeviceOptions {
  readonly code: string;
  readonly transport?: RelayTransport;
  /** Shown to the controller in the hello message, e.g. a build id. */
  readonly label?: string;
  /** Mirror console output and uncaught errors to the controller. Default: true. */
  readonly captureConsole?: boolean;
}

/** The side that runs in the page being debugged: reports what happens and executes commands. */
export class RemoteDevice {
  public readonly code: string;
  private readonly topics: SessionTopics;
  private readonly transport: RelayTransport;
  private readonly codec = new MessageCodec();
  private readonly handlers = new Map<string, CommandHandler>();
  private readonly outbox: Outbox;
  private readonly capture: ConsoleCapture | undefined;
  private subscription: Subscription | undefined;

  constructor(private readonly options: RemoteDeviceOptions) {
    this.code = options.code;
    this.topics = topicsFor(options.code);
    this.transport = options.transport ?? new NtfyTransport();
    this.outbox = new Outbox(this.transport, this.topics.up);
    if (options.captureConsole !== false) {
      this.capture = new ConsoleCapture((entries) => {
        this.sendLog(entries);
      });
    }
  }

  /** Registers a command the controller may call by name. */
  public handle(name: string, handler: CommandHandler): this {
    this.handlers.set(name, handler);
    return this;
  }

  public start(): void {
    if (this.subscription) {
      return;
    }
    this.subscription = this.transport.subscribe(this.topics.down, (body) => {
      this.receive(body);
    });
    this.capture?.install();
    this.send({ ...this.envelope(), kind: 'hello', data: this.describe() });
  }

  public stop(): void {
    this.capture?.uninstall();
    this.subscription?.close();
    this.subscription = undefined;
  }

  /** Reports application data to the controller. */
  public emit(name: string, payload: unknown): void {
    this.send({ ...this.envelope(), kind: 'event', data: { name, payload: toJsonValue(payload) } });
  }

  private receive(body: string): void {
    const message = this.codec.decode(body);
    if (isCommandMessage(message)) {
      void this.run(message);
    }
  }

  private async run(command: CommandMessage): Promise<void> {
    const handler = this.handlers.get(command.data.name);
    try {
      if (!handler) {
        throw new Error(`Unknown command: ${command.data.name}`);
      }
      const value = toJsonValue(await handler(command.data.args));
      this.send({
        ...this.envelope(),
        kind: 'result',
        data: { replyTo: command.id, ok: true, value },
      });
    } catch (error: unknown) {
      const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      this.send({
        ...this.envelope(),
        kind: 'result',
        data: { replyTo: command.id, ok: false, error: text },
      });
    }
  }

  private sendLog(entries: readonly LogEntry[]): void {
    this.send({ ...this.envelope(), kind: 'log', data: { entries } });
  }

  private send(message: DeviceMessage): void {
    this.outbox.push(this.codec.encode(message));
  }

  private envelope(): EnvelopeHeader {
    return { v: PROTOCOL_VERSION, id: createId(), at: new Date().toISOString() };
  }

  private describe(): HelloData {
    const base = {
      url: typeof location === 'undefined' ? '' : location.href,
      userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
      commands: [...this.handlers.keys()],
    };
    return this.options.label === undefined ? base : { ...base, label: this.options.label };
  }
}

interface EnvelopeHeader {
  readonly v: typeof PROTOCOL_VERSION;
  readonly id: string;
  readonly at: string;
}

/** Publishes bodies one at a time and in order, so multi-part messages arrive intact. */
class Outbox {
  private readonly queue: string[] = [];
  private draining = false;

  constructor(
    private readonly transport: RelayTransport,
    private readonly topic: string,
  ) {}

  public push(bodies: readonly string[]): void {
    this.queue.push(...bodies);
    if (!this.draining) {
      void this.drain();
    }
  }

  private async drain(): Promise<void> {
    this.draining = true;
    for (let body = this.queue.shift(); body !== undefined; body = this.queue.shift()) {
      try {
        await this.transport.publish(this.topic, body);
      } catch {
        // Offline or rate limited: drop it instead of blocking everything behind it.
      }
    }
    this.draining = false;
  }
}
