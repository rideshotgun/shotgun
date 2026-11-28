import { MessageCodec } from './codec.js';
import { ConsoleCapture } from './console-capture.js';
import { toJsonValue } from './json.js';
import type { JsonValue } from './json.js';
import { Outbox } from './outbox.js';
import { createId, isCommandMessage, PROTOCOL_VERSION } from './protocol.js';
import type { CommandMessage, DeviceMessage, HelloData, LogEntry } from './protocol.js';
import { createTransport } from './create-transport.js';
import { openSession } from './session.js';
import type { Session } from './session.js';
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

/** An event the device emitted, kept so a controller that missed it can ask again. */
export interface RecordedEvent {
  readonly at: string;
  readonly name: string;
  readonly payload: JsonValue;
}

/** How many past events a device remembers. */
const RECENT_EVENTS = 100;

/** The side that runs in the page being debugged: reports what happens and executes commands. */
export class RemoteDevice {
  public readonly code: string;
  private readonly session: Promise<Session>;
  private readonly codec = new MessageCodec();
  private readonly handlers = new Map<string, CommandHandler>();
  private readonly outbox: Outbox;
  private readonly capture: ConsoleCapture | undefined;
  private subscription: Subscription | undefined;
  private started = false;
  private recent: RecordedEvent[] = [];
  private listening: Promise<void> = Promise.resolve();

  constructor(private readonly options: RemoteDeviceOptions) {
    this.code = options.code;
    this.session = openSession(options.code, options.transport ?? createTransport());
    this.outbox = new Outbox(async (body) => {
      const session = await this.session;
      await session.transport.publish(session.topics.up, body);
    }, this.codec);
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
    if (this.started) {
      return;
    }
    this.started = true;
    this.capture?.install();
    this.listening = this.listen();
    this.announce();
  }

  public stop(): void {
    this.started = false;
    this.capture?.uninstall();
    this.subscription?.close();
    this.subscription = undefined;
  }

  /** Resolves once the device is subscribed to its command topic. */
  public async ready(): Promise<void> {
    await this.listening;
  }

  /** Tells the controller who this is and which commands it accepts. */
  public announce(): HelloData {
    const hello = this.describe();
    this.send({ ...this.envelope(), kind: 'hello', data: hello });
    return hello;
  }

  private async listen(): Promise<void> {
    const session = await this.session;
    if (this.started) {
      this.subscription = session.transport.subscribe(session.topics.down, (body) => {
        this.receive(body);
      });
    }
  }

  /** Reports application data to the controller. */
  public emit(name: string, payload: unknown): void {
    const envelope = this.envelope();
    const data = { name, payload: toJsonValue(payload) };
    this.recent = [...this.recent.slice(1 - RECENT_EVENTS), { at: envelope.at, ...data }];
    this.send({ ...envelope, kind: 'event', data });
  }

  /**
   * The last events this device emitted, oldest first. Events are sent once and not stored by the
   * relay, so this is how a controller catches up on what happened while it was not listening.
   */
  public recentEvents(): readonly RecordedEvent[] {
    return this.recent;
  }

  private receive(body: string): void {
    for (const message of this.codec.decode(body)) {
      if (isCommandMessage(message)) {
        void this.run(message);
      }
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
    this.outbox.push(message);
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
