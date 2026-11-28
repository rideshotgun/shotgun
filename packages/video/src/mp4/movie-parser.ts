import { VideoError } from '../errors.js';
import { child, children, fullBoxReader, readBoxes, requireChild } from './boxes.js';
import type { Box } from './boxes.js';
import { ByteReader } from './byte-reader.js';
import type { AudioTrack, Movie, VideoTrack } from './movie.js';
import { parseSampleTable } from './sample-table-parser.js';
import { parseAudioEntry, parseVideoEntry } from './sample-entry.js';

const HANDLER_TYPE_OFFSET = 8;

/** Reads a whole `moov` box (header included) into the tracks it describes. */
export function parseMovie(moovBytes: Uint8Array): Movie {
  const moov = readBoxes(moovBytes).find((box) => box.type === 'moov');
  if (!moov) {
    throw new VideoError('malformed', 'Not an MP4 index');
  }
  const video: VideoTrack[] = [];
  const audio: AudioTrack[] = [];
  for (const trak of children(moovBytes, moov).filter((box) => box.type === 'trak')) {
    const track = parseTrack(moovBytes, trak);
    if (track?.kind === 'video') {
      video.push(track);
    } else if (track?.kind === 'audio') {
      audio.push(track);
    }
  }
  return { video, audio, fragmented: child(moovBytes, moov, 'mvex') !== undefined };
}

/** One track, or `undefined` when it is not video or audio in a codec we know. */
function parseTrack(bytes: Uint8Array, trak: Box): VideoTrack | AudioTrack | undefined {
  const id = readTrackId(bytes, requireChild(bytes, trak, 'tkhd'));
  const mdia = requireChild(bytes, trak, 'mdia');
  const timescale = readTimescale(bytes, requireChild(bytes, mdia, 'mdhd'));
  const startTicks = readStartTicks(bytes, trak);
  const handler = readHandler(bytes, requireChild(bytes, mdia, 'hdlr'));
  const stbl = requireChild(bytes, requireChild(bytes, mdia, 'minf'), 'stbl');
  const stsd = requireChild(bytes, stbl, 'stsd');

  if (handler === 'vide') {
    const entry = parseVideoEntry(bytes, stsd);
    return entry
      ? {
          kind: 'video',
          id,
          timescale,
          startTicks,
          ...entry,
          samples: parseSampleTable(bytes, stbl, timescale),
        }
      : undefined;
  }
  if (handler === 'soun') {
    const entry = parseAudioEntry(bytes, stsd);
    return entry
      ? {
          kind: 'audio',
          id,
          timescale,
          startTicks,
          ...entry,
          samples: parseSampleTable(bytes, stbl, timescale),
        }
      : undefined;
  }
  return undefined;
}

function readTrackId(bytes: Uint8Array, tkhd: Box): number {
  const { version, reader } = fullBoxReader(bytes, tkhd);
  reader.skip(version === 1 ? 16 : 8);
  return reader.u32();
}

function readTimescale(bytes: Uint8Array, mdhd: Box): number {
  const { version, reader } = fullBoxReader(bytes, mdhd);
  reader.skip(version === 1 ? 16 : 8);
  const timescale = reader.u32();
  if (timescale === 0) {
    throw new VideoError('malformed', 'MP4 track has no timescale');
  }
  return timescale;
}

/** Where presentation starts in the media, from the first real entry of the edit list. */
function readStartTicks(bytes: Uint8Array, trak: Box): number {
  const edts = child(bytes, trak, 'edts');
  const elst = edts ? child(bytes, edts, 'elst') : undefined;
  if (!elst) {
    return 0;
  }
  const { version, reader } = fullBoxReader(bytes, elst);
  for (let entries = reader.u32(); entries > 0; entries--) {
    let mediaTime: number;
    if (version === 1) {
      reader.skip(8);
      const high = reader.i32();
      const low = reader.u32();
      mediaTime = high < 0 ? -1 : high * 2 ** 32 + low;
    } else {
      reader.skip(4);
      mediaTime = reader.i32();
    }
    reader.skip(4);
    // An entry with no media time is a gap, not a starting point.
    if (mediaTime >= 0) {
      return mediaTime;
    }
  }
  return 0;
}

function readHandler(bytes: Uint8Array, hdlr: Box): string {
  return new ByteReader(bytes, hdlr.payloadStart + HANDLER_TYPE_OFFSET).fourCC();
}
