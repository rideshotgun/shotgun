const STAGE_WIDTH = 320;
const STAGE_HEIGHT = 180;
const LOOPBACK_CODEC = 'avc1.42001e';
const KEYFRAME_INTERVAL = 30;
const SAMPLE_INTERVAL_MS = 1000;

/** Frames per second each rendering path produced during the last sample window. */
export interface MonitorSample {
  readonly at: Date;
  /** `requestAnimationFrame` callbacks: is the page still being painted at all? */
  readonly animationFps: number;
  /** Frames a native `<video>` element presented. This is what Drive mode freezes. */
  readonly nativeVideoFps: number;
  /** Frames that went through VideoEncoder → VideoDecoder → canvas. The path Shotgun relies on. */
  readonly webCodecsFps: number;
}

export type MonitorListener = (sample: MonitorSample) => void;

export interface MonitorStages {
  readonly source: HTMLCanvasElement;
  readonly nativeVideo: HTMLVideoElement;
  readonly webCodecs: HTMLCanvasElement;
}

/**
 * Runs three rendering paths side by side from one animated source and reports their frame rates every
 * second, so you can watch which ones stop when the car shifts out of Park.
 */
export class FreezeMonitor {
  private readonly listeners = new Set<MonitorListener>();
  private readonly sourceContext: CanvasRenderingContext2D;
  private readonly outputContext: CanvasRenderingContext2D;
  private readonly loopback: WebCodecsLoopback | undefined;
  private animationFrames = 0;
  private nativeVideoFrames = 0;
  private webCodecsFrames = 0;
  private tick = 0;
  private sampleTimer: number | undefined;

  constructor(private readonly stages: MonitorStages) {
    stages.source.width = STAGE_WIDTH;
    stages.source.height = STAGE_HEIGHT;
    stages.webCodecs.width = STAGE_WIDTH;
    stages.webCodecs.height = STAGE_HEIGHT;
    this.sourceContext = requireContext(stages.source);
    this.outputContext = requireContext(stages.webCodecs);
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
    const video = this.stages.nativeVideo;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = this.stages.source.captureStream(30);
    this.watchNativeFrames(video);
    requestAnimationFrame(this.onAnimationFrame);
    this.sampleTimer = window.setInterval(() => {
      this.emitSample();
    }, SAMPLE_INTERVAL_MS);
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
    this.loopback?.push(this.stages.source, this.tick);
    requestAnimationFrame(this.onAnimationFrame);
  };

  private watchNativeFrames(video: HTMLVideoElement): void {
    const onFrame = (): void => {
      this.nativeVideoFrames++;
      video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
  }

  private emitSample(): void {
    const sample: MonitorSample = {
      at: new Date(),
      animationFps: this.animationFrames,
      nativeVideoFps: this.nativeVideoFrames,
      webCodecsFps: this.webCodecsFrames,
    };
    this.animationFrames = 0;
    this.nativeVideoFrames = 0;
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

function requireContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { alpha: false, desynchronized: true });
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
