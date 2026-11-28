import { MessageCodec } from './codec.js';
import type { JsonValue } from './json.js';
import { Outbox } from './outbox.js';
import { createId, isDeviceMessage, PROTOCOL_VERSION } from './protocol.js';
import type { CommandMessage, DeviceMessage, ResultData } from './protocol.js';
import { createTransport } from './create-transport.js';
import { openSession } from './session.js';
import type { Session } from './session.js';
import type { RelayTransport, Subscription } from './transport.js';

const DEFAULT_TIMEOUT_MS = 15_000;

export interface RemoteControllerOptions {
  readonly code: string;
  readonly transport?: RelayTransport;
  /** Also receive what the device sent before connecting, e.g. `10m`. */
  readonly replay?: string;
}

export type DeviceMessageListener = (message: DeviceMessage) => void;

/** The command failed on the device, or no answer came back in time. */
export class RemoteCommandError extends Error {
  public override readonly name = 'RemoteCommandError';
}

interface PendingCommand {
  readonly settle: (result: ResultData) => void;
}

/** The side that drives a device: reads what it reports and sends it commands. */
export class RemoteController {
  private readonly session: Promise<Session>;
  private readonly codec = new MessageCodec();
  private readonly listeners = new Set<DeviceMessageListener>();
  private readonly pending = new Map<string, PendingCommand>();
  private readonly outbox: Outbox;
  private subscription: Subscription | undefined;
  private started = false;
  private listening: Promise<void> = Promise.resolve();

  constructor(private readonly options: RemoteControllerOptions) {
    this.session = openSession(options.code, options.transport ?? createTransport());
    this.outbox = new Outbox(async (body) => {
      const session = await this.session;
      await session.transport.publish(session.topics.down, body);
    }, this.codec);
  }

  public start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.listening = this.listen();
  }

  public stop(): void {
    this.started = false;
    this.subscription?.close();
    this.subscription = undefined;
  }

  /** Resolves once the controller is listening, so a command sent next cannot miss its answer. */
  public async ready(): Promise<void> {
    await this.session;
    await this.listening;
  }

  public onMessage(listener: DeviceMessageListener): void {
    this.listeners.add(listener);
  }

  /** Runs a command on the device and resolves with what it returned. */
  public async command(
    name: string,
    args: JsonValue = null,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<JsonValue> {
    const message: CommandMessage = {
      v: PROTOCOL_VERSION,
      id: createId(),
      kind: 'command',
      at: new Date().toISOString(),
      data: { name, args },
    };
    this.outbox.push(message);
    const result = await this.waitFor(message.id, name, timeoutMs);
    if (!result.ok) {
      throw new RemoteCommandError(result.error ?? `${name} failed`);
    }
    return result.value ?? null;
  }

  private async listen(): Promise<void> {
    const session = await this.session;
    if (!this.started) {
      return;
    }
    const options = this.options.replay === undefined ? {} : { replay: this.options.replay };
    this.subscription = session.transport.subscribe(
      session.topics.up,
      (body) => {
        this.receive(body);
      },
      options,
    );
  }

  private async waitFor(id: string, name: string, timeoutMs: number): Promise<ResultData> {
    return await new Promise<ResultData>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RemoteCommandError(`No answer to ${name} after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        settle: (result) => {
          clearTimeout(timer);
          this.pending.delete(id);
          resolve(result);
        },
      });
    });
  }

  private receive(body: string): void {
    for (const message of this.codec.decode(body)) {
      if (!isDeviceMessage(message)) {
        continue;
      }
      if (message.kind === 'result') {
        this.pending.get(message.data.replyTo)?.settle(message.data);
      }
      for (const listener of this.listeners) {
        listener(message);
      }
    }
  }
}
