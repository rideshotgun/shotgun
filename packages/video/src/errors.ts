/**
 * - `network`: the file could not be fetched.
 * - `malformed`: the file is not the MP4 it claims to be.
 * - `unsupported`: a valid file this engine cannot play (codec, container layout, missing browser API).
 * - `decode`: the decoder gave up part-way through.
 */
export type VideoErrorCode = 'network' | 'malformed' | 'unsupported' | 'decode';

export class VideoError extends Error {
  public override readonly name = 'VideoError';

  constructor(
    public readonly code: VideoErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export function toVideoError(error: unknown, fallback: VideoErrorCode): VideoError {
  if (error instanceof VideoError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new VideoError(fallback, message, { cause: error });
}
