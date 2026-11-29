import type { MediaClock } from '../clock/media-clock.js';
import { WallClock } from '../clock/media-clock.js';
import { toVideoError, VideoError } from '../errors.js';
import type { Media } from '../source/media.js';
import type { OpenMedia } from '../source/media-opener.js';
import { openMedia } from '../source/open-media.js';
import { AudioOutput } from './audio-output.js';
import { CadenceMeter } from './cadence-meter.js';
import type { CadenceReport } from './cadence-meter.js';
import { EngineEvents } from './engine-events.js';
import { FrameQueue } from './frame-queue.js';
import { RecoveryBudget } from './recovery-budget.js';
import type { EngineListener, PlaybackEngine, PlaybackStats } from './playback-engine.js';
import { SampleBuffer } from './sample-buffer.js';

const MICROSECONDS = 1_000_000;
/** Frames kept decoded or inside the decoder. Decoded frames pin scarce GPU memory, so not many. */
const MAX_DECODE_AHEAD = 12;
/** Fetch more once fewer than this many compressed frames are waiting: three or four seconds' worth. */
const FETCH_LOW_WATER = 90;
/** Frames to have ready before the clock starts, so playback does not stutter straight away. */
const START_FRAMES = 3;
/** Sound to have queued before the clock starts. */
const START_SOUND_US = 300_000;
/** How far the picture may fall behind the clock before that counts as a stall. */
const STALL_AFTER_US = 150_000;
const TIME_UPDATE_MS = 250;
/** A gap this long between paints means the page was hidden: do not rush to catch up afterwards. */
const MAX_PAINT_GAP_MS = 500;
/** Wanting to play and getting nowhere for this long means the source has gone quiet: start it again. */
const NO_PROGRESS_MS = 30_000;
/** What a draw turn is assumed to last until a few have been timed: a 60 Hz screen. */
const USUAL_TURN_MS = 1000 / 60;
/** How much each new draw turn counts towards the running average of how long they last. */
const TURN_WEIGHT = 0.1;
/** A frame is never shown more than this early, however slowly the browser lets the page draw. */
const MAX_EARLY_US = 17_000;

/**
 * Plays media without a `<video>` element: fetches the compressed frames itself, decodes them with
 * WebCodecs and draws each one onto a canvas when the clock says it is due. With sound on, the audio
 * hardware is that clock; muted, an ordinary timer is.
 */
export class WebCodecsEngine implements PlaybackEngine {
  public readonly kind = 'webcodecs';
  public readonly view: HTMLCanvasElement = document.createElement('canvas');
  public loop = false;
  private readonly events = new EngineEvents();
  private readonly frames = new FrameQueue<VideoFrame>();
  private readonly timer = new WallClock();
  private readonly cadence = new CadenceMeter();
  private readonly recovery = new RecoveryBudget();
  private readonly context: CanvasRenderingContext2D;
  /** Whatever is keeping time right now: the sound, or the timer when muted or silent. */
  private clock: MediaClock = this.timer;
  private media: Media | undefined;
  private video: SampleBuffer | undefined;
  private sound: AudioOutput | undefined;
  private decoder: VideoDecoder | undefined;
  private config: VideoDecoderConfig | undefined;
  private failure: VideoError | undefined;
  private isMuted = true;
  private flushRequested = false;
  /** Every frame of the file has come out of the decoder. */
  private drained = false;
  /** Bumped on every seek, so a flush started before it can tell it is stale. */
  private generation = 0;
  private wantsToPlay = false;
  private hasEnded = false;
  private seeking = false;
  private announcedReady = false;
  /** Show the next frame even if the clock is stopped: after loading and after a seek. */
  private needsPaint = true;
  private dropBeforeUs = 0;
  private paintedUntilUs = 0;
  private animationFrame: number | undefined;
  private lastTickMs = 0;
  /** Running average of the time between draw turns. */
  private turnMs = USUAL_TURN_MS;
  private lastClockUs = 0;
  private lastTimeUpdateMs = 0;
  private decodedCount = 0;
  private paintedCount = 0;
  private stallCount = 0;
  private recoveryCount = 0;
  /** When playback last got somewhere: the clock ran, or a frame was drawn. */
  private lastProgressMs = 0;

  constructor(
    private readonly src: string,
    /** How to turn `src` into media. Pass your own to teach the engine new kinds of address. */
    private readonly open: OpenMedia = openMedia,
  ) {
    // `desynchronized` lets the browser put the canvas on screen without waiting for the page.
    const context = this.view.getContext('2d', { alpha: false, desynchronized: true });
    if (!context) {
      throw new VideoError('unsupported', 'No 2D canvas context');
    }
    this.context = context;
  }

  public get duration(): number {
    return this.durationUs / MICROSECONDS;
  }

  public get currentTime(): number {
    return Math.min(this.clock.timeUs, this.durationUs) / MICROSECONDS;
  }

  public get paused(): boolean {
    return !this.wantsToPlay;
  }

  public get ended(): boolean {
    return this.hasEnded;
  }

  public get videoWidth(): number {
    return this.media?.video.format.width ?? 0;
  }

  public get videoHeight(): number {
    return this.media?.video.format.height ?? 0;
  }

  public get error(): VideoError | undefined {
    return this.failure;
  }

  public get muted(): boolean {
    return this.isMuted;
  }

  public set muted(value: boolean) {
    if (value === this.isMuted) {
      return;
    }
    this.isMuted = value;
    this.keepTimeWith(value || !this.sound ? this.timer : this.sound);
    if (this.clock === this.sound && this.wantsToPlay) {
      void this.startSoundOrStayMuted(this.sound);
    }
  }

  public get stats(): PlaybackStats {
    return {
      engine: 'webcodecs',
      codec: this.media?.video.format.codec ?? 'unknown',
      decoded: this.decodedCount,
      painted: this.paintedCount,
      dropped: this.frames.dropped,
      stalls: this.stallCount,
      recoveries: this.recoveryCount,
      sound: this.sound ? (this.clock === this.sound ? 'playing' : 'muted') : 'none',
    };
  }

  public takeCadence(): CadenceReport {
    return this.cadence.take(performance.now(), {
      dropped: this.frames.dropped,
      stalls: this.stallCount,
    });
  }

  public async load(): Promise<void> {
    if (typeof VideoDecoder === 'undefined') {
      throw new VideoError('unsupported', 'This browser has no WebCodecs video decoder');
    }
    const media = await this.open(this.src);
    const { format } = media.video;
    const config: VideoDecoderConfig = {
      codec: format.codec,
      codedWidth: format.width,
      codedHeight: format.height,
      ...(format.description ? { description: format.description } : {}),
    };
    const support = await VideoDecoder.isConfigSupported(config);
    if (support.supported !== true) {
      throw new VideoError('unsupported', `This browser cannot decode ${format.codec}`);
    }
    const report = (error: VideoError): void => {
      this.recoverOrFail(error);
    };
    this.media = media;
    this.config = config;
    this.video = new SampleBuffer(media.video, FETCH_LOW_WATER, report);
    // A sound track this browser cannot decode is left out: the picture still plays, silently.
    if (media.audio && (await AudioOutput.supports(media.audio.format))) {
      this.sound = new AudioOutput(media.audio, report);
    }
    this.clock = this.isMuted || !this.sound ? this.timer : this.sound;
    this.view.width = format.width;
    this.view.height = format.height;
    this.decoder = new VideoDecoder({
      output: (frame) => {
        this.onFrame(frame);
      },
      error: (error) => {
        this.fail(toVideoError(error, 'decode'));
      },
    });
    this.decoder.configure(config);
    this.animationFrame = requestAnimationFrame(this.tick);
  }

  public async play(): Promise<void> {
    if (this.hasEnded) {
      this.seek(0);
    }
    if (this.clock === this.sound) {
      await this.sound.unlock();
    }
    if (!this.wantsToPlay) {
      this.wantsToPlay = true;
      this.lastProgressMs = performance.now();
      this.events.emit('play');
    }
  }

  public pause(): void {
    if (!this.wantsToPlay) {
      return;
    }
    this.wantsToPlay = false;
    this.clock.stop();
    this.events.emit('pause');
  }

  public seek(seconds: number): void {
    const { media, video, decoder, config } = this;
    if (!media || !video || !decoder || !config || this.failure) {
      return;
    }
    const targetUs = Math.min(Math.max(seconds * MICROSECONDS, 0), this.durationUs);
    this.generation += 1;
    this.frames.clear();
    this.flushRequested = false;
    this.drained = false;
    this.hasEnded = false;
    decoder.reset();
    decoder.configure(config);
    media.seek(targetUs);
    video.reset();
    this.dropBeforeUs = targetUs;
    this.needsPaint = true;
    this.seeking = true;
    this.lastProgressMs = performance.now();
    // The clock stays stopped until the picture at the new position is ready.
    this.clock.stop();
    this.timer.seek(targetUs);
    this.sound?.seek(targetUs);
    this.events.emit('seeking');
  }

  public subscribe(listener: EngineListener): () => void {
    return this.events.subscribe(listener);
  }

  public destroy(): void {
    if (this.animationFrame !== undefined) {
      cancelAnimationFrame(this.animationFrame);
    }
    this.generation += 1;
    this.clock.stop();
    this.frames.clear();
    this.video?.reset();
    this.sound?.destroy();
    this.events.clear();
    if (this.decoder && this.decoder.state !== 'closed') {
      this.decoder.close();
    }
  }

  private get durationUs(): number {
    return this.media?.durationUs ?? 0;
  }

  /** Sound switched on while playing: if the browser will not allow it yet, carry on without. */
  private async startSoundOrStayMuted(sound: AudioOutput): Promise<void> {
    try {
      await sound.unlock();
    } catch {
      this.muted = true;
    }
  }

  /** Hands timekeeping to another clock at the current position, running or not as before. */
  private keepTimeWith(next: MediaClock): void {
    if (next === this.clock) {
      return;
    }
    const wasRunning = this.clock.running;
    const timeUs = this.clock.timeUs;
    this.clock.stop();
    this.clock = next;
    if (next === this.timer) {
      this.timer.seek(timeUs);
      if (wasRunning) {
        this.timer.start();
      }
    } else if (timeUs > 0) {
      // The sound track has not been read up to here, so everything is positioned afresh. Playback
      // picks up by itself once picture and sound are ready again.
      this.seek(timeUs / MICROSECONDS);
    }
  }

  private readonly tick = (nowMs: number): void => {
    this.animationFrame = requestAnimationFrame(this.tick);
    if (this.failure) {
      return;
    }
    if (this.timer.running && nowMs - this.lastTickMs > MAX_PAINT_GAP_MS) {
      // The page was hidden and nothing was drawn for a while. A timer would have raced ahead, so
      // it picks up from the last picture shown. Sound keeps its own time and simply carried on;
      // the picture catches up with it by dropping what is late.
      this.timer.seek(this.lastClockUs);
    }
    const sinceLastMs = nowMs - this.lastTickMs;
    if (sinceLastMs > 0 && sinceLastMs < MAX_PAINT_GAP_MS) {
      this.turnMs += (sinceLastMs - this.turnMs) * TURN_WEIGHT;
    }
    this.watchProgress(sinceLastMs);
    this.lastTickMs = nowMs;
    this.feedDecoder();
    if (this.clock === this.sound) {
      this.sound.feed();
    }
    const timeUs = this.clock.timeUs;
    this.lastClockUs = timeUs;
    this.cadence.turn(performance.now(), timeUs, this.clock.running);
    this.paint(timeUs);
    this.runClock();
    this.finishIfDone(timeUs);
    if (this.clock.running && nowMs - this.lastTimeUpdateMs >= TIME_UPDATE_MS) {
      this.lastTimeUpdateMs = nowMs;
      this.events.emit('timeupdate');
    }
  };

  /**
   * Notices when playback is wanted but nothing has moved for a long time. A stream that is made on
   * demand can simply stop sending without ever answering with an error.
   */
  private watchProgress(sinceLastTurnMs: number): void {
    const nowMs = performance.now();
    const waiting = this.wantsToPlay && !this.hasEnded && !this.clock.running;
    // A long gap between turns means the page was hidden, which says nothing about the source.
    if (!waiting || sinceLastTurnMs >= MAX_PAINT_GAP_MS) {
      this.lastProgressMs = nowMs;
      return;
    }
    if (nowMs - this.lastProgressMs > NO_PROGRESS_MS) {
      this.recoverOrFail(new VideoError('network', 'The stream stopped sending'));
    }
  }

  /**
   * The network let playback down: a piece was refused, or nothing came at all. Seeking to where
   * playback already is makes every part ask again from there, and a source that can only start
   * over starts over from there. Only when that keeps happening is the error reported.
   */
  private recoverOrFail(error: VideoError): void {
    if (error.code !== 'network' || !this.recovery.spend(performance.now())) {
      this.fail(error);
      return;
    }
    this.recoveryCount += 1;
    this.seek(this.clock.timeUs / MICROSECONDS);
  }

  /** Keeps compressed frames flowing: network → buffer → decoder, never more than needed. */
  private feedDecoder(): void {
    const { video, decoder } = this;
    if (!video || !decoder) {
      return;
    }
    video.refill();
    while (video.length > 0 && decoder.decodeQueueSize + this.frames.length < MAX_DECODE_AHEAD) {
      const sample = video.shift();
      if (!sample) {
        break;
      }
      decoder.decode(
        new EncodedVideoChunk({
          type: sample.keyframe ? 'key' : 'delta',
          timestamp: sample.timestampUs,
          duration: sample.durationUs,
          data: sample.data,
        }),
      );
    }
    if (video.exhausted && !this.flushRequested) {
      this.flushRequested = true;
      void this.drain(decoder);
    }
  }

  /** Asks the decoder for the frames it is still holding back at the end of the file. */
  private async drain(decoder: VideoDecoder): Promise<void> {
    const generation = this.generation;
    try {
      await decoder.flush();
      if (generation === this.generation) {
        this.drained = true;
      }
    } catch {
      // A seek reset the decoder mid-flush. The seek starts everything again.
    }
  }

  private onFrame(frame: VideoFrame): void {
    this.decodedCount += 1;
    // After a seek, decoding starts at the keyframe before the target: skip the run-up.
    if (frame.timestamp + (frame.duration ?? 0) <= this.dropBeforeUs) {
      frame.close();
      return;
    }
    this.frames.push(frame);
  }

  /** Starts the clock when there is something to show and hear, and stops it when either runs out. */
  private runClock(): void {
    const timeUs = this.clock.timeUs;
    const sound = this.clock === this.sound ? this.sound : undefined;
    if (this.wantsToPlay && !this.clock.running && !this.hasEnded) {
      const pictureReady = this.frames.length >= START_FRAMES || this.drained;
      const soundReady = sound?.hasQueued(timeUs, START_SOUND_US) ?? true;
      if (pictureReady && soundReady) {
        this.clock.start();
        this.events.emit('playing');
      }
      return;
    }
    if (!this.clock.running) {
      return;
    }
    const pictureStarved =
      this.frames.length === 0 && !this.drained && timeUs - this.paintedUntilUs > STALL_AFTER_US;
    const soundStarved = sound !== undefined && !sound.hasQueued(timeUs, 0);
    if (pictureStarved || soundStarved) {
      this.clock.stop();
      this.stallCount += 1;
      this.events.emit('waiting');
    }
  }

  /**
   * Draws the frame that belongs on screen now. A frame due within half a draw turn is shown this
   * turn: its moment is nearer to this turn than to the next. Without that, a film whose frames come
   * at the same pace as the draw turns sits right on the edge, and the slightest wobble shows nothing
   * one turn and skips a frame the next.
   */
  private paint(timeUs: number): void {
    const earlyUs = this.clock.running ? Math.min((this.turnMs / 2) * 1000, MAX_EARLY_US) : 0;
    const frame =
      this.frames.take(timeUs + earlyUs) ?? (this.needsPaint ? this.frames.shift() : undefined);
    if (!frame) {
      return;
    }
    this.context.drawImage(frame, 0, 0, this.view.width, this.view.height);
    this.cadence.painted(performance.now());
    this.lastProgressMs = performance.now();
    this.paintedUntilUs = frame.timestamp + (frame.duration ?? 0);
    this.paintedCount += 1;
    frame.close();
    this.needsPaint = false;
    if (this.seeking) {
      this.seeking = false;
      this.events.emit('seeked');
    }
    if (!this.announcedReady) {
      this.announcedReady = true;
      this.events.emit('canplay');
    }
  }

  private finishIfDone(timeUs: number): void {
    const shownEverything = this.drained && this.frames.length === 0;
    if (!shownEverything || !this.clock.running || timeUs < this.durationUs) {
      return;
    }
    if (this.loop) {
      this.seek(0);
      return;
    }
    this.clock.stop();
    this.timer.seek(this.durationUs);
    this.hasEnded = true;
    this.wantsToPlay = false;
    this.events.emit('ended');
  }

  private fail(error: VideoError): void {
    if (this.failure) {
      return;
    }
    this.failure = error;
    this.clock.stop();
    this.events.emit('error');
  }
}
