import { describeGraphics } from '@rideshotgun/tesla';
import type { Probe, ProbeResult } from './probe.js';

/** GPU identity and WebGL limits, for the 3D side of things. */
export class GraphicsProbe implements Probe {
  public readonly id = 'graphics';
  public readonly label = 'WebGL / GPU';

  public async run(): Promise<ProbeResult> {
    const graphics = describeGraphics();
    if (graphics.webgl === 'none') {
      return { status: 'fail', summary: 'No WebGL context' };
    }
    return {
      status: 'pass',
      summary: `${graphics.webgl === 'webgl2' ? 'WebGL 2' : 'WebGL 1'}: ${graphics.renderer}`,
      details: { ...graphics, webgpu: await webGpuUsable() },
    };
  }
}

/** The API being present says nothing: the car exposes it but hands out no adapter. */
async function webGpuUsable(): Promise<boolean> {
  if (!('gpu' in navigator)) {
    return false;
  }
  try {
    return (await navigator.gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}
