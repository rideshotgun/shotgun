/**
 * `parked`: video elements play. `driving`: the car is blocking them. `unknown`: not measured yet, or
 * the page is hidden and nothing can be told.
 */
export type DriveState = 'parked' | 'driving' | 'unknown';

export type DriveStateListener = (state: DriveState) => void;

const SOURCE_SIZE = 16;
const SOURCE_FRAME_RATE = 15;
const SOURCE_REDRAW_MS = 100;
const SAMPLE_INTERVAL_MS = 250;
/** How long the copied picture must stay unchanged before it counts as blocked. */
const DEFAULT_SETTLE_MS = 1500;

/**
 * Decides the state from a stream of "did the copied picture change?" samples. Kept free of the DOM
 * so the timing rules can be tested on their own.
 */
export class DriveStateTracker {
  private state: DriveState = 'unknown';
  private lastChangeAt: number | undefined;
  private firstSampleAt: number | undefined;

  constructor(private readonly settleMs: number = DEFAULT_SETTLE_MS) {}

  public get current(): DriveState {
    return this.state;
  }

  /** Feeds one sample. Returns the new state when it changed, otherwise `undefined`. */
  public sample(pictureChanged: boolean, nowMs: number): DriveState | undefined {
    this.firstSampleAt ??= nowMs;
    if (pictureChanged) {
      this.lastChangeAt = nowMs;
      return this.moveTo('parked');
    }
    const quietSince = this.lastChangeAt ?? this.firstSampleAt;
    return nowMs - quietSince >= this.settleMs ? this.moveTo('driving') : undefined;
  }

  /** Forgets everything, e.g. when the page was hidden and samples stopped meaning anything. */
  public reset(): DriveState | undefined {
    this.lastChangeAt = undefined;
    this.firstSampleAt = undefined;
    return this.moveTo('unknown');
  }

  private moveTo(next: DriveState): DriveState | undefined {
    if (next === this.state) {
      return undefined;
    }
    this.state = next;
    return next;
  }
}

/**
 * Tells Park from Drive in a Tesla's browser.
 *
 * In Drive the car blanks every `<video>` element without pausing it or telling the page, so the only
 * observable sign is that a video copied onto a canvas stops changing. This plays a tiny generated
 * video off-screen and watches for exactly that.
 *
 * Measured on a Ryzen Model 3. In any other browser it reports `parked`, since nothing blocks video
 * there.
 */
export class DriveStateMonitor {
  private readonly listeners = new Set<DriveStateListener>();
  private readonly tracker: DriveStateTracker;
  private readonly source = document.createElement('canvas');
  private readonly video = document.createElement('video');
  private readonly copy = document.createElement('canvas');
  private readonly sourceContext: CanvasRenderingContext2D;
  private readonly copyContext: CanvasRenderingContext2D;
  private redrawTimer: number | undefined;
  private sampleTimer: number | undefined;
  private lastPixel = -1;
  private tick = 0;

  constructor(settleMs?: number) {
    this.tracker = new DriveStateTracker(settleMs);
    this.source.width = SOURCE_SIZE;
    this.source.height = SOURCE_SIZE;
    this.copy.width = 1;
    this.copy.height = 1;
    this.sourceContext = requireContext(this.source, {});
    this.copyContext = requireContext(this.copy, { willReadFrequently: true });
  }

  public get state(): DriveState {
    return this.tracker.current;
  }

  /** Calls the listener on every change. Returns a function that removes it again. */
  public onChange(listener: DriveStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async start(): Promise<void> {
    if (this.sampleTimer !== undefined) {
      return;
    }
    this.redraw();
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = this.source.captureStream(SOURCE_FRAME_RATE);
    this.redrawTimer = window.setInterval(this.redraw, SOURCE_REDRAW_MS);
    this.sampleTimer = window.setInterval(this.takeSample, SAMPLE_INTERVAL_MS);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    try {
      await this.video.play();
    } catch {
      // The browser refused to play it. Nothing can be measured, so the state stays `unknown`.
    }
  }

  public stop(): void {
    window.clearInterval(this.redrawTimer);
    window.clearInterval(this.sampleTimer);
    this.redrawTimer = undefined;
    this.sampleTimer = undefined;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.video.pause();
    this.video.srcObject = null;
    this.publish(this.tracker.reset());
  }

  /** Keeps the source picture changing, so a still copy can only mean the video was blocked. */
  private readonly redraw = (): void => {
    this.tick = (this.tick + 1) % 2;
    this.sourceContext.fillStyle = this.tick === 0 ? '#fff' : '#06c';
    this.sourceContext.fillRect(0, 0, SOURCE_SIZE, SOURCE_SIZE);
  };

  private readonly takeSample = (): void => {
    if (document.hidden || this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return;
    }
    this.copyContext.drawImage(this.video, 0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0] = this.copyContext.getImageData(0, 0, 1, 1).data;
    const pixel = (red << 16) | (green << 8) | blue;
    const changed = pixel !== this.lastPixel;
    this.lastPixel = pixel;
    this.publish(this.tracker.sample(changed, performance.now()));
  };

  /** A hidden page stops playing video on its own, which would look exactly like Drive. */
  private readonly onVisibilityChange = (): void => {
    this.lastPixel = -1;
    this.publish(this.tracker.reset());
  };

  private publish(state: DriveState | undefined): void {
    if (state === undefined) {
      return;
    }
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}

function requireContext(
  canvas: HTMLCanvasElement,
  settings: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', settings);
  if (!context) {
    throw new Error('No 2D canvas context');
  }
  return context;
}
