import type { SampleTable } from './sample-table.js';

interface TrackBase {
  readonly id: number;
  /** Ticks per second for this track's times. */
  readonly timescale: number;
  /**
   * The media time, in ticks, that plays at the very start (from the track's edit list). Streams with
   * reordered frames or audio priming start a little after zero.
   */
  readonly startTicks: number;
  /** RFC 6381 codec string, e.g. `avc1.64001f`. */
  readonly codec: string;
  /** Decoder setup bytes (`avcC`, `hvcC`, AudioSpecificConfig…) for codecs that need them. */
  readonly description: Uint8Array | undefined;
  readonly samples: SampleTable;
}

export interface VideoTrack extends TrackBase {
  readonly kind: 'video';
  readonly width: number;
  readonly height: number;
}

export interface AudioTrack extends TrackBase {
  readonly kind: 'audio';
  readonly sampleRate: number;
  readonly channels: number;
}

export type Track = VideoTrack | AudioTrack;

/** What is inside an MP4: its tracks and where every sample of each one is. */
export interface Movie {
  readonly video: readonly VideoTrack[];
  readonly audio: readonly AudioTrack[];
  /** The samples are in fragments after the index, not listed in it. */
  readonly fragmented: boolean;
}
