const MICROSECONDS = 1_000_000;
const STREAM_HOST = /^\d+\.stream\.real-debrid\.com$/;
/** The query parameter Real-Debrid's own player uses to ask for a stream from a time on, in seconds. */
const START_PARAMETER = 't';

/** Whether an address is a DASH stream on one of Real-Debrid's streaming servers. */
export function isStreamAddress(url: URL): boolean {
  return STREAM_HOST.test(url.host) && /\.mpd$/i.test(url.pathname);
}

/**
 * The address of the same stream starting `startUs` into the film. Real-Debrid starts on whole
 * seconds, so the time is rounded down; `startUs` of the answer says where it will really begin.
 */
export function streamFrom(url: string, startUs: number): StreamStart {
  const seconds = Math.max(0, Math.floor(startUs / MICROSECONDS));
  const address = new URL(url);
  address.searchParams.delete(START_PARAMETER);
  if (seconds > 0) {
    address.searchParams.set(START_PARAMETER, String(seconds));
  }
  return { url: address.href, startUs: seconds * MICROSECONDS };
}

/** A stream address and the point of the film it starts at. */
export interface StreamStart {
  readonly url: string;
  readonly startUs: number;
}
