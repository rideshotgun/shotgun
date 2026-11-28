import { realDebridOpener } from '@rideshotgun/real-debrid';
import { DriveStateMonitor } from '@rideshotgun/tesla';
import type { DriveState } from '@rideshotgun/tesla';
import { DEFAULT_MEDIA_OPENERS, NativeEngine, openWith, WebCodecsEngine } from '@rideshotgun/video';
import type { CadenceReport, EngineFactory, PlaybackStats } from '@rideshotgun/video';
import { ShotgunVideoElement } from '@rideshotgun/video/define';
import { resumeRemoteSession } from './remote/resume-session.js';
import { DriveStateView } from './ui/drive-state-view.js';
import { requireElement } from './ui/elements.js';

const STATS_INTERVAL_MS = 500;
const SKIP_TO_SECONDS = 8;
/** How long playback is left to settle after sound is switched before it is measured. */
const SETTLE_MS = 2000;
const DEFAULT_MEASURE_SECONDS = 10;
const MAX_MEASURE_SECONDS = 120;

interface ShotgunReport {
  readonly engine: string | undefined;
  readonly skipped: readonly string[];
  readonly error: string | undefined;
  readonly currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly stats: PlaybackStats | undefined;
}

interface NativeReport {
  readonly currentTime: number;
  readonly paused: boolean;
  readonly frames: number;
  readonly dropped: number;
}

interface PlayerReport {
  readonly driveState: DriveState;
  readonly shotgun: ShotgunReport;
  readonly native: NativeReport;
}

/** The usual engines, with the WebCodecs one taught to open Real-Debrid streams. */
const OPEN_MEDIA = openWith([realDebridOpener, ...DEFAULT_MEDIA_OPENERS]);
const ENGINES: readonly EngineFactory[] = [
  (src) => new WebCodecsEngine(src, OPEN_MEDIA),
  (src) => new NativeEngine(src),
];

/** What the `cadence` command is asked to do. */
interface CadenceRequest {
  readonly seconds: number;
  readonly sound: boolean;
}

/** What the `cadence` event carries back. */
interface CadenceResult {
  readonly asked: CadenceRequest;
  readonly driveState: DriveState;
  readonly sound: string;
  readonly currentTime: number;
  readonly cadence: CadenceReport | undefined;
}

/** The demo page: both players side by side, with numbers a remote helper can read. */
class VideoDemo {
  private readonly shotgun = requireElement('shotgun', ShotgunVideoElement);
  private readonly native = requireElement('native', HTMLVideoElement);
  private readonly shotgunStats = requireElement('shotgun-stats', HTMLElement);
  private readonly nativeStats = requireElement('native-stats', HTMLElement);
  private readonly toggle = requireElement('toggle', HTMLButtonElement);
  private readonly driveStateView = new DriveStateView(requireElement('drive-state', HTMLElement));
  private readonly driveState = new DriveStateMonitor();

  public async start(): Promise<void> {
    this.shotgun.engines = ENGINES;
    const remote = resumeRemoteSession();
    remote?.handle('seek', (args) => {
      if (typeof args !== 'number' || !Number.isFinite(args)) {
        throw new Error('Expected a time in seconds');
      }
      this.shotgun.currentTime = args;
      return `seeking to ${String(args)} s`;
    });
    remote?.handle('player', () => this.report());
    remote?.handle('load', (args) => {
      if (typeof args !== 'string' || args === '') {
        throw new Error('Expected an address to play');
      }
      this.load(args);
      return 'loading';
    });
    // Measuring takes a while and connections drop, so the answer comes back as an event.
    remote?.handle('cadence', (args) => {
      const request = readCadenceRequest(args);
      void this.measureCadence(request).then((result) => {
        remote.emit('cadence', result);
      });
      return `measuring for ${String(request.seconds)} s, sound ${request.sound ? 'on' : 'off'}`;
    });
    // `?src=` plays any address in place of the built-in test clip.
    const custom = new URLSearchParams(location.search).get('src');
    if (custom !== null && custom !== '') {
      this.load(custom);
    }
    this.shotgun.addEventListener('error', () => {
      remote?.emit('player-error', this.report().shotgun);
    });

    this.driveState.onChange((state) => {
      this.driveStateView.show(state);
      remote?.emit('drive-state', state);
      remote?.emit('player', this.report());
    });
    this.toggle.addEventListener('click', () => {
      void this.togglePlayback();
    });
    requireElement('restart', HTMLElement).addEventListener('click', () => {
      this.seekBoth(0);
    });
    requireElement('skip', HTMLElement).addEventListener('click', () => {
      this.seekBoth(SKIP_TO_SECONDS);
    });
    const sound = requireElement('sound', HTMLButtonElement);
    sound.addEventListener('click', () => {
      // Only ours gets sound, so what is heard is the player under test.
      this.shotgun.muted = !this.shotgun.muted;
      sound.textContent = this.shotgun.muted ? 'Sound on' : 'Sound off';
    });
    window.setInterval(() => {
      this.render();
    }, STATS_INTERVAL_MS);
    await this.driveState.start();
  }

  public report(): PlayerReport {
    const quality = this.native.getVideoPlaybackQuality();
    return {
      driveState: this.driveState.state,
      shotgun: {
        engine: this.shotgun.engineKind,
        skipped: this.shotgun.skippedEngines.map(
          (entry) => `${entry.kind}: ${entry.error.message}`,
        ),
        error: this.shotgun.error?.message,
        currentTime: round(this.shotgun.currentTime),
        duration: round(this.shotgun.duration),
        paused: this.shotgun.paused,
        stats: this.shotgun.stats,
      },
      native: {
        currentTime: round(this.native.currentTime),
        paused: this.native.paused,
        frames: quality.totalVideoFrames,
        dropped: quality.droppedVideoFrames,
      },
    };
  }

  /** Plays for a while with sound on or off and says how evenly it ran. */
  private async measureCadence(request: CadenceRequest): Promise<CadenceResult> {
    this.shotgun.muted = !request.sound;
    await this.shotgun.play().catch(() => undefined);
    await delay(SETTLE_MS);
    this.shotgun.takeCadence();
    await delay(request.seconds * 1000);
    return {
      asked: request,
      driveState: this.driveState.state,
      sound: this.shotgun.stats?.sound ?? 'unknown',
      currentTime: round(this.shotgun.currentTime),
      cadence: this.shotgun.takeCadence(),
    };
  }

  private load(url: string): void {
    this.shotgun.src = url;
    this.native.src = url;
  }

  private async togglePlayback(): Promise<void> {
    if (this.shotgun.paused) {
      await Promise.all([this.shotgun.play(), this.native.play()]);
    } else {
      this.shotgun.pause();
      this.native.pause();
    }
  }

  private seekBoth(seconds: number): void {
    this.shotgun.currentTime = seconds;
    this.native.currentTime = seconds;
  }

  private render(): void {
    const { shotgun, native } = this.report();
    this.toggle.textContent = shotgun.paused ? 'Play' : 'Pause';
    if (shotgun.error !== undefined) {
      this.shotgunStats.textContent = `Error: ${shotgun.error}`;
    } else if (shotgun.stats) {
      const { stats } = shotgun;
      this.shotgunStats.textContent =
        `${shotgun.engine ?? '?'} · ${shotgun.currentTime.toFixed(1)} s · ` +
        `${stats.painted} drawn, ${stats.dropped} dropped, ${stats.stalls} stalls, sound ${stats.sound}`;
    }
    this.nativeStats.textContent =
      `${native.currentTime.toFixed(1)} s · ` +
      `${native.frames - native.dropped} drawn, ${native.dropped} dropped`;
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function readCadenceRequest(args: unknown): CadenceRequest {
  const given = typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {};
  const seconds = typeof given.seconds === 'number' ? given.seconds : DEFAULT_MEASURE_SECONDS;
  return {
    seconds: Math.min(Math.max(seconds, 1), MAX_MEASURE_SECONDS),
    sound: given.sound === true,
  };
}

new VideoDemo().start().catch((error: unknown) => {
  requireElement('shotgun-stats', HTMLElement).textContent =
    `Demo failed to start: ${String(error)}`;
});
