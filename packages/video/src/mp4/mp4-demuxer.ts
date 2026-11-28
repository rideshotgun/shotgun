import type { ByteSource } from '../bytes/byte-source.js';
import { VideoError } from '../errors.js';
import type { Movie, Track } from './movie.js';
import { readMovieBox } from './movie-locator.js';
import { parseMovie } from './movie-parser.js';

/** One compressed frame or block of audio, ready for a decoder. */
export interface EncodedSample {
  readonly data: Uint8Array;
  readonly timestampUs: number;
  readonly durationUs: number;
  readonly keyframe: boolean;
}

export interface ReadLimits {
  readonly maxSamples: number;
  /** Stop growing the request once it would span more than this, other tracks' data included. */
  readonly maxBytes: number;
}

/** Opens an MP4 and hands out its samples on demand, fetching only the bytes it needs. */
export class Mp4Demuxer {
  private constructor(
    private readonly source: ByteSource,
    public readonly movie: Movie,
  ) {}

  public static async open(source: ByteSource): Promise<Mp4Demuxer> {
    const movie = parseMovie(await readMovieBox(source));
    if (movie.fragmented) {
      throw new VideoError('unsupported', 'Fragmented MP4 is not supported yet');
    }
    return new Mp4Demuxer(source, movie);
  }

  /** Reads a run of consecutive samples starting at `from`, in one request. */
  public async readSamples(
    track: Track,
    from: number,
    limits: ReadLimits,
    signal?: AbortSignal,
  ): Promise<EncodedSample[]> {
    const { samples } = track;
    if (from >= samples.count) {
      return [];
    }
    const start = samples.offset(from);
    let to = from + 1;
    let end = start + samples.size(from);
    while (to < samples.count && to - from < limits.maxSamples) {
      const nextEnd = samples.offset(to) + samples.size(to);
      // A sample stored before the previous one would need a second request: stop the run there.
      if (samples.offset(to) < end || nextEnd - start > limits.maxBytes) {
        break;
      }
      end = nextEnd;
      to += 1;
    }
    const bytes = await this.source.read(start, end, signal);
    if (bytes.length < end - start) {
      throw new VideoError('malformed', 'MP4 ends before its index says it should');
    }
    const result: EncodedSample[] = [];
    for (let index = from; index < to; index++) {
      const begin = samples.offset(index) - start;
      result.push({
        data: bytes.subarray(begin, begin + samples.size(index)),
        timestampUs: samples.presentationUs(index),
        durationUs: samples.durationUs(index),
        keyframe: samples.isKeyframe(index),
      });
    }
    return result;
  }
}
