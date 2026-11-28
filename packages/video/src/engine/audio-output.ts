import type { MediaClock } from '../clock/media-clock.js';
import { toVideoError } from '../errors.js';
import type { AudioFormat, TrackReader } from '../source/media.js';
import { SampleBuffer } from './sample-buffer.js';
import type { BufferErrorListener } from './sample-buffer.js';

const MICROSECONDS = 1_000_000;
/** Fetch more once fewer than this many compressed blocks are waiting: a few seconds' worth. */
const FETCH_LOW_WATER = 150;
/** How much sound to keep decoded and queued on the audio hardware. */
const SCHEDULE_AHEAD_US = 1_500_000;
const MAX_DECODE_QUEUE = 16;
/** A block this close to where the last one ended is joined to it exactly, so there is no click. */
const JOIN_TOLERANCE_S = 0.02;
const UNLOCK_TIMEOUT_MS = 1500;

/**
 * Decodes the sound track and plays it through Web Audio, and in doing so keeps time for everything
 * else: the position of the audio hardware *is* the media clock, so the picture follows the sound and
 * the two cannot drift apart.
 *
 * Pausing suspends the audio context, which freezes its clock and everything queued on it; resuming
 * carries on from the same sample.
 */
export class AudioOutput implements MediaClock {
  private readonly context: AudioContext;
  private readonly gain: GainNode;
  private readonly decoder: AudioDecoder;
  private readonly config: AudioDecoderConfig;
  private readonly buffer: SampleBuffer;
  private readonly playing = new Set<AudioBufferSourceNode>();
  private started = false;
  private unlocked = false;
  private contextChange: Promise<void> = Promise.resolve();
  private lastPositionS = 0;
  private closed = false;
  /** Media time `anchorMediaUs` plays at context time `anchorContextS`. */
  private anchorMediaUs = 0;
  private anchorContextS = 0;
  /** Where the clock stood when it was last stopped. */
  private stoppedAtUs = 0;
  /** Where the block after the last queued one should start, in context time. */
  private nextStartS: number | undefined;
  /** How far sound has been handed to the decoder, and how far it is queued on the hardware. */
  private submittedUntilUs = 0;
  private queuedUntilUs = 0;
  private dropBeforeUs = 0;

  constructor(reader: TrackReader<AudioFormat>, onError: BufferErrorListener) {
    const { format } = reader;
    // Running the context at the track's own rate avoids resampling each small block on its own.
    this.context = new AudioContext({ sampleRate: format.sampleRate, latencyHint: 'playback' });
    this.gain = this.context.createGain();
    this.gain.connect(this.context.destination);
    this.config = AudioOutput.configFor(format);
    this.decoder = new AudioDecoder({
      output: (data) => {
        this.queue(data);
      },
      error: (error) => {
        onError(toVideoError(error, 'decode'));
      },
    });
    this.decoder.configure(this.config);
    this.buffer = new SampleBuffer(reader, FETCH_LOW_WATER, onError);
    this.syncContext();
  }

  /** Whether this browser can decode the track at all. */
  public static async supports(format: AudioFormat): Promise<boolean> {
    if (typeof AudioDecoder === 'undefined' || typeof AudioContext === 'undefined') {
      return false;
    }
    try {
      const support = await AudioDecoder.isConfigSupported(AudioOutput.configFor(format));
      return support.supported === true;
    } catch {
      return false;
    }
  }

  private static configFor(format: AudioFormat): AudioDecoderConfig {
    return {
      codec: format.codec,
      sampleRate: format.sampleRate,
      numberOfChannels: format.channels,
      ...(format.description ? { description: format.description } : {}),
    };
  }

  public get timeUs(): number {
    if (!this.started) {
      return this.stoppedAtUs;
    }
    const elapsedS = this.hardwarePositionS() - this.anchorContextS;
    return this.anchorMediaUs + elapsedS * MICROSECONDS;
  }

  public get running(): boolean {
    return this.started;
  }

  /** Sound is queued at least this far past `timeUs`, or the track has nothing more to give. */
  public hasQueued(timeUs: number, aheadUs: number): boolean {
    return this.queuedUntilUs - timeUs >= aheadUs || this.finished;
  }

  public set volume(value: number) {
    this.gain.gain.value = value;
  }

  /**
   * Browsers keep sound off until the person has interacted with the page. Call this from a tap or
   * click handler before the first play; it rejects when the browser still refuses.
   */
  public async unlock(): Promise<void> {
    if (this.unlocked) {
      return;
    }
    const waited = new Promise<void>((resolve) => {
      setTimeout(resolve, UNLOCK_TIMEOUT_MS);
    });
    await Promise.race([this.context.resume(), waited]);
    if (this.context.state !== 'running') {
      throw new DOMException(
        'Sound cannot start before the page has been tapped',
        'NotAllowedError',
      );
    }
    this.unlocked = true;
    this.syncContext();
  }

  public start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.syncContext();
  }

  public stop(): void {
    if (!this.started) {
      return;
    }
    this.stoppedAtUs = this.timeUs;
    this.started = false;
    this.syncContext();
  }

  /** Starts over at `timeUs`. The media must already have been moved there. */
  public seek(timeUs: number): void {
    for (const node of this.playing) {
      node.onended = null;
      node.stop();
    }
    this.playing.clear();
    this.buffer.reset();
    if (this.decoder.state === 'configured') {
      this.decoder.reset();
      this.decoder.configure(this.config);
    }
    this.anchorMediaUs = timeUs;
    this.anchorContextS = this.context.currentTime;
    this.stoppedAtUs = timeUs;
    this.nextStartS = undefined;
    this.submittedUntilUs = timeUs;
    this.queuedUntilUs = timeUs;
    this.dropBeforeUs = timeUs;
  }

  /** Call often: keeps sound flowing from the network through the decoder to the hardware. */
  public feed(): void {
    if (this.closed || this.decoder.state !== 'configured') {
      return;
    }
    this.buffer.refill();
    const limitUs = this.timeUs + SCHEDULE_AHEAD_US;
    while (
      this.buffer.length > 0 &&
      this.submittedUntilUs < limitUs &&
      this.decoder.decodeQueueSize < MAX_DECODE_QUEUE
    ) {
      const sample = this.buffer.shift();
      if (!sample) {
        break;
      }
      this.submittedUntilUs = sample.timestampUs + sample.durationUs;
      this.decoder.decode(
        new EncodedAudioChunk({
          type: 'key',
          timestamp: sample.timestampUs,
          duration: sample.durationUs,
          data: sample.data,
        }),
      );
    }
  }

  public destroy(): void {
    this.closed = true;
    this.playing.clear();
    this.buffer.reset();
    if (this.decoder.state !== 'closed') {
      this.decoder.close();
    }
    void this.context.close();
  }

  /**
   * Where the audio hardware is on the context's timeline at this instant.
   *
   * The context's own `currentTime` only moves in steps, one block of audio at a time, which is far
   * too coarse to place video frames by: they would bunch up and the picture would stutter. The
   * browser also reports which sample was leaving the speakers at a known moment, so the position
   * in between is that sample plus the time since. This also puts the picture in step with what is
   * actually heard, not with what has merely been handed to the hardware.
   */
  private hardwarePositionS(): number {
    let position = this.context.currentTime;
    if (this.context.state === 'running') {
      const { contextTime, performanceTime } = this.context.getOutputTimestamp();
      if (contextTime !== undefined && performanceTime !== undefined && performanceTime > 0) {
        const sinceReportS = (performance.now() - performanceTime) / 1000;
        position = Math.min(position, contextTime + sinceReportS);
      }
    }
    // Reports can wobble by a fraction of a millisecond; time must never run backwards.
    this.lastPositionS = Math.max(this.lastPositionS, position);
    return this.lastPositionS;
  }

  /**
   * Makes the audio context run exactly when the clock is meant to. Resume and suspend take a moment
   * each, so they are done one after another and each looks at what is wanted at that moment; a quick
   * stop-then-start can never end with the two the wrong way round.
   */
  private syncContext(): void {
    this.contextChange = this.contextChange.then(async () => {
      if (this.closed) {
        return;
      }
      try {
        await (this.started ? this.context.resume() : this.context.suspend());
      } catch {
        // The context was closed underneath us.
      }
    });
  }

  /** Everything the track has was decoded and queued. */
  private get finished(): boolean {
    return this.buffer.exhausted && this.decoder.decodeQueueSize === 0;
  }

  /** Puts one decoded block on the hardware queue at the moment its timestamp says. */
  private queue(data: AudioData): void {
    const durationS = data.numberOfFrames / data.sampleRate;
    const endUs = data.timestamp + durationS * MICROSECONDS;
    if (this.closed || endUs <= this.dropBeforeUs) {
      data.close();
      return;
    }
    const block = this.context.createBuffer(
      data.numberOfChannels,
      data.numberOfFrames,
      data.sampleRate,
    );
    for (let channel = 0; channel < data.numberOfChannels; channel++) {
      data.copyTo(block.getChannelData(channel), { planeIndex: channel, format: 'f32-planar' });
    }
    data.close();

    let startS = this.anchorContextS + (data.timestamp - this.anchorMediaUs) / MICROSECONDS;
    if (this.nextStartS !== undefined && Math.abs(startS - this.nextStartS) < JOIN_TOLERANCE_S) {
      startS = this.nextStartS;
    }
    this.nextStartS = startS + durationS;
    this.queuedUntilUs = Math.max(this.queuedUntilUs, endUs);

    const nowS = this.context.currentTime;
    if (startS + durationS <= nowS) {
      // Too late to be heard.
      return;
    }
    const node = this.context.createBufferSource();
    node.buffer = block;
    node.connect(this.gain);
    node.onended = (): void => {
      this.playing.delete(node);
    };
    // A block already under way starts part-way in, so it still ends on time.
    node.start(Math.max(startS, nowS), Math.max(0, nowS - startS));
    this.playing.add(node);
  }
}
