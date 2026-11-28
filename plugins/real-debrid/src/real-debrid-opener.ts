import { DashMedia, RestartingMedia } from '@rideshotgun/video';
import type { MediaOpener } from '@rideshotgun/video';
import { isStreamAddress, streamFrom } from './stream-address.js';

/**
 * Opens streams from Real-Debrid's streaming servers.
 *
 * Real-Debrid converts a file while it is being watched, so its streams cannot jump ahead: to seek,
 * the stream is asked for again from the new time, and it starts over from there. This opener hands
 * the player a source that does exactly that on every seek.
 */
export const realDebridOpener: MediaOpener = {
  accepts: isStreamAddress,
  open: async (url) =>
    await RestartingMedia.open(
      async (startUs) => await DashMedia.open(streamFrom(url, startUs).url),
    ),
};
