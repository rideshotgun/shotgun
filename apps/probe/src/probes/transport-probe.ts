import type { Probe, ProbeResult } from './probe.js';

/** Network and timing APIs the player and game streaming depend on. */
export class TransportProbe implements Probe {
  public readonly id = 'transport';
  public readonly label = 'Network and audio clock APIs';

  public run(): ProbeResult {
    const details = {
      webTransport: 'WebTransport' in globalThis,
      webSocket: 'WebSocket' in globalThis,
      fetchStreams: 'body' in Response.prototype,
      audioContext: 'AudioContext' in globalThis,
      audioOutputTimestamp: 'getOutputTimestamp' in AudioContext.prototype,
      audioWorklet: 'audioWorklet' in AudioContext.prototype,
      offscreenCanvas: 'OffscreenCanvas' in globalThis,
      workers: 'Worker' in globalThis,
    };
    return {
      status: details.webTransport ? 'pass' : 'info',
      summary: details.webTransport
        ? 'WebTransport available (low-latency game streaming possible)'
        : 'No WebTransport; game streaming would fall back to WebSocket',
      details,
    };
  }
}
