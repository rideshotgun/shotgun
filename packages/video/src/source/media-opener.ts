import { VideoError } from '../errors.js';
import { DashMedia } from './dash-media.js';
import type { Media } from './media.js';
import { ProgressiveMedia } from './progressive-media.js';

/** Turns an address into something playable. What the engine is given to open its `src` with. */
export type OpenMedia = (url: string) => Promise<Media>;

/**
 * One way of opening media. Openers are asked in order and the first that accepts the address opens
 * it, so a plugin can teach the player about a new kind of address without the player knowing it.
 */
export interface MediaOpener {
  /** Whether this opener is the one for the address. */
  accepts(url: URL): boolean;
  open(url: string): Promise<Media>;
}

/** A DASH manifest: numbered segments of fragmented MP4. */
export const dashOpener: MediaOpener = {
  accepts: (url) => /\.mpd$/i.test(url.pathname),
  open: async (url) => await DashMedia.open(url),
};

/** Anything else is taken to be an ordinary MP4 file. */
export const progressiveOpener: MediaOpener = {
  accepts: () => true,
  open: async (url) => await ProgressiveMedia.open(url),
};

export const DEFAULT_MEDIA_OPENERS: readonly MediaOpener[] = [dashOpener, progressiveOpener];

/** Builds the function that opens an address with the first opener that accepts it. */
export function openWith(openers: readonly MediaOpener[]): OpenMedia {
  return async (url) => {
    const parsed = new URL(url);
    const opener = openers.find((candidate) => candidate.accepts(parsed));
    if (!opener) {
      throw new VideoError('unsupported', `Nothing knows how to open ${parsed.host}`);
    }
    return await opener.open(url);
  };
}
