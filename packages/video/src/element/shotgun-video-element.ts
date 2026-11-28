import { toVideoError } from '../errors.js';
import type { VideoError } from '../errors.js';
import type { CadenceReport } from '../engine/cadence-meter.js';
import { DEFAULT_ENGINES, openEngine } from '../engine/open-engine.js';
import type { SkippedEngine } from '../engine/open-engine.js';
import type {
  EngineFactory,
  EngineKind,
  PlaybackEngine,
  PlaybackStats,
} from '../engine/playback-engine.js';

const STYLES = `
  :host { display: inline-block; background: #000; overflow: hidden; }
  :host([hidden]) { display: none; }
  canvas, video { display: block; width: 100%; height: 100%; object-fit: contain; }
`;

/**
 * `<shotgun-video>`: used like `<video>`, but it decodes with WebCodecs and draws to a canvas, and only
 * falls back to a real `<video>` for files it cannot handle that way.
 *
 * Attributes: `src`, `autoplay`, `loop`, `muted`. Properties, methods and events follow
 * `HTMLVideoElement` for the parts that exist: `play()`, `pause()`, `currentTime`, `duration`,
 * `paused`, `ended`, `videoWidth`, `videoHeight`, and events such as `loadedmetadata`, `playing`,
 * `timeupdate` and `ended`.
 */
export class ShotgunVideoElement extends HTMLElement {
  public static readonly observedAttributes = ['src', 'loop', 'muted'];

  /** The engines to try, in order. Replace before setting `src` to change the order or add your own. */
  public engines: readonly EngineFactory[] = DEFAULT_ENGINES;

  private readonly sizing = document.createElement('style');
  private engine: PlaybackEngine | undefined;
  private unsubscribe: (() => void) | undefined;
  private failure: VideoError | undefined;
  private skipped: readonly SkippedEngine[] = [];
  private loadedSrc: string | undefined;
  private loadCount = 0;
  private playRequested = false;

  constructor() {
    super();
    const styles = document.createElement('style');
    styles.textContent = STYLES;
    this.attachShadow({ mode: 'open' }).append(styles, this.sizing);
  }

  public get src(): string {
    return this.getAttribute('src') ?? '';
  }

  public set src(value: string) {
    this.setAttribute('src', value);
  }

  public get loop(): boolean {
    return this.hasAttribute('loop');
  }

  public set loop(value: boolean) {
    this.toggleAttribute('loop', value);
  }

  public get muted(): boolean {
    return this.hasAttribute('muted');
  }

  public set muted(value: boolean) {
    this.toggleAttribute('muted', value);
  }

  public get autoplay(): boolean {
    return this.hasAttribute('autoplay');
  }

  public set autoplay(value: boolean) {
    this.toggleAttribute('autoplay', value);
  }

  /** Seconds, or `NaN` until the file has loaded. */
  public get duration(): number {
    return this.engine?.duration ?? Number.NaN;
  }

  public get currentTime(): number {
    return this.engine?.currentTime ?? 0;
  }

  public set currentTime(seconds: number) {
    this.engine?.seek(seconds);
  }

  public get paused(): boolean {
    return this.engine?.paused ?? !this.playRequested;
  }

  public get ended(): boolean {
    return this.engine?.ended ?? false;
  }

  public get videoWidth(): number {
    return this.engine?.videoWidth ?? 0;
  }

  public get videoHeight(): number {
    return this.engine?.videoHeight ?? 0;
  }

  public get error(): VideoError | undefined {
    return this.engine?.error ?? this.failure;
  }

  /** Which engine is playing: `webcodecs`, `native`, or `undefined` before the file has loaded. */
  public get engineKind(): EngineKind | undefined {
    return this.engine?.kind;
  }

  /** Engines that turned this file down before the current one took it, and why. */
  public get skippedEngines(): readonly SkippedEngine[] {
    return this.skipped;
  }

  public get stats(): PlaybackStats | undefined {
    return this.engine?.stats;
  }

  /** How evenly playback ran since this was last called. See `CadenceReport`. */
  public takeCadence(): CadenceReport | undefined {
    return this.engine?.takeCadence();
  }

  public async play(): Promise<void> {
    this.playRequested = true;
    await this.engine?.play();
  }

  public pause(): void {
    this.playRequested = false;
    this.engine?.pause();
  }

  public connectedCallback(): void {
    void this.load();
  }

  public disconnectedCallback(): void {
    this.unload();
  }

  public attributeChangedCallback(name: string): void {
    if (name === 'src') {
      void this.load();
    } else if (this.engine) {
      this.engine.loop = this.loop;
      this.engine.muted = this.muted;
    }
  }

  private async load(): Promise<void> {
    const src = this.src;
    if (!this.isConnected || src === this.loadedSrc) {
      return;
    }
    this.unload();
    this.loadedSrc = src;
    if (src === '') {
      return;
    }
    const loadNumber = this.loadCount;
    try {
      const opened = await openEngine(new URL(src, document.baseURI).href, this.engines);
      if (loadNumber !== this.loadCount) {
        opened.engine.destroy();
        return;
      }
      this.adopt(opened.engine, opened.skipped);
    } catch (error: unknown) {
      if (loadNumber === this.loadCount) {
        this.failure = toVideoError(error, 'unsupported');
        this.dispatchEvent(new Event('error'));
      }
      return;
    }
    if (this.autoplay || this.playRequested) {
      try {
        await this.play();
      } catch {
        // The browser refused to start with sound before a tap. It stays paused, as `<video>` would.
      }
    }
  }

  private adopt(engine: PlaybackEngine, skipped: readonly SkippedEngine[]): void {
    this.engine = engine;
    this.skipped = skipped;
    engine.loop = this.loop;
    engine.muted = this.muted;
    this.unsubscribe = engine.subscribe((event) => {
      this.dispatchEvent(new Event(event));
    });
    // The page's own CSS for the element wins over this, so a fixed size still works.
    this.sizing.textContent = `:host { aspect-ratio: ${engine.videoWidth} / ${engine.videoHeight}; }`;
    this.shadowRoot?.append(engine.view);
    this.dispatchEvent(new Event('loadedmetadata'));
  }

  private unload(): void {
    this.loadCount += 1;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.engine?.view.remove();
    this.engine?.destroy();
    this.engine = undefined;
    this.failure = undefined;
    this.skipped = [];
    this.loadedSrc = undefined;
  }
}

/** Registers the element. Safe to call more than once. */
export function defineShotgunVideo(tagName = 'shotgun-video'): void {
  if (!customElements.get(tagName)) {
    customElements.define(tagName, ShotgunVideoElement);
  }
}
