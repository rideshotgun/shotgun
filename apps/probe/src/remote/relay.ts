import { createTransport } from '@rideshotgun/remote';
import type { RelayTransport } from '@rideshotgun/remote';

/** The relay to use: the public default, or your own when the page is opened with `?relay=wss://…`. */
export function relayTransport(): RelayTransport {
  const custom = new URLSearchParams(location.search).get('relay');
  return createTransport(custom ?? undefined);
}
