import { DriveStateMonitor } from '@rideshotgun/tesla';
import { ShotgunVideoElement } from '@rideshotgun/video/define';
import { measureCadence, readCadenceRequest } from './player/cadence.js';
import { PLAYER_ENGINES } from './player/engines.js';
import { PlayerControls } from './player/player-controls.js';
import { ResumeStore } from './player/resume-store.js';
import { resumeRemoteSession } from './remote/resume-session.js';
import { requireElement } from './ui/elements.js';

const SAVE_INTERVAL_MS = 5000;
/** Resuming this close to the start is not worth a jump: just play from the top. */
const RESUME_AFTER_SECONDS = 10;

/** The player page: one film, full width, with controls and a memory of where it was. */
class PlayPage {
  private readonly video = requireElement('shotgun', ShotgunVideoElement);
  private readonly resume = new ResumeStore();
  private readonly driveState = new DriveStateMonitor();
  private readonly controls = new PlayerControls(this.video, {
    toggle: requireElement('toggle', HTMLButtonElement),
    back: requireElement('back', HTMLButtonElement),
    forward: requireElement('forward', HTMLButtonElement),
    bar: requireElement('seek', HTMLInputElement),
    time: requireElement('time', HTMLElement),
    sound: requireElement('sound', HTMLButtonElement),
    status: requireElement('status', HTMLElement),
  });

  public async start(): Promise<void> {
    this.video.engines = PLAYER_ENGINES;
    this.controls.start();
    this.connectRemote();
    window.setInterval(() => {
      this.remember();
    }, SAVE_INTERVAL_MS);
    this.video.addEventListener('pause', () => {
      this.remember();
    });
    this.video.addEventListener('ended', () => {
      this.resume.clear();
    });

    const remembered = this.resume.load();
    // `?src=` plays an address given by hand; otherwise carry on with what was playing last.
    const asked = new URLSearchParams(location.search).get('src');
    if (asked !== null && asked !== '') {
      this.open(asked, remembered?.src === asked ? remembered.time : 0);
    } else if (remembered) {
      this.open(remembered.src, remembered.time);
    }
    await this.driveState.start();
  }

  /** Plays `src`, starting `fromSeconds` in. */
  public open(src: string, fromSeconds = 0): void {
    this.video.addEventListener(
      'loadedmetadata',
      () => {
        if (fromSeconds >= RESUME_AFTER_SECONDS) {
          this.controls.seekTo(fromSeconds);
        }
        void this.controls.play();
      },
      { once: true },
    );
    this.video.src = src;
  }

  private remember(): void {
    const { src, currentTime, error } = this.video;
    if (src !== '' && !error && currentTime > 0) {
      this.resume.save({ src, time: Math.floor(currentTime) });
    }
  }

  private connectRemote(): void {
    const remote = resumeRemoteSession();
    if (!remote) {
      return;
    }
    remote.handle('load', (args) => {
      if (typeof args !== 'string' || args === '') {
        throw new Error('Expected an address to play');
      }
      this.open(args);
      return 'loading';
    });
    remote.handle('seek', (args) => {
      if (typeof args !== 'number' || !Number.isFinite(args)) {
        throw new Error('Expected a time in seconds');
      }
      this.controls.seekTo(args);
      return `seeking to ${String(args)} s`;
    });
    remote.handle('player', () => ({
      driveState: this.driveState.state,
      shotgun: {
        engine: this.video.engineKind,
        error: this.video.error?.message,
        currentTime: Math.round(this.video.currentTime * 100) / 100,
        duration: Math.round(this.video.duration * 100) / 100,
        paused: this.video.paused,
        stats: this.video.stats,
      },
    }));
    // Measuring takes a while and connections drop, so the answer comes back as an event.
    remote.handle('cadence', (args) => {
      const request = readCadenceRequest(args);
      void measureCadence(this.video, request).then((result) => {
        remote.emit('cadence', { ...result, driveState: this.driveState.state });
      });
      return `measuring for ${String(request.seconds)} s, sound ${request.sound ? 'on' : 'off'}`;
    });
    this.video.addEventListener('error', () => {
      remote.emit('player-error', this.video.error?.message ?? 'unknown');
    });
    this.driveState.onChange((state) => {
      remote.emit('drive-state', state);
    });
  }
}

new PlayPage().start().catch((error: unknown) => {
  requireElement('status', HTMLElement).textContent = `Could not start: ${String(error)}`;
});
