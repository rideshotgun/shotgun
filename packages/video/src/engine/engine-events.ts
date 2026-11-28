import type { EngineEventName, EngineListener } from './playback-engine.js';

/** The listener list every engine needs. */
export class EngineEvents {
  private readonly listeners = new Set<EngineListener>();

  public subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public emit(event: EngineEventName): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  public clear(): void {
    this.listeners.clear();
  }
}
