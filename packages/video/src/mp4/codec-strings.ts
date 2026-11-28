import { ByteReader } from './byte-reader.js';

/** Builds the RFC 6381 codec strings WebCodecs wants, from the setup boxes inside an MP4. */

function hex(value: number, width = 2): string {
  return value.toString(16).padStart(width, '0');
}

function decimal(value: number, width = 2): string {
  return value.toString().padStart(width, '0');
}

/** `avcC` → `avc1.PPCCLL`. */
export function avcCodec(fourCC: string, avcC: Uint8Array): string {
  return `${fourCC}.${hex(avcC[1] ?? 0)}${hex(avcC[2] ?? 0)}${hex(avcC[3] ?? 0)}`;
}

/** `hvcC` → e.g. `hvc1.1.6.L93.B0`. */
export function hevcCodec(fourCC: string, hvcC: Uint8Array): string {
  const reader = new ByteReader(hvcC, 1);
  const profileByte = reader.u8();
  const profileSpace = ['', 'A', 'B', 'C'][profileByte >> 6] ?? '';
  const tier = (profileByte & 0x20) === 0 ? 'L' : 'H';
  const profile = profileByte & 0x1f;
  const compatibility = reverseBits32(reader.u32());
  const constraints = [...reader.take(6)];
  const level = reader.u8();
  while (constraints.length > 0 && constraints.at(-1) === 0) {
    constraints.pop();
  }
  const parts = [
    fourCC,
    `${profileSpace}${profile}`,
    compatibility.toString(16),
    `${tier}${level}`,
    ...constraints.map((byte) => byte.toString(16)),
  ];
  return parts.join('.');
}

/** `vpcC` (after its version and flags) → `vp09.PP.LL.DD`. */
export function vp9Codec(vpcC: Uint8Array): string {
  const reader = new ByteReader(vpcC, 4);
  const profile = reader.u8();
  const level = reader.u8();
  const bitDepth = reader.u8() >> 4;
  return `vp09.${decimal(profile)}.${decimal(level)}.${decimal(bitDepth)}`;
}

/** `av1C` → `av01.P.LLT.DD`. */
export function av1Codec(av1C: Uint8Array): string {
  const reader = new ByteReader(av1C, 1);
  const profileAndLevel = reader.u8();
  const flags = reader.u8();
  const profile = profileAndLevel >> 5;
  const level = profileAndLevel & 0x1f;
  const tier = (flags & 0x80) === 0 ? 'M' : 'H';
  const highBitDepth = (flags & 0x40) !== 0;
  const twelveBit = (flags & 0x20) !== 0;
  const bitDepth = highBitDepth ? (twelveBit ? 12 : 10) : 8;
  return `av01.${profile}.${decimal(level)}${tier}.${decimal(bitDepth)}`;
}

export interface Mp4AudioConfig {
  readonly codec: string;
  /** The AudioSpecificConfig, for codecs that carry one. */
  readonly description: Uint8Array | undefined;
}

const DESCRIPTOR_ES = 0x03;
const DESCRIPTOR_DECODER_CONFIG = 0x04;
const DESCRIPTOR_DECODER_SPECIFIC = 0x05;
const OBJECT_TYPE_AAC = 0x40;
const OBJECT_TYPES_MP3 = [0x69, 0x6b];

/** `esds` (after its version and flags) → the audio codec and its setup bytes. */
export function mp4aConfig(esds: Uint8Array): Mp4AudioConfig | undefined {
  const reader = new ByteReader(esds, 4);
  if (reader.u8() !== DESCRIPTOR_ES) {
    return undefined;
  }
  descriptorLength(reader);
  reader.skip(2);
  const flags = reader.u8();
  if ((flags & 0x80) !== 0) {
    reader.skip(2);
  }
  if ((flags & 0x40) !== 0) {
    reader.skip(reader.u8());
  }
  if ((flags & 0x20) !== 0) {
    reader.skip(2);
  }
  if (reader.u8() !== DESCRIPTOR_DECODER_CONFIG) {
    return undefined;
  }
  descriptorLength(reader);
  const objectType = reader.u8();
  reader.skip(12);
  if (OBJECT_TYPES_MP3.includes(objectType)) {
    return { codec: 'mp3', description: undefined };
  }
  if (objectType !== OBJECT_TYPE_AAC || reader.u8() !== DESCRIPTOR_DECODER_SPECIFIC) {
    return undefined;
  }
  const specific = reader.take(descriptorLength(reader));
  const first = specific[0] ?? 0;
  let audioObjectType = first >> 3;
  if (audioObjectType === 31) {
    audioObjectType = 32 + (((first & 0x07) << 3) | ((specific[1] ?? 0) >> 5));
  }
  return { codec: `mp4a.40.${audioObjectType}`, description: specific };
}

/** Descriptor sizes are stored seven bits at a time, with the top bit meaning "more follows". */
function descriptorLength(reader: ByteReader): number {
  let length = 0;
  for (let index = 0; index < 4; index++) {
    const byte = reader.u8();
    length = (length << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      break;
    }
  }
  return length;
}

function reverseBits32(value: number): number {
  let reversed = 0;
  for (let bit = 0; bit < 32; bit++) {
    reversed = (reversed << 1) | ((value >>> bit) & 1);
  }
  return reversed >>> 0;
}
