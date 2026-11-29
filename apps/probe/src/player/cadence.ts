import type { CadenceReport, ShotgunVideoElement } from '@rideshotgun/video';

/** How long playback is left to settle after sound is switched before it is measured. */
const SETTLE_MS = 2000;
const DEFAULT_SECONDS = 10;
const MAX_SECONDS = 120;

/** What the `cadence` command is asked to do. */
export interface CadenceRequest {
  readonly seconds: number;
  readonly sound: boolean;
}

/** What a cadence measurement found. */
export interface CadenceResult {
  readonly asked: CadenceRequest;
  readonly sound: string;
  readonly currentTime: number;
  readonly cadence: CadenceReport | undefined;
}

/** Reads a request sent over the remote, filling in and limiting what was left out or overdone. */
export function readCadenceRequest(args: unknown): CadenceRequest {
  const given = typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {};
  const seconds = typeof given.seconds === 'number' ? given.seconds : DEFAULT_SECONDS;
  return {
    seconds: Math.min(Math.max(seconds, 1), MAX_SECONDS),
    sound: given.sound === true,
  };
}

/** Plays for a while with sound on or off and says how evenly it ran. */
export async function measureCadence(
  video: ShotgunVideoElement,
  request: CadenceRequest,
): Promise<CadenceResult> {
  video.muted = !request.sound;
  await video.play().catch(() => undefined);
  await delay(SETTLE_MS);
  video.takeCadence();
  await delay(request.seconds * 1000);
  return {
    asked: request,
    sound: video.stats?.sound ?? 'unknown',
    currentTime: Math.round(video.currentTime * 100) / 100,
    cadence: video.takeCadence(),
  };
}

async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}
