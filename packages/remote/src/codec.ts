import { isRecord } from './json.js';
import type { RemoteMessage } from './protocol.js';

/** Relays cap message size (ntfy.sh: 4 KB), so anything bigger travels in parts. */
const MAX_BODY_CHARS = 3000;
const MAX_PENDING_MESSAGES = 32;

interface MessagePart {
  readonly id: string;
  readonly part: number;
  readonly parts: number;
  readonly chunk: string;
}

/** Turns messages into relay-sized text bodies and back, reassembling split ones. */
export class MessageCodec {
  private readonly pending = new Map<string, (string | undefined)[]>();

  public encode(message: RemoteMessage): string[] {
    const text = toAscii(JSON.stringify(message));
    if (text.length <= MAX_BODY_CHARS) {
      return [text];
    }
    const chunks: string[] = [];
    for (let offset = 0; offset < text.length; offset += MAX_BODY_CHARS) {
      chunks.push(text.slice(offset, offset + MAX_BODY_CHARS));
    }
    return chunks.map((chunk, part) => {
      const envelope: MessagePart = { id: message.id, part, parts: chunks.length, chunk };
      return JSON.stringify(envelope);
    });
  }

  /** Returns the decoded message once it is complete, or `undefined` while parts are still missing. */
  public decode(body: string): unknown {
    const parsed = parseJson(body);
    if (!isMessagePart(parsed)) {
      return parsed;
    }
    const chunks = this.pending.get(parsed.id) ?? new Array<string | undefined>(parsed.parts);
    chunks[parsed.part] = parsed.chunk;
    if (chunks.includes(undefined)) {
      this.remember(parsed.id, chunks);
      return undefined;
    }
    this.pending.delete(parsed.id);
    return parseJson(chunks.join(''));
  }

  private remember(id: string, chunks: (string | undefined)[]): void {
    this.pending.set(id, chunks);
    const oldest = this.pending.keys().next();
    if (this.pending.size > MAX_PENDING_MESSAGES && !oldest.done) {
      this.pending.delete(oldest.value);
    }
  }
}

function isMessagePart(value: unknown): value is MessagePart {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.chunk === 'string' &&
    typeof value.part === 'number' &&
    typeof value.parts === 'number' &&
    Number.isInteger(value.part) &&
    value.part >= 0 &&
    value.part < value.parts &&
    value.parts <= 1000
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Escapes non-ASCII so one character is always one byte and chunks never split a code point. */
function toAscii(json: string): string {
  return json.replace(
    /[\u007f-￿]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}
