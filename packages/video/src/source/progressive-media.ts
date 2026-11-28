import { HttpByteSource } from '../bytes/http-byte-source.js';
import { VideoError } from '../errors.js';
import type { Track } from '../mp4/movie.js';
import { Mp4Demuxer } from '../mp4/mp4-demuxer.js';
import type { EncodedSample, ReadLimits } from '../mp4/mp4-demuxer.js';
import type { AudioFormat, Media, TrackReader, VideoFormat } from './media.js';

const VIDEO_LIMITS: ReadLimits = { maxSamples: 90, maxBytes: 8 * 1024 * 1024 };
const AUDIO_LIMITS: ReadLimits = { maxSamples: 200, maxBytes: 8 * 1024 * 1024 };

/** One track of an ordinary MP4 file, read a few seconds at a time with HTTP Range requests. */
class ProgressiveTrack<Format> implements TrackReader<Format> {
  private cursor = 0;
  private seeks = 0;

  constructor(
    public readonly format: Format,
    private readonly demuxer: Mp4Demuxer,
    private readonly track: Track,
    private readonly limits: ReadLimits,
  ) {}

  public seek(timeUs: number): void {
    this.seeks += 1;
    this.cursor = this.track.samples.keyframeFor(timeUs);
  }

  public async read(): Promise<readonly EncodedSample[]> {
    const seeks = this.seeks;
    const from = this.cursor;
    const samples = await this.demuxer.readSamples(this.track, from, this.limits);
    // A seek while the request was out already moved the cursor: leave it where the seek put it.
    if (seeks === this.seeks) {
      this.cursor = from + samples.length;
    }
    return samples;
  }
}

/** An ordinary (non-fragmented) MP4 file at an HTTP address. */
export class ProgressiveMedia implements Media {
  private constructor(
    public readonly durationUs: number,
    public readonly video: ProgressiveTrack<VideoFormat>,
    public readonly audio: ProgressiveTrack<AudioFormat> | undefined,
  ) {}

  public static async open(url: string): Promise<ProgressiveMedia> {
    const demuxer = await Mp4Demuxer.open(new HttpByteSource(url));
    const [video] = demuxer.movie.video;
    const [audio] = demuxer.movie.audio;
    if (!video) {
      throw new VideoError('unsupported', 'No video track in a codec this player knows');
    }
    return new ProgressiveMedia(
      video.samples.endUs,
      new ProgressiveTrack<VideoFormat>(video, demuxer, video, VIDEO_LIMITS),
      audio ? new ProgressiveTrack<AudioFormat>(audio, demuxer, audio, AUDIO_LIMITS) : undefined,
    );
  }

  public seek(timeUs: number): void {
    this.video.seek(timeUs);
    this.audio?.seek(timeUs);
  }
}
