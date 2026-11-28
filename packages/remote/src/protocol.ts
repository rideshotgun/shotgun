import { isRecord } from './json.js';
import type { JsonValue } from './json.js';

export const PROTOCOL_VERSION = 1;

export type LogLevel = 'debug' | 'log' | 'info' | 'warn' | 'error';

interface Envelope<Kind extends string, Data> {
  readonly v: typeof PROTOCOL_VERSION;
  readonly id: string;
  readonly kind: Kind;
  /** ISO 8601 time the sender created the message. */
  readonly at: string;
  readonly data: Data;
}

/** First message a device sends after it connects. */
export interface HelloData {
  readonly url: string;
  readonly userAgent: string;
  /** Names of the commands this device accepts. */
  readonly commands: readonly string[];
  readonly label?: string;
}

export interface LogEntry {
  readonly level: LogLevel;
  readonly at: string;
  readonly text: string;
}

export interface LogData {
  readonly entries: readonly LogEntry[];
}

export interface ResultData {
  /** Id of the command this answers. */
  readonly replyTo: string;
  readonly ok: boolean;
  readonly value?: JsonValue;
  readonly error?: string;
}

/** Application-defined data the page chooses to report. */
export interface EventData {
  readonly name: string;
  readonly payload: JsonValue;
}

export interface CommandData {
  readonly name: string;
  readonly args: JsonValue;
}

export type HelloMessage = Envelope<'hello', HelloData>;
export type LogMessage = Envelope<'log', LogData>;
export type ResultMessage = Envelope<'result', ResultData>;
export type EventMessage = Envelope<'event', EventData>;
export type CommandMessage = Envelope<'command', CommandData>;

/** Messages a device sends up to its controller. */
export type DeviceMessage = HelloMessage | LogMessage | ResultMessage | EventMessage;
/** Messages a controller sends down to a device. */
export type ControllerMessage = CommandMessage;
export type RemoteMessage = DeviceMessage | ControllerMessage;

const DEVICE_KINDS: ReadonlySet<string> = new Set(['hello', 'log', 'result', 'event']);

export function createId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function isEnvelope(value: unknown): value is Envelope<string, Record<string, unknown>> {
  return (
    isRecord(value) &&
    value.v === PROTOCOL_VERSION &&
    typeof value.id === 'string' &&
    typeof value.kind === 'string' &&
    isRecord(value.data)
  );
}

/** Relay topics are public, so everything that arrives is checked before it is trusted. */
export function isCommandMessage(value: unknown): value is CommandMessage {
  return isEnvelope(value) && value.kind === 'command' && typeof value.data.name === 'string';
}

export function isDeviceMessage(value: unknown): value is DeviceMessage {
  return isEnvelope(value) && DEVICE_KINDS.has(value.kind);
}
