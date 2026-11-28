import { FreezeMonitor } from './monitor/freeze-monitor.js';
import type { MonitorSample } from './monitor/freeze-monitor.js';
import { DecodeBenchmarkProbe } from './probes/decode-benchmark-probe.js';
import { EnvironmentProbe } from './probes/environment-probe.js';
import { GraphicsProbe } from './probes/graphics-probe.js';
import { MediaSourceProbe } from './probes/media-source-probe.js';
import type { Probe, ProbeReportEntry } from './probes/probe.js';
import { runProbes } from './probes/probe.js';
import { TransportProbe } from './probes/transport-probe.js';
import { WebCodecsProbe } from './probes/webcodecs-probe.js';
import { currentBundle, watchForNewBuild } from './remote/auto-reload.js';
import { RemoteSession } from './remote/remote-session.js';
import { SampleReporter } from './remote/sample-reporter.js';
import { MonitorView } from './ui/monitor-view.js';
import { RemoteView } from './ui/remote-view.js';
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

/** Wires the opt-in remote session to everything the page measures. */
class RemoteReporting {
  private readonly view: RemoteView;
  private readonly entries: ProbeReportEntry[] = [];
  private session: RemoteSession | undefined;
  private reporter: SampleReporter | undefined;

  constructor(root: HTMLElement) {
    this.view = new RemoteView(root, {
      start: () => {
        this.activate(RemoteSession.begin());
      },
      stop: () => {
        this.deactivate();
      },
    });
    const resumed = RemoteSession.resume();
    if (resumed) {
      this.activate(resumed);
      watchForNewBuild();
    } else {
      this.view.showIdle();
    }
  }

  public addEntry(entry: ProbeReportEntry): void {
    this.entries.push(entry);
    void this.session?.send('probe', entry);
  }

  public addSample(sample: MonitorSample): void {
    this.reporter?.report(sample);
  }

  private activate(session: RemoteSession): void {
    this.session = session;
    this.reporter = new SampleReporter(session);
    this.view.showActive(session.code);
    void session.send('hello', { build: currentBundle(), userAgent: navigator.userAgent });
    for (const entry of this.entries) {
      void session.send('probe', entry);
    }
  }

  private deactivate(): void {
    this.session?.end();
    this.session = undefined;
    this.reporter = undefined;
    this.view.showIdle();
  }
}

async function main(): Promise<void> {
  const remote = new RemoteReporting(requireElement('remote'));

  const monitorView = new MonitorView(requireElement('monitor'));
  const monitor = new FreezeMonitor(monitorView.stages);
  monitor.subscribe((sample) => {
    monitorView.update(sample);
    remote.addSample(sample);
  });
  await monitor.start();

  const resultsView = new ResultsView(requireElement('results'));
  const entries = await runProbes(PROBES, (entry) => {
    resultsView.add(entry);
    remote.addEntry(entry);
  });

  const report: ProbeReport = { generatedAt: new Date().toISOString(), entries };
  requireElement('raw').textContent = JSON.stringify(report, null, 2);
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
