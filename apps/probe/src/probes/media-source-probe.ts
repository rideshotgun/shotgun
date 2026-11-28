import { checkMediaSource } from '@rideshotgun/tesla';
import type { Probe, ProbeResult } from './probe.js';

/** Which formats the native `<video>` path (Media Source Extensions) accepts. */
export class MediaSourceProbe implements Probe {
  public readonly id = 'media-source';
  public readonly label = 'Media Source (native <video>)';

  public run(): ProbeResult {
    const report = checkMediaSource();
    if (!report.available) {
      return { status: 'fail', summary: 'MediaSource is not available' };
    }
    const h264 = report.video.includes('h264');
    return {
      status: h264 ? 'pass' : 'fail',
      summary: h264 ? 'H.264 plays through Media Source' : 'H.264 is not accepted by Media Source',
      details: {
        video: report.video,
        audio: report.audio,
        requestVideoFrameCallback: 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
      },
    };
  }
}
