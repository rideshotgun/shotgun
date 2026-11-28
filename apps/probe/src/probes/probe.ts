export type ProbeStatus = 'pass' | 'fail' | 'info';

export type ProbeDetails = Readonly<Record<string, unknown>>;

export interface ProbeResult {
  readonly status: ProbeStatus;
  readonly summary: string;
  readonly details?: ProbeDetails;
}

/** One self-contained capability check. Probes never touch the DOM outside what they create. */
export interface Probe {
  readonly id: string;
  readonly label: string;
  run(): ProbeResult | Promise<ProbeResult>;
}

export interface ProbeReportEntry extends ProbeResult {
  readonly id: string;
  readonly label: string;
  readonly elapsedMs: number;
}

/** Runs probes one at a time so timing-sensitive checks don't compete with each other. */
export async function runProbes(
  probes: readonly Probe[],
  onResult: (entry: ProbeReportEntry) => void,
): Promise<readonly ProbeReportEntry[]> {
  const entries: ProbeReportEntry[] = [];
  for (const probe of probes) {
    const started = performance.now();
    const result = await runSafely(probe);
    const entry: ProbeReportEntry = {
      id: probe.id,
      label: probe.label,
      elapsedMs: Math.round(performance.now() - started),
      ...result,
    };
    entries.push(entry);
    onResult(entry);
  }
  return entries;
}

async function runSafely(probe: Probe): Promise<ProbeResult> {
  try {
    return await probe.run();
  } catch (error: unknown) {
    return {
      status: 'fail',
      summary: 'Probe crashed',
      details: {
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      },
    };
  }
}
