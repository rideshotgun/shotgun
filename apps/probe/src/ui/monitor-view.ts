import type { MonitorSample, MonitorStages } from '../monitor/freeze-monitor.js';

const MAX_EVENTS = 20;
const FROZEN_FPS = 2;
const ALIVE_FPS = 20;

type PageState = 'all-running' | 'native-frozen' | 'everything-frozen' | 'webcodecs-down';

/** Renders the three test stages, their live frame rates, and a log of when the picture changed. */
export class MonitorView {
  public readonly stages: MonitorStages;
  private readonly animationRate = rateValue();
  private readonly nativeRate = rateValue();
  private readonly webCodecsRate = rateValue();
  private readonly verdict = document.createElement('p');
  private readonly events = document.createElement('ol');
  private lastState: PageState | undefined;

  constructor(private readonly root: HTMLElement) {
    this.stages = {
      source: document.createElement('canvas'),
      nativeVideo: document.createElement('video'),
      webCodecs: document.createElement('canvas'),
    };
    this.render();
  }

  public update(sample: MonitorSample): void {
    this.animationRate.textContent = `${sample.animationFps} fps`;
    this.nativeRate.textContent = `${sample.nativeVideoFps} fps`;
    this.webCodecsRate.textContent = `${sample.webCodecsFps} fps`;

    const state = classify(sample);
    this.verdict.textContent = describe(state);
    this.verdict.className = `verdict ${state === 'all-running' ? 'pass' : 'fail'}`;
    if (state !== this.lastState) {
      this.lastState = state;
      this.logEvent(`${sample.at.toLocaleTimeString()}: ${describe(state)}`);
    }
  }

  private render(): void {
    const wrapper = document.createElement('div');
    wrapper.className = 'monitor';

    const stage = document.createElement('div');
    stage.className = 'monitor-stage';
    stage.append(
      caption('Source canvas'),
      this.stages.source,
      caption('Native <video>'),
      this.stages.nativeVideo,
      caption('WebCodecs → canvas'),
      this.stages.webCodecs,
    );

    const rates = document.createElement('div');
    rates.className = 'rates';
    rates.append(
      label('Page painting'),
      this.animationRate,
      label('Native <video>'),
      this.nativeRate,
      label('WebCodecs'),
      this.webCodecsRate,
      this.verdict,
    );

    const log = document.createElement('div');
    log.append(label('Changes'), this.events);
    rates.append(log);

    wrapper.append(stage, rates);
    this.root.replaceChildren(wrapper);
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

function classify(sample: MonitorSample): PageState {
  if (sample.animationFps < FROZEN_FPS) {
    return 'everything-frozen';
  }
  if (sample.webCodecsFps < FROZEN_FPS && sample.animationFps >= ALIVE_FPS) {
    return 'webcodecs-down';
  }
  if (sample.nativeVideoFps < FROZEN_FPS && sample.animationFps >= ALIVE_FPS) {
    return 'native-frozen';
  }
  return 'all-running';
}

function describe(state: PageState): string {
  switch (state) {
    case 'all-running':
      return 'Everything is playing';
    case 'native-frozen':
      return 'Native <video> frozen, canvas still running';
    case 'webcodecs-down':
      return 'WebCodecs path stopped';
    case 'everything-frozen':
      return 'Whole page stopped painting';
  }
}

function rateValue(): HTMLSpanElement {
  const span = document.createElement('span');
  span.textContent = '–';
  return span;
}

function label(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'muted';
  span.textContent = text;
  return span;
}

function caption(text: string): HTMLSpanElement {
  const span = label(text);
  span.style.fontSize = '14px';
  return span;
}
