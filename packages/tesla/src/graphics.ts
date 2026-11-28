export interface GraphicsInfo {
  readonly webgl: 'webgl2' | 'webgl' | 'none';
  readonly vendor: string;
  /** The real GPU name when the browser reveals it, e.g. "AMD Radeon Vega…". */
  readonly renderer: string;
  readonly maxTextureSize: number;
}

/** Reads which GPU the browser renders with, through a throwaway WebGL context. */
export function describeGraphics(): GraphicsInfo {
  const canvas = document.createElement('canvas');
  const gl2 = canvas.getContext('webgl2');
  const gl = gl2 ?? canvas.getContext('webgl');
  if (!gl) {
    return { webgl: 'none', vendor: '', renderer: '', maxTextureSize: 0 };
  }
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const info: GraphicsInfo = {
    webgl: gl2 ? 'webgl2' : 'webgl',
    vendor: String(gl.getParameter(debug ? debug.UNMASKED_VENDOR_WEBGL : gl.VENDOR)),
    renderer: String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
  };
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return info;
}
