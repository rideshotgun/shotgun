import type { Probe, ProbeResult } from './probe.js';

/** Who we are talking to: browser build, screen and CPU. */
export class EnvironmentProbe implements Probe {
  public readonly id = 'environment';
  public readonly label = 'Browser and screen';

  public run(): ProbeResult {
    const chrome = /Chrome\/(\d+)/.exec(navigator.userAgent)?.[1];
    return {
      status: window.isSecureContext ? 'info' : 'fail',
      summary: window.isSecureContext
        ? `Chrome ${chrome ?? 'unknown'}, ${screen.width}×${screen.height} @${window.devicePixelRatio}x`
        : 'Not a secure context: WebCodecs needs HTTPS',
      details: {
        userAgent: navigator.userAgent,
        secureContext: window.isSecureContext,
        screen: `${screen.width}x${screen.height}`,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        devicePixelRatio: window.devicePixelRatio,
        hardwareConcurrency: navigator.hardwareConcurrency,
      },
    };
  }
}
