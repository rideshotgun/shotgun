/** Random access to the bytes of one media file, wherever it lives. */
export interface ByteSource {
  /** Total size of the file in bytes. */
  size(): Promise<number>;
  /** The bytes from `start` (inclusive) to `end` (exclusive). */
  read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
}
