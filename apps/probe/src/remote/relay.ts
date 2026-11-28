import { NtfyTransport } from '@rideshotgun/remote';

/** The relay to use: ntfy.sh, or your own ntfy server when the page is opened with `?relay=https://…`. */
export function relayTransport(): NtfyTransport {
  const custom = new URLSearchParams(location.search).get('relay');
  return new NtfyTransport(custom ?? undefined);
}
