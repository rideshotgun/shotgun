import { fetchBytes } from '../bytes/fetch-bytes.js';
import type { BytesFetcher } from '../bytes/fetch-bytes.js';
import { parseManifest, segmentUrl } from '../dash/manifest.js';
import type { DashRepresentation } from '../dash/manifest.js';
import { VideoError } from '../errors.js';
import { parseFragments, readFragmentDefaults } from '../mp4/fragments.js';
import type { FragmentTrack } from '../mp4/fragments.js';
import { parseMovie } from '../mp4/movie-parser.js';
import type { EncodedSample } from '../mp4/mp4-demuxer.js';
import type { VideoFormat, VideoSource } from './video-source.js';

/**
 * A DASH stream: a manifest, one setup segment, then numbered segments of fragmented MP4 fetched one
 * at a time as playback needs them.
 */
export class DashSource implements VideoSource {
  private segment = 0;
  private seeks = 0;

  private constructor(
    public readonly format: VideoFormat,
    public readonly durationUs: number,
    private readonly representation: DashRepresentation,
    private readonly track: FragmentTrack,
    private readonly fetcher: BytesFetcher,
  ) {}

  public static async open(url: string, fetcher: BytesFetcher = fetchBytes): Promise<DashSource> {
    const manifest = parseManifest(new TextDecoder().decode(await fetcher(url)), url);
    const representation = manifest.video;
    if (!representation) {
      throw new VideoError('unsupported', 'DASH manifest has no video this player can use');
    }
    const init = await fetcher(representation.initUrl);
    const video = parseMovie(init).video[0];
    if (!video) {
      throw new VideoError('unsupported', 'No video track in a codec this player knows');
    }
    const track: FragmentTrack = {
      id: video.id,
      timescale: video.timescale,
      startTicks: video.startTicks,
      defaults: readFragmentDefaults(init, video.id),
    };
    return new DashSource(video, manifest.durationUs, representation, track, fetcher);
  }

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
