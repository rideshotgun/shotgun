/** The one source of "what time is it in the film". Everything that presents media follows it. */
export interface MediaClock {
  /** Current media time in microseconds. */
  readonly timeUs: number;
  readonly running: boolean;
  start(): void;
  stop(): void;
  /** Jump to `timeUs`, keeping whether it is running. */
  seek(timeUs: number): void;
}

export type NowMs = () => number;

/**
 * A clock driven by the system timer. Good enough for picture on its own; once there is sound, the
 * audio hardware keeps time instead.
 */
export class WallClock implements MediaClock {
  private baseUs = 0;
  private startedAtMs: number | undefined;

  constructor(private readonly nowMs: NowMs = () => performance.now()) {}

  public get timeUs(): number {
    if (this.startedAtMs === undefined) {
      return this.baseUs;
    }
    return this.baseUs + (this.nowMs() - this.startedAtMs) * 1000;
  }

  public get running(): boolean {
    return this.startedAtMs !== undefined;
  }

  public start(): void {
    this.startedAtMs ??= this.nowMs();
  }

  public stop(): void {
    this.baseUs = this.timeUs;
    this.startedAtMs = undefined;
  }

  public seek(timeUs: number): void {
    this.baseUs = timeUs;
    if (this.startedAtMs !== undefined) {
      this.startedAtMs = this.nowMs();
    }
  }
}
