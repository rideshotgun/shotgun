import { isRecord } from './json.js';

export interface Subscription {
  close(): void;
}

export interface SubscribeOptions {
  /** Also deliver messages sent before subscribing, e.g. `10m`. Default: only new ones. */
  readonly replay?: string;
}

export type MessageListener = (body: string) => void;

/** A publish/subscribe relay both sides can reach. Bodies are opaque text. */
export interface RelayTransport {
  publish(topic: string, body: string): Promise<void>;
  subscribe(topic: string, listener: MessageListener, options?: SubscribeOptions): Subscription;
}

/** The relay is rate limiting this client. Try again after the wait it asked for. */
export class RelayBusyError extends Error {
  public override readonly name = 'RelayBusyError';

  constructor(public readonly retryAfterMs: number | undefined) {
    super('The relay is rate limiting requests');
  }
}

const HTTP_TOO_MANY_REQUESTS = 429;
const DEFAULT_RELAY_URL = 'https://ntfy.sh';
const RECONNECT_DELAY_MS = 2000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface RelayEvent {
  readonly id: string;
  readonly message: string;
}

/** Talks to an ntfy server (ntfy.sh by default, or one you host). */
export class NtfyTransport implements RelayTransport {
  private readonly baseUrl: string;
  private readonly fetch: Fetch;

  constructor(baseUrl: string = DEFAULT_RELAY_URL, fetchImplementation?: Fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetch =
      fetchImplementation ?? (async (input, init) => await globalThis.fetch(input, init));
  }

  public async publish(topic: string, body: string): Promise<void> {
    const response = await this.fetch(`${this.baseUrl}/${topic}`, { method: 'POST', body });
    if (response.status === HTTP_TOO_MANY_REQUESTS) {
      const seconds = Number(response.headers.get('Retry-After'));
      throw new RelayBusyError(seconds > 0 ? seconds * 1000 : undefined);
    }
    if (!response.ok) {
      throw new Error(`Relay refused the message (HTTP ${response.status})`);
    }
  }

  public subscribe(
    topic: string,
    listener: MessageListener,
    options: SubscribeOptions = {},
  ): Subscription {
    const abort = new AbortController();
    void this.listen(topic, listener, options.replay, abort.signal);
    return {
      close: () => {
        abort.abort();
      },
    };
  }

  /** Holds a streaming connection open, resuming after the last message seen whenever it drops. */
  private async listen(
    topic: string,
    listener: MessageListener,
    replay: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    const startedAt = Math.floor(Date.now() / 1000);
    let since = replay;
    while (!signal.aborted) {
      try {
        const query = since === undefined ? '' : `?since=${encodeURIComponent(since)}`;
        const response = await this.fetch(`${this.baseUrl}/${topic}/json${query}`, { signal });
        if (response.ok && response.body) {
          for await (const line of readLines(response.body)) {
            const event = parseEvent(line);
            if (event) {
              since = event.id;
              listener(event.message);
            }
          }
        }
      } catch {
        // Dropped connection or abort: the loop decides which.
      }
      since ??= String(startedAt);
      await delay(RECONNECT_DELAY_MS);
    }
  }
}

function parseEvent(line: string): RelayEvent | undefined {
  try {
    const value = JSON.parse(line) as unknown;
    if (
      isRecord(value) &&
      value.event === 'message' &&
      typeof value.id === 'string' &&
      typeof value.message === 'string'
    ) {
      return { id: value.id, message: value.message };
    }
  } catch {
    // Not a JSON line: ignore.
  }
  return undefined;
}

async function* readLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        return;
      }
      buffered += decoder.decode(chunk.value, { stream: true });
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() !== '') {
          yield line;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
