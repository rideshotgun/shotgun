import { AUDIO_CODECS, VIDEO_CODECS } from './codecs.js';
import type { Probe, ProbeResult } from './probe.js';

interface CodecSupport {
  readonly hardware: boolean;
  readonly any: boolean;
}

/** Which codecs `VideoDecoder` / `AudioDecoder` accept, and whether the hardware decoder takes them. */
export class WebCodecsProbe implements Probe {
  public readonly id = 'webcodecs';
  public readonly label = 'WebCodecs decoders';

  public async run(): Promise<ProbeResult> {
    if (typeof VideoDecoder === 'undefined') {
      return { status: 'fail', summary: 'VideoDecoder is not available' };
    }

    const video: Record<string, CodecSupport> = {};
    for (const testCase of VIDEO_CODECS) {
      const base: VideoDecoderConfig = {
        codec: testCase.codec,
        codedWidth: testCase.width,
        codedHeight: testCase.height,
      };
      video[testCase.label] = {
        hardware: await isVideoSupported({ ...base, hardwareAcceleration: 'prefer-hardware' }),
        any: await isVideoSupported(base),
      };
    }

    const audio: Record<string, boolean> = {};
    for (const testCase of AUDIO_CODECS) {
      audio[testCase.label] = await isAudioSupported({
        codec: testCase.codec,
        sampleRate: 48000,
        numberOfChannels: 2,
      });
    }

    const h264 = video['H.264 High 1080p'];
    const usable = h264?.any === true;
    return {
      status: usable ? 'pass' : 'fail',
      summary: usable
        ? `H.264 1080p decodes${h264.hardware ? ' in hardware' : ' (software only)'}`
        : 'H.264 1080p does not decode',
      details: { video, audio },
    };
  }
}

async function isVideoSupported(config: VideoDecoderConfig): Promise<boolean> {
  try {
    const result = await VideoDecoder.isConfigSupported(config);
    return result.supported === true;
  } catch {
    return false;
  }
}

async function isAudioSupported(config: AudioDecoderConfig): Promise<boolean> {
  if (typeof AudioDecoder === 'undefined') {
    return false;
  }
  try {
    const result = await AudioDecoder.isConfigSupported(config);
    return result.supported === true;
  } catch {
    return false;
  }
}
