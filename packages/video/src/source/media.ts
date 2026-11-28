import type { EncodedSample } from '../mp4/mp4-demuxer.js';

/** What a video decoder needs to know before it sees any frames. */
export interface VideoFormat {
  /** RFC 6381 codec string, e.g. `avc1.64001f`. */
  readonly codec: string;
  /** Decoder setup bytes, for codecs that need them. */
  readonly description: Uint8Array | undefined;
  readonly width: number;
  readonly height: number;
}

/** What an audio decoder needs to know before it sees any sound. */
export interface AudioFormat {
  /** RFC 6381 codec string, e.g. `mp4a.40.2`. */
  readonly codec: string;
  readonly description: Uint8Array | undefined;
  readonly sampleRate: number;
  readonly channels: number;
}

/** One track's compressed samples, handed out in decode order from wherever the media is now. */
export interface TrackReader<Format> {
  readonly format: Format;
  /** The next samples. An empty batch means the end has been reached. */
  read(): Promise<readonly EncodedSample[]>;
}

/**
 * Something playable: a picture track, maybe a sound track, and one position they share. The engine
 * neither knows nor cares whether it is one MP4 file or a stream cut into segments.
 */
export interface Media {
  readonly durationUs: number;
  readonly video: TrackReader<VideoFormat>;
  readonly audio: TrackReader<AudioFormat> | undefined;
  /**
   * Moves every track to where decoding has to start for `timeUs`. Reads already under way finish
   * without disturbing the new position; whoever asked for them throws their result away.
   */
  seek(timeUs: number): void;
}
