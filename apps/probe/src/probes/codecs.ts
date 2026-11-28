export interface VideoCodecCase {
  readonly label: string;
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  /** MSE MIME type for the same codec. */
  readonly mime: string;
}

export interface AudioCodecCase {
  readonly label: string;
  readonly codec: string;
  readonly mime: string;
}

export const VIDEO_CODECS: readonly VideoCodecCase[] = [
  {
    label: 'H.264 High 1080p',
    codec: 'avc1.640028',
    width: 1920,
    height: 1080,
    mime: 'video/mp4; codecs="avc1.640028"',
  },
  {
    label: 'H.264 High 720p',
    codec: 'avc1.64001f',
    width: 1280,
    height: 720,
    mime: 'video/mp4; codecs="avc1.64001f"',
  },
  {
    label: 'H.264 Main 720p',
    codec: 'avc1.4d401f',
    width: 1280,
    height: 720,
    mime: 'video/mp4; codecs="avc1.4d401f"',
  },
  {
    label: 'HEVC Main 1080p',
    codec: 'hvc1.1.6.L120.90',
    width: 1920,
    height: 1080,
    mime: 'video/mp4; codecs="hvc1.1.6.L120.90"',
  },
  {
    label: 'VP9 1080p',
    codec: 'vp09.00.40.08',
    width: 1920,
    height: 1080,
    mime: 'video/webm; codecs="vp09.00.40.08"',
  },
  {
    label: 'AV1 1080p',
    codec: 'av01.0.08M.08',
    width: 1920,
    height: 1080,
    mime: 'video/mp4; codecs="av01.0.08M.08"',
  },
];

export const AUDIO_CODECS: readonly AudioCodecCase[] = [
  { label: 'AAC-LC', codec: 'mp4a.40.2', mime: 'audio/mp4; codecs="mp4a.40.2"' },
  { label: 'Opus', codec: 'opus', mime: 'audio/webm; codecs="opus"' },
];
