import { DEFAULT_MEDIA_OPENERS, openWith } from './media-opener.js';
import type { OpenMedia } from './media-opener.js';

/** Opens an address with the built-in openers: a DASH manifest, or otherwise a plain MP4 file. */
export const openMedia: OpenMedia = openWith(DEFAULT_MEDIA_OPENERS);
