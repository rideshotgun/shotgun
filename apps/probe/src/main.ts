import { FreezeMonitor } from './monitor/freeze-monitor.js';
import { DecodeBenchmarkProbe } from './probes/decode-benchmark-probe.js';
import { EnvironmentProbe } from './probes/environment-probe.js';
import { GraphicsProbe } from './probes/graphics-probe.js';
import { MediaSourceProbe } from './probes/media-source-probe.js';
import type { Probe, ProbeReportEntry } from './probes/probe.js';
import { runProbes } from './probes/probe.js';
import { TransportProbe } from './probes/transport-probe.js';
import { WebCodecsProbe } from './probes/webcodecs-probe.js';
import { MonitorView } from './ui/monitor-view.js';
import { ResultsView } from './ui/results-view.js';

interface ProbeReport {
  readonly generatedAt: string;
  readonly entries: readonly ProbeReportEntry[];
}

const PROBES: readonly Probe[] = [
  new EnvironmentProbe(),
  new WebCodecsProbe(),
  new MediaSourceProbe(),
  new DecodeBenchmarkProbe(),
  new GraphicsProbe(),
  new TransportProbe(),
];

async function main(): Promise<void> {
  const monitorView = new MonitorView(requireElement('monitor'));
  const monitor = new FreezeMonitor(monitorView.stages);
  monitor.subscribe((sample) => {
    monitorView.update(sample);
  });
  await monitor.start();

  const resultsView = new ResultsView(requireElement('results'));
  const entries = await runProbes(PROBES, (entry) => {
    resultsView.add(entry);
  });

  const report: ProbeReport = { generatedAt: new Date().toISOString(), entries };
  requireElement('raw').textContent = JSON.stringify(report, null, 2);
  await sendReport(report);
}

/** When opened as `?report=https://…`, POSTs the report there so results can be read off the car. */
async function sendReport(report: ProbeReport): Promise<void> {
  const target = new URLSearchParams(location.search).get('report');
  if (!target) {
    return;
  }
  try {
    await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    });
  } catch (error: unknown) {
    console.warn('Could not send the report', error);
  }
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing #${id}`);
  }
  return element;
}

main().catch((error: unknown) => {
  requireElement('results').textContent = `Probe failed to start: ${String(error)}`;
});
