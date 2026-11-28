import { child, fullBoxReader, payload } from './boxes.js';
import type { Box } from './boxes.js';
import { ByteReader } from './byte-reader.js';
import { av1Codec, avcCodec, hevcCodec, mp4aConfig, vp9Codec } from './codec-strings.js';

export interface VideoEntry {
  readonly codec: string;
  readonly description: Uint8Array | undefined;
  readonly width: number;
  readonly height: number;
}

export interface AudioEntry {
  readonly codec: string;
  readonly description: Uint8Array | undefined;
  readonly sampleRate: number;
  readonly channels: number;
}

/** Fixed fields of a video sample entry, before its child boxes. */
const VIDEO_ENTRY_FIELDS = 78;
const VIDEO_SIZE_OFFSET = 24;
/** Fixed fields of an audio sample entry, before its child boxes. */
const AUDIO_ENTRY_FIELDS = 28;
/** QuickTime's version 1 sound description carries four more 32-bit fields. */
const AUDIO_V1_EXTRA = 16;

interface CodecSetup {
  readonly codec: string;
  readonly description: Uint8Array | undefined;
}

/** The first sample description of a video track, or `undefined` for a codec we do not know. */
export function parseVideoEntry(bytes: Uint8Array, stsd: Box): VideoEntry | undefined {
  const entry = firstEntry(bytes, stsd);
  if (!entry) {
    return undefined;
  }
  const setup = videoSetup(bytes, entry);
  if (!setup) {
    return undefined;
  }
  const reader = new ByteReader(bytes, entry.payloadStart + VIDEO_SIZE_OFFSET);
  return { ...setup, width: reader.u16(), height: reader.u16() };
}

/** The first sample description of an audio track, or `undefined` for a codec we do not know. */
export function parseAudioEntry(bytes: Uint8Array, stsd: Box): AudioEntry | undefined {
  const entry = firstEntry(bytes, stsd);
  if (entry?.type !== 'mp4a') {
    return undefined;
  }
  const reader = new ByteReader(bytes, entry.payloadStart + 8);
  const version = reader.u16();
  reader.skip(6);
  const channels = reader.u16();
  reader.skip(6);
  const sampleRate = reader.u16();
  const skip = AUDIO_ENTRY_FIELDS + (version === 1 ? AUDIO_V1_EXTRA : 0);
  const esds = child(bytes, entry, 'esds', skip);
  const config = esds ? mp4aConfig(payload(bytes, esds)) : undefined;
  return config ? { ...config, sampleRate, channels } : undefined;
}

function firstEntry(bytes: Uint8Array, stsd: Box): Box | undefined {
  const { reader } = fullBoxReader(bytes, stsd);
  reader.skip(4);
  const start = reader.offset;
  const header = new ByteReader(bytes, start);
  const size = header.u32();
  const type = header.fourCC();
  if (size < 8 || start + size > stsd.end) {
    return undefined;
  }
  return { type, start, payloadStart: start + 8, end: start + size };
}

function videoSetup(bytes: Uint8Array, entry: Box): CodecSetup | undefined {
  const setupBox = (type: string): Uint8Array | undefined => {
    const box = child(bytes, entry, type, VIDEO_ENTRY_FIELDS);
    return box ? payload(bytes, box) : undefined;
  };
  switch (entry.type) {
    case 'avc1':
    case 'avc3': {
      const avcC = setupBox('avcC');
      return avcC ? { codec: avcCodec(entry.type, avcC), description: avcC } : undefined;
    }
    case 'hvc1':
    case 'hev1': {
      const hvcC = setupBox('hvcC');
      return hvcC ? { codec: hevcCodec(entry.type, hvcC), description: hvcC } : undefined;
    }
    case 'vp09': {
      const vpcC = setupBox('vpcC');
      return vpcC ? { codec: vp9Codec(vpcC), description: undefined } : undefined;
    }
    case 'av01': {
      const av1C = setupBox('av1C');
      return av1C ? { codec: av1Codec(av1C), description: undefined } : undefined;
    }
    default:
      return undefined;
  }
}
