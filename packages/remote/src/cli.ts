#!/usr/bin/env node
import { RemoteController } from './controller.js';
import { createTransport } from './create-transport.js';
import type { JsonValue } from './json.js';
import type { DeviceMessage } from './protocol.js';

const USAGE = `Usage: shotgun-remote <code> <command>

Commands:
  logs            Follow everything the device reports
  ping            Check the device is listening
  eval <js>       Run JavaScript in the page and print the result
  reload          Reload the page
  open <url>      Send the page to another URL

Environment:
  SHOTGUN_RELAY   Relay URL: wss:// for an MQTT broker, https:// for an ntfy server
                  (default: a free public MQTT broker)`;

interface Invocation {
  readonly code: string;
  readonly command: string;
  readonly argument: string | undefined;
}

async function main(): Promise<number> {
  const invocation = parseArguments(process.argv.slice(2));
  if (!invocation) {
    console.error(USAGE);
    return 2;
  }
  const controller = new RemoteController({
    code: invocation.code,
    transport: createTransport(process.env.SHOTGUN_RELAY),
    ...(invocation.command === 'logs' ? { replay: '10m' } : {}),
  });
  controller.start();
  await controller.ready();
  try {
    return await run(controller, invocation);
  } finally {
    controller.stop();
  }
}

async function run(controller: RemoteController, invocation: Invocation): Promise<number> {
  switch (invocation.command) {
    case 'logs':
      controller.onMessage((message) => {
        console.log(formatMessage(message));
      });
      return await waitForever();
    case 'ping':
    case 'reload':
      return print(await controller.command(invocation.command));
    case 'eval':
      return print(await controller.command('eval', invocation.argument ?? ''));
    case 'open':
      return print(await controller.command('navigate', invocation.argument ?? ''));
    default:
      console.error(USAGE);
      return 2;
  }
}

function parseArguments(argv: readonly string[]): Invocation | undefined {
  const [code, command, ...rest] = argv;
  if (code === undefined || command === undefined) {
    return undefined;
  }
  return { code, command, argument: rest.length > 0 ? rest.join(' ') : undefined };
}

function print(value: JsonValue): number {
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  return 0;
}

function formatMessage(message: DeviceMessage): string {
  switch (message.kind) {
    case 'hello':
      return `[hello] ${message.data.url} (${message.data.userAgent})`;
    case 'log':
      return message.data.entries.map((entry) => `[${entry.level}] ${entry.text}`).join('\n');
    case 'event':
      return `[event ${message.data.name}] ${JSON.stringify(message.data.payload)}`;
    case 'result':
      return `[result] ${JSON.stringify(message.data)}`;
  }
}

async function waitForever(): Promise<number> {
  return await new Promise<number>(() => {
    // Runs until interrupted.
  });
}

try {
  process.exitCode = await main();
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
