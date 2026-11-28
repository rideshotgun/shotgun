const CHECK_INTERVAL_MS = 20_000;
const BUNDLE_PATTERN = /assets\/index-[\w-]+\.js/;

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
    const response = await fetch(`./?t=${Date.now()}`, { cache: 'no-store' });
    const deployed = BUNDLE_PATTERN.exec(await response.text())?.[0];
    if (deployed && deployed !== current) {
      location.reload();
    }
  } catch {
    // Offline: try again next time.
  }
}
