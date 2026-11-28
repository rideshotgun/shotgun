import type { Probe, ProbeResult } from './probe.js';

/** GPU identity and WebGL limits, for the 3D side of things. */
export class GraphicsProbe implements Probe {
  public readonly id = 'graphics';
  public readonly label = 'WebGL / GPU';

  public run(): ProbeResult {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2');
    const gl = gl2 ?? canvas.getContext('webgl');
    if (!gl) {
      return { status: 'fail', summary: 'No WebGL context' };
    }
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = debug
      ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    const vendor = debug
      ? String(gl.getParameter(debug.UNMASKED_VENDOR_WEBGL))
      : String(gl.getParameter(gl.VENDOR));
    return {
      status: 'pass',
      summary: `${gl2 ? 'WebGL 2' : 'WebGL 1'}: ${renderer}`,
      details: {
        webgl2: gl2 !== null,
        vendor,
        renderer,
        maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
        webgpu: 'gpu' in navigator,
      },
    };
  }
}
