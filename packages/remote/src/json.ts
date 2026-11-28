/** Anything that survives a trip through JSON. */
export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;

export interface JsonObject {
  // A Record alias here would make JsonValue circular.

  [key: string]: JsonValue;
}

/** Converts any value to something JSON can carry, falling back to a description of it. */
export function toJsonValue(value: unknown): JsonValue {
  if (value === undefined) {
    return null;
  }
  try {
    const text = JSON.stringify(value) as string | undefined;
    if (text !== undefined) {
      return JSON.parse(text) as JsonValue;
    }
  } catch {
    // Circular or otherwise unserializable: describe it instead.
  }
  return describeValue(value);
}

/** A readable one-line form of any value, for logs. */
export function describeValue(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'undefined':
      return 'undefined';
    case 'function':
      return `[Function ${value.name || 'anonymous'}]`;
    case 'symbol':
    case 'bigint':
      return value.toString();
    default:
      break;
  }
  if (value instanceof Error) {
    return value.stack ?? `${value.name}: ${value.message}`;
  }
  try {
    const text = JSON.stringify(value) as string | undefined;
    if (text !== undefined) {
      return text;
    }
  } catch {
    // Circular structure.
  }
  return '[unserializable value]';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
