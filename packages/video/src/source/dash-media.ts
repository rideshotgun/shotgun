import { fetchBytes } from '../bytes/fetch-bytes.js';
import type { BytesFetcher } from '../bytes/fetch-bytes.js';
import { Prefetcher } from '../bytes/prefetcher.js';
import { parseManifest, segmentUrl } from '../dash/manifest.js';
import type { DashRepresentation } from '../dash/manifest.js';
import { VideoError } from '../errors.js';
import { parseFragments, readFragmentDefaults } from '../mp4/fragments.js';
import type { FragmentTrack } from '../mp4/fragments.js';
import type { Track } from '../mp4/movie.js';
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

/** A DASH stream: a manifest, a setup segment per track, then numbered media segments. */
export class DashMedia implements Media {
  private constructor(
    public readonly durationUs: number,
    public readonly video: DashTrack<VideoFormat>,
    public readonly audio: DashTrack<AudioFormat> | undefined,
  ) {}

  public static async open(url: string, source: BytesFetcher = fetchBytes): Promise<DashMedia> {
    const manifest = parseManifest(new TextDecoder().decode(await source(url)), url);
    if (!manifest.video) {
      throw new VideoError('unsupported', 'DASH manifest has no video this player can use');
    }
    // The first media segments are asked for together with the setup segments. Playback needs them
    // straight away anyway, and servers that convert on demand may hold a track's setup segment
    // back until that track's media has been requested.
    const prefetcher = new Prefetcher(source);
    const fetcher = prefetcher.fetch;
    for (const representation of [manifest.video, manifest.audio]) {
      if (representation) {
        prefetcher.prefetch(segmentUrl(representation, representation.startNumber));
      }
    }
    const [videoInit, audioInit] = await Promise.all([
      fetcher(manifest.video.initUrl),
      manifest.audio ? fetcher(manifest.audio.initUrl) : undefined,
    ]);
    const video = openTrack(videoInit, parseMovie(videoInit).video[0]);
    if (!video) {
      throw new VideoError('unsupported', 'No video track in a codec this player knows');
    }
    const audio = audioInit ? openTrack(audioInit, parseMovie(audioInit).audio[0]) : undefined;
    const { durationUs } = manifest;
    return new DashMedia(
      durationUs,
      new DashTrack<VideoFormat>(
        video.parsed,
        durationUs,
        manifest.video,
        video.fragments,
        fetcher,
      ),
      audio && manifest.audio
        ? new DashTrack<AudioFormat>(
            audio.parsed,
            durationUs,
            manifest.audio,
            audio.fragments,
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
