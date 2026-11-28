import { VideoError } from '../errors.js';
import { child, fullBoxReader, requireChild } from './boxes.js';
import type { Box } from './boxes.js';
import { SampleTable } from './sample-table.js';

/** Turns the run-length encoded boxes inside `stbl` into one flat row per sample. */
export function parseSampleTable(bytes: Uint8Array, stbl: Box, timescale: number): SampleTable {
  const sizes = readSizes(bytes, requireChild(bytes, stbl, 'stsz'));
  const count = sizes.length;
  const timing = readTiming(bytes, requireChild(bytes, stbl, 'stts'), count);
  return new SampleTable({
    timescale,
    sizes,
    offsets: readOffsets(bytes, stbl, sizes),
    decodeTimes: timing.decodeTimes,
    durations: timing.durations,
    compositionOffsets: readCompositionOffsets(bytes, child(bytes, stbl, 'ctts'), count),
    keyframes: readKeyframes(bytes, child(bytes, stbl, 'stss'), count),
  });
}

function readSizes(bytes: Uint8Array, stsz: Box): Uint32Array {
  const { reader } = fullBoxReader(bytes, stsz);
  const fixedSize = reader.u32();
  const count = reader.u32();
  const sizes = new Uint32Array(count);
  for (let index = 0; index < count; index++) {
    sizes[index] = fixedSize === 0 ? reader.u32() : fixedSize;
  }
  return sizes;
}

interface Timing {
  readonly decodeTimes: Float64Array;
  readonly durations: Uint32Array;
}

function readTiming(bytes: Uint8Array, stts: Box, count: number): Timing {
  const { reader } = fullBoxReader(bytes, stts);
  const decodeTimes = new Float64Array(count);
  const durations = new Uint32Array(count);
  let sample = 0;
  let time = 0;
  for (let entries = reader.u32(); entries > 0 && sample < count; entries--) {
    const run = reader.u32();
    const delta = reader.u32();
    for (let index = 0; index < run && sample < count; index++) {
      decodeTimes[sample] = time;
      durations[sample] = delta;
      time += delta;
      sample += 1;
    }
  }
  return { decodeTimes, durations };
}

function readCompositionOffsets(
  bytes: Uint8Array,
  ctts: Box | undefined,
  count: number,
): Int32Array {
  const offsets = new Int32Array(count);
  if (!ctts) {
    return offsets;
  }
  const { reader } = fullBoxReader(bytes, ctts);
  let sample = 0;
  for (let entries = reader.u32(); entries > 0 && sample < count; entries--) {
    const run = reader.u32();
    // Version 0 says unsigned, but files in the wild store negative values there too.
    const offset = reader.i32();
    for (let index = 0; index < run && sample < count; index++) {
      offsets[sample] = offset;
      sample += 1;
    }
  }
  return offsets;
}

/** No `stss` box means every sample is a keyframe, as with audio. */
function readKeyframes(bytes: Uint8Array, stss: Box | undefined, count: number): Uint8Array {
  const keyframes = new Uint8Array(count);
  if (!stss) {
    return keyframes.fill(1);
  }
  const { reader } = fullBoxReader(bytes, stss);
  for (let entries = reader.u32(); entries > 0; entries--) {
    const sampleNumber = reader.u32();
    if (sampleNumber >= 1 && sampleNumber <= count) {
      keyframes[sampleNumber - 1] = 1;
    }
  }
  return keyframes;
}

interface ChunkRun {
  readonly firstChunk: number;
  readonly samplesPerChunk: number;
}

/** Samples sit back to back inside chunks; only each chunk's position is stored. */
function readOffsets(bytes: Uint8Array, stbl: Box, sizes: Uint32Array): Float64Array {
  const chunkOffsets = readChunkOffsets(bytes, stbl);
  const runs = readChunkRuns(bytes, requireChild(bytes, stbl, 'stsc'));
  const offsets = new Float64Array(sizes.length);
  let sample = 0;
  for (let runIndex = 0; runIndex < runs.length; runIndex++) {
    const run = runs[runIndex];
    const nextFirstChunk = runs[runIndex + 1]?.firstChunk ?? chunkOffsets.length + 1;
    if (!run) {
      continue;
    }
    for (let chunk = run.firstChunk; chunk < nextFirstChunk; chunk++) {
      let position = chunkOffsets[chunk - 1] ?? 0;
      for (let index = 0; index < run.samplesPerChunk && sample < sizes.length; index++) {
        offsets[sample] = position;
        position += sizes[sample] ?? 0;
        sample += 1;
      }
    }
  }
  return offsets;
}

function readChunkRuns(bytes: Uint8Array, stsc: Box): ChunkRun[] {
  const { reader } = fullBoxReader(bytes, stsc);
  const runs: ChunkRun[] = [];
  for (let entries = reader.u32(); entries > 0; entries--) {
    runs.push({ firstChunk: reader.u32(), samplesPerChunk: reader.u32() });
    reader.skip(4);
  }
  return runs;
}

function readChunkOffsets(bytes: Uint8Array, stbl: Box): Float64Array {
  const stco = child(bytes, stbl, 'stco');
  const co64 = child(bytes, stbl, 'co64');
  const box = stco ?? co64;
  if (!box) {
    throw new VideoError('malformed', 'MP4 has no chunk offsets');
  }
  const { reader } = fullBoxReader(bytes, box);
  const offsets = new Float64Array(reader.u32());
  for (let index = 0; index < offsets.length; index++) {
    offsets[index] = stco ? reader.u32() : reader.u64();
  }
  return offsets;
}
