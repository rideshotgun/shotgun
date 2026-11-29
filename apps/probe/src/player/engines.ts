import { realDebridOpener } from '@rideshotgun/real-debrid';
import { DEFAULT_MEDIA_OPENERS, NativeEngine, openWith, WebCodecsEngine } from '@rideshotgun/video';
import type { EngineFactory, PlaybackEngine } from '@rideshotgun/video';

const OPEN_MEDIA = openWith([realDebridOpener, ...DEFAULT_MEDIA_OPENERS]);

function createWebCodecsEngine(src: string): PlaybackEngine {
  return new WebCodecsEngine(src, OPEN_MEDIA);
}

function createNativeEngine(src: string): PlaybackEngine {
  return new NativeEngine(src);
}

/** The usual engines, with the WebCodecs one taught to open Real-Debrid streams. */
export const PLAYER_ENGINES: readonly EngineFactory[] = [createWebCodecsEngine, createNativeEngine];
