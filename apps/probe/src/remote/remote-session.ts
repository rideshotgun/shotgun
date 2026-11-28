const RELAY_URL = 'https://ntfy.sh';
const TOPIC_PREFIX = 'rideshotgun-probe-';
const STORAGE_KEY = 'shotgun.remote.code';
const CODE_LENGTH = 8;
/** No 0/O, 1/I/L: the code gets read off a car screen and typed by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export type RemoteMessageKind = 'hello' | 'probe' | 'sample';

export interface RemoteMessage {
  readonly kind: RemoteMessageKind;
  readonly at: string;
  readonly data: unknown;
}

/**
 * Opt-in channel that posts this page's results to a public relay topic, so someone helping debug can read
 * them without photos of the screen. The code is the only secret; nothing is sent until a session begins.
 */
export class RemoteSession {
  private constructor(public readonly code: string) {}

  /** Picks up the session this browser started earlier, if any. */
  public static resume(): RemoteSession | undefined {
    const code = readStoredCode();
    return code ? new RemoteSession(code) : undefined;
  }

  public static begin(): RemoteSession {
    const code = generateCode();
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch {
      // Storage unavailable: the session still works until the page reloads.
    }
    return new RemoteSession(code);
  }

  public end(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to clean up.
    }
  }

  public async send(kind: RemoteMessageKind, data: unknown): Promise<void> {
    const message: RemoteMessage = { kind, at: new Date().toISOString(), data };
    try {
      await fetch(`${RELAY_URL}/${TOPIC_PREFIX}${this.code}`, {
        method: 'POST',
        body: JSON.stringify(message),
      });
    } catch {
      // Offline or relay unreachable: results stay on screen.
    }
  }
}

function readStoredCode(): string | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function generateCode(): string {
  const random = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  let code = '';
  for (const value of random) {
    code += CODE_ALPHABET.charAt(value % CODE_ALPHABET.length);
  }
  return code;
}
