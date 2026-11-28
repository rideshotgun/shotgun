import {
  clearSessionCode,
  generateSessionCode,
  loadSessionCode,
  registerStandardCommands,
  RemoteDevice,
  saveSessionCode,
} from '@rideshotgun/remote';
import { DriveStateMonitor } from '@rideshotgun/tesla';
import type { DriveState } from '@rideshotgun/tesla';
import { FreezeMonitor } from './monitor/freeze-monitor.js';
import type { MonitorSample } from './monitor/freeze-monitor.js';
import { DecodeBenchmarkProbe } from './probes/decode-benchmark-probe.js';
import { EnvironmentProbe } from './probes/environment-probe.js';
import { GraphicsProbe } from './probes/graphics-probe.js';
import { MediaSourceProbe } from './probes/media-source-probe.js';
import type { Probe, ProbeReportEntry } from './probes/probe.js';
import { runProbes } from './probes/probe.js';
import { TeslaProbe } from './probes/tesla-probe.js';
import { TransportProbe } from './probes/transport-probe.js';
import { WebCodecsProbe } from './probes/webcodecs-probe.js';
import { currentBundle, watchForNewBuild } from './remote/auto-reload.js';
import { relayTransport } from './remote/relay.js';
import { SampleReporter } from './remote/sample-reporter.js';
import { DriveStateView } from './ui/drive-state-view.js';
import { MonitorView } from './ui/monitor-view.js';
import { RemoteView } from './ui/remote-view.js';
import { ResultsView } from './ui/results-view.js';

interface ProbeReport {
  readonly generatedAt: string;
  readonly entries: readonly ProbeReportEntry[];
}

const PROBES: readonly Probe[] = [
  new EnvironmentProbe(),
  new TeslaProbe(),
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
  private device: RemoteDevice | undefined;
  private reporter: SampleReporter | undefined;
  private driveState: DriveState = 'unknown';

  constructor(root: HTMLElement) {
    this.view = new RemoteView(root, {
      start: () => {
        const code = generateSessionCode();
        saveSessionCode(code);
        this.activate(code);
      },
      stop: () => {
        this.deactivate();
      },
    });
    const resumed = loadSessionCode();
    if (resumed === undefined) {
      this.view.showIdle();
    } else {
      this.activate(resumed);
      watchForNewBuild();
    }
  }

  public addEntry(entry: ProbeReportEntry): void {
    this.entries.push(entry);
    this.device?.emit('probe', entry);
  }

  public addSample(sample: MonitorSample): void {
    this.reporter?.report(sample);
  }

  public setDriveState(state: DriveState): void {
    this.driveState = state;
    this.device?.emit('drive-state', state);
  }

  private activate(code: string): void {
    const label = currentBundle();
    const transport = relayTransport();
    const device = new RemoteDevice(
      label === undefined ? { code, transport } : { code, transport, label },
    );
    // The person in the car turned this on, so the helper gets a full console.
    registerStandardCommands(device, { allowEval: true });
    device.handle('drive-state', () => this.driveState);
    device.start();
    this.device = device;
    this.reporter = new SampleReporter(device);
    this.view.showActive(code);
    for (const entry of this.entries) {
      device.emit('probe', entry);
    }
    device.emit('drive-state', this.driveState);
  }

  private deactivate(): void {
    this.device?.stop();
    this.device = undefined;
    this.reporter = undefined;
    clearSessionCode();
    this.view.showIdle();
  }
}

async function main(): Promise<void> {
  const remote = new RemoteReporting(requireElement('remote'));

  const driveStateView = new DriveStateView(requireElement('drive-state'));
  const driveState = new DriveStateMonitor();
  driveState.onChange((state) => {
    driveStateView.show(state);
    remote.setDriveState(state);
  });
  await driveState.start();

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
