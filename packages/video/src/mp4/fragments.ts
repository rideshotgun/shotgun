import { child, children, fullBoxReader, readBoxes } from './boxes.js';
import type { Box } from './boxes.js';
import type { EncodedSample } from './mp4-demuxer.js';

const MICROSECONDS = 1_000_000;

/** Values a fragment may leave out, set once for the whole file in the index (`trex`). */
export interface FragmentDefaults {
  readonly duration: number;
  readonly size: number;
  readonly flags: number;
}

/** What is needed to read one track's samples out of fragments. */
export interface FragmentTrack {
  readonly id: number;
  /** Ticks per second for every time in this track's fragments. */
  readonly timescale: number;
  /** The media time, in ticks, that counts as zero. */
  readonly startTicks: number;
  readonly defaults: FragmentDefaults;
}

const NO_DEFAULTS: FragmentDefaults = { duration: 0, size: 0, flags: 0 };

/** `tfhd` flags: which optional fields follow. */
const TFHD_BASE_DATA_OFFSET = 0x000001;
const TFHD_SAMPLE_DESCRIPTION = 0x000002;
const TFHD_DEFAULT_DURATION = 0x000008;
const TFHD_DEFAULT_SIZE = 0x000010;
const TFHD_DEFAULT_FLAGS = 0x000020;
/** `trun` flags: which optional fields follow, and which exist per sample. */
const TRUN_DATA_OFFSET = 0x000001;
const TRUN_FIRST_SAMPLE_FLAGS = 0x000004;
const TRUN_SAMPLE_DURATION = 0x000100;
const TRUN_SAMPLE_SIZE = 0x000200;
const TRUN_SAMPLE_FLAGS = 0x000400;
const TRUN_SAMPLE_COMPOSITION = 0x000800;
/** Sample flag: decoding cannot start here. */
const SAMPLE_IS_NOT_SYNC = 0x00010000;

/** The file-wide fragment defaults for one track, read from a whole `moov` box. */
export function readFragmentDefaults(moovBytes: Uint8Array, trackId: number): FragmentDefaults {
  const moov = readBoxes(moovBytes).find((box) => box.type === 'moov');
  const mvex = moov ? child(moovBytes, moov, 'mvex') : undefined;
  if (!mvex) {
    return NO_DEFAULTS;
  }
  for (const trex of children(moovBytes, mvex).filter((box) => box.type === 'trex')) {
    const { reader } = fullBoxReader(moovBytes, trex);
    if (reader.u32() === trackId) {
      reader.skip(4);
      return { duration: reader.u32(), size: reader.u32(), flags: reader.u32() };
    }
  }
  return NO_DEFAULTS;
}

/**
 * Reads every sample of `track` out of a piece of fragmented MP4: one or more `moof` boxes, each
 * followed by the media data it describes.
 */
export function parseFragments(bytes: Uint8Array, track: FragmentTrack): EncodedSample[] {
  const samples: EncodedSample[] = [];
  for (const moof of readBoxes(bytes).filter((box) => box.type === 'moof')) {
    for (const traf of children(bytes, moof).filter((box) => box.type === 'traf')) {
      readTrackFragment(bytes, moof, traf, track, samples);
    }
  }
  return samples;
}

interface FragmentHeader {
  readonly trackId: number;
  /** Where data offsets in this fragment are measured from. */
  readonly base: number;
  readonly defaults: FragmentDefaults;
}

function readTrackFragment(
  bytes: Uint8Array,
  moof: Box,
  traf: Box,
  track: FragmentTrack,
  samples: EncodedSample[],
): void {
  const tfhd = child(bytes, traf, 'tfhd');
  if (!tfhd) {
    return;
  }
  const header = readFragmentHeader(bytes, tfhd, moof, track.defaults);
  if (header.trackId !== track.id) {
    return;
  }
  const tfdt = child(bytes, traf, 'tfdt');
  let time = tfdt ? readDecodeTime(bytes, tfdt) : 0;
  let position = header.base;

  for (const trun of children(bytes, traf).filter((box) => box.type === 'trun')) {
    const { version, flags, reader } = fullBoxReader(bytes, trun);
    const count = reader.u32();
    if ((flags & TRUN_DATA_OFFSET) !== 0) {
      position = header.base + reader.i32();
    }
    const firstFlags = (flags & TRUN_FIRST_SAMPLE_FLAGS) !== 0 ? reader.u32() : undefined;

    for (let index = 0; index < count; index++) {
      const duration =
        (flags & TRUN_SAMPLE_DURATION) !== 0 ? reader.u32() : header.defaults.duration;
      const size = (flags & TRUN_SAMPLE_SIZE) !== 0 ? reader.u32() : header.defaults.size;
      let sampleFlags = header.defaults.flags;
      if ((flags & TRUN_SAMPLE_FLAGS) !== 0) {
        sampleFlags = reader.u32();
      } else if (index === 0 && firstFlags !== undefined) {
        sampleFlags = firstFlags;
      }
      let composition = 0;
      if ((flags & TRUN_SAMPLE_COMPOSITION) !== 0) {
        composition = version === 0 ? reader.u32() : reader.i32();
      }
      samples.push({
        data: bytes.subarray(position, position + size),
        timestampUs: toUs(time + composition - track.startTicks, track.timescale),
        durationUs: toUs(duration, track.timescale),
        keyframe: (sampleFlags & SAMPLE_IS_NOT_SYNC) === 0,
      });
      position += size;
      time += duration;
    }
  }
}

function readFragmentHeader(
  bytes: Uint8Array,
  tfhd: Box,
  moof: Box,
  fileDefaults: FragmentDefaults,
): FragmentHeader {
  const { flags, reader } = fullBoxReader(bytes, tfhd);
  const trackId = reader.u32();
  // Without an explicit base, offsets count from the start of the enclosing `moof`.
  const base = (flags & TFHD_BASE_DATA_OFFSET) !== 0 ? reader.u64() : moof.start;
  if ((flags & TFHD_SAMPLE_DESCRIPTION) !== 0) {
    reader.skip(4);
  }
  return {
    trackId,
    base,
    defaults: {
      duration: (flags & TFHD_DEFAULT_DURATION) !== 0 ? reader.u32() : fileDefaults.duration,
      size: (flags & TFHD_DEFAULT_SIZE) !== 0 ? reader.u32() : fileDefaults.size,
      flags: (flags & TFHD_DEFAULT_FLAGS) !== 0 ? reader.u32() : fileDefaults.flags,
    },
  };
}

function readDecodeTime(bytes: Uint8Array, tfdt: Box): number {
  const { version, reader } = fullBoxReader(bytes, tfdt);
  return version === 1 ? reader.u64() : reader.u32();
}

function toUs(ticks: number, timescale: number): number {
  return Math.round((ticks * MICROSECONDS) / timescale);
}
