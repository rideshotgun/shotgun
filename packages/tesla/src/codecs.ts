/** `hardware`: decoded by the GPU. `software`: decodes, but on the CPU. `none`: not playable. */
export type DecoderSupport = 'hardware' | 'software' | 'none';

export interface VideoCodec {
  readonly id: string;
  readonly label: string;
  /** RFC 6381 codec string at a level high enough for 4K. */
  readonly codec: string;
  /** Container MIME type for Media Source checks. */
  readonly container: string;
}

export interface AudioCodec {
  readonly id: string;
  readonly label: string;
  readonly codec: string;
  readonly container: string;
}

export interface Resolution {
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export const VIDEO_CODECS: readonly VideoCodec[] = [
  { id: 'h264', label: 'H.264', codec: 'avc1.640033', container: 'video/mp4' },
  { id: 'hevc', label: 'HEVC', codec: 'hvc1.1.6.L153.90', container: 'video/mp4' },
  { id: 'hevc10', label: 'HEVC 10-bit', codec: 'hvc1.2.4.L153.90', container: 'video/mp4' },
  { id: 'vp9', label: 'VP9', codec: 'vp09.00.51.08', container: 'video/webm' },
  { id: 'av1', label: 'AV1', codec: 'av01.0.12M.08', container: 'video/mp4' },
];

export const AUDIO_CODECS: readonly AudioCodec[] = [
  { id: 'aac', label: 'AAC', codec: 'mp4a.40.2', container: 'audio/mp4' },
  { id: 'opus', label: 'Opus', codec: 'opus', container: 'audio/webm' },
  { id: 'mp3', label: 'MP3', codec: 'mp3', container: 'audio/mpeg' },
  { id: 'flac', label: 'FLAC', codec: 'flac', container: 'audio/flac' },
  { id: 'ac3', label: 'Dolby Digital', codec: 'ac-3', container: 'audio/mp4' },
  { id: 'eac3', label: 'Dolby Digital Plus', codec: 'ec-3', container: 'audio/mp4' },
];

export const RESOLUTIONS: readonly Resolution[] = [
  { label: '1080p', width: 1920, height: 1080 },
  { label: '4K', width: 3840, height: 2160 },
];

export interface VideoDecoderReport {
  readonly codec: VideoCodec;
  /** Support at each of {@link RESOLUTIONS}, keyed by its label. */
  readonly support: Readonly<Record<string, DecoderSupport>>;
}

export interface AudioDecoderReport {
  readonly codec: AudioCodec;
  readonly supported: boolean;
}

export interface MediaSourceReport {
  readonly available: boolean;
  /** Codec ids the native `<video>` path accepts. */
  readonly video: readonly string[];
  readonly audio: readonly string[];
}

/** What WebCodecs can decode, and whether the GPU does it. This is the path that plays in Drive. */
export async function checkVideoDecoders(): Promise<readonly VideoDecoderReport[]> {
  const reports: VideoDecoderReport[] = [];
  for (const codec of VIDEO_CODECS) {
    const support: Record<string, DecoderSupport> = {};
    for (const resolution of RESOLUTIONS) {
      support[resolution.label] = await videoSupport(codec.codec, resolution);
    }
    reports.push({ codec, support });
  }
  return reports;
}

export async function checkAudioDecoders(): Promise<readonly AudioDecoderReport[]> {
  const reports: AudioDecoderReport[] = [];
  for (const codec of AUDIO_CODECS) {
    reports.push({ codec, supported: await audioSupported(codec.codec) });
  }
  return reports;
}

/** What the native `<video>` element accepts through Media Source. This path stops in Drive. */
export function checkMediaSource(): MediaSourceReport {
  if (typeof MediaSource === 'undefined') {
    return { available: false, video: [], audio: [] };
  }
  const accepts = (codec: VideoCodec | AudioCodec): boolean =>
    MediaSource.isTypeSupported(`${codec.container}; codecs="${codec.codec}"`);
  return {
    available: true,
    video: VIDEO_CODECS.filter(accepts).map((codec) => codec.id),
    audio: AUDIO_CODECS.filter(accepts).map((codec) => codec.id),
  };
}

async function videoSupport(codec: string, resolution: Resolution): Promise<DecoderSupport> {
  if (typeof VideoDecoder === 'undefined') {
    return 'none';
  }
  const config: VideoDecoderConfig = {
    codec,
    codedWidth: resolution.width,
    codedHeight: resolution.height,
  };
  if (await videoConfigSupported({ ...config, hardwareAcceleration: 'prefer-hardware' })) {
    return 'hardware';
  }
  return (await videoConfigSupported(config)) ? 'software' : 'none';
}

async function videoConfigSupported(config: VideoDecoderConfig): Promise<boolean> {
  try {
    return (await VideoDecoder.isConfigSupported(config)).supported === true;
  } catch {
    return false;
  }
}

async function audioSupported(codec: string): Promise<boolean> {
  if (typeof AudioDecoder === 'undefined') {
    return false;
  }
  try {
    const result = await AudioDecoder.isConfigSupported({
      codec,
      sampleRate: 48_000,
      numberOfChannels: 2,
    });
    return result.supported === true;
  } catch {
    return false;
  }
}
