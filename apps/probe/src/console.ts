import { normalizeSessionCode, RemoteController } from '@rideshotgun/remote';
import type { DeviceMessage, JsonValue } from '@rideshotgun/remote';
import { relayTransport } from './remote/relay.js';

const MAX_LINES = 500;

/** A small web console for a remote session: everything the device reports, and a box to run code on it. */
class ConsolePage {
  private readonly log = requireElement('log');
  private readonly codeInput = requireInput('code');
  private readonly sourceInput = requireInput('source');
  private readonly lines: string[] = [];
  private controller: RemoteController | undefined;

  constructor() {
    requireElement('connect').addEventListener('submit', (event) => {
      event.preventDefault();
      this.connect(this.codeInput.value);
    });
    requireElement('run').addEventListener('submit', (event) => {
      event.preventDefault();
      void this.run(this.sourceInput.value);
    });
    const code = new URLSearchParams(location.search).get('code');
    if (code !== null) {
      this.codeInput.value = code;
      this.connect(code);
    }
  }

  /** Runs a command on the device and returns its result. Also callable from scripts driving this page. */
  public async command(name: string, args: JsonValue = null): Promise<JsonValue> {
    if (!this.controller) {
      throw new Error('Not connected');
    }
    return await this.controller.command(name, args);
  }

  /** Everything printed so far, oldest first. */
  public history(): readonly string[] {
    return this.lines;
  }

  private connect(input: string): void {
    this.controller?.stop();
    const code = normalizeSessionCode(input);
    const controller = new RemoteController({ code, transport: relayTransport(), replay: '10m' });
    controller.onMessage((message) => {
      this.print(describe(message));
    });
    controller.start();
    this.controller = controller;
    this.print(`Listening for ${code}`);
    // Ask a device that is already running to introduce itself.
    controller.command('describe').catch(() => {
      this.print('No device has answered yet');
    });
  }

  private async run(source: string): Promise<void> {
    this.print(`> ${source}`);
    try {
      this.print(`< ${JSON.stringify(await this.command('eval', source))}`);
    } catch (error: unknown) {
      this.print(`! ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private print(line: string): void {
    this.lines.push(line);
    if (this.lines.length > MAX_LINES) {
      this.lines.shift();
    }
    this.log.textContent = this.lines.join('\n');
    this.log.scrollTop = this.log.scrollHeight;
  }
}

function describe(message: DeviceMessage): string {
  const time = new Date(message.at).toLocaleTimeString();
  switch (message.kind) {
    case 'hello':
      return `${time} hello ${message.data.label ?? ''} ${message.data.url}`;
    case 'log':
      return message.data.entries.map((entry) => `${time} ${entry.level} ${entry.text}`).join('\n');
    case 'event':
      return `${time} ${message.data.name} ${JSON.stringify(message.data.payload)}`;
    case 'result':
      return `${time} result ${JSON.stringify(message.data)}`;
  }
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing #${id}`);
  }
  return element;
}

function requireInput(id: string): HTMLInputElement | HTMLTextAreaElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement)) {
    throw new Error(`#${id} is not a text field`);
  }
  return element;
}

declare global {
  interface Window {
    shotgunConsole: ConsolePage;
  }
}

window.shotgunConsole = new ConsolePage();
