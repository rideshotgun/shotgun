/** Failure categories a plugin can report. The server maps each to a user-facing message and a retry policy. */
export type PluginErrorCode =
  | 'NOT_FOUND'
  | 'AUTH_REQUIRED'
  | 'AUTH_EXPIRED'
  | 'RATE_LIMITED'
  | 'GEO_BLOCKED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'UNSUPPORTED'
  | 'INVALID_CONFIG';

export interface PluginErrorOptions {
  readonly cause?: unknown;
  /** Seconds the caller should wait before retrying, when the upstream said so. */
  readonly retryAfterSeconds?: number;
}

export class PluginError extends Error {
  public override readonly name = 'PluginError';
  public readonly retryAfterSeconds: number | undefined;

  constructor(
    public readonly code: PluginErrorCode,
    message: string,
    options: PluginErrorOptions = {},
  ) {
    super(message, { cause: options.cause });
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  /** Whether trying the same request again later could succeed. */
  public get retryable(): boolean {
    return this.code === 'RATE_LIMITED' || this.code === 'UPSTREAM_UNAVAILABLE';
  }
}

export function isPluginError(value: unknown): value is PluginError {
  return value instanceof PluginError;
}
