import { VideoError } from '../errors.js';

/** Downloads something whole. How every small piece of a stream (manifest, segment) is fetched. */
export type BytesFetcher = (url: string) => Promise<Uint8Array>;

export const fetchBytes: BytesFetcher = async (url) => {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error: unknown) {
    throw new VideoError('network', `Could not fetch ${url}`, { cause: error });
  }
  if (!response.ok) {
    throw new VideoError('network', `The server answered ${response.status} for ${url}`);
  }
  return new Uint8Array(await response.arrayBuffer());
};
