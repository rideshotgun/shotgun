import { isRecord } from './json.js';
import type { RemoteMessage } from './protocol.js';

/** Relays cap message size (ntfy.sh: 4 KB after encryption), so anything bigger travels in parts. */
const MAX_BODY_CHARS = 2800;
const MAX_PENDING_MESSAGES = 32;

interface MessagePart {
  readonly id: string;
  readonly part: number;
  readonly parts: number;
  readonly chunk: string;
}

/** Turns batches of messages into relay-sized text bodies and back, reassembling split ones. */
export class MessageCodec {
  private readonly pending = new Map<string, (string | undefined)[]>();

  /** Packs the messages into as few bodies as the relay's size limit allows. */
  public encode(messages: readonly RemoteMessage[]): string[] {
    const first = messages[0];
    if (!first) {
      return [];
    }
    const text = toAscii(JSON.stringify(messages));
    if (text.length <= MAX_BODY_CHARS) {
      return [text];
    }
    const chunks: string[] = [];
    for (let offset = 0; offset < text.length; offset += MAX_BODY_CHARS) {
      chunks.push(text.slice(offset, offset + MAX_BODY_CHARS));
    }
    return chunks.map((chunk, part) => {
      const envelope: MessagePart = { id: first.id, part, parts: chunks.length, chunk };
      return JSON.stringify(envelope);
    });
  }

  /** Returns the messages a body completes: none while parts of a split batch are still missing. */
  public decode(body: string): readonly unknown[] {
    const parsed = parseJson(body);
    if (Array.isArray(parsed)) {
      return parsed as unknown[];
    }
    if (!isMessagePart(parsed)) {
      return [];
    }
    const chunks = this.pending.get(parsed.id) ?? new Array<string | undefined>(parsed.parts);
    chunks[parsed.part] = parsed.chunk;
    if (chunks.includes(undefined)) {
      this.remember(parsed.id, chunks);
      return [];
    }
    this.pending.delete(parsed.id);
    const complete = parseJson(chunks.join(''));
    return Array.isArray(complete) ? (complete as unknown[]) : [];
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
