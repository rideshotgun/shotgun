import { RemoteController } from '@rideshotgun/remote';
import type { DeviceMessage, JsonValue } from '@rideshotgun/remote';
import type { CheckLine } from './debrid/debrid-check.js';
import { DONE_EVENT, LINE_EVENT, TOKEN_COMMAND } from './debrid/pairing.js';
import { ReportView } from './debrid/report-view.js';
import { relayTransport } from './remote/relay.js';
import { requireElement } from './ui/elements.js';

const SEND_TIMEOUT_MS = 20_000;

/**
 * The phone side of the QR handoff. The secret arrives in the link's fragment, which the browser never
 * sends to any server; it opens an encrypted channel to the page that showed the code.
 */
class PairPage {
  private readonly report = new ReportView(
    requireElement('results', HTMLElement),
    requireElement('summary', HTMLElement),
  );
  private readonly tokenInput = requireElement('token', HTMLInputElement);
  private readonly button = requireElement('send', HTMLButtonElement);

  public start(): void {
    const secret = location.hash.slice(1);
    if (secret === '') {
      this.report.status('This page opens from the QR code on the other screen. Scan it again.');
      this.button.disabled = true;
      return;
    }
    const controller = new RemoteController({ code: secret, transport: relayTransport() });
    controller.onMessage((message) => {
      this.receive(message);
    });
    controller.start();
    requireElement('form', HTMLFormElement).addEventListener('submit', (event) => {
      event.preventDefault();
      void this.send(controller);
    });
  }

  private async send(controller: RemoteController): Promise<void> {
    const token = this.tokenInput.value.trim();
    if (token === '') {
      return;
    }
    this.button.disabled = true;
    this.report.clear();
    this.report.status('Sending to the other screen…');
    try {
      await controller.command(TOKEN_COMMAND, token, SEND_TIMEOUT_MS);
      this.tokenInput.value = '';
      this.report.status('It has the token. Results will appear here and on that screen.');
    } catch {
      this.report.status(
        'The other screen did not answer. Is the page with the QR code still open?',
      );
      this.button.disabled = false;
    }
  }

  private receive(message: DeviceMessage): void {
    if (message.kind !== 'event') {
      return;
    }
    if (message.data.name === LINE_EVENT && isCheckLine(message.data.payload)) {
      this.report.add(message.data.payload);
    } else if (message.data.name === DONE_EVENT) {
      this.report.status('Done.');
      this.button.disabled = false;
    }
  }
}

function isCheckLine(value: JsonValue): value is JsonValue & CheckLine {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof value.text === 'string'
  );
}

new PairPage().start();
