import type { EncodedSample } from '../mp4/mp4-demuxer.js';
import type { AudioFormat, Media, TrackReader, VideoFormat } from './media.js';

/** Opens the stream so that it begins `startUs` into the film, with its own clock back at zero. */
export type OpenAt = (startUs: number) => Promise<Media>;

/** One run of the stream: what the server is sending now, and where in the film it began. */
interface Run {
  readonly media: Media;
  readonly startUs: number;
}

/** Picks one track out of a run's media. */
type TrackOf<Format> = (media: Media) => TrackReader<Format> | undefined;

/** A track that reads from whichever run is current and puts its samples back on the film's clock. */
class RestartingTrack<Format> implements TrackReader<Format> {
  constructor(
    public readonly format: Format,
    private readonly owner: RestartingMedia,
    private readonly pick: TrackOf<Format>,
  ) {}

  public async read(): Promise<readonly EncodedSample[]> {
    const { media, startUs } = await this.owner.currentRun();
    const samples = (await this.pick(media)?.read()) ?? [];
    return samples.map((sample) => ({ ...sample, timestampUs: sample.timestampUs + startUs }));
  }
}

/**
 * Media that can only be moved by starting it over.
 *
 * Servers that convert a film while it is being watched cannot jump to an arbitrary point of
 * something they have not made yet. To seek, the stream is asked for again "from this time on": it
 * comes back as a new, shorter stream whose clock starts at zero. This wraps such a stream so the
 * rest of the player sees one film with one clock: every seek opens a new run, and the time the run
 * began at is added back onto every sample.
 *
 * The decoders are set up once, from the first run. Every run is expected to be in the same format.
 */
export class RestartingMedia implements Media {
  public readonly video: TrackReader<VideoFormat>;
  public readonly audio: TrackReader<AudioFormat> | undefined;
  private run: Promise<Run>;
  /** Bumped on every seek, so a restart that was overtaken by a later one can step aside. */
  private seeks = 0;

  private constructor(
    private readonly openAt: OpenAt,
    first: Media,
  ) {
    this.durationUs = first.durationUs;
    this.run = Promise.resolve({ media: first, startUs: 0 });
    this.video = new RestartingTrack(first.video.format, this, (media) => media.video);
    this.audio = first.audio
      ? new RestartingTrack(first.audio.format, this, (media) => media.audio)
      : undefined;
  }

  public readonly durationUs: number;

  public static async open(openAt: OpenAt): Promise<RestartingMedia> {
    return new RestartingMedia(openAt, await openAt(0));
  }

  /** The run samples should come from now. Waits while a restart is under way. */
  public async currentRun(): Promise<Run> {
    return await this.run;
  }

  public seek(timeUs: number): void {
    this.seeks += 1;
    this.run = this.restart(this.run, timeUs, this.seeks);
  }

  /**
   * Restarts are done one after another: the server keeps one position per viewer, so two requests
   * racing each other could leave it somewhere other than the last place asked for.
   */
  private async restart(previous: Promise<Run>, timeUs: number, seek: number): Promise<Run> {
    const before = await previous.catch(() => undefined);
    if (seek !== this.seeks && before) {
      // A later seek is already waiting behind this one: skip straight to it.
      return before;
    }
    return { media: await this.openAt(timeUs), startUs: timeUs };
  }
}
