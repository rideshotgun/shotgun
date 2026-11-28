import { AUDIO_CODECS, VIDEO_CODECS } from './codecs.js';
import type { Probe, ProbeResult } from './probe.js';

/** Which formats the native `<video>` path (Media Source Extensions) accepts. */
export class MediaSourceProbe implements Probe {
  public readonly id = 'media-source';
  public readonly label = 'Media Source (native <video>)';

  public run(): ProbeResult {
    if (typeof MediaSource === 'undefined') {
      return { status: 'fail', summary: 'MediaSource is not available' };
    }
    const types: Record<string, boolean> = {};
    for (const testCase of [...VIDEO_CODECS, ...AUDIO_CODECS]) {
      types[testCase.label] = MediaSource.isTypeSupported(testCase.mime);
    }
    const h264 = types['H.264 High 1080p'] === true;
    return {
      status: h264 ? 'pass' : 'fail',
      summary: h264 ? 'H.264 plays through Media Source' : 'H.264 is not accepted by Media Source',
      details: {
        types,
        requestVideoFrameCallback: 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
      },
    };
  }
}
