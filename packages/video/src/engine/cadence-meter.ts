const MICROSECONDS_PER_MS = 1000;
/** Enough for several minutes of a fast display; past it the meter just stops adding. */
const MAX_READINGS = 100_000;

/** The middle, the bad end and the worst of a set of readings, in milliseconds. */
export interface Spread {
  readonly median: number;
  readonly p95: number;
  readonly max: number;
}

/** Totals the meter cannot count itself, as they stand when a report is taken. */
export interface CadenceTotals {
  readonly dropped: number;
  readonly stalls: number;
}

/** How evenly playback ran over one stretch of time. */
export interface CadenceReport {
  readonly windowMs: number;
  /** Frames drawn. */
  readonly frames: number;
  /** Time from one drawn frame to the next. Even playback keeps `max` close to `median`. */
  readonly frameGapMs: Spread;
  /** Time from one chance to draw to the next: how often the browser lets the page paint. */
  readonly drawTurnMs: Spread;
  /** How far the media clock moved between draw turns while running. */
  readonly clockStepMs: Spread;
  /** Times the running clock went backwards. */
  readonly clockBackSteps: number;
  /** Media time per real time while the clock ran. 1 is right. */
  readonly clockSpeed: number;
  readonly dropped: number;
  readonly stalls: number;
}

/**
 * Watches playback from the inside and says how smooth it was: the engine tells it about every draw
 * turn and every frame drawn, and `take` sums up the stretch since the last report. This is what a
 * test run reads, on a laptop or in a car, in place of somebody's impression.
 */
export class CadenceMeter {
  private startedAtMs: number | undefined;
  private frameGaps: number[] = [];
  private turnGaps: number[] = [];
  private clockSteps: number[] = [];
  private frames = 0;
  private backSteps = 0;
  private ranMs = 0;
  private advancedUs = 0;
  private lastPaintMs: number | undefined;
  private lastTurnMs: number | undefined;
  private lastClockUs = 0;
  private wasRunning = false;
  private baseline: CadenceTotals = { dropped: 0, stalls: 0 };

  /** Call once per draw turn with the clock as it stands. */
  public turn(nowMs: number, clockUs: number, running: boolean): void {
    this.startedAtMs ??= nowMs;
    if (this.lastTurnMs !== undefined) {
      const gapMs = nowMs - this.lastTurnMs;
      CadenceMeter.add(this.turnGaps, gapMs);
      if (running && this.wasRunning) {
        const stepUs = clockUs - this.lastClockUs;
        CadenceMeter.add(this.clockSteps, stepUs / MICROSECONDS_PER_MS);
        this.ranMs += gapMs;
        this.advancedUs += stepUs;
        if (stepUs < 0) {
          this.backSteps += 1;
        }
      }
    }
    this.lastTurnMs = nowMs;
    this.lastClockUs = clockUs;
    this.wasRunning = running;
  }

  /** Call for every frame drawn. */
  public painted(nowMs: number): void {
    this.frames += 1;
    if (this.lastPaintMs !== undefined) {
      CadenceMeter.add(this.frameGaps, nowMs - this.lastPaintMs);
    }
    this.lastPaintMs = nowMs;
  }

  /** Sums up everything since the last report and starts a new stretch. */
  public take(nowMs: number, totals: CadenceTotals): CadenceReport {
    const report: CadenceReport = {
      windowMs: round(nowMs - (this.startedAtMs ?? nowMs)),
      frames: this.frames,
      frameGapMs: CadenceMeter.spread(this.frameGaps),
      drawTurnMs: CadenceMeter.spread(this.turnGaps),
      clockStepMs: CadenceMeter.spread(this.clockSteps),
      clockBackSteps: this.backSteps,
      clockSpeed:
        this.ranMs > 0
          ? Math.round((this.advancedUs / MICROSECONDS_PER_MS / this.ranMs) * 1000) / 1000
          : 0,
      dropped: totals.dropped - this.baseline.dropped,
      stalls: totals.stalls - this.baseline.stalls,
    };
    this.baseline = totals;
    this.startedAtMs = nowMs;
    this.frameGaps = [];
    this.turnGaps = [];
    this.clockSteps = [];
    this.frames = 0;
    this.backSteps = 0;
    this.ranMs = 0;
    this.advancedUs = 0;
    this.lastPaintMs = undefined;
    return report;
  }

  private static add(readings: number[], value: number): void {
    if (readings.length < MAX_READINGS) {
      readings.push(value);
    }
  }

  private static spread(readings: readonly number[]): Spread {
    if (readings.length === 0) {
      return { median: 0, p95: 0, max: 0 };
    }
    const sorted = [...readings].sort((a, b) => a - b);
    const at = (fraction: number): number =>
      round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0);
    return { median: at(0.5), p95: at(0.95), max: at(1) };
  }
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
