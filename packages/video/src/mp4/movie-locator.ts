import type { ByteSource } from '../bytes/byte-source.js';
import { VideoError } from '../errors.js';
import { MAX_HEADER_BYTES, readBoxHeader } from './boxes.js';

/** Enough hops to get past `ftyp`, `free`, `mdat` and friends in any sane file. */
const MAX_TOP_LEVEL_BOXES = 64;
const MAX_INDEX_BYTES = 256 * 1024 * 1024;

/**
 * Finds the `moov` box, the index of the file, and returns it whole. It sits at the front of files
 * prepared for streaming and at the very end of files straight out of a camera or encoder, so this
 * hops from box to box reading only headers until it gets there.
 */
export async function readMovieBox(source: ByteSource): Promise<Uint8Array> {
  const total = await source.size();
  let offset = 0;
  for (let hop = 0; hop < MAX_TOP_LEVEL_BOXES && offset < total; hop++) {
    const headerBytes = await source.read(offset, Math.min(offset + MAX_HEADER_BYTES, total));
    const header = readBoxHeader(headerBytes);
    if (!header) {
      break;
    }
    const size = header.size === 0 ? total - offset : header.size;
    if (size < header.headerSize) {
      break;
    }
    if (header.type === 'moov') {
      if (size > MAX_INDEX_BYTES) {
        throw new VideoError('unsupported', 'MP4 index is too large');
      }
      return await source.read(offset, offset + size);
    }
    offset += size;
  }
  throw new VideoError('malformed', 'No MP4 index (moov box) found');
}
