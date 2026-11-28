import type {
  MessageListener,
  RelayTransport,
  SubscribeOptions,
  Subscription,
} from './transport.js';

/** Letters, digits and dashes only: valid as an ntfy topic and as an MQTT topic. */
const TOPIC_PREFIX = 'rideshotgun-';
const KEY_DERIVATION_SALT = 'rideshotgun-remote-v1';
/** Slow on purpose: makes guessing a session code from traffic seen on a public relay impractical. */
const KEY_DERIVATION_ROUNDS = 150_000;
const TOPIC_ID_BYTES = 12;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

export interface SessionTopics {
  /** Device → controller. */
  readonly up: string;
  /** Controller → device. */
  readonly down: string;
}

/** A private channel over a public relay: topic names and encryption key both come from the code. */
export interface Session {
  readonly topics: SessionTopics;
  readonly transport: RelayTransport;
}

/**
 * Derives the session's topics and key from its code, so someone watching the relay sees neither the
 * code nor the messages.
 */
export async function openSession(code: string, transport: RelayTransport): Promise<Session> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(normalizeSessionCode(code)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: new TextEncoder().encode(KEY_DERIVATION_SALT),
        iterations: KEY_DERIVATION_ROUNDS,
      },
      material,
      (TOPIC_ID_BYTES + KEY_BYTES) * 8,
    ),
  );
  const topicId = Array.from(derived.subarray(0, TOPIC_ID_BYTES), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const key = await crypto.subtle.importKey(
    'raw',
    derived.slice(TOPIC_ID_BYTES),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );
  return {
    topics: { up: `${TOPIC_PREFIX}${topicId}-up`, down: `${TOPIC_PREFIX}${topicId}-down` },
    transport: new EncryptedTransport(transport, key),
  };
}

/** Accepts a code however it was typed: lower case, spaces, dashes. */
export function normalizeSessionCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Encrypts every body on the way out and drops anything that does not decrypt on the way in. */
class EncryptedTransport implements RelayTransport {
  constructor(
    private readonly inner: RelayTransport,
    private readonly key: CryptoKey,
  ) {}

  public async publish(topic: string, body: string): Promise<void> {
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: nonce },
        this.key,
        new TextEncoder().encode(body),
      ),
    );
    await this.inner.publish(topic, toBase64(nonce) + toBase64(sealed));
  }

  public subscribe(
    topic: string,
    listener: MessageListener,
    options?: SubscribeOptions,
  ): Subscription {
    // Decryption is asynchronous; chaining keeps bodies in arrival order.
    let previous = Promise.resolve();
    return this.inner.subscribe(
      topic,
      (body) => {
        previous = previous.then(async () => {
          const opened = await this.open(body);
          if (opened !== undefined) {
            listener(opened);
          }
        });
      },
      options,
    );
  }

  private async open(body: string): Promise<string | undefined> {
    try {
      const nonceLength = toBase64(new Uint8Array(NONCE_BYTES)).length;
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(body.slice(0, nonceLength)) },
        this.key,
        fromBase64(body.slice(nonceLength)),
      );
      return new TextDecoder().decode(plain);
    } catch {
      return undefined;
    }
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
