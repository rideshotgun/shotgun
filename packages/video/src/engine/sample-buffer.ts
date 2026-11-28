import { toVideoError } from '../errors.js';
import type { VideoError } from '../errors.js';
import type { EncodedSample } from '../mp4/mp4-demuxer.js';
import type { TrackReader } from '../source/media.js';

export type BufferErrorListener = (error: VideoError) => void;

/**
 * Keeps a few seconds of one track's compressed samples on hand: asks the reader for more when it
 * runs low, and forgets everything on a seek, including reads that were still on their way.
 */
export class SampleBuffer {
  private pending: EncodedSample[] = [];
  private fetching = false;
  private ended = false;
  /** Bumped on every reset, so a read started before it can tell it is stale. */
  private generation = 0;

  constructor(
    private readonly reader: TrackReader<unknown>,
    /** Ask for more once fewer samples than this are waiting. */
    private readonly lowWater: number,
    private readonly onError: BufferErrorListener,
  ) {}

  public get length(): number {
    return this.pending.length;
  }

  /** Nothing waiting, nothing on its way, and the reader has no more. */
  public get exhausted(): boolean {
    return this.ended && !this.fetching && this.pending.length === 0;
  }

  /** Call often: starts a read when the buffer is low and none is under way. */
  public refill(): void {
    if (!this.ended && !this.fetching && this.pending.length < this.lowWater) {
      void this.fetchMore();
    }
  }

  public shift(): EncodedSample | undefined {
    return this.pending.shift();
  }

  /** Drops everything. Call after the media has been moved to a new position. */
  public reset(): void {
    this.generation += 1;
    this.pending = [];
    this.fetching = false;
    this.ended = false;
  }

  private async fetchMore(): Promise<void> {
    const generation = this.generation;
    this.fetching = true;
    try {
      const samples = await this.reader.read();
      if (generation !== this.generation) {
        return;
      }
      this.pending.push(...samples);
      this.ended = samples.length === 0;
      this.fetching = false;
    } catch (error: unknown) {
      if (generation === this.generation) {
        this.onError(toVideoError(error, 'network'));
      }
    }
  }
}
