import type { MessageListener, RelayTransport, Subscription } from '../transport.js';

/** An in-process relay for tests: delivers each published body to current subscribers. */
export class MemoryTransport implements RelayTransport {
  public readonly published: string[] = [];
  private readonly topics = new Map<string, Set<MessageListener>>();

  public async publish(topic: string, body: string): Promise<void> {
    await Promise.resolve();
    this.published.push(body);
    for (const listener of this.topics.get(topic) ?? []) {
      listener(body);
    }
  }

  public subscribe(topic: string, listener: MessageListener): Subscription {
    const listeners = this.topics.get(topic) ?? new Set<MessageListener>();
    listeners.add(listener);
    this.topics.set(topic, listeners);
    return {
      close: () => {
        listeners.delete(listener);
      },
    };
  }
}
