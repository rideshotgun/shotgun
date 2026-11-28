import { DashMedia } from './dash-media.js';
import type { Media } from './media.js';
import { ProgressiveMedia } from './progressive-media.js';

/** Picks the reader for an address: a DASH manifest, or otherwise a plain MP4 file. */
export async function openMedia(url: string): Promise<Media> {
  if (/\.mpd$/i.test(new URL(url).pathname)) {
    return await DashMedia.open(url);
  }
  return await ProgressiveMedia.open(url);
}
