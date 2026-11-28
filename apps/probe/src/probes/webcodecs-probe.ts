import { checkAudioDecoders, checkVideoDecoders } from '@rideshotgun/tesla';
import type { DecoderSupport, VideoDecoderReport } from '@rideshotgun/tesla';
import type { Probe, ProbeResult } from './probe.js';

/** Which codecs `VideoDecoder` / `AudioDecoder` accept, and whether the hardware decoder takes them. */
export class WebCodecsProbe implements Probe {
  public readonly id = 'webcodecs';
  public readonly label = 'WebCodecs decoders';

  public async run(): Promise<ProbeResult> {
    if (typeof VideoDecoder === 'undefined') {
      return { status: 'fail', summary: 'VideoDecoder is not available' };
    }
    const videoReports = await checkVideoDecoders();
    const audioReports = await checkAudioDecoders();

    const video: Record<string, Readonly<Record<string, DecoderSupport>>> = {};
    for (const report of videoReports) {
      video[report.codec.label] = report.support;
    }
    const audio: Record<string, boolean> = {};
    for (const report of audioReports) {
      audio[report.codec.label] = report.supported;
    }

    const h264 = h264At1080p(videoReports);
    return {
      status: h264 === 'none' ? 'fail' : 'pass',
      summary: describe(h264),
      details: { video, audio },
    };
  }
}

function h264At1080p(reports: readonly VideoDecoderReport[]): DecoderSupport {
  return reports.find((report) => report.codec.id === 'h264')?.support['1080p'] ?? 'none';
}

function describe(support: DecoderSupport): string {
  switch (support) {
    case 'hardware':
      return 'H.264 1080p decodes in hardware';
    case 'software':
      return 'H.264 1080p decodes (software only)';
    case 'none':
      return 'H.264 1080p does not decode';
  }
}
