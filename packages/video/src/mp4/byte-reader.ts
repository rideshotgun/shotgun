const TWO_POW_32 = 2 ** 32;

/** Reads big-endian values from a byte array, moving forward as it goes. */
export class ByteReader {
  private readonly view: DataView;
  private position: number;

  constructor(
    private readonly bytes: Uint8Array,
    start = 0,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.position = start;
  }

  public get offset(): number {
    return this.position;
  }

  public get remaining(): number {
    return this.bytes.length - this.position;
  }

  public skip(count: number): void {
    this.position += count;
  }

  public u8(): number {
    const value = this.view.getUint8(this.position);
    this.position += 1;
    return value;
  }

  public u16(): number {
    const value = this.view.getUint16(this.position);
    this.position += 2;
    return value;
  }

  public u32(): number {
    const value = this.view.getUint32(this.position);
    this.position += 4;
    return value;
  }

  public i32(): number {
    const value = this.view.getInt32(this.position);
    this.position += 4;
    return value;
  }

  /** A 64-bit value as a number. Exact up to 2^53, which is far beyond any real file offset. */
  public u64(): number {
    const high = this.u32();
    const low = this.u32();
    return high * TWO_POW_32 + low;
  }

  public fourCC(): string {
    return String.fromCharCode(this.u8(), this.u8(), this.u8(), this.u8());
  }

  /** The next `count` bytes, as a view onto the same memory. */
  public take(count: number): Uint8Array {
    const slice = this.bytes.subarray(this.position, this.position + count);
    this.position += count;
    return slice;
  }
}
