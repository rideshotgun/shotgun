import { DashSource } from './dash-source.js';
import { ProgressiveSource } from './progressive-source.js';
import type { VideoSource } from './video-source.js';

/** Picks the reader for an address: a DASH manifest, or otherwise a plain MP4 file. */
export async function openVideoSource(url: string): Promise<VideoSource> {
  if (/\.mpd$/i.test(new URL(url).pathname)) {
    return await DashSource.open(url);
  }
  return await ProgressiveSource.open(url);
}
