import { describeGraphics } from './graphics.js';

/** The observable facts a page can read about the browser it runs in. */
export interface BrowserTraits {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly devicePixelRatio: number;
  readonly gpuRenderer: string;
}

export function readBrowserTraits(): BrowserTraits {
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    screenWidth: screen.width,
    screenHeight: screen.height,
    devicePixelRatio: window.devicePixelRatio,
    gpuRenderer: describeGraphics().renderer,
  };
}
