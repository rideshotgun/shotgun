import type { DriveState } from '@rideshotgun/tesla';

const LABELS: Readonly<Record<DriveState, string>> = {
  parked: 'Parked: video elements are playing',
  driving: 'Driving: the car is blanking video elements',
  unknown: 'Working out Park or Drive…',
};

/** One line that says what `DriveStateMonitor` currently believes. */
export class DriveStateView {
  private readonly line = document.createElement('p');

  constructor(root: HTMLElement) {
    this.line.className = 'drive-state';
    root.replaceChildren(this.line);
    this.show('unknown');
  }

  public show(state: DriveState): void {
    this.line.textContent = LABELS[state];
    this.line.dataset.state = state;
  }
}
