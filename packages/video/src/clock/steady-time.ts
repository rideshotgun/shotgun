const MICROSECONDS_PER_MS = 1000;

export interface SteadyTimeOptions {
  /** How quickly the steady time closes a gap with what was measured, in milliseconds. */
  readonly settleMs: number;
  /** A gap this large is a real jump, not jitter: follow it at once. Microseconds. */
  readonly snapUs: number;
  /** After this long without a reading the old pace says nothing any more: start afresh. */
  readonly staleMs: number;
}

const DEFAULTS: SteadyTimeOptions = { settleMs: 300, snapUs: 100_000, staleMs: 250 };

/**
 * Turns a time that moves in fits and starts into one that flows.
 *
 * Audio hardware reports its position a block at a time, and how often and how evenly differs from
 * one device to the next. Placing video frames by those raw readings makes the picture judder. This
 * moves forward at the pace of the system timer between readings and leans gently towards each new
 * one, so the jitter is smoothed away while the long-run pace is still the hardware's own.
 */
export class SteadyTime {
  private valueUs = 0;
  private readAtMs: number | undefined;

  constructor(private readonly options: SteadyTimeOptions = DEFAULTS) {}

  /** Takes a raw reading made at `nowMs` and returns the steady time for that moment. */
  public sample(measuredUs: number, nowMs: number): number {
    const { settleMs, snapUs, staleMs } = this.options;
    const elapsedMs = this.readAtMs === undefined ? Infinity : nowMs - this.readAtMs;
    this.readAtMs = nowMs;
    if (elapsedMs < 0 || elapsedMs > staleMs) {
      this.valueUs = measuredUs;
      return this.valueUs;
    }
    const coastedUs = this.valueUs + elapsedMs * MICROSECONDS_PER_MS;
    const gapUs = measuredUs - coastedUs;
    this.valueUs =
      Math.abs(gapUs) > snapUs
        ? measuredUs
        : coastedUs + gapUs * (1 - Math.exp(-elapsedMs / settleMs));
    return this.valueUs;
  }

  /** Forgets the pace so far. The next reading is taken as it comes. */
  public reset(): void {
    this.readAtMs = undefined;
  }
}
