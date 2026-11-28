const CHECK_INTERVAL_MS = 20_000;
const BUNDLE_PATTERN = /assets\/\w+-[\w-]+\.js/;

/** Reloads the page when a newer build has been deployed, so a remote session picks up changes by itself. */
export function watchForNewBuild(): void {
  const current = currentBundle();
  if (!current) {
    return;
  }
  window.setInterval(() => {
    void reloadIfChanged(current);
  }, CHECK_INTERVAL_MS);
}

/** The built script this page is running, e.g. `assets/index-abc123.js`. */
export function currentBundle(): string | undefined {
  for (const script of document.scripts) {
    const match = BUNDLE_PATTERN.exec(script.src);
    if (match) {
      return match[0];
    }
  }
  return undefined;
}

async function reloadIfChanged(current: string): Promise<void> {
  try {
    const response = await fetch(`${location.pathname}?t=${Date.now()}`, { cache: 'no-store' });
    const html = await response.text();
    // Only when the page is really there and no longer mentions the script we are running.
    if (response.ok && BUNDLE_PATTERN.test(html) && !html.includes(current)) {
      location.reload();
    }
  } catch {
    // Offline: try again next time.
  }
}
