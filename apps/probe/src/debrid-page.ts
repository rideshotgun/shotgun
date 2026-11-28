import { generatePairingSecret, RemoteDevice } from '@rideshotgun/remote';
import { renderSVG } from 'uqr';
import { DebridCheck } from './debrid/debrid-check.js';
import { DONE_EVENT, LINE_EVENT, TOKEN_COMMAND } from './debrid/pairing.js';
import { ReportView } from './debrid/report-view.js';
import { relayTransport } from './remote/relay.js';
import { requireElement } from './ui/elements.js';

/**
 * The page that runs the check, typically on the car's screen. A token can be typed here, or sent
 * from a phone: the QR code carries a one-time secret, and the phone uses it to open an encrypted
 * channel to this page and pass the token across.
 */
class DebridPage {
  private readonly report = new ReportView(
    requireElement('results', HTMLElement),
    requireElement('summary', HTMLElement),
  );
  private readonly secret = generatePairingSecret();
  // No console mirroring and no other commands: this channel carries a token and a report, nothing else.
  private readonly device = new RemoteDevice({
    code: this.secret,
    transport: relayTransport(),
    captureConsole: false,
    label: 'debrid-check',
  });
  private running = false;

  public start(): void {
    // The query string is kept so a custom relay (`?relay=`) applies to the phone as well.
    const pairUrl = new URL(`pair.html${location.search}#${this.secret}`, location.href).href;
    const qr = requireElement('qr', HTMLElement);
    qr.innerHTML = renderSVG(pairUrl, { border: 2 });
    qr.dataset.pairUrl = pairUrl;

    this.device.handle(TOKEN_COMMAND, (args) => {
      if (typeof args !== 'string' || args.trim() === '') {
        throw new Error('Expected a token');
      }
      void this.check(args.trim());
      return 'received';
    });
    this.device.start();

    const tokenInput = requireElement('token', HTMLInputElement);
    requireElement('form', HTMLFormElement).addEventListener('submit', (event) => {
      event.preventDefault();
      if (tokenInput.value.trim() !== '') {
        void this.check(tokenInput.value.trim());
      }
    });
  }

  private async check(token: string): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    this.report.clear();
    this.report.status('Token received. Checking…');
    try {
      await new DebridCheck(token, (line) => {
        this.report.add(line);
        this.device.emit(LINE_EVENT, line);
      }).run();
    } finally {
      this.running = false;
      this.device.emit(DONE_EVENT, null);
    }
  }
}

new DebridPage().start();
