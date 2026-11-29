import { VideoError } from '../errors.js';
import { EngineEvents } from './engine-events.js';
import type {
  EngineEventName,
  EngineListener,
  PlaybackEngine,
  PlaybackStats,
} from './playback-engine.js';

const FORWARDED: readonly EngineEventName[] = [
  'canplay',
  'play',
  'playing',
  'pause',
  'waiting',
  'seeking',
  'seeked',
  'timeupdate',
  'ended',
  'error',
];

/** Plays through the browser's own `<video>`. The fallback for anything WebCodecs cannot take. */
export class NativeEngine implements PlaybackEngine {
  public readonly kind = 'native';
  public readonly view: HTMLVideoElement = document.createElement('video');
  private readonly events = new EngineEvents();
  private readonly abort = new AbortController();

  constructor(private readonly src: string) {
    this.view.playsInline = true;
    this.view.preload = 'auto';
    for (const name of FORWARDED) {
      this.view.addEventListener(
        name,
        () => {
          this.events.emit(name);
        },
        { signal: this.abort.signal },
      );
    }
  }

  public get duration(): number {
    return this.view.duration;
  }

  public get currentTime(): number {
    return this.view.currentTime;
  }

  public get paused(): boolean {
    return this.view.paused;
  }

  public get ended(): boolean {
    return this.view.ended;
  }

  public get videoWidth(): number {
    return this.view.videoWidth;
  }

  public get videoHeight(): number {
    return this.view.videoHeight;
  }

  public get loop(): boolean {
    return this.view.loop;
  }

  public set loop(value: boolean) {
    this.view.loop = value;
  }

  public get muted(): boolean {
    return this.view.muted;
  }

  public set muted(value: boolean) {
    this.view.muted = value;
  }

  public get error(): VideoError | undefined {
    const error = this.view.error;
    return error
      ? new VideoError('decode', error.message || `Media error ${error.code}`)
      : undefined;
  }

  public takeCadence(): undefined {
    // The browser draws these frames itself and does not say when.
    return undefined;
  }

  public get stats(): PlaybackStats {
    const quality = this.view.getVideoPlaybackQuality();
    return {
      engine: 'native',
      codec: 'unknown',
      decoded: quality.totalVideoFrames,
      painted: quality.totalVideoFrames - quality.droppedVideoFrames,
      dropped: quality.droppedVideoFrames,
      stalls: 0,
      recoveries: 0,
      sound: this.view.muted ? 'muted' : 'playing',
    };
  }

  public async load(): Promise<void> {
    const loaded = new Promise<void>((resolve, reject) => {
      const options = { once: true, signal: this.abort.signal };
      this.view.addEventListener(
        'loadedmetadata',
        () => {
          resolve();
        },
        options,
      );
      this.view.addEventListener(
        'error',
        () => {
          reject(new VideoError('unsupported', 'The browser could not play this file'));
        },
        options,
      );
    });
    this.view.src = this.src;
    await loaded;
  }

  public async play(): Promise<void> {
    await this.view.play();
  }

  public pause(): void {
    this.view.pause();
  }

  public seek(seconds: number): void {
    this.view.currentTime = seconds;
  }

  public subscribe(listener: EngineListener): () => void {
    return this.events.subscribe(listener);
  }

  public destroy(): void {
    this.abort.abort();
    this.events.clear();
    this.view.removeAttribute('src');
    this.view.load();
  }
}
