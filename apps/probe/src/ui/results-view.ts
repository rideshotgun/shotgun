import type { ProbeReportEntry, ProbeStatus } from '../probes/probe.js';

const ICONS: Readonly<Record<ProbeStatus, string>> = {
  pass: '✓',
  fail: '✕',
  info: 'ℹ',
};

/** Appends one row per finished probe. */
export class ResultsView {
  private started = false;

  constructor(private readonly root: HTMLElement) {}

  public add(entry: ProbeReportEntry): void {
    if (!this.started) {
      this.started = true;
      this.root.replaceChildren();
    }
    const row = document.createElement('div');
    row.className = 'result';

    const icon = document.createElement('span');
    icon.className = entry.status;
    icon.textContent = ICONS[entry.status];

    const title = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = entry.label;
    const summary = document.createElement('div');
    summary.className = entry.status;
    summary.textContent = entry.summary;
    title.append(name, summary);

    row.append(icon, title);
    if (entry.details) {
      const details = document.createElement('div');
      details.className = 'result-details';
      details.textContent = JSON.stringify(entry.details, null, 2);
      row.append(details);
    }
    this.root.append(row);
  }
}
