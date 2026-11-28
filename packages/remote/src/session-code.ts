const STORAGE_KEY = 'shotgun.remote.code';
const CODE_LENGTH = 8;
/** No 0/O, 1/I/L: the code gets read off a screen and typed by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** The session code is the only secret: anyone who has it can read and command the device. */
export function generateSessionCode(): string {
  const random = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  let code = '';
  for (const value of random) {
    code += CODE_ALPHABET.charAt(value % CODE_ALPHABET.length);
  }
  return code;
}

const PAIRING_SECRET_LENGTH = 26;

/**
 * A code for sessions nobody types: it travels in a link or a QR code, so it can be long enough
 * (about 128 bits) that it cannot be guessed, even by someone recording everything on the relay.
 */
export function generatePairingSecret(): string {
  let secret = '';
  while (secret.length < PAIRING_SECRET_LENGTH) {
    for (const value of crypto.getRandomValues(new Uint8Array(PAIRING_SECRET_LENGTH))) {
      // Skip the few values that would make some letters likelier than others.
      if (value < 248 && secret.length < PAIRING_SECRET_LENGTH) {
        secret += CODE_ALPHABET.charAt(value % CODE_ALPHABET.length);
      }
    }
  }
  return secret;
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
