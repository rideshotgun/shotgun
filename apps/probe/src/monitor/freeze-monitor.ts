const STAGE_WIDTH = 320;
const STAGE_HEIGHT = 180;
const LOOPBACK_CODEC = 'avc1.42001e';
const KEYFRAME_INTERVAL = 30;
const SAMPLE_INTERVAL_MS = 1000;
const CLIP_DURATION_MS = 3000;

/**
 * What each rendering path did during the last second. Frame counts come from the browser's own
 * callbacks, so a path can report frames while the screen shows a frozen picture: compare by eye.
 */
export interface MonitorSample {
  readonly at: Date;
  /** `requestAnimationFrame` callbacks: is the page still being painted at all? */
  readonly animationFps: number;
  /** Frames the live `<video>` reported presenting. */
  readonly nativeVideoFps: number;
  /** Times the pixels copied out of the live `<video>` onto a canvas changed. */
  readonly videoCopyFps: number;
  /** Frames the file-backed `<video>` (a recorded clip on loop) reported presenting. */
  readonly clipFps: number;
  /** Frames that went through VideoEncoder → VideoDecoder → canvas. The path Shotgun relies on. */
  readonly webCodecsFps: number;
  /** Pause events on either `<video>` since the page loaded. The page never pauses them itself. */
  readonly browserPauses: number;
}

export type MonitorListener = (sample: MonitorSample) => void;

export interface MonitorStages {
  readonly source: HTMLCanvasElement;
  readonly nativeVideo: HTMLVideoElement;
  readonly videoCopy: HTMLCanvasElement;
  readonly clipVideo: HTMLVideoElement;
  readonly webCodecs: HTMLCanvasElement;
}

/**
 * Runs every rendering path side by side from one animated source and reports on them each second, so
 * you can watch which ones stop when the car shifts out of Park.
 */
export class FreezeMonitor {
  private readonly listeners = new Set<MonitorListener>();
  private readonly sourceContext: CanvasRenderingContext2D;
  private readonly copyContext: CanvasRenderingContext2D;
  private readonly outputContext: CanvasRenderingContext2D;
  private readonly loopback: WebCodecsLoopback | undefined;
  private animationFrames = 0;
  private nativeVideoFrames = 0;
  private videoCopyChanges = 0;
  private clipFrames = 0;
  private webCodecsFrames = 0;
  private browserPauses = 0;
  private lastCopiedPixel = -1;
  private tick = 0;
  private sampleTimer: number | undefined;

  constructor(private readonly stages: MonitorStages) {
    for (const canvas of [stages.source, stages.videoCopy, stages.webCodecs]) {
      canvas.width = STAGE_WIDTH;
      canvas.height = STAGE_HEIGHT;
    }
    this.sourceContext = requireContext(stages.source, { alpha: false, desynchronized: true });
    this.copyContext = requireContext(stages.videoCopy, { alpha: false, willReadFrequently: true });
    this.outputContext = requireContext(stages.webCodecs, { alpha: false, desynchronized: true });
    this.loopback = WebCodecsLoopback.create((frame) => {
      this.outputContext.drawImage(frame, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
      this.webCodecsFrames++;
      frame.close();
    });
  }

  public subscribe(listener: MonitorListener): void {
    this.listeners.add(listener);
  }

  public async start(): Promise<void> {
    const stream = this.stages.source.captureStream(30);
    const video = this.stages.nativeVideo;
    prepareVideo(video);
    video.srcObject = stream;
    this.watchVideo(video, () => {
      this.nativeVideoFrames++;
    });
    requestAnimationFrame(this.onAnimationFrame);
    this.sampleTimer = window.setInterval(() => {
      this.emitSample();
    }, SAMPLE_INTERVAL_MS);
    this.startClip(stream).catch((error: unknown) => {
      console.warn('Could not start the recorded clip', error);
    });
    await this.loopback?.configure();
    await video.play();
  }

  public stop(): void {
    window.clearInterval(this.sampleTimer);
    this.loopback?.close();
  }

  private readonly onAnimationFrame = (): void => {
    this.animationFrames++;
    this.tick++;
    drawSource(this.sourceContext, this.tick);
    this.copyVideoFrame();
    this.loopback?.push(this.stages.source, this.tick);
    requestAnimationFrame(this.onAnimationFrame);
  };

  /** Copies the live `<video>` onto a canvas and notes whether what came out is a new picture. */
  private copyVideoFrame(): void {
    if (this.stages.nativeVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return;
    }
    this.copyContext.drawImage(this.stages.nativeVideo, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    // The bottom-right corner is plain background, whose colour changes on every source frame.
    const [red = 0, green = 0, blue = 0] = this.copyContext.getImageData(
      STAGE_WIDTH - 2,
      STAGE_HEIGHT - 2,
      1,
      1,
    ).data;
    const pixel = (red << 16) | (green << 8) | blue;
    if (pixel !== this.lastCopiedPixel) {
      this.lastCopiedPixel = pixel;
      this.videoCopyChanges++;
    }
  }

  /** Records a few seconds of the source, then loops it in a file-backed `<video>`. */
  private async startClip(stream: MediaStream): Promise<void> {
    if (typeof MediaRecorder === 'undefined') {
      return;
    }
    const blob = await recordClip(stream, CLIP_DURATION_MS);
    const clip = this.stages.clipVideo;
    prepareVideo(clip);
    clip.loop = true;
    clip.src = URL.createObjectURL(blob);
    this.watchVideo(clip, () => {
      this.clipFrames++;
    });
    await clip.play();
  }

  private watchVideo(video: HTMLVideoElement, onFrame: () => void): void {
    video.addEventListener('pause', () => {
      this.browserPauses++;
    });
    const onVideoFrame = (): void => {
      onFrame();
      video.requestVideoFrameCallback(onVideoFrame);
    };
    video.requestVideoFrameCallback(onVideoFrame);
  }

  private emitSample(): void {
    const sample: MonitorSample = {
      at: new Date(),
      animationFps: this.animationFrames,
      nativeVideoFps: this.nativeVideoFrames,
      videoCopyFps: this.videoCopyChanges,
      clipFps: this.clipFrames,
      webCodecsFps: this.webCodecsFrames,
      browserPauses: this.browserPauses,
    };
    this.animationFrames = 0;
    this.nativeVideoFrames = 0;
    this.videoCopyChanges = 0;
    this.clipFrames = 0;
    this.webCodecsFrames = 0;
    for (const listener of this.listeners) {
      listener(sample);
    }
  }
}

/** Encodes the source canvas and immediately decodes it again, exercising the real WebCodecs path. */
class WebCodecsLoopback {
  private readonly encoder: VideoEncoder;
  private readonly decoder: VideoDecoder;
  private ready = false;

  private constructor(onFrame: (frame: VideoFrame) => void) {
    this.decoder = new VideoDecoder({
      output: onFrame,
      error: () => {
        this.ready = false;
      },
    });
    this.encoder = new VideoEncoder({
      output: (chunk) => {
        if (this.decoder.state === 'configured') {
          this.decoder.decode(chunk);
        }
      },
      error: () => {
        this.ready = false;
      },
    });
  }

  public static create(onFrame: (frame: VideoFrame) => void): WebCodecsLoopback | undefined {
    if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') {
      return undefined;
    }
    return new WebCodecsLoopback(onFrame);
  }

  public async configure(): Promise<void> {
    const encoderConfig: VideoEncoderConfig = {
      codec: LOOPBACK_CODEC,
      width: STAGE_WIDTH,
      height: STAGE_HEIGHT,
      bitrate: 500_000,
      framerate: 60,
      latencyMode: 'realtime',
      avc: { format: 'annexb' },
    };
    const decoderConfig: VideoDecoderConfig = {
      codec: LOOPBACK_CODEC,
      codedWidth: STAGE_WIDTH,
      codedHeight: STAGE_HEIGHT,
      optimizeForLatency: true,
    };
    const [encoderSupport, decoderSupport] = await Promise.all([
      VideoEncoder.isConfigSupported(encoderConfig),
      VideoDecoder.isConfigSupported(decoderConfig),
    ]);
    if (encoderSupport.supported !== true || decoderSupport.supported !== true) {
      return;
    }
    this.encoder.configure(encoderConfig);
    this.decoder.configure(decoderConfig);
    this.ready = true;
  }

  public push(source: HTMLCanvasElement, tick: number): void {
    // Skip frames rather than queue them when the encoder falls behind.
    if (!this.ready || this.encoder.encodeQueueSize > 2) {
      return;
    }
    const frame = new VideoFrame(source, { timestamp: tick * 16_667 });
    this.encoder.encode(frame, { keyFrame: tick % KEYFRAME_INTERVAL === 0 });
    frame.close();
  }

  public close(): void {
    this.ready = false;
    if (this.encoder.state !== 'closed') {
      this.encoder.close();
    }
    if (this.decoder.state !== 'closed') {
      this.decoder.close();
    }
  }
}

function prepareVideo(video: HTMLVideoElement): void {
  video.muted = true;
  video.playsInline = true;
}

async function recordClip(stream: MediaStream, durationMs: number): Promise<Blob> {
  const recorder = new MediaRecorder(stream);
  const parts: Blob[] = [];
  recorder.addEventListener('dataavailable', (event) => {
    parts.push(event.data);
  });
  const stopped = once(recorder, 'stop');
  recorder.start();
  await delay(durationMs);
  recorder.stop();
  await stopped;
  return new Blob(parts, { type: recorder.mimeType });
}

async function once(target: EventTarget, type: string): Promise<Event> {
  return await new Promise<Event>((resolve) => {
    target.addEventListener(type, resolve, { once: true });
  });
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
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

function drawSource(context: CanvasRenderingContext2D, tick: number): void {
  context.fillStyle = `hsl(${(tick * 2) % 360} 60% 30%)`;
  context.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
  const x = (tick * 4) % (STAGE_WIDTH + 40);
  context.fillStyle = '#fff';
  context.fillRect(x - 40, STAGE_HEIGHT / 2 - 20, 40, 40);
  context.font = 'bold 28px system-ui';
  context.fillText(String(tick), 12, 36);
}
