import type { MessageCodec } from './codec.js';
import type { RemoteMessage } from './protocol.js';
import { RelayBusyError } from './transport.js';

/** Wait this long for more messages before sending, so a burst travels as one request. */
const COLLECT_MS = 200;
/** Pause between requests. Relays rate-limit by request count, not by size. */
const MIN_GAP_MS = 500;
const DEFAULT_BUSY_WAIT_MS = 5000;
const MAX_BUSY_WAIT_MS = 30_000;
const OFFLINE_WAIT_MS = 3000;
const MAX_ATTEMPTS = 8;
const MAX_QUEUED_MESSAGES = 500;

/** Delivers one encoded body to wherever this outbox sends. */
export type Publisher = (body: string) => Promise<void>;

/**
 * Sends messages in order and in as few relay requests as possible: everything waiting goes out
 * together, and when the relay says "slow down" the batch waits and retries instead of being lost.
 */
export class Outbox {
  private queue: RemoteMessage[] = [];
  private draining = false;

  constructor(
    private readonly publish: Publisher,
    private readonly codec: MessageCodec,
  ) {}

  public push(message: RemoteMessage): void {
    this.queue.push(message);
    if (this.queue.length > MAX_QUEUED_MESSAGES) {
      this.queue.shift();
    }
    if (!this.draining) {
      void this.drain();
    }
  }

  private async drain(): Promise<void> {
    this.draining = true;
    await delay(COLLECT_MS);
    while (this.queue.length > 0) {
      const batch = this.queue;
      this.queue = [];
      for (const body of this.codec.encode(batch)) {
        await this.deliver(body);
      }
      await delay(MIN_GAP_MS);
    }
    this.draining = false;
  }

  /** Publishes one body, waiting out rate limits and brief outages. Gives up after several tries. */
  private async deliver(body: string): Promise<void> {
    let busyWait = DEFAULT_BUSY_WAIT_MS;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        await this.publish(body);
        return;
      } catch (error: unknown) {
        if (error instanceof RelayBusyError) {
          await delay(error.retryAfterMs ?? busyWait);
          busyWait = Math.min(busyWait * 2, MAX_BUSY_WAIT_MS);
        } else {
          await delay(OFFLINE_WAIT_MS);
        }
      }
    }
  }
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
