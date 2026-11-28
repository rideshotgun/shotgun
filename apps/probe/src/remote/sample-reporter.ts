import type { MonitorSample } from '../monitor/freeze-monitor.js';
import type { RemoteSession } from './remote-session.js';

const HEARTBEAT_MS = 30_000;
const FROZEN_FPS = 2;
const ALIVE_FPS = 20;

/** Sends a monitor sample when the picture changes shape, plus a heartbeat, to stay inside relay limits. */
export class SampleReporter {
  private lastSignature = '';
  private lastSentAt = 0;

  constructor(private readonly session: RemoteSession) {}

  public report(sample: MonitorSample): void {
    const signature = signatureOf(sample);
    const now = Date.now();
    if (signature === this.lastSignature && now - this.lastSentAt < HEARTBEAT_MS) {
      return;
    }
    this.lastSignature = signature;
    this.lastSentAt = now;
    void this.session.send('sample', sample);
  }
}

function signatureOf(sample: MonitorSample): string {
  const rates = [
    sample.animationFps,
    sample.nativeVideoFps,
    sample.videoCopyFps,
    sample.clipFps,
    sample.webCodecsFps,
  ];
  return `${rates.map(bucket).join('')}:${sample.browserPauses}`;
}

function bucket(fps: number): string {
  if (fps < FROZEN_FPS) {
    return 'x';
  }
  return fps < ALIVE_FPS ? 'l' : 'o';
}
