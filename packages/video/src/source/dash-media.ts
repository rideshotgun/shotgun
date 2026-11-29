import { fetchBytes } from '../bytes/fetch-bytes.js';
import type { BytesFetcher } from '../bytes/fetch-bytes.js';
import { Prefetcher } from '../bytes/prefetcher.js';
import { parseManifest, segmentUrl } from '../dash/manifest.js';
import type { DashManifest, DashRepresentation } from '../dash/manifest.js';
import { VideoError } from '../errors.js';
import { parseFragments, readFragmentDefaults } from '../mp4/fragments.js';
import type { FragmentTrack } from '../mp4/fragments.js';
import type { AudioTrack, Track, VideoTrack } from '../mp4/movie.js';
import { parseMovie } from '../mp4/movie-parser.js';
import type { EncodedSample } from '../mp4/mp4-demuxer.js';
import type { AudioFormat, Media, TrackReader, VideoFormat } from './media.js';

/** One track of a DASH stream: numbered segments of fragmented MP4, fetched one at a time. */
class DashTrack<Format> implements TrackReader<Format> {
  private segment = 0;
  private seeks = 0;

  constructor(
    public readonly format: Format,
    private readonly durationUs: number,
    private readonly representation: DashRepresentation,
    private readonly track: FragmentTrack,
    private readonly fetcher: BytesFetcher,
  ) {}

  public seek(timeUs: number): void {
    this.seeks += 1;
    // Every segment starts with a keyframe, so the segment holding the time is where to start.
    this.segment = Math.max(0, Math.floor(timeUs / this.representation.segmentDurationUs));
  }

  public async read(): Promise<readonly EncodedSample[]> {
    const seeks = this.seeks;
    const segment = this.segment;
    if (segment * this.representation.segmentDurationUs >= this.durationUs) {
      return [];
    }
    const url = segmentUrl(this.representation, this.representation.startNumber + segment);
    const samples = parseFragments(await this.fetcher(url), this.track);
    if (seeks === this.seeks) {
      this.segment = segment + 1;
    }
    return samples;
  }
}

/** A track's setup segment, parsed: its format and how to read its fragments. */
interface OpenedTrack<Parsed extends Track> {
  readonly parsed: Parsed;
  readonly fragments: FragmentTrack;
}

/**
 * What the setup segments of a stream said. A stream that is opened again in the same format can be
 * given this back, and then its setup segments are not fetched a second time.
 */
export interface DashSetup {
  readonly video: OpenedTrack<VideoTrack>;
  readonly audio: OpenedTrack<AudioTrack> | undefined;
}

export interface DashOpenOptions {
  /** How to fetch the manifest and segments. */
  readonly fetcher?: BytesFetcher;
  /** The setup of an earlier opening of the same stream, to reuse. */
  readonly setup?: DashSetup;
}

/** How long a setup segment may lag behind its track's first media segment before it is asked for again. */
const SETUP_GRACE_MS = 1500;

/** A DASH stream: a manifest, a setup segment per track, then numbered media segments. */
export class DashMedia implements Media {
  private constructor(
    public readonly durationUs: number,
    /** What the setup segments said, for opening the same stream again without fetching them. */
    public readonly setup: DashSetup,
    public readonly video: DashTrack<VideoFormat>,
    public readonly audio: DashTrack<AudioFormat> | undefined,
  ) {}

  public static async open(url: string, options: DashOpenOptions = {}): Promise<DashMedia> {
    const source = options.fetcher ?? fetchBytes;
    const manifest = parseManifest(new TextDecoder().decode(await source(url)), url);
    if (!manifest.video) {
      throw new VideoError('unsupported', 'DASH manifest has no video this player can use');
    }
    // The first media segments are asked for straight away. Playback needs them at once anyway, and
    // servers that convert on demand may hold a track's setup segment back until that track's media
    // has been requested.
    const prefetcher = new Prefetcher(source);
    const fetcher = prefetcher.fetch;
    for (const representation of [manifest.video, manifest.audio]) {
      if (representation) {
        prefetcher.prefetch(segmentUrl(representation, representation.startNumber));
      }
    }
    const setup = options.setup ?? (await readSetup(manifest, prefetcher, source));
    const { durationUs } = manifest;
    return new DashMedia(
      durationUs,
      setup,
      new DashTrack<VideoFormat>(
        setup.video.parsed,
        durationUs,
        manifest.video,
        setup.video.fragments,
        fetcher,
      ),
      setup.audio && manifest.audio
        ? new DashTrack<AudioFormat>(
            setup.audio.parsed,
            durationUs,
            manifest.audio,
            setup.audio.fragments,
            fetcher,
          )
        : undefined,
    );
  }

  public seek(timeUs: number): void {
    this.video.seek(timeUs);
    this.audio?.seek(timeUs);
  }
}

/** Fetches and reads the setup segment of every track. */
async function readSetup(
  manifest: DashManifest,
  prefetcher: Prefetcher,
  source: BytesFetcher,
): Promise<DashSetup> {
  const { video: videoPart, audio: audioPart } = manifest;
  if (!videoPart) {
    throw new VideoError('unsupported', 'DASH manifest has no video this player can use');
  }
  const [videoInit, audioInit] = await Promise.all([
    fetchSetup(videoPart, prefetcher, source),
    audioPart ? fetchSetup(audioPart, prefetcher, source) : undefined,
  ]);
  const video = openTrack(videoInit, parseMovie(videoInit).video[0]);
  if (!video) {
    throw new VideoError('unsupported', 'No video track in a codec this player knows');
  }
  const audio = audioInit ? openTrack(audioInit, parseMovie(audioInit).audio[0]) : undefined;
  return { video, audio };
}

/**
 * Fetches one track's setup segment. A server that converts on demand can leave this request hanging
 * for a minute although the track's media is already flowing. So once the first media segment has
 * arrived and the setup segment still has not, it is asked for a second time, and whichever answer
 * comes first is used.
 */
async function fetchSetup(
  representation: DashRepresentation,
  prefetcher: Prefetcher,
  source: BytesFetcher,
): Promise<Uint8Array> {
  const first = source(representation.initUrl);
  const again = (async (): Promise<Uint8Array> => {
    await prefetcher.peek(segmentUrl(representation, representation.startNumber));
    const graceOver = new Promise<boolean>((resolve) => {
      setTimeout(() => {
        resolve(true);
      }, SETUP_GRACE_MS);
    });
    const arrived = first.then(
      () => false,
      () => true,
    );
    const needed = await Promise.race([arrived, graceOver]);
    return needed ? await source(representation.initUrl) : await first;
  })();
  // The second request is only a fallback: if it fails, the first one's outcome stands.
  again.catch(() => undefined);
  first.catch(() => undefined);
  try {
    return await Promise.any([first, again]);
  } catch {
    return await first;
  }
}

function openTrack<Parsed extends Track>(
  init: Uint8Array,
  parsed: Parsed | undefined,
): OpenedTrack<Parsed> | undefined {
  if (!parsed) {
    return undefined;
  }
  return {
    parsed,
    fragments: {
      id: parsed.id,
      timescale: parsed.timescale,
      startTicks: parsed.startTicks,
      defaults: readFragmentDefaults(init, parsed.id),
    },
  };
}
