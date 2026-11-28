import { HttpByteSource } from '../bytes/http-byte-source.js';
import type { MediaClock } from '../clock/media-clock.js';
import { WallClock } from '../clock/media-clock.js';
import { toVideoError, VideoError } from '../errors.js';
import type { VideoTrack } from '../mp4/movie.js';
import type { EncodedSample } from '../mp4/mp4-demuxer.js';
import { Mp4Demuxer } from '../mp4/mp4-demuxer.js';
import { EngineEvents } from './engine-events.js';
import { FrameQueue } from './frame-queue.js';
import type { EngineListener, PlaybackEngine, PlaybackStats } from './playback-engine.js';

const MICROSECONDS = 1_000_000;
/** Frames kept decoded or inside the decoder. Decoded frames pin scarce GPU memory, so not many. */
const MAX_DECODE_AHEAD = 12;
/** Fetch more once fewer than this many compressed frames are waiting. */
const FETCH_LOW_WATER = 45;
const FETCH_LIMITS = { maxSamples: 90, maxBytes: 8 * 1024 * 1024 };
/** Frames to have ready before the clock starts, so playback does not stutter straight away. */
const START_FRAMES = 3;
/** How far the picture may fall behind the clock before that counts as a stall. */
const STALL_AFTER_US = 150_000;
const TIME_UPDATE_MS = 250;
/** A gap this long between paints means the page was hidden: do not rush to catch up afterwards. */
const MAX_PAINT_GAP_MS = 500;

/**
 * Plays an MP4 without a `<video>` element: fetches the compressed frames itself, decodes them with
 * WebCodecs and draws each one onto a canvas when the clock says it is due.
 */
export class WebCodecsEngine implements PlaybackEngine {
  public readonly kind = 'webcodecs';
  public readonly view: HTMLCanvasElement = document.createElement('canvas');
  public loop = false;
  public muted = true;
  private readonly events = new EngineEvents();
  private readonly frames = new FrameQueue<VideoFrame>();
  private readonly clock: MediaClock = new WallClock();
  private readonly context: CanvasRenderingContext2D;
  private demuxer: Mp4Demuxer | undefined;
  private track: VideoTrack | undefined;
  private decoder: VideoDecoder | undefined;
  private config: VideoDecoderConfig | undefined;
  private failure: VideoError | undefined;
  /** Compressed frames fetched and waiting for the decoder. */
  private pending: EncodedSample[] = [];
  /** The next sample to fetch. */
  private fetchCursor = 0;
  private fetching = false;
  private flushRequested = false;
  /** Every frame of the file has come out of the decoder. */
  private drained = false;
  /** Bumped on every seek, so work started before it can tell it is stale. */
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
  private lastClockUs = 0;
  private lastTimeUpdateMs = 0;
  private decodedCount = 0;
  private paintedCount = 0;
  private stallCount = 0;

  constructor(private readonly src: string) {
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
    return this.track?.width ?? 0;
  }

  public get videoHeight(): number {
    return this.track?.height ?? 0;
  }

  public get error(): VideoError | undefined {
    return this.failure;
  }

  public get stats(): PlaybackStats {
    return {
      engine: 'webcodecs',
      codec: this.track?.codec ?? 'unknown',
      decoded: this.decodedCount,
      painted: this.paintedCount,
      dropped: this.frames.dropped,
      stalls: this.stallCount,
    };
  }

  public async load(): Promise<void> {
    if (typeof VideoDecoder === 'undefined') {
      throw new VideoError('unsupported', 'This browser has no WebCodecs video decoder');
    }
    this.demuxer = await Mp4Demuxer.open(new HttpByteSource(this.src));
    const track = this.demuxer.movie.video[0];
    if (!track) {
      throw new VideoError('unsupported', 'No video track in a codec this player knows');
    }
    const config: VideoDecoderConfig = {
      codec: track.codec,
      codedWidth: track.width,
      codedHeight: track.height,
      ...(track.description ? { description: track.description } : {}),
    };
    const support = await VideoDecoder.isConfigSupported(config);
    if (support.supported !== true) {
      throw new VideoError('unsupported', `This browser cannot decode ${track.codec}`);
    }
    this.track = track;
    this.config = config;
    this.view.width = track.width;
    this.view.height = track.height;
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
    if (!this.wantsToPlay) {
      this.wantsToPlay = true;
      this.events.emit('play');
    }
    await Promise.resolve();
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
    const { track, decoder, config } = this;
    if (!track || !decoder || !config || this.failure) {
      return;
    }
    const targetUs = Math.min(Math.max(seconds * MICROSECONDS, 0), this.durationUs);
    this.generation += 1;
    this.pending = [];
    this.frames.clear();
    this.fetching = false;
    this.flushRequested = false;
    this.drained = false;
    this.hasEnded = false;
    decoder.reset();
    decoder.configure(config);
    this.fetchCursor = track.samples.keyframeFor(targetUs);
    this.dropBeforeUs = targetUs;
    this.needsPaint = true;
    this.seeking = true;
    // The clock stays stopped until the picture at the new position is ready.
    this.clock.stop();
    this.clock.seek(targetUs);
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
    this.pending = [];
    this.events.clear();
    if (this.decoder && this.decoder.state !== 'closed') {
      this.decoder.close();
    }
  }

  private get durationUs(): number {
    return this.track?.samples.endUs ?? 0;
  }

  private readonly tick = (nowMs: number): void => {
    this.animationFrame = requestAnimationFrame(this.tick);
    if (this.failure) {
      return;
    }
    if (this.clock.running && nowMs - this.lastTickMs > MAX_PAINT_GAP_MS) {
      this.clock.seek(this.lastClockUs);
    }
    this.lastTickMs = nowMs;
    this.feedDecoder();
    const timeUs = this.clock.timeUs;
    this.lastClockUs = timeUs;
    this.paint(timeUs);
    this.runClock();
    this.finishIfDone(timeUs);
    if (this.clock.running && nowMs - this.lastTimeUpdateMs >= TIME_UPDATE_MS) {
      this.lastTimeUpdateMs = nowMs;
      this.events.emit('timeupdate');
    }
  };

  /** Keeps compressed frames flowing: network → `pending` → decoder, never more than needed. */
  private feedDecoder(): void {
    const { track, decoder } = this;
    if (!track || !decoder) {
      return;
    }
    const moreToFetch = this.fetchCursor < track.samples.count;
    if (moreToFetch && !this.fetching && this.pending.length < FETCH_LOW_WATER) {
      void this.fetchMore(track);
    }
    while (
      this.pending.length > 0 &&
      decoder.decodeQueueSize + this.frames.length < MAX_DECODE_AHEAD
    ) {
      const sample = this.pending.shift();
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
    if (!moreToFetch && !this.fetching && this.pending.length === 0 && !this.flushRequested) {
      this.flushRequested = true;
      void this.drain(decoder);
    }
  }

  private async fetchMore(track: VideoTrack): Promise<void> {
    const generation = this.generation;
    const from = this.fetchCursor;
    this.fetching = true;
    try {
      const samples = (await this.demuxer?.readSamples(track, from, FETCH_LIMITS)) ?? [];
      if (generation !== this.generation) {
        return;
      }
      this.pending.push(...samples);
      this.fetchCursor = from + samples.length;
      this.fetching = false;
    } catch (error: unknown) {
      if (generation === this.generation) {
        this.fail(toVideoError(error, 'network'));
      }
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

  /** Starts the clock when there is picture to show, and stops it when the picture runs out. */
  private runClock(): void {
    const ready = this.frames.length >= START_FRAMES || this.drained;
    if (this.wantsToPlay && !this.clock.running && !this.hasEnded && ready) {
      this.clock.start();
      this.events.emit('playing');
      return;
    }
    const starved = this.frames.length === 0 && !this.drained;
    if (this.clock.running && starved && this.clock.timeUs - this.paintedUntilUs > STALL_AFTER_US) {
      this.clock.stop();
      this.stallCount += 1;
      this.events.emit('waiting');
    }
  }

  private paint(timeUs: number): void {
    const frame = this.frames.take(timeUs) ?? (this.needsPaint ? this.frames.shift() : undefined);
    if (!frame) {
      return;
    }
    this.context.drawImage(frame, 0, 0, this.view.width, this.view.height);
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
    const shownEverything = this.drained && this.frames.length === 0 && this.pending.length === 0;
    if (!shownEverything || !this.clock.running || timeUs < this.durationUs) {
      return;
    }
    if (this.loop) {
      this.seek(0);
      return;
    }
    this.clock.stop();
    this.clock.seek(this.durationUs);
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
