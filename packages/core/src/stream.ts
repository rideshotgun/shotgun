/**
 * Where the bytes for an item come from. A plugin returns one of these from `resolve`; the server picks
 * the matching pipeline adapter and turns it into fragmented MP4 for the player. Plugins never deal with
 * codecs or rendering.
 */
export type StreamDescriptor = HlsStream | DashStream | ProgressiveStream | SplitStream;

export type StreamKind = StreamDescriptor['kind'];

/** HTTP headers the server must send when fetching this stream's URLs (auth, referer, user agent). */
export type RequestHeaders = Readonly<Record<string, string>>;

export interface CaptionTrack {
  readonly url: string;
  /** BCP 47 language tag. */
  readonly language: string;
  readonly label?: string;
  readonly format: 'vtt' | 'srt' | 'ttml';
  /** Machine-generated captions. */
  readonly automatic?: boolean;
}

interface StreamCommon {
  readonly headers?: RequestHeaders;
  readonly live?: boolean;
  readonly durationSeconds?: number;
  readonly captions?: readonly CaptionTrack[];
  /** When the resolved URLs stop working, as an ISO 8601 timestamp. The server re-resolves after this. */
  readonly expiresAt?: string;
}

export interface HlsStream extends StreamCommon {
  readonly kind: 'hls';
  readonly url: string;
}

export interface DashStream extends StreamCommon {
  readonly kind: 'dash';
  readonly url: string;
}

/** A single file with audio and video together (MP4, WebM, MPEG-TS, MKV…). */
export interface ProgressiveStream extends StreamCommon {
  readonly kind: 'progressive';
  readonly url: string;
  /** Container hint; the server probes the file when omitted. */
  readonly container?: string;
}

/** One rendition of a track in a split stream. */
export interface TrackRendition {
  readonly url: string;
  /** RFC 6381 codec string, e.g. `avc1.64001f`, `mp4a.40.2`, `opus`. */
  readonly codec?: string;
  readonly bitrate?: number;
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
}

/** Separate audio and video files, the way YouTube's adaptive formats arrive. */
export interface SplitStream extends StreamCommon {
  readonly kind: 'split';
  /** Highest quality first. The server picks one the car can decode. */
  readonly video: readonly TrackRendition[];
  readonly audio: readonly TrackRendition[];
}
