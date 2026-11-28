import { VideoError } from '../errors.js';
import { ByteReader } from './byte-reader.js';

/** One MP4 box, as positions inside the byte array it was found in. */
export interface Box {
  readonly type: string;
  readonly start: number;
  readonly payloadStart: number;
  readonly end: number;
}

export interface BoxHeader {
  readonly type: string;
  readonly headerSize: number;
  /** Whole box including its header. `0` means "to the end of the file". */
  readonly size: number;
}

const MIN_HEADER_BYTES = 8;
/** The most a header can take: size, type, then a 64-bit size. */
export const MAX_HEADER_BYTES = 16;

export function readBoxHeader(bytes: Uint8Array, offset = 0): BoxHeader | undefined {
  if (bytes.length - offset < MIN_HEADER_BYTES) {
    return undefined;
  }
  const reader = new ByteReader(bytes, offset);
  const size = reader.u32();
  const type = reader.fourCC();
  if (size !== 1) {
    return { type, headerSize: MIN_HEADER_BYTES, size };
  }
  if (reader.remaining < 8) {
    return undefined;
  }
  return { type, headerSize: MAX_HEADER_BYTES, size: reader.u64() };
}

/** The boxes laid end to end between `start` and `end`. Stops quietly at anything truncated. */
export function readBoxes(bytes: Uint8Array, start = 0, end = bytes.length): Box[] {
  const boxes: Box[] = [];
  let offset = start;
  while (offset < end) {
    const header = readBoxHeader(bytes.subarray(0, end), offset);
    if (!header) {
      break;
    }
    const size = header.size === 0 ? end - offset : header.size;
    if (size < header.headerSize || offset + size > end) {
      break;
    }
    boxes.push({
      type: header.type,
      start: offset,
      payloadStart: offset + header.headerSize,
      end: offset + size,
    });
    offset += size;
  }
  return boxes;
}

/** Child boxes of `parent`, skipping `skip` bytes of the parent's own fields first. */
export function children(bytes: Uint8Array, parent: Box, skip = 0): Box[] {
  return readBoxes(bytes, parent.payloadStart + skip, parent.end);
}

export function child(bytes: Uint8Array, parent: Box, type: string, skip = 0): Box | undefined {
  return children(bytes, parent, skip).find((box) => box.type === type);
}

export function requireChild(bytes: Uint8Array, parent: Box, type: string): Box {
  const found = child(bytes, parent, type);
  if (!found) {
    throw new VideoError('malformed', `MP4 is missing its ${type} box inside ${parent.type}`);
  }
  return found;
}

export function payload(bytes: Uint8Array, box: Box): Uint8Array {
  return bytes.subarray(box.payloadStart, box.end);
}

/** The version and flags that start every "full" box, and a reader positioned after them. */
export function fullBoxReader(bytes: Uint8Array, box: Box): FullBoxReader {
  const reader = new ByteReader(bytes, box.payloadStart);
  const version = reader.u8();
  const flags = (reader.u8() << 16) | reader.u16();
  return { version, flags, reader };
}

export interface FullBoxReader {
  readonly version: number;
  readonly flags: number;
  readonly reader: ByteReader;
}
