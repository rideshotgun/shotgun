import type { VideoError } from '../errors.js';
import type { CadenceReport } from './cadence-meter.js';

/** The same names the native `<video>` element uses, so the two are interchangeable. */
export type EngineEventName =
  | 'canplay'
  | 'play'
  | 'playing'
  | 'pause'
  | 'waiting'
  | 'seeking'
  | 'seeked'
  | 'timeupdate'
  | 'ended'
  | 'error';

export type EngineListener = (event: EngineEventName) => void;

export type EngineKind = 'webcodecs' | 'native';

/** Counters for seeing how playback is doing, e.g. over a remote console. */
export interface PlaybackStats {
  readonly engine: EngineKind;
  readonly codec: string;
  /** Frames that came out of the decoder. */
  readonly decoded: number;
  /** Frames drawn to the screen. */
  readonly painted: number;
  /** Frames skipped because they were already late. */
  readonly dropped: number;
  /** Times playback had to stop and wait for data. */
  readonly stalls: number;
  /** Times playback started the source again by itself after the network let it down. */
  readonly recoveries: number;
  /** `playing`: sound is on and keeping time. `muted`: there is sound, switched off. `none`: no sound track this engine can play. */
  readonly sound: 'playing' | 'muted' | 'none';
}

/**
 * One way of playing a file. The element tries engines in order and uses the first that can play
 * what it was given, so each engine only has to know its own way of doing it.
 */
export interface PlaybackEngine {
  readonly kind: EngineKind;
  /** What to put on the page: a canvas, or a real `<video>`. */
  readonly view: HTMLElement;
  /** Seconds. */
  readonly duration: number;
  /** Seconds. */
  readonly currentTime: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly videoWidth: number;
  readonly videoHeight: number;
  readonly error: VideoError | undefined;
  readonly stats: PlaybackStats;
  loop: boolean;
  muted: boolean;
  /** Reads enough of the file to know it can be played. Rejects with a `VideoError` when it cannot. */
  load(): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  /** Calls `listener` for every event. Returns a function that removes it again. */
  subscribe(listener: EngineListener): () => void;
  /**
   * How evenly playback ran since this was last called, measured from the inside. `undefined` from
   * an engine that cannot see its own frames.
   */
  takeCadence(): CadenceReport | undefined;
  destroy(): void;
}

export type EngineFactory = (src: string) => PlaybackEngine;
