import { toVideoError, VideoError } from '../errors.js';
import { NativeEngine } from './native-engine.js';
import type { EngineFactory, EngineKind, PlaybackEngine } from './playback-engine.js';
import { WebCodecsEngine } from './webcodecs-engine.js';

function createWebCodecsEngine(src: string): PlaybackEngine {
  return new WebCodecsEngine(src);
}

function createNativeEngine(src: string): PlaybackEngine {
  return new NativeEngine(src);
}

/** WebCodecs first, because it is the one that keeps playing; the native element as the safety net. */
export const DEFAULT_ENGINES: readonly EngineFactory[] = [
  createWebCodecsEngine,
  createNativeEngine,
];

/** An engine that turned the file down, and why. */
export interface SkippedEngine {
  readonly kind: EngineKind;
  readonly error: VideoError;
}

export interface OpenedEngine {
  readonly engine: PlaybackEngine;
  readonly skipped: readonly SkippedEngine[];
}

/** Offers the file to each engine in turn and returns the first one that can play it. */
export async function openEngine(
  src: string,
  factories: readonly EngineFactory[] = DEFAULT_ENGINES,
): Promise<OpenedEngine> {
  const skipped: SkippedEngine[] = [];
  for (const create of factories) {
    const engine = create(src);
    try {
      await engine.load();
      return { engine, skipped };
    } catch (error: unknown) {
      engine.destroy();
      skipped.push({ kind: engine.kind, error: toVideoError(error, 'unsupported') });
    }
  }
  throw skipped.at(-1)?.error ?? new VideoError('unsupported', 'No playback engine available');
}
