import type { RemoteDevice } from './device.js';
import type { JsonValue } from './json.js';

/** Long enough for the reply to leave before the page goes away. */
const LEAVE_PAGE_DELAY_MS = 500;

export interface StandardCommandOptions {
  /**
   * Let the controller run arbitrary JavaScript in this page. Only turn this on for sessions the person
   * at the device started on purpose: anyone holding the session code gets the same power.
   */
  readonly allowEval?: boolean;
}

/** Registers the built-in commands: `ping`, `describe`, `recent`, `reload`, `navigate` and, when allowed, `eval`. */
export function registerStandardCommands(
  device: RemoteDevice,
  options: StandardCommandOptions = {},
): void {
  device.handle('ping', () => 'pong');

  device.handle('describe', () => device.announce());

  device.handle('recent', () => device.recentEvents());

  device.handle('reload', () => {
    setTimeout(() => {
      location.reload();
    }, LEAVE_PAGE_DELAY_MS);
    return 'reloading';
  });

  device.handle('navigate', (args) => {
    const url = new URL(requireString(args, 'a URL'), location.href);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('Only http(s) URLs can be opened');
    }
    setTimeout(() => {
      location.assign(url);
    }, LEAVE_PAGE_DELAY_MS);
    return `opening ${url.href}`;
  });

  if (options.allowEval === true) {
    device.handle('eval', async (args) => {
      // Called through an alias so the code runs in global scope, like a console line.
      const evaluate = eval;
      return await (evaluate(requireString(args, 'JavaScript source')) as unknown);
    });
  }
}

function requireString(args: JsonValue, what: string): string {
  if (typeof args !== 'string' || args === '') {
    throw new Error(`Expected ${what}`);
  }
  return args;
}
