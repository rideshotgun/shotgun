export interface RemoteViewActions {
  readonly start: () => void;
  readonly stop: () => void;
}

/** The opt-in control for sharing this page's results, and the code to read out once it is on. */
export class RemoteView {
  constructor(
    private readonly root: HTMLElement,
    private readonly actions: RemoteViewActions,
  ) {}

  public showIdle(): void {
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent =
      'Let someone helping you debug see this page’s results and console, and run code on this page, through a public relay. Messages are encrypted with the code, so only people you give it to can connect.';
    this.root.replaceChildren(note, button('Start remote session', this.actions.start));
  }

  public showActive(code: string): void {
    const label = document.createElement('p');
    label.className = 'muted';
    label.textContent = 'Remote session on. Code:';
    const value = document.createElement('p');
    value.className = 'remote-code';
    value.textContent = `${code.slice(0, 4)} ${code.slice(4)}`;
    this.root.replaceChildren(label, value, button('Stop sharing', this.actions.stop));
  }
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  element.addEventListener('click', onClick);
  return element;
}
