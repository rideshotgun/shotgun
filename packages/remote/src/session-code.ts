const TOPIC_PREFIX = 'rideshotgun-';
const STORAGE_KEY = 'shotgun.remote.code';
const CODE_LENGTH = 8;
/** No 0/O, 1/I/L: the code gets read off a screen and typed by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface SessionTopics {
  /** Device → controller. */
  readonly up: string;
  /** Controller → device. */
  readonly down: string;
}

/** The session code is the only secret: anyone who has it can read and command the device. */
export function generateSessionCode(): string {
  const random = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  let code = '';
  for (const value of random) {
    code += CODE_ALPHABET.charAt(value % CODE_ALPHABET.length);
  }
  return code;
}

/** Accepts a code however it was typed: lower case, spaces, dashes. */
export function normalizeSessionCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function topicsFor(code: string): SessionTopics {
  const normalized = normalizeSessionCode(code);
  return { up: `${TOPIC_PREFIX}${normalized}-up`, down: `${TOPIC_PREFIX}${normalized}-down` };
}

export function loadSessionCode(): string | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveSessionCode(code: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // No storage: the session lasts until the page reloads.
  }
}

export function clearSessionCode(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored.
  }
}
