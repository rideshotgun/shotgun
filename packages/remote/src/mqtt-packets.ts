/** Just enough of MQTT 3.1.1 to publish and subscribe at QoS 0 over a WebSocket. */
export const PacketType = {
  Connect: 1,
  ConnAck: 2,
  Publish: 3,
  Subscribe: 8,
  SubAck: 9,
  PingRequest: 12,
  PingResponse: 13,
} as const;

export interface Packet {
  readonly type: number;
  readonly body: Uint8Array;
}

export interface PublishedMessage {
  readonly topic: string;
  readonly payload: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SUBSCRIBE_FLAGS = 0b0010;
const CLEAN_SESSION = 0b0000_0010;
const PROTOCOL_LEVEL = 4;

export function connectPacket(clientId: string, keepAliveSeconds: number): Uint8Array<ArrayBuffer> {
  return packet(
    PacketType.Connect,
    0,
    concat(
      lengthPrefixed('MQTT'),
      Uint8Array.of(PROTOCOL_LEVEL, CLEAN_SESSION, keepAliveSeconds >> 8, keepAliveSeconds & 0xff),
      lengthPrefixed(clientId),
    ),
  );
}

export function subscribePacket(packetId: number, topic: string): Uint8Array<ArrayBuffer> {
  return packet(
    PacketType.Subscribe,
    SUBSCRIBE_FLAGS,
    concat(Uint8Array.of(packetId >> 8, packetId & 0xff), lengthPrefixed(topic), Uint8Array.of(0)),
  );
}

export function publishPacket(topic: string, payload: string): Uint8Array<ArrayBuffer> {
  return packet(PacketType.Publish, 0, concat(lengthPrefixed(topic), encoder.encode(payload)));
}

export function pingPacket(): Uint8Array<ArrayBuffer> {
  return packet(PacketType.PingRequest, 0, new Uint8Array());
}

export function parsePublish(body: Uint8Array): PublishedMessage {
  const topicLength = ((body[0] ?? 0) << 8) | (body[1] ?? 0);
  return {
    topic: decoder.decode(body.subarray(2, 2 + topicLength)),
    payload: decoder.decode(body.subarray(2 + topicLength)),
  };
}

/** Reassembles packets from a byte stream that may split or join them arbitrarily. */
export class PacketReader {
  private buffered: Uint8Array = new Uint8Array();

  public push(chunk: Uint8Array): Packet[] {
    this.buffered = concat(this.buffered, chunk);
    const packets: Packet[] = [];
    for (let next = this.take(); next; next = this.take()) {
      packets.push(next);
    }
    return packets;
  }

  private take(): Packet | undefined {
    const header = this.buffered[0];
    if (header === undefined) {
      return undefined;
    }
    let length = 0;
    let offset = 1;
    for (let shift = 0; ; shift += 7) {
      const byte = this.buffered[offset++];
      if (byte === undefined || shift > 21) {
        return undefined;
      }
      length |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        break;
      }
    }
    if (this.buffered.length < offset + length) {
      return undefined;
    }
    const body = this.buffered.slice(offset, offset + length);
    this.buffered = this.buffered.slice(offset + length);
    return { type: header >> 4, body };
  }
}

function packet(type: number, flags: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const length: number[] = [];
  let remaining = body.length;
  do {
    const byte = remaining & 0x7f;
    remaining >>= 7;
    length.push(remaining > 0 ? byte | 0x80 : byte);
  } while (remaining > 0);
  return concat(Uint8Array.of((type << 4) | flags, ...length), body);
}

function lengthPrefixed(text: string): Uint8Array<ArrayBuffer> {
  const bytes = encoder.encode(text);
  return concat(Uint8Array.of(bytes.length >> 8, bytes.length & 0xff), bytes);
}

function concat(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}
