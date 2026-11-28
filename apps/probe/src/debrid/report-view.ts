import type { CheckLine } from './debrid-check.js';

/** Shows a check report line by line, plus a plain-text copy that is easy to select and send. */
export class ReportView {
  private readonly texts: string[] = [];

  constructor(
    private readonly list: HTMLElement,
    private readonly summary: HTMLElement,
  ) {}

  public clear(): void {
    this.texts.length = 0;
    this.list.replaceChildren();
    this.summary.textContent = '';
  }

  public add(line: CheckLine): void {
    this.texts.push(line.text);
    const item = document.createElement('li');
    item.className = line.readable === undefined ? 'muted' : line.readable ? 'pass' : 'fail';
    item.textContent = line.text;
    this.list.append(item);
    this.summary.textContent = this.texts.join('\n');
  }

  public status(text: string): void {
    this.add({ text, readable: undefined });
  }
}
