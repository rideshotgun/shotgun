import { readBrowserTraits } from './traits.js';
import type { BrowserTraits } from './traits.js';

/**
 * How sure we are this is a Tesla:
 * - `yes`: the browser says so itself.
 * - `likely`: it matches the fingerprint of a car we have measured.
 * - `possible`: a touchscreen desktop Linux browser, which is rare outside cars.
 * - `no`: nothing points to a Tesla.
 */
export type TeslaVerdict = 'yes' | 'likely' | 'possible' | 'no';

/** The infotainment computer generation, when the GPU gives it away. */
export type TeslaComputer = 'ryzen' | 'unknown';

export interface TeslaSignals {
  /** The user agent names Tesla outright (older software did). */
  readonly namedInUserAgent: boolean;
  /** Desktop Linux user agent, as the current software reports. */
  readonly desktopLinux: boolean;
  /** A multi-touch screen, unusual for desktop Linux. */
  readonly touchscreen: boolean;
  /** The AMD Ryzen infotainment GPU. */
  readonly ryzenGpu: boolean;
}

export interface TeslaDetection {
  readonly verdict: TeslaVerdict;
  readonly isTesla: boolean;
  readonly computer: TeslaComputer;
  readonly signals: TeslaSignals;
}

const MIN_TOUCH_POINTS = 5;

/**
 * Guesses whether the page is running in a Tesla. Current software does not identify itself, so this
 * is a fingerprint: measured on a Ryzen Model 3 (Chromium 148), not yet on other models or the older
 * Intel computer, which will come back as `possible` at best.
 */
export function detectTesla(traits: BrowserTraits = readBrowserTraits()): TeslaDetection {
  const signals: TeslaSignals = {
    namedInUserAgent: /Tesla|QtCarBrowser/i.test(traits.userAgent),
    desktopLinux:
      traits.userAgent.includes('X11; Linux x86_64') && !/Android|CrOS/.test(traits.userAgent),
    touchscreen: traits.maxTouchPoints >= MIN_TOUCH_POINTS,
    ryzenGpu: /Radeon.*Vega|radeonsi.*raven/i.test(traits.gpuRenderer),
  };
  const verdict = judge(signals);
  return {
    verdict,
    isTesla: verdict === 'yes' || verdict === 'likely',
    computer: signals.ryzenGpu ? 'ryzen' : 'unknown',
    signals,
  };
}

function judge(signals: TeslaSignals): TeslaVerdict {
  if (signals.namedInUserAgent) {
    return 'yes';
  }
  if (!signals.desktopLinux || !signals.touchscreen) {
    return 'no';
  }
  return signals.ryzenGpu ? 'likely' : 'possible';
}
