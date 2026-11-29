import type { ShotgunVideoElement } from '@rideshotgun/video';
import { formatTime } from './format-time.js';

const SKIP_SECONDS = 30;
const RENDER_INTERVAL_MS = 500;
/** The seek bar counts in thousandths of the film, whatever its length. */
const BAR_STEPS = 1000;
const REDRAW_EVENTS = [
  'loadedmetadata',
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
] as const;

/** The parts of the page the controls are made of. */
export interface ControlElements {
  readonly toggle: HTMLButtonElement;
  readonly back: HTMLButtonElement;
  readonly forward: HTMLButtonElement;
  readonly bar: HTMLInputElement;
  readonly time: HTMLElement;
  readonly sound: HTMLButtonElement;
  readonly status: HTMLElement;
}

/**
 * Play, pause, skip, seek and sound for a `<shotgun-video>`, sized for a finger on a car screen. It
 * only talks to the element's public surface, the same one a native `<video>` has.
 */
export class PlayerControls {
  /** Set while a finger is on the seek bar, so playback does not pull the thumb away from it. */
  private dragging = false;
  /** Where a seek was sent, shown until the picture arrives there. */
  private seekingTo: number | undefined;

  constructor(
    private readonly video: ShotgunVideoElement,
    private readonly elements: ControlElements,
  ) {}

  public start(): void {
    const { toggle, back, forward, bar, sound } = this.elements;
    bar.min = '0';
    bar.max = String(BAR_STEPS);
    toggle.addEventListener('click', () => {
      void this.togglePlayback();
    });
    back.addEventListener('click', () => {
      this.seekTo(this.position - SKIP_SECONDS);
    });
    forward.addEventListener('click', () => {
      this.seekTo(this.position + SKIP_SECONDS);
    });
    bar.addEventListener('input', () => {
      this.dragging = true;
      this.render();
    });
    bar.addEventListener('change', () => {
      this.dragging = false;
      this.seekTo((Number(bar.value) / BAR_STEPS) * this.video.duration);
    });
    sound.addEventListener('click', () => {
      this.video.muted = !this.video.muted;
      this.render();
    });
    for (const name of REDRAW_EVENTS) {
      this.video.addEventListener(name, () => {
        if (name === 'seeked') {
          this.seekingTo = undefined;
        }
        this.render();
      });
    }
    window.setInterval(() => {
      this.render();
    }, RENDER_INTERVAL_MS);
    this.render();
  }

  /** Moves playback, kept inside the film. */
  public seekTo(seconds: number): void {
    const duration = this.video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }
    const target = Math.min(Math.max(seconds, 0), Math.max(0, duration - 1));
    this.seekingTo = target;
    this.video.currentTime = target;
    this.render();
  }

  /** Starts playback with sound, or without when the browser will not allow sound yet. */
  public async play(): Promise<void> {
    try {
      await this.video.play();
    } catch {
      this.video.muted = true;
      await this.video.play().catch(() => undefined);
    }
    this.render();
  }

  /** Where playback is, or where it has been told to go. */
  private get position(): number {
    return this.seekingTo ?? this.video.currentTime;
  }

  private async togglePlayback(): Promise<void> {
    if (this.video.paused) {
      await this.play();
    } else {
      this.video.pause();
    }
    this.render();
  }

  private render(): void {
    const { toggle, bar, time, sound, status } = this.elements;
    const duration = this.video.duration;
    const known = Number.isFinite(duration) && duration > 0;
    const shown = this.dragging ? (Number(bar.value) / BAR_STEPS) * duration : this.position;
    toggle.textContent = this.video.paused ? 'Play' : 'Pause';
    sound.textContent = this.video.muted ? 'Sound on' : 'Sound off';
    time.textContent = known ? `${formatTime(shown)} / ${formatTime(duration)}` : '–:–– / –:––';
    bar.disabled = !known;
    if (known && !this.dragging) {
      bar.value = String(Math.round((shown / duration) * BAR_STEPS));
    }
    status.textContent = this.statusLine();
  }

  private statusLine(): string {
    const { error, stats } = this.video;
    if (error) {
      return `Could not play: ${error.message}`;
    }
    if (this.video.src === '') {
      return 'Nothing to play yet.';
    }
    if (!stats) {
      return 'Loading…';
    }
    if (this.seekingTo !== undefined) {
      return `Jumping to ${formatTime(this.seekingTo)}…`;
    }
    const retried = stats.recoveries > 0 ? ` · restarted ${String(stats.recoveries)}×` : '';
    return `${String(this.video.videoWidth)}×${String(this.video.videoHeight)}${retried}`;
  }
}
