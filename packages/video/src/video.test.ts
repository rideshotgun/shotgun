import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { MemoryByteSource } from './bytes/memory-byte-source.js';
import { WallClock } from './clock/media-clock.js';
import { FrameQueue } from './engine/frame-queue.js';
import type { TimedFrame } from './engine/frame-queue.js';
import { VideoError } from './errors.js';
import { av1Codec, hevcCodec, vp9Codec } from './mp4/codec-strings.js';
import { Mp4Demuxer } from './mp4/mp4-demuxer.js';

async function fixture(name: string): Promise<MemoryByteSource> {
  const url = new URL(`./testing/fixtures/${name}`, import.meta.url);
  return new MemoryByteSource(new Uint8Array(await readFile(url)));
}

const LIMITS = { maxSamples: 1000, maxBytes: 64 * 1024 * 1024 };

// Expected values below come from `ffprobe -show_packets` on the fixture files.
describe('Mp4Demuxer', () => {
  it('reads the tracks of a file with its index at the front', async () => {
    const demuxer = await Mp4Demuxer.open(await fixture('front.mp4'));
    const [video] = demuxer.movie.video;
    const [audio] = demuxer.movie.audio;
    expect(video).toMatchObject({ kind: 'video', codec: 'avc1.64000a', width: 96, height: 64 });
    expect(video?.description?.[0]).toBe(1);
    expect(video?.samples.count).toBe(60);
    expect(video?.samples.endUs).toBe(2_000_000);
    expect(audio).toMatchObject({
      kind: 'audio',
      codec: 'mp4a.40.2',
      sampleRate: 44100,
      channels: 1,
    });
    expect(audio?.samples.count).toBe(88);
  });

  it('finds the index when it is at the end of the file', async () => {
    const source = await fixture('tail.mp4');
    const demuxer = await Mp4Demuxer.open(source);
    expect(demuxer.movie.video[0]?.samples.count).toBe(60);
    // It hops over the media data reading headers only, and fetches nothing big but the index.
    const hops = source.requests.slice(0, -1);
    expect(Math.max(...hops.map((request) => request.end - request.start))).toBeLessThanOrEqual(16);
    expect(source.requests.at(-1)?.start).toBeGreaterThan(30_000);
  });

  it('places every sample where ffprobe says it is', async () => {
    const demuxer = await Mp4Demuxer.open(await fixture('front.mp4'));
    const video = demuxer.movie.video[0];
    if (!video) {
      throw new Error('no video track');
    }
    const { samples } = video;
    expect([samples.offset(0), samples.size(0), samples.isKeyframe(0)]).toEqual([3453, 2007, true]);
    expect([samples.offset(1), samples.size(1), samples.isKeyframe(1)]).toEqual([5460, 407, false]);
    expect([samples.offset(2), samples.size(2)]).toEqual([6020, 160]);
    // Decode order is not presentation order when frames are reordered.
    const times = [0, 1, 2, 3, 4].map((index) => samples.presentationUs(index));
    expect(times).toEqual([0, 100_000, 33_333, 66_667, 166_667]);
    expect(samples.durationUs(0)).toBe(33_333);
  });

  it('hands out sample bytes that match the file', async () => {
    const source = await fixture('front.mp4');
    const demuxer = await Mp4Demuxer.open(source);
    const video = demuxer.movie.video[0];
    if (!video) {
      throw new Error('no video track');
    }
    const batch = await demuxer.readSamples(video, 0, { ...LIMITS, maxSamples: 3 });
    expect(batch.map((sample) => sample.data.length)).toEqual([2007, 407, 160]);
    expect(batch[0]?.keyframe).toBe(true);
    expect(batch[1]?.timestampUs).toBe(100_000);
    const expected = await source.read(5460, 5460 + 407);
    expect(batch[1]?.data).toEqual(expected);
    expect(await demuxer.readSamples(video, 60, LIMITS)).toEqual([]);
  });

  it('finds the keyframe to start decoding from for any time', async () => {
    const demuxer = await Mp4Demuxer.open(await fixture('front.mp4'));
    const samples = demuxer.movie.video[0]?.samples;
    expect(samples?.keyframeFor(0)).toBe(0);
    expect(samples?.keyframeFor(400_000)).toBe(0);
    expect(samples?.keyframeFor(600_000)).toBe(15);
    expect(samples?.keyframeFor(1_999_000)).toBe(45);
    expect(samples?.keyframeFor(99_000_000)).toBe(45);
  });

  it('says so when the file is fragmented or not an MP4', async () => {
    await expect(Mp4Demuxer.open(await fixture('fragmented.mp4'))).rejects.toMatchObject({
      code: 'unsupported',
    });
    const junk = new MemoryByteSource(new TextEncoder().encode('<!doctype html><html></html>'));
    await expect(Mp4Demuxer.open(junk)).rejects.toBeInstanceOf(VideoError);
  });
});

describe('codec strings', () => {
  it('builds an HEVC string from hvcC', () => {
    // Main profile, main tier, level 3.1, compatibility flags 0x60000000, constraint 0x90.
    const hvcC = Uint8Array.of(1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93);
    expect(hevcCodec('hvc1', hvcC)).toBe('hvc1.1.6.L93.90');
  });

  it('builds VP9 and AV1 strings', () => {
    expect(vp9Codec(Uint8Array.of(1, 0, 0, 0, 0, 31, 0x80))).toBe('vp09.00.31.08');
    expect(av1Codec(Uint8Array.of(0x81, 0x08, 0x0c, 0))).toBe('av01.0.08M.08');
    expect(av1Codec(Uint8Array.of(0x81, 0x2c, 0x4c, 0))).toBe('av01.1.12M.10');
  });
});

describe('WallClock', () => {
  it('only advances while running, and seeks without changing that', () => {
    let now = 1000;
    const clock = new WallClock(() => now);
    now += 500;
    expect(clock.timeUs).toBe(0);
    clock.start();
    now += 250;
    expect(clock.timeUs).toBe(250_000);
    clock.seek(10_000_000);
    now += 100;
    expect(clock.timeUs).toBe(10_100_000);
    clock.stop();
    now += 5000;
    expect(clock.timeUs).toBe(10_100_000);
    expect(clock.running).toBe(false);
  });
});

class FakeFrame implements TimedFrame {
  public closed = false;

  constructor(public readonly timestamp: number) {}

  public close(): void {
    this.closed = true;
  }
}

describe('FrameQueue', () => {
  it('hands out the frame that is due and nothing early', () => {
    const queue = new FrameQueue<FakeFrame>();
    const frames = [0, 33, 66].map((timestamp) => new FakeFrame(timestamp));
    frames.forEach((frame) => {
      queue.push(frame);
    });
    expect(queue.take(-1)).toBeUndefined();
    expect(queue.take(10)).toBe(frames[0]);
    expect(queue.take(20)).toBeUndefined();
    expect(queue.take(33)).toBe(frames[1]);
    expect(queue.dropped).toBe(0);
  });

  it('drops and closes frames that are already late', () => {
    const queue = new FrameQueue<FakeFrame>();
    const frames = [0, 33, 66, 99].map((timestamp) => new FakeFrame(timestamp));
    frames.forEach((frame) => {
      queue.push(frame);
    });
    expect(queue.take(70)).toBe(frames[2]);
    expect(frames.map((frame) => frame.closed)).toEqual([true, true, false, false]);
    expect(queue.dropped).toBe(2);
    queue.clear();
    expect(frames[3]?.closed).toBe(true);
    expect(queue.length).toBe(0);
  });
});
