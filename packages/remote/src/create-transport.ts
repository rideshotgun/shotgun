import { MqttTransport, PUBLIC_BROKER_URL } from './mqtt-transport.js';
import { NtfyTransport } from './transport.js';
import type { RelayTransport } from './transport.js';

/**
 * Picks the transport for a relay URL: `wss://` or `ws://` is an MQTT broker, `https://` or `http://`
 * an ntfy server. With no URL it uses a free public broker, so sessions work with nothing to set up.
 */
export function createTransport(relayUrl: string = PUBLIC_BROKER_URL): RelayTransport {
  return /^wss?:/i.test(relayUrl) ? new MqttTransport(relayUrl) : new NtfyTransport(relayUrl);
}
