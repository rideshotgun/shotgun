import type { MonitorSample, MonitorStages } from '../monitor/freeze-monitor.js';

const MAX_EVENTS = 20;
const FROZEN_FPS = 2;
const ALIVE_FPS = 20;

type PageState = 'running' | 'browser-paused' | 'webcodecs-down' | 'everything-frozen';

interface StageCard {
  readonly element: HTMLElement;
  readonly rate: HTMLElement;
}

/** Renders each test picture with its live rate underneath, and a log of when things changed. */
export class MonitorView {
  public readonly stages: MonitorStages;
  private readonly sourceCard: StageCard;
  private readonly nativeCard: StageCard;
  private readonly copyCard: StageCard;
  private readonly clipCard: StageCard;
  private readonly webCodecsCard: StageCard;
  private readonly pauses = document.createElement('p');
  private readonly verdict = document.createElement('p');
  private readonly events = document.createElement('ol');
  private lastState: PageState | undefined;
  private lastPauses = 0;

  constructor(private readonly root: HTMLElement) {
    this.stages = {
      source: document.createElement('canvas'),
      nativeVideo: document.createElement('video'),
      videoCopy: document.createElement('canvas'),
      clipVideo: document.createElement('video'),
      webCodecs: document.createElement('canvas'),
    };
    this.sourceCard = stageCard('1. Source canvas', this.stages.source);
    this.nativeCard = stageCard('2. Live <video>', this.stages.nativeVideo);
    this.copyCard = stageCard('3. Live <video> → canvas', this.stages.videoCopy);
    this.clipCard = stageCard('4. File <video> (loop)', this.stages.clipVideo);
    this.webCodecsCard = stageCard('5. WebCodecs → canvas', this.stages.webCodecs);
    this.render();
  }

  public update(sample: MonitorSample): void {
    this.sourceCard.rate.textContent = `${sample.animationFps} fps`;
    this.nativeCard.rate.textContent = `${sample.nativeVideoFps} fps reported`;
    this.copyCard.rate.textContent = `${sample.videoCopyFps} new pictures/s`;
    this.clipCard.rate.textContent = `${sample.clipFps} fps reported`;
    this.webCodecsCard.rate.textContent = `${sample.webCodecsFps} fps`;
    this.pauses.textContent = `Videos paused by the browser: ${sample.browserPauses}`;

    const state = classify(sample, this.lastPauses);
    this.lastPauses = sample.browserPauses;
    this.verdict.textContent = describe(state);
    this.verdict.className = `verdict ${state === 'running' ? 'pass' : 'fail'}`;
    if (state !== this.lastState) {
      this.lastState = state;
      this.logEvent(`${sample.at.toLocaleTimeString()}: ${describe(state)}`);
    }
  }

  private render(): void {
    const grid = document.createElement('div');
    grid.className = 'stages';
    grid.append(
      this.sourceCard.element,
      this.nativeCard.element,
      this.copyCard.element,
      this.clipCard.element,
      this.webCodecsCard.element,
    );

    const status = document.createElement('div');
    status.className = 'status';
    const changes = document.createElement('p');
    changes.className = 'muted';
    changes.textContent = 'Changes';
    status.append(this.verdict, this.pauses, changes, this.events);

    this.root.replaceChildren(grid, status);
  }

  private logEvent(text: string): void {
    const item = document.createElement('li');
    item.textContent = text;
    this.events.prepend(item);
    while (this.events.children.length > MAX_EVENTS) {
      this.events.lastElementChild?.remove();
    }
  }
}

function classify(sample: MonitorSample, previousPauses: number): PageState {
  if (sample.animationFps < FROZEN_FPS) {
    return 'everything-frozen';
  }
  if (sample.webCodecsFps < FROZEN_FPS && sample.animationFps >= ALIVE_FPS) {
    return 'webcodecs-down';
  }
  if (sample.browserPauses > previousPauses) {
    return 'browser-paused';
  }
  return 'running';
}

function describe(state: PageState): string {
  switch (state) {
    case 'running':
      return 'Decoders running. Compare the pictures by eye.';
    case 'browser-paused':
      return 'The browser paused a <video>';
    case 'webcodecs-down':
      return 'WebCodecs path stopped';
    case 'everything-frozen':
      return 'Whole page stopped painting';
  }
}

function stageCard(title: string, media: HTMLElement): StageCard {
  const element = document.createElement('figure');
  element.className = 'stage';
  const caption = document.createElement('figcaption');
  caption.textContent = title;
  const rate = document.createElement('div');
  rate.className = 'rate';
  rate.textContent = '–';
  element.append(caption, media, rate);
  return { element, rate };
}
