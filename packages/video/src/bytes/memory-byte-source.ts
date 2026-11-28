import type { ByteSource } from './byte-source.js';

export interface ReadRequest {
  readonly start: number;
  readonly end: number;
}

/** A file already in memory. Records what was asked for, which makes it handy in tests. */
export class MemoryByteSource implements ByteSource {
  public readonly requests: ReadRequest[] = [];

  constructor(private readonly bytes: Uint8Array) {}

  public async size(): Promise<number> {
    return await Promise.resolve(this.bytes.length);
  }

  public async read(start: number, end: number): Promise<Uint8Array> {
    this.requests.push({ start, end });
    return await Promise.resolve(this.bytes.subarray(start, Math.min(end, this.bytes.length)));
  }
}
