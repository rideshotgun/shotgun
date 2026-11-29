import type { BytesFetcher } from './fetch-bytes.js';

/**
 * Lets a download be started before anyone is ready to use it. A later request for the same address
 * picks up the download already under way instead of starting another.
 */
export class Prefetcher {
  private readonly started = new Map<string, Promise<Uint8Array>>();

  constructor(private readonly fetcher: BytesFetcher) {}

  /** Starts fetching `url` now. Any failure is kept for whoever asks for it later. */
  public prefetch(url: string): void {
    if (this.started.has(url)) {
      return;
    }
    const download = this.fetcher(url);
    // Nobody is waiting yet, so a failure must not count as unhandled.
    download.catch(() => undefined);
    this.started.set(url, download);
  }

  /**
   * Waits for the download `prefetch` started for `url` to finish, without taking it: it stays for
   * whoever fetches it. Resolves at once when no such download is under way, and whatever its outcome.
   */
  public async peek(url: string): Promise<void> {
    await this.started.get(url)?.catch(() => undefined);
  }

  /** Fetches `url`, or hands over the download `prefetch` already started for it. */
  public readonly fetch: BytesFetcher = async (url) => {
    const download = this.started.get(url);
    if (download) {
      this.started.delete(url);
      return await download;
    }
    return await this.fetcher(url);
  };
}
