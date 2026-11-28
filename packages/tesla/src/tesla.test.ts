import { describe, expect, it } from 'vitest';
import { detectTesla } from './detect.js';
import { DriveStateTracker } from './drive-state.js';
import type { BrowserTraits } from './traits.js';

/** As measured on a Ryzen Model 3, November 2026. */
const MODEL_3: BrowserTraits = {
  userAgent:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
  maxTouchPoints: 16,
  screenWidth: 1254,
  screenHeight: 784,
  devicePixelRatio: 1.53,
  gpuRenderer: 'ANGLE (AMD, AMD Radeon Vega 1 Graphics (radeonsi raven ACO), OpenGL 4.6)',
};

describe('detectTesla', () => {
  it('recognises the measured Model 3 fingerprint', () => {
    expect(detectTesla(MODEL_3)).toMatchObject({
      verdict: 'likely',
      isTesla: true,
      computer: 'ryzen',
    });
  });

  it('believes a browser that names Tesla itself', () => {
    const named = { ...MODEL_3, userAgent: `${MODEL_3.userAgent} Tesla/2022.44`, gpuRenderer: '' };
    expect(detectTesla(named).verdict).toBe('yes');
  });

  it('only suspects a touchscreen Linux desktop with an unfamiliar GPU', () => {
    const detection = detectTesla({ ...MODEL_3, gpuRenderer: 'ANGLE (Intel, Mesa Intel(R) HD)' });
    expect(detection).toMatchObject({ verdict: 'possible', isTesla: false, computer: 'unknown' });
  });

  it('rules out ordinary browsers', () => {
    const laptop = { ...MODEL_3, maxTouchPoints: 0 };
    const mac = {
      ...MODEL_3,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/148',
    };
    const android = { ...MODEL_3, userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/148 Mobile' };
    expect(detectTesla(laptop).verdict).toBe('no');
    expect(detectTesla(mac).verdict).toBe('no');
    expect(detectTesla(android).verdict).toBe('no');
  });
});

describe('DriveStateTracker', () => {
  it('starts unknown and reports parked as soon as the picture changes', () => {
    const tracker = new DriveStateTracker(1500);
    expect(tracker.current).toBe('unknown');
    expect(tracker.sample(true, 0)).toBe('parked');
    expect(tracker.sample(true, 250)).toBeUndefined();
    expect(tracker.current).toBe('parked');
  });

  it('reports driving only after the picture has been still for the settle time', () => {
    const tracker = new DriveStateTracker(1500);
    tracker.sample(true, 0);
    expect(tracker.sample(false, 500)).toBeUndefined();
    expect(tracker.sample(false, 1400)).toBeUndefined();
    expect(tracker.sample(false, 1500)).toBe('driving');
    expect(tracker.sample(false, 5000)).toBeUndefined();
  });

  it('ignores a single missed frame', () => {
    const tracker = new DriveStateTracker(1500);
    tracker.sample(true, 0);
    tracker.sample(false, 250);
    tracker.sample(true, 500);
    expect(tracker.sample(false, 1900)).toBeUndefined();
    expect(tracker.current).toBe('parked');
  });

  it('returns to parked the moment the picture moves again', () => {
    const tracker = new DriveStateTracker(1500);
    tracker.sample(true, 0);
    tracker.sample(false, 2000);
    expect(tracker.current).toBe('driving');
    expect(tracker.sample(true, 2250)).toBe('parked');
  });

  it('reports driving when the page loads while already in Drive', () => {
    const tracker = new DriveStateTracker(1500);
    expect(tracker.sample(false, 100)).toBeUndefined();
    expect(tracker.sample(false, 1600)).toBe('driving');
  });

  it('goes back to unknown on reset and needs fresh evidence', () => {
    const tracker = new DriveStateTracker(1500);
    tracker.sample(true, 0);
    expect(tracker.reset()).toBe('unknown');
    expect(tracker.sample(false, 10_000)).toBeUndefined();
    expect(tracker.sample(false, 11_500)).toBe('driving');
  });
});
