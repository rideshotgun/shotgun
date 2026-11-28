import { HttpByteSource } from '../bytes/http-byte-source.js';
import { VideoError } from '../errors.js';
import type { VideoTrack } from '../mp4/movie.js';
import { Mp4Demuxer } from '../mp4/mp4-demuxer.js';
import type { EncodedSample } from '../mp4/mp4-demuxer.js';
import type { VideoFormat, VideoSource } from './video-source.js';

const READ_LIMITS = { maxSamples: 90, maxBytes: 8 * 1024 * 1024 };

/** One ordinary MP4 file, read a couple of seconds at a time with HTTP Range requests. */
export class ProgressiveSource implements VideoSource {
  public readonly format: VideoFormat;
  public readonly durationUs: number;
  private cursor = 0;
  private seeks = 0;

  private constructor(
    private readonly demuxer: Mp4Demuxer,
    private readonly track: VideoTrack,
  ) {
    this.format = track;
    this.durationUs = track.samples.endUs;
  }

  public static async open(url: string): Promise<ProgressiveSource> {
    const demuxer = await Mp4Demuxer.open(new HttpByteSource(url));
    const track = demuxer.movie.video[0];
    if (!track) {
      throw new VideoError('unsupported', 'No video track in a codec this player knows');
    }
    return new ProgressiveSource(demuxer, track);
  }

  public seek(timeUs: number): void {
    this.seeks += 1;
    this.cursor = this.track.samples.keyframeFor(timeUs);
  }

  public async read(): Promise<readonly EncodedSample[]> {
    const seeks = this.seeks;
    const from = this.cursor;
    const samples = await this.demuxer.readSamples(this.track, from, READ_LIMITS);
    // A seek while the request was out already moved the cursor: leave it where the seek put it.
    if (seeks === this.seeks) {
      this.cursor = from + samples.length;
    }
    return samples;
  }
}
