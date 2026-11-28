import type { RemoteDevice } from '@rideshotgun/remote';
import type { MonitorSample } from '../monitor/freeze-monitor.js';

const HEARTBEAT_MS = 60_000;
const FROZEN_FPS = 2;

/** Sends a monitor sample when a path starts or stops moving, plus a slow heartbeat. */
export class SampleReporter {
  private lastSignature = '';
  private lastSentAt = 0;

  constructor(private readonly device: RemoteDevice) {}

  public report(sample: MonitorSample): void {
    const signature = signatureOf(sample);
    const now = Date.now();
    if (signature === this.lastSignature && now - this.lastSentAt < HEARTBEAT_MS) {
      return;
    }
    this.lastSignature = signature;
    this.lastSentAt = now;
    this.device.emit('sample', sample);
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

/** Only "moving" or "stopped": frame rates that hover around a threshold must not cause a flood. */
function bucket(fps: number): string {
  return fps < FROZEN_FPS ? 'x' : 'o';
}
