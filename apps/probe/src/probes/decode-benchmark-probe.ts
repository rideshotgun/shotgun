import type { Probe, ProbeResult } from './probe.js';

const WIDTH = 1280;
const HEIGHT = 720;
const FRAME_COUNT = 90;
const FRAME_DURATION_US = 33_333;
const CODEC = 'avc1.42001f';

interface DecodeRun {
  readonly hardwareRequested: boolean;
  readonly framesDecoded: number;
  readonly decodeFps: number;
  readonly averageDrawMs: number;
}

/**
 * Real end-to-end test of the WebCodecs path: encodes a short 720p H.264 clip in the browser, then decodes it
 * and paints every frame to a 2D canvas the way the player will, measuring throughput.
 */
export class DecodeBenchmarkProbe implements Probe {
  public readonly id = 'decode-benchmark';
  public readonly label = 'H.264 decode + draw benchmark (720p)';

  public async run(): Promise<ProbeResult> {
    if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') {
      return { status: 'info', summary: 'Skipped: no VideoEncoder to generate a test clip' };
    }
    const encoderSupport = await VideoEncoder.isConfigSupported(encoderConfig());
    if (encoderSupport.supported !== true) {
      return { status: 'info', summary: 'Skipped: this browser cannot encode the H.264 test clip' };
    }

    const chunks = await new TestClipEncoder().encode();
    const hardware = await this.decode(chunks, true);
    const result = hardware ?? (await this.decode(chunks, false));
    if (!result) {
      return { status: 'fail', summary: 'The test clip did not decode' };
    }

    const realtime = result.decodeFps >= 60;
    return {
      status: realtime ? 'pass' : 'fail',
      summary: `${Math.round(result.decodeFps)} fps decoded, ${result.averageDrawMs.toFixed(2)} ms per draw${
        result.hardwareRequested ? ' (hardware)' : ' (software)'
      }`,
      details: { ...result, frames: FRAME_COUNT, codec: CODEC, size: `${WIDTH}x${HEIGHT}` },
    };
  }

  private async decode(
    chunks: readonly EncodedVideoChunk[],
    preferHardware: boolean,
  ): Promise<DecodeRun | undefined> {
    const config: VideoDecoderConfig = {
      codec: CODEC,
      codedWidth: WIDTH,
      codedHeight: HEIGHT,
      hardwareAcceleration: preferHardware ? 'prefer-hardware' : 'no-preference',
    };
    const support = await VideoDecoder.isConfigSupported(config);
    if (support.supported !== true) {
      return undefined;
    }
    return await new FrameDrawer(config).decodeAll(chunks, preferHardware);
  }
}

function encoderConfig(): VideoEncoderConfig {
  return {
    codec: CODEC,
    width: WIDTH,
    height: HEIGHT,
    bitrate: 4_000_000,
    framerate: 30,
    avc: { format: 'annexb' },
  };
}

/** Generates a moving test pattern and encodes it to H.264 Annex B chunks. */
class TestClipEncoder {
  private readonly canvas = document.createElement('canvas');
  private readonly chunks: EncodedVideoChunk[] = [];
  private failure: DOMException | undefined;

  public async encode(): Promise<readonly EncodedVideoChunk[]> {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    const context = this.canvas.getContext('2d');
    if (!context) {
      throw new Error('No 2D context for the test pattern');
    }
    const encoder = new VideoEncoder({
      output: (chunk) => {
        this.chunks.push(chunk);
      },
      error: (error) => {
        this.failure = error;
      },
    });
    encoder.configure(encoderConfig());
    for (let index = 0; index < FRAME_COUNT; index++) {
      drawPattern(context, index);
      const frame = new VideoFrame(this.canvas, { timestamp: index * FRAME_DURATION_US });
      encoder.encode(frame, { keyFrame: index === 0 });
      frame.close();
    }
    await encoder.flush();
    encoder.close();
    if (this.failure) {
      throw this.failure;
    }
    return this.chunks;
  }
}

function drawPattern(context: CanvasRenderingContext2D, index: number): void {
  const hue = (index * 4) % 360;
  context.fillStyle = `hsl(${hue} 70% 40%)`;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = '#fff';
  context.fillRect((index * 13) % WIDTH, HEIGHT / 2 - 60, 120, 120);
  context.font = 'bold 96px system-ui';
  context.fillText(String(index), 48, 120);
}

/** Decodes chunks and paints each frame onto a low-latency 2D canvas, timing both. */
class FrameDrawer {
  private readonly canvas = document.createElement('canvas');
  private readonly context: CanvasRenderingContext2D;
  private framesDecoded = 0;
  private drawMsTotal = 0;
  private failure: DOMException | undefined;

  constructor(private readonly config: VideoDecoderConfig) {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    const context = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!context) {
      throw new Error('No 2D context for drawing frames');
    }
    this.context = context;
  }

  public async decodeAll(
    chunks: readonly EncodedVideoChunk[],
    hardwareRequested: boolean,
  ): Promise<DecodeRun | undefined> {
    const decoder = new VideoDecoder({
      output: (frame) => {
        this.draw(frame);
      },
      error: (error) => {
        this.failure = error;
      },
    });
    decoder.configure(this.config);
    const started = performance.now();
    for (const chunk of chunks) {
      decoder.decode(chunk);
    }
    await decoder.flush();
    const elapsedMs = performance.now() - started;
    decoder.close();

    if (this.failure || this.framesDecoded === 0) {
      return undefined;
    }
    return {
      hardwareRequested,
      framesDecoded: this.framesDecoded,
      decodeFps: (this.framesDecoded / elapsedMs) * 1000,
      averageDrawMs: this.drawMsTotal / this.framesDecoded,
    };
  }

  private draw(frame: VideoFrame): void {
    const started = performance.now();
    this.context.drawImage(frame, 0, 0, WIDTH, HEIGHT);
    this.drawMsTotal += performance.now() - started;
    this.framesDecoded++;
    frame.close();
  }
}
