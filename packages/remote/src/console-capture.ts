import { describeValue } from './json.js';
import type { LogEntry, LogLevel } from './protocol.js';

const LEVELS: readonly LogLevel[] = ['debug', 'log', 'info', 'warn', 'error'];
const FLUSH_INTERVAL_MS = 2000;
const MAX_BUFFERED_ENTRIES = 200;
const MAX_TEXT_LENGTH = 1000;

type ConsoleMethod = (...args: unknown[]) => void;
export type LogSink = (entries: readonly LogEntry[]) => void;

/** Mirrors console output and uncaught errors to a sink, in batches so a chatty page stays inside relay limits. */
export class ConsoleCapture {
  private readonly originals = new Map<LogLevel, ConsoleMethod>();
  private buffer: LogEntry[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly sink: LogSink) {}

  public install(): void {
    for (const level of LEVELS) {
      const original = console[level].bind(console) as ConsoleMethod;
      this.originals.set(level, original);
      console[level] = (...args: unknown[]): void => {
        original(...args);
        this.record(level, args.map(describeValue).join(' '));
      };
    }
    if ('addEventListener' in globalThis) {
      globalThis.addEventListener('error', this.onError);
      globalThis.addEventListener('unhandledrejection', this.onRejection);
    }
    this.timer = setInterval(() => {
      this.flush();
    }, FLUSH_INTERVAL_MS);
  }

  public uninstall(): void {
    for (const [level, original] of this.originals) {
      console[level] = original;
    }
    this.originals.clear();
    if ('removeEventListener' in globalThis) {
      globalThis.removeEventListener('error', this.onError);
      globalThis.removeEventListener('unhandledrejection', this.onRejection);
    }
    clearInterval(this.timer);
    this.flush();
  }

  public flush(): void {
    if (this.buffer.length === 0) {
      return;
    }
    const entries = this.buffer;
    this.buffer = [];
    this.sink(entries);
  }

  private record(level: LogLevel, text: string): void {
    if (this.buffer.length >= MAX_BUFFERED_ENTRIES) {
      this.buffer.shift();
    }
    this.buffer.push({
      level,
      at: new Date().toISOString(),
      text: text.slice(0, MAX_TEXT_LENGTH),
    });
  }

  private readonly onError = (event: ErrorEvent): void => {
    this.record('error', `Uncaught ${describeValue(event.error ?? event.message)}`);
  };

  private readonly onRejection = (event: PromiseRejectionEvent): void => {
    this.record('error', `Unhandled rejection: ${describeValue(event.reason)}`);
  };
}
