const MICROSECONDS = 1_000_000;
/** How many samples to look at when finding where presentation starts. */
const START_SCAN = 32;

/** The raw columns of an MP4 sample table, one entry per sample, in decode order. */
export interface SampleColumns {
  /** Ticks per second for every time in this table. */
  readonly timescale: number;
  /** Where each sample starts in the file. */
  readonly offsets: Float64Array;
  readonly sizes: Uint32Array;
  readonly decodeTimes: Float64Array;
  /** Presentation time minus decode time, for streams with reordered frames. */
  readonly compositionOffsets: Int32Array;
  readonly durations: Uint32Array;
  /** 1 where decoding can start. */
  readonly keyframes: Uint8Array;
}

/**
 * Every sample of one track: where it is in the file and when it plays. Times are handed out in
 * microseconds, shifted so the first picture or sound is at zero.
 */
export class SampleTable {
  public readonly count: number;
  /** When the last sample finishes. */
  public readonly endUs: number;
  private readonly startTime: number;

  constructor(private readonly columns: SampleColumns) {
    this.count = columns.sizes.length;
    this.startTime = this.findStartTime();
    this.endUs = this.findEndUs();
  }

  public offset(index: number): number {
    return this.columns.offsets[index] ?? 0;
  }

  public size(index: number): number {
    return this.columns.sizes[index] ?? 0;
  }

  public isKeyframe(index: number): boolean {
    return this.columns.keyframes[index] === 1;
  }

  public presentationUs(index: number): number {
    return this.toUs(this.presentationTime(index) - this.startTime);
  }

  public durationUs(index: number): number {
    return this.toUs(this.columns.durations[index] ?? 0);
  }

  /**
   * Where decoding has to start for the picture at `timeUs` to come out: the keyframe at or before
   * it.
   */
  public keyframeFor(timeUs: number): number {
    if (this.count === 0) {
      return 0;
    }
    let keyframe = this.keyframeAtOrBefore(this.lastDecodedBy(timeUs));
    // With reordered frames the search can land one keyframe late; step back when it did.
    if (keyframe > 0 && this.presentationUs(keyframe) > timeUs) {
      keyframe = this.keyframeAtOrBefore(keyframe - 1);
    }
    return keyframe;
  }

  private keyframeAtOrBefore(index: number): number {
    for (let candidate = index; candidate > 0; candidate--) {
      if (this.isKeyframe(candidate)) {
        return candidate;
      }
    }
    return 0;
  }

  /** The last sample whose decode time is not after `timeUs`. */
  private lastDecodedBy(timeUs: number): number {
    const target = (timeUs / MICROSECONDS) * this.columns.timescale + this.startTime;
    let low = 0;
    let high = this.count - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.columns.decodeTimes[middle] ?? 0) <= target) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return low;
  }

  private presentationTime(index: number): number {
    return (this.columns.decodeTimes[index] ?? 0) + (this.columns.compositionOffsets[index] ?? 0);
  }

  private findStartTime(): number {
    let earliest = Number.POSITIVE_INFINITY;
    for (let index = 0; index < Math.min(this.count, START_SCAN); index++) {
      earliest = Math.min(earliest, this.presentationTime(index));
    }
    return Number.isFinite(earliest) ? earliest : 0;
  }

  private findEndUs(): number {
    let latest = 0;
    for (let index = Math.max(0, this.count - START_SCAN); index < this.count; index++) {
      const end = this.presentationTime(index) + (this.columns.durations[index] ?? 0);
      latest = Math.max(latest, end - this.startTime);
    }
    return this.toUs(latest);
  }

  private toUs(ticks: number): number {
    return Math.round((ticks * MICROSECONDS) / this.columns.timescale);
  }
}
