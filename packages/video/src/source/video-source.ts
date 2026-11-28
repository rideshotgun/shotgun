import type { EncodedSample } from '../mp4/mp4-demuxer.js';

/** What a decoder needs to know before it sees any frames. */
export interface VideoFormat {
  /** RFC 6381 codec string, e.g. `avc1.64001f`. */
  readonly codec: string;
  /** Decoder setup bytes, for codecs that need them. */
  readonly description: Uint8Array | undefined;
  readonly width: number;
  readonly height: number;
}

/**
 * Compressed video frames from somewhere, in decode order. The engine neither knows nor cares
 * whether they come from one MP4 file or a stream cut into segments.
 */
export interface VideoSource {
  readonly format: VideoFormat;
  readonly durationUs: number;
  /** Moves to the keyframe needed to show the picture at `timeUs`. The next read starts there. */
  seek(timeUs: number): void;
  /** The next frames. An empty batch means the end has been reached. */
  read(): Promise<readonly EncodedSample[]>;
}
