import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { BytesFetcher } from './bytes/fetch-bytes.js';
import { MemoryByteSource } from './bytes/memory-byte-source.js';
import { parseManifest, segmentUrl } from './dash/manifest.js';
import { DashMedia } from './source/dash-media.js';
import type { Media, TrackReader, VideoFormat } from './source/media.js';
import { openWith } from './source/media-opener.js';
import type { MediaOpener } from './source/media-opener.js';
import { RestartingMedia } from './source/restarting-media.js';
import { WallClock } from './clock/media-clock.js';
import { SteadyTime } from './clock/steady-time.js';
import { CadenceMeter } from './engine/cadence-meter.js';
import { heardPositionS } from './engine/heard-position.js';
import { RecoveryBudget } from './engine/recovery-budget.js';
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

async function fixtureBytes(name: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(new URL(`./testing/fixtures/${name}`, import.meta.url)));
}

/** Serves the DASH fixture the way a web server would, and remembers what was asked for. */
function dashFixtureFetcher(requested: string[]): BytesFetcher {
  return async (url) => {
    requested.push(url.replace('https://media.test/show/', ''));
    return await fixtureBytes(`dash/${url.replace('https://media.test/show/', '')}`);
  };
}

describe('parseManifest', () => {
  // The shape a transcoding server sends: absolute addresses, one video and one audio track.
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT2H4M18S">
<Period start="PT0S" duration="PT2H4M18S">
  <AdaptationSet contentType="video" segmentAlignment="true">
    <Representation id="video" mimeType="video/mp4" codecs="avc1.42001f" bandwidth="0">
      <SegmentTemplate timescale="1" duration="5" initialization="https://cdn.test/t/abc/$RepresentationID$-0.m4s" media="https://cdn.test/t/abc/$RepresentationID$-$Number$.m4s" startNumber="1"/>
    </Representation>
  </AdaptationSet>
  <AdaptationSet contentType="audio" segmentAlignment="true">
    <Representation id="audio" mimeType="audio/mp4" codecs="mp4a.40.2" audioSamplingRate="44100">
      <AudioChannelConfiguration schemeIdUri="urn:x" value="2"/>
      <SegmentTemplate timescale="1" duration="5" initialization="https://cdn.test/t/abc/$RepresentationID$-0.m4s" media="https://cdn.test/t/abc/$RepresentationID$-$Number$.m4s" startNumber="1"/>
    </Representation>
  </AdaptationSet>
</Period>
</MPD>`;

  it('reads the duration and where each track keeps its segments', () => {
    const manifest = parseManifest(xml, 'https://cdn.test/t/abc/full.mpd');
    expect(manifest.durationUs).toBe((2 * 3600 + 4 * 60 + 18) * 1_000_000);
    expect(manifest.video).toMatchObject({
      id: 'video',
      codecs: 'avc1.42001f',
      initUrl: 'https://cdn.test/t/abc/video-0.m4s',
      startNumber: 1,
      segmentDurationUs: 5_000_000,
    });
    expect(manifest.audio?.initUrl).toBe('https://cdn.test/t/abc/audio-0.m4s');
    const video = manifest.video;
    expect(video && segmentUrl(video, 7)).toBe('https://cdn.test/t/abc/video-7.m4s');
  });

  it('resolves relative addresses and padded segment numbers', async () => {
    const text = new TextDecoder().decode(await fixtureBytes('dash/manifest.mpd'));
    const manifest = parseManifest(
      text.replace('$RepresentationID$-$Number$.m4s', 'seg/$Number%05d$.m4s'),
      'https://media.test/show/manifest.mpd',
    );
    expect(manifest.durationUs).toBe(2_000_000);
    expect(manifest.video?.initUrl).toBe('https://media.test/show/0-0.m4s');
    expect(manifest.video?.segmentDurationUs).toBe(1_000_000);
    const video = manifest.video;
    expect(video && segmentUrl(video, 12)).toBe('https://media.test/show/seg/00012.m4s');
  });

  it('says so when the manifest is something it cannot play', () => {
    expect(() => parseManifest('<html></html>', 'https://x.test/a.mpd')).toThrow(VideoError);
    const timeline = xml.replaceAll(' duration="5"', '');
    expect(() => parseManifest(timeline, 'https://x.test/a.mpd')).toThrow(/numbered segments/);
  });
});

describe('DashMedia', () => {
  const MANIFEST = 'https://media.test/show/manifest.mpd';

  it('reads the formats from the setup segments and frames from the numbered ones', async () => {
    const requested: string[] = [];
    const media = await DashMedia.open(MANIFEST, { fetcher: dashFixtureFetcher(requested) });
    expect(media.durationUs).toBe(2_000_000);
    expect(media.video.format).toMatchObject({ codec: 'avc1.64000a', width: 96, height: 64 });
    expect(media.audio?.format).toMatchObject({
      codec: 'mp4a.40.2',
      sampleRate: 44100,
      channels: 1,
    });
    // The first media segment of each track is asked for along with its setup segment.
    expect(requested.sort()).toEqual(['0-0.m4s', '0-1.m4s', '1-0.m4s', '1-1.m4s', 'manifest.mpd']);

    const first = await media.video.read();
    const second = await media.video.read();
    expect(await media.video.read()).toEqual([]);

    // The same frames, sizes and times as the plain MP4 the stream was cut from.
    expect(first).toHaveLength(30);
    expect(second).toHaveLength(30);
    expect(first.slice(0, 3).map((sample) => sample.data.length)).toEqual([2007, 407, 160]);
    expect(first.slice(0, 5).map((sample) => sample.timestampUs)).toEqual([
      0, 100_000, 33_333, 66_667, 166_667,
    ]);
    expect(first.map((sample) => sample.keyframe).indexOf(true, 1)).toBe(15);
    expect(second[0]).toMatchObject({ keyframe: true, timestampUs: 1_000_000 });
  });

  it('opens again from an earlier setup without fetching the setup segments', async () => {
    const first = await DashMedia.open(MANIFEST, { fetcher: dashFixtureFetcher([]) });
    const requested: string[] = [];
    const again = await DashMedia.open(MANIFEST, {
      fetcher: dashFixtureFetcher(requested),
      setup: first.setup,
    });
    expect(requested.sort()).toEqual(['0-1.m4s', '1-1.m4s', 'manifest.mpd']);
    expect(again.video.format).toEqual(first.video.format);
    expect(await again.video.read()).toHaveLength(30);
  });

  it('asks again for a setup segment that hangs once its media has arrived', async () => {
    const requested: string[] = [];
    const fixtures = dashFixtureFetcher(requested);
    let hung = false;
    const media = await DashMedia.open(MANIFEST, {
      fetcher: async (url) => {
        if (url.endsWith('/0-0.m4s') && !hung) {
          hung = true;
          requested.push('0-0.m4s (hangs)');
          return await new Promise<Uint8Array>(() => undefined);
        }
        return await fixtures(url);
      },
    });
    expect(requested).toContain('0-0.m4s (hangs)');
    expect(requested).toContain('0-0.m4s');
    expect(media.video.format).toMatchObject({ width: 96, height: 64 });
  });

  it('reads the sound track the same way', async () => {
    const media = await DashMedia.open(MANIFEST, { fetcher: dashFixtureFetcher([]) });
    const blocks = [];
    for (let batch = await media.audio?.read(); batch && batch.length > 0;) {
      blocks.push(...batch);
      batch = await media.audio?.read();
    }
    // Blocks of 1024 samples at 44.1 kHz. The first is the encoder's run-in and sits just before
    // zero; the plain MP4 has one more at the very end, past the two seconds the manifest declares.
    expect(blocks).toHaveLength(87);
    expect(blocks.every((sample) => sample.keyframe)).toBe(true);
    expect(blocks[0]?.timestampUs).toBe(-23_220);
    expect(blocks[1]?.timestampUs).toBe(0);
    expect(blocks[2]?.durationUs).toBe(23_220);
  });

  it('starts every track from the segment that holds the time after a seek', async () => {
    const requested: string[] = [];
    const media = await DashMedia.open(MANIFEST, { fetcher: dashFixtureFetcher(requested) });
    media.seek(1_400_000);
    const video = await media.video.read();
    const audio = await media.audio?.read();
    expect(requested.slice(-2).sort()).toEqual(['0-2.m4s', '1-2.m4s']);
    expect(requested.filter((name) => name === '0-1.m4s')).toHaveLength(1);
    expect(video[0]?.timestampUs).toBe(1_000_000);
    expect(audio?.[0]?.timestampUs).toBeGreaterThan(900_000);
    expect(audio?.[0]?.timestampUs).toBeLessThan(1_000_000);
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

const FAKE_FORMAT: VideoFormat = {
  codec: 'avc1.42c01f',
  description: undefined,
  width: 2,
  height: 2,
};

/** A stream that hands out one sample a second, its own clock starting at zero. */
function fakeRun(durationUs: number): Media {
  let next = 0;
  const video: TrackReader<VideoFormat> = {
    format: FAKE_FORMAT,
    read: async () => {
      await Promise.resolve();
      if (next * 1_000_000 >= durationUs) {
        return [];
      }
      const sample = {
        data: new Uint8Array(1),
        timestampUs: next * 1_000_000,
        durationUs: 1_000_000,
        keyframe: true,
      };
      next += 1;
      return [sample];
    },
  };
  return { durationUs, video, audio: undefined, seek: () => undefined };
}

describe('RestartingMedia', () => {
  it('reopens the stream on a seek and puts its samples back on the film clock', async () => {
    const opened: number[] = [];
    const media = await RestartingMedia.open(async (startUs) => {
      await Promise.resolve();
      opened.push(startUs);
      return fakeRun(100_000_000 - startUs);
    });
    expect(media.durationUs).toBe(100_000_000);
    expect((await media.video.read())[0]?.timestampUs).toBe(0);

    media.seek(40_000_000);
    expect((await media.video.read())[0]?.timestampUs).toBe(40_000_000);
    expect((await media.video.read())[0]?.timestampUs).toBe(41_000_000);
    expect(opened).toEqual([0, 40_000_000]);
  });

  it('only opens the last of several quick seeks', async () => {
    const opened: number[] = [];
    const media = await RestartingMedia.open(async (startUs) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      opened.push(startUs);
      return fakeRun(100_000_000 - startUs);
    });
    media.seek(10_000_000);
    media.seek(20_000_000);
    media.seek(30_000_000);
    expect((await media.video.read())[0]?.timestampUs).toBe(30_000_000);
    expect(opened).toEqual([0, 30_000_000]);
  });
});

describe('openWith', () => {
  it('opens an address with the first opener that accepts it', async () => {
    const special: MediaOpener = {
      accepts: (url) => url.host === 'special.example',
      open: async () => await Promise.resolve(fakeRun(1)),
    };
    const fallback: MediaOpener = {
      accepts: () => true,
      open: async () => await Promise.resolve(fakeRun(2)),
    };
    const open = openWith([special, fallback]);
    expect((await open('https://special.example/a.mpd')).durationUs).toBe(1);
    expect((await open('https://other.example/a.mpd')).durationUs).toBe(2);
    await expect(openWith([special])('https://other.example/a')).rejects.toBeInstanceOf(VideoError);
  });
});

describe('SteadyTime', () => {
  it('flows evenly through readings that arrive in steps', () => {
    const steady = new SteadyTime();
    // The source only moves every 21 ms, in jumps of 21 ms; it is read every 8 ms.
    const steps: number[] = [];
    let last = steady.sample(0, 0);
    for (let nowMs = 8; nowMs <= 2000; nowMs += 8) {
      const measuredUs = Math.floor(nowMs / 21) * 21_000;
      const value = steady.sample(measuredUs, nowMs);
      steps.push(value - last);
      last = value;
    }
    expect(Math.min(...steps)).toBeGreaterThan(6_000);
    expect(Math.max(...steps)).toBeLessThan(10_000);
    // Still the source's own time in the long run: within a step of it.
    expect(Math.abs(last - 2_000_000)).toBeLessThan(21_000);
  });

  it('follows a real jump at once, and starts afresh after a silence or a reset', () => {
    const steady = new SteadyTime();
    steady.sample(1_000_000, 0);
    expect(steady.sample(5_000_000, 10)).toBe(5_000_000);
    expect(steady.sample(5_400_000, 1000)).toBe(5_400_000);
    steady.reset();
    expect(steady.sample(5_450_000, 1010)).toBe(5_450_000);
  });
});

describe('RecoveryBudget', () => {
  it('allows a few attempts in a window and more once the window has passed', () => {
    const budget = new RecoveryBudget(2, 1000);
    expect(budget.spend(0)).toBe(true);
    expect(budget.spend(100)).toBe(true);
    expect(budget.spend(200)).toBe(false);
    expect(budget.spend(1050)).toBe(true);
  });
});

describe('heardPositionS', () => {
  it('adds the time since the report to the reported position', () => {
    expect(heardPositionS(10, { contextTime: 9.7, performanceTime: 1000 }, 1050)).toBeCloseTo(9.75);
  });

  it('falls back to the handed-over position when there is no usable report', () => {
    expect(heardPositionS(10, {}, 1000)).toBe(10);
    expect(heardPositionS(10, { contextTime: 9, performanceTime: 0 }, 1000)).toBe(10);
  });

  it('holds a stray report to the believable range without ever switching source', () => {
    // A report from before a pause puts the heard position far ahead.
    expect(heardPositionS(10, { contextTime: 9.9, performanceTime: 1000 }, 5000)).toBe(10);
    expect(heardPositionS(10, { contextTime: 2, performanceTime: 1000 }, 1000)).toBe(9.5);
    // Readings either side of any one lag stay close together: nothing to flip between.
    const justInside = heardPositionS(10, { contextTime: 9.751, performanceTime: 1000 }, 1000);
    const justOutside = heardPositionS(10, { contextTime: 9.749, performanceTime: 1000 }, 1000);
    expect(Math.abs(justInside - justOutside)).toBeLessThan(0.01);
  });
});

describe('CadenceMeter', () => {
  it('sums up frame gaps, clock steps and speed, then starts a new stretch', () => {
    const meter = new CadenceMeter();
    for (let turn = 0; turn <= 60; turn++) {
      const nowMs = turn * 10;
      meter.turn(nowMs, nowMs * 1000, true);
      if (turn % 4 === 0) {
        meter.painted(nowMs);
      }
    }
    // One frame comes late.
    meter.turn(690, 690_000, true);
    meter.painted(690);
    const report = meter.take(700, { dropped: 3, stalls: 1 });
    expect(report.frames).toBe(17);
    expect(report.frameGapMs).toEqual({ median: 40, p95: 90, max: 90 });
    expect(report.drawTurnMs.median).toBe(10);
    expect(report.clockSpeed).toBe(1);
    expect(report.clockBackSteps).toBe(0);
    expect(report.dropped).toBe(3);
    expect(report.stalls).toBe(1);

    const next = meter.take(800, { dropped: 5, stalls: 1 });
    expect(next.frames).toBe(0);
    expect(next.dropped).toBe(2);
    expect(next.stalls).toBe(0);
  });

  it('leaves time the clock stood still out of the speed, and counts backward steps', () => {
    const meter = new CadenceMeter();
    meter.turn(0, 0, true);
    meter.turn(10, 10_000, true);
    meter.turn(20, 10_000, false);
    meter.turn(500, 10_000, false);
    meter.turn(510, 10_000, true);
    meter.turn(520, 20_000, true);
    meter.turn(530, 15_000, true);
    const report = meter.take(530, { dropped: 0, stalls: 0 });
    expect(report.clockBackSteps).toBe(1);
    expect(report.clockSpeed).toBe(0.5);
  });
});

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
