import { describe, expect, it } from 'vitest';
import { isStreamAddress, streamFrom } from './stream-address.js';

const STREAM = 'https://3.stream.real-debrid.com/t/FILEID/eng1/none/aac/full.mpd';

describe('isStreamAddress', () => {
  it('accepts DASH streams on the streaming servers and nothing else', () => {
    expect(isStreamAddress(new URL(STREAM))).toBe(true);
    expect(isStreamAddress(new URL(STREAM.replace('.mpd', '.m3u8')))).toBe(false);
    expect(isStreamAddress(new URL('https://example.com/t/FILEID/full.mpd'))).toBe(false);
    expect(isStreamAddress(new URL('https://mia1.download.real-debrid.com/d/FILEID/a.mpd'))).toBe(
      false,
    );
  });
});

describe('streamFrom', () => {
  it('asks for the stream from a whole second on', () => {
    expect(streamFrom(STREAM, 600_400_000)).toEqual({
      url: `${STREAM}?t=600`,
      startUs: 600_000_000,
    });
  });

  it('leaves the address alone at the very start, and replaces an earlier start', () => {
    expect(streamFrom(STREAM, 0)).toEqual({ url: STREAM, startUs: 0 });
    expect(streamFrom(`${STREAM}?t=600`, 900_000)).toEqual({ url: STREAM, startUs: 0 });
    expect(streamFrom(`${STREAM}?t=600`, 30_000_000).url).toBe(`${STREAM}?t=30`);
  });
});
