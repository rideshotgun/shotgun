import { DashMedia, RestartingMedia } from '@rideshotgun/video';
import type { DashSetup, Media, MediaOpener } from '@rideshotgun/video';
import { isStreamAddress, streamFrom } from './stream-address.js';

/**
 * Opens streams from Real-Debrid's streaming servers.
 *
 * Real-Debrid converts a file while it is being watched, so its streams cannot jump ahead: to seek,
 * the stream is asked for again from the new time, and it starts over from there. This opener hands
 * the player a source that does exactly that on every seek.
 *
 * Every restart is in the same format, so the setup segments are read once and reused. That saves
 * two requests on every seek, and they are the two Real-Debrid sometimes leaves hanging for a minute.
 */
export const realDebridOpener: MediaOpener = {
  accepts: isStreamAddress,
  open: async (url) => {
    let setup: DashSetup | undefined;
    return await RestartingMedia.open(async (startUs): Promise<Media> => {
      const address = streamFrom(url, startUs).url;
      const media = await DashMedia.open(address, setup ? { setup } : {});
      setup ??= media.setup;
      return media;
    });
  },
};
