import { VideoError } from '../errors.js';
import { childrenNamed, parseXml } from './xml.js';
import type { XmlElement } from './xml.js';

const MICROSECONDS = 1_000_000;

/** One encoding of the video or the audio, cut into numbered segments of equal length. */
export interface DashRepresentation {
  readonly id: string;
  /** RFC 6381 codec string as the manifest states it. */
  readonly codecs: string;
  readonly initUrl: string;
  /** Segment address with `$Number$` still in it. */
  readonly mediaTemplate: string;
  readonly startNumber: number;
  readonly segmentDurationUs: number;
}

/** The parts of a DASH manifest this player uses. */
export interface DashManifest {
  readonly durationUs: number;
  readonly video: DashRepresentation | undefined;
  readonly audio: DashRepresentation | undefined;
}

/**
 * Reads a static DASH manifest whose segments are numbered and equally long (`SegmentTemplate` with
 * `duration`). That covers on-demand streams from most remuxing and transcoding servers. Manifests
 * that list every segment's length (`SegmentTimeline`) are not supported yet.
 */
export function parseManifest(xml: string, manifestUrl: string): DashManifest {
  const mpd = parseXml(xml);
  if (mpd?.name !== 'MPD') {
    throw new VideoError('malformed', 'Not a DASH manifest');
  }
  const period = childrenNamed(mpd, 'Period')[0];
  if (!period) {
    throw new VideoError('malformed', 'DASH manifest has no Period');
  }
  const durationUs = parseDuration(
    mpd.attributes.mediaPresentationDuration ?? period.attributes.duration ?? '',
  );
  const sets = childrenNamed(period, 'AdaptationSet');
  return {
    durationUs,
    video: firstRepresentation(sets, 'video', manifestUrl),
    audio: firstRepresentation(sets, 'audio', manifestUrl),
  };
}

/** The address of segment number `number` of a representation. */
export function segmentUrl(representation: DashRepresentation, number: number): string {
  return representation.mediaTemplate.replace(
    /\$Number(?:%0(\d+)d)?\$/g,
    (_whole, width: string | undefined) => String(number).padStart(Number(width ?? 0), '0'),
  );
}

function firstRepresentation(
  sets: readonly XmlElement[],
  kind: 'video' | 'audio',
  manifestUrl: string,
): DashRepresentation | undefined {
  for (const set of sets) {
    for (const representation of childrenNamed(set, 'Representation')) {
      const mimeType = representation.attributes.mimeType ?? set.attributes.mimeType ?? '';
      const contentType = set.attributes.contentType ?? mimeType.split('/')[0];
      if (contentType !== kind) {
        continue;
      }
      const template =
        childrenNamed(representation, 'SegmentTemplate')[0] ??
        childrenNamed(set, 'SegmentTemplate')[0];
      if (template) {
        return readRepresentation(representation, set, template, manifestUrl);
      }
    }
  }
  return undefined;
}

function readRepresentation(
  representation: XmlElement,
  set: XmlElement,
  template: XmlElement,
  manifestUrl: string,
): DashRepresentation {
  const id = representation.attributes.id ?? '';
  const { initialization, media, duration, timescale, startNumber } = template.attributes;
  if (initialization === undefined || media === undefined || duration === undefined) {
    throw new VideoError(
      'unsupported',
      'DASH manifest does not use fixed-length numbered segments',
    );
  }
  const resolve = (address: string): string =>
    new URL(address.replaceAll('$RepresentationID$', id), manifestUrl).href;
  return {
    id,
    codecs: representation.attributes.codecs ?? set.attributes.codecs ?? '',
    initUrl: resolve(initialization),
    // `$` survives URL resolution, so `$Number$` is still there to fill in per segment.
    mediaTemplate: resolve(media),
    startNumber: Number(startNumber ?? 1),
    segmentDurationUs: Math.round((Number(duration) / Number(timescale ?? 1)) * MICROSECONDS),
  };
}

/** ISO 8601 durations as manifests write them: `PT2H4M18S`, `PT2.0S`. */
function parseDuration(text: string): number {
  const match = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(text);
  if (!match) {
    throw new VideoError('malformed', 'DASH manifest does not say how long the stream is');
  }
  const [, hours = '0', minutes = '0', seconds = '0'] = match;
  return Math.round((Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * MICROSECONDS);
}
