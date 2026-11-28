const API = 'https://api.real-debrid.com/rest/1.0';
const READ_TIMEOUT_MS = 15_000;

/** One file from the account's download history. */
interface Download {
  readonly id: string;
  readonly filename: string;
  readonly download: string;
}

/** What happened when the page tried to read one link from script. */
interface Probe {
  readonly readable: boolean;
  readonly detail: string;
  /** The text of the response, for playlists that point at further links. */
  readonly text: string | undefined;
}

type QualityLinks = Readonly<Record<string, string>>;

/** One line of the report. `readable` is undefined for remarks that are not a check. */
export interface CheckLine {
  readonly text: string;
  readonly readable: boolean | undefined;
}

export type CheckLineListener = (line: CheckLine) => void;

/**
 * Finds out which Real-Debrid links a web page may read from script: the API, a direct file link, and
 * each streaming format down to the first piece of video. The token is used for the API calls and
 * appears nowhere in the report.
 */
export class DebridCheck {
  private readonly lines: CheckLine[] = [];

  constructor(
    private readonly token: string,
    private readonly onLine: CheckLineListener,
  ) {}

  /** Runs every check in turn and returns the whole report. */
  public async run(): Promise<readonly CheckLine[]> {
    const downloads = await this.readDownloads();
    const download = downloads[0];
    if (download) {
      this.note(`Using your most recent file: ${download.filename}`);
      this.record('Direct file link', await probe(download.download, true));
      await this.checkStreaming(download);
    }
    return this.lines;
  }

  private async readDownloads(): Promise<readonly Download[]> {
    const result = await this.api('/downloads?limit=5');
    if (!result.readable || result.text === undefined) {
      this.record('Real-Debrid API', result);
      return [];
    }
    const downloads = parseJson(result.text);
    const found = Array.isArray(downloads) ? downloads.filter(isDownload) : [];
    this.record('Real-Debrid API', {
      ...result,
      detail:
        found.length > 0
          ? 'readable'
          : `readable, but no files found: ${result.text.slice(0, 160)}`,
    });
    return found;
  }

  private async checkStreaming(download: Download): Promise<void> {
    const result = await this.api(`/streaming/transcode/${download.id}`);
    const formats = result.text === undefined ? undefined : parseJson(result.text);
    if (!result.readable || !isRecord(formats)) {
      this.record('Streaming links', {
        ...result,
        detail: `${result.detail} ${result.text ?? ''}`.slice(0, 200),
      });
      return;
    }
    for (const [format, links] of Object.entries(formats)) {
      const first = isQualityLinks(links) ? Object.entries(links)[0] : undefined;
      if (!first) {
        this.note(`Streaming (${format}): no link offered`);
        continue;
      }
      const [quality, url] = first;
      await this.checkStream(`Streaming (${format}, ${quality})`, url);
    }
  }

  /** Reads a streaming link and, when it is a playlist, the first thing the playlist points to. */
  private async checkStream(label: string, url: string, depth = 0): Promise<void> {
    const result = await probe(url, false);
    this.record(`${label} on ${hostOf(url)}`, result);
    const next = result.text === undefined ? undefined : firstLinkIn(result.text, url);
    if (next !== undefined && depth < 2) {
      await this.checkStream(`${label}, next piece`, next, depth + 1);
    }
  }

  private async api(path: string): Promise<Probe> {
    return await probe(`${API}${path}`, false, { Authorization: `Bearer ${this.token}` });
  }

  private record(label: string, result: Probe): void {
    const verdict = result.readable ? 'READABLE' : 'BLOCKED ';
    this.add({ text: `${verdict}  ${label}: ${result.detail}`, readable: result.readable });
  }

  private note(text: string): void {
    this.add({ text, readable: undefined });
  }

  private add(line: CheckLine): void {
    this.lines.push(line);
    this.onLine(line);
  }
}

/**
 * Tries to read `url` from script. A link on another site is only readable when its server allows it;
 * when it does not, the browser reports nothing more than "failed to fetch".
 */
async function probe(
  url: string,
  firstByteOnly: boolean,
  headers: Record<string, string> = {},
): Promise<Probe> {
  const abort = new AbortController();
  const timer = window.setTimeout(() => {
    abort.abort();
  }, READ_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: firstByteOnly ? { ...headers, Range: 'bytes=0-0' } : headers,
      signal: abort.signal,
    });
    const type = response.headers.get('Content-Type') ?? 'unknown type';
    const text = isText(type, url) ? await response.text() : undefined;
    return { readable: true, detail: `HTTP ${response.status}, ${type}`, text };
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    return { readable: false, detail: `the browser refused (${reason})`, text: undefined };
  } finally {
    window.clearTimeout(timer);
    // Media links would otherwise keep downloading: the headers were all we wanted.
    abort.abort();
  }
}

function isText(contentType: string, url: string): boolean {
  return /json|mpegurl|dash\+xml|text\/|xml/i.test(contentType) || /\.(m3u8|mpd)(\?|$)/i.test(url);
}

/** The first link inside an HLS or DASH playlist, resolved against the playlist's own address. */
function firstLinkIn(text: string, base: string): string | undefined {
  const hls = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('#'));
  const dash =
    /(?:media|initialization)="([^"]+)"/.exec(text)?.[1] ?? /<BaseURL>([^<]+)</.exec(text)?.[1];
  const found = text.includes('#EXTM3U') ? hls : dash;
  if (found === undefined) {
    return undefined;
  }
  try {
    return new URL(found.replaceAll('&amp;', '&'), base).href;
  } catch {
    return undefined;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'an unknown host';
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDownload(value: unknown): value is Download {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.filename === 'string' &&
    typeof value.download === 'string'
  );
}

function isQualityLinks(value: unknown): value is QualityLinks {
  return isRecord(value) && Object.values(value).every((link) => typeof link === 'string');
}
