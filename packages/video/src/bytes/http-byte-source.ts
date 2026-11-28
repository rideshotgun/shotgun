import { VideoError } from '../errors.js';
import type { ByteSource } from './byte-source.js';

/** Fetched up front: usually enough to hold the whole index of a file prepared for streaming. */
const HEAD_BYTES = 256 * 1024;
/** A server that ignores Range sends the whole file; beyond this that is not worth holding in memory. */
const MAX_WHOLE_FILE_BYTES = 512 * 1024 * 1024;

interface RangeResult {
  readonly bytes: Uint8Array;
  readonly total: number;
  /** The server ignored the Range header and sent everything. */
  readonly whole: boolean;
}

interface Head {
  readonly bytes: Uint8Array;
  readonly total: number;
}

/** Reads a file over HTTP with Range requests. */
export class HttpByteSource implements ByteSource {
  private head: Promise<Head> | undefined;

  constructor(private readonly url: string) {}

  public async size(): Promise<number> {
    return (await this.loadHead()).total;
  }

  public async read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    const head = await this.loadHead();
    const clampedEnd = Math.min(end, head.total);
    if (clampedEnd <= head.bytes.length) {
      return head.bytes.subarray(start, clampedEnd);
    }
    const result = await this.request(start, clampedEnd, signal);
    return result.whole ? result.bytes.subarray(start, clampedEnd) : result.bytes;
  }

  private async loadHead(): Promise<Head> {
    this.head ??= this.requestHead();
    return await this.head;
  }

  private async requestHead(): Promise<Head> {
    const result = await this.request(0, HEAD_BYTES);
    return { bytes: result.bytes, total: result.total };
  }

  private async request(start: number, end: number, signal?: AbortSignal): Promise<RangeResult> {
    let response: Response;
    try {
      response = await fetch(this.url, {
        headers: { Range: `bytes=${start}-${end - 1}` },
        ...(signal ? { signal } : {}),
      });
    } catch (error: unknown) {
      throw new VideoError('network', `Could not fetch ${this.url}`, { cause: error });
    }
    if (response.status === 206) {
      const total = Number(/\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '')?.[1]);
      if (!Number.isFinite(total)) {
        throw new VideoError('network', 'The server did not say how large the file is');
      }
      return { bytes: new Uint8Array(await response.arrayBuffer()), total, whole: false };
    }
    if (response.status === 200) {
      return await this.wholeFile(response);
    }
    throw new VideoError('network', `The server answered ${response.status} for ${this.url}`);
  }

  /** The server does not do Range requests. Keep the whole file and serve every later read from it. */
  private async wholeFile(response: Response): Promise<RangeResult> {
    if (Number(response.headers.get('Content-Length') ?? 0) > MAX_WHOLE_FILE_BYTES) {
      await response.body?.cancel();
      throw new VideoError('unsupported', 'The server does not support Range requests');
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    this.head = Promise.resolve({ bytes, total: bytes.length });
    return { bytes, total: bytes.length, whole: true };
  }
}
