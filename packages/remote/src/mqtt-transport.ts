import {
  connectPacket,
  PacketReader,
  PacketType,
  parsePublish,
  pingPacket,
  publishPacket,
  subscribePacket,
} from './mqtt-packets.js';
import type { MessageListener, RelayTransport, Subscription } from './transport.js';

/** A free public broker: no account and no quota, but shared with everyone, so sessions encrypt. */
export const PUBLIC_BROKER_URL = 'wss://broker.hivemq.com:8884/mqtt';

const KEEP_ALIVE_SECONDS = 60;
const PING_INTERVAL_MS = 15_000;
/** Silence for this many ping intervals means the connection is dead, whatever the socket claims. */
const SILENT_INTERVALS = 2;
const RECONNECT_DELAY_MS = 2000;
const CONNECT_TIMEOUT_MS = 10_000;

export interface MqttTransportOptions {
  /** How often to ping the broker, which is also how fast a dead connection is noticed. */
  readonly pingIntervalMs?: number;
  readonly reconnectDelayMs?: number;
}

/** Publish/subscribe through any MQTT broker that accepts WebSocket connections. */
export class MqttTransport implements RelayTransport {
  private readonly listeners = new Map<string, Set<MessageListener>>();
  private readonly clientId = `shotgun-${Math.random().toString(36).slice(2, 12)}`;
  private socket: WebSocket | undefined;
  private connected = false;
  private waiting: (() => void)[] = [];
  private nextPacketId = 1;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private lastHeardAt = 0;
  private readonly pingIntervalMs: number;
  private readonly reconnectDelayMs: number;

  constructor(
    private readonly url: string = PUBLIC_BROKER_URL,
    options: MqttTransportOptions = {},
  ) {
    this.pingIntervalMs = options.pingIntervalMs ?? PING_INTERVAL_MS;
    this.reconnectDelayMs = options.reconnectDelayMs ?? RECONNECT_DELAY_MS;
  }

  public async publish(topic: string, body: string): Promise<void> {
    await this.whenConnected();
    this.socket?.send(publishPacket(topic, body));
  }

  public subscribe(topic: string, listener: MessageListener): Subscription {
    const listeners = this.listeners.get(topic) ?? new Set<MessageListener>();
    this.listeners.set(topic, listeners);
    listeners.add(listener);
    if (this.connected && listeners.size === 1) {
      this.sendSubscribe(topic);
    }
    this.open();
    return {
      close: () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          this.listeners.delete(topic);
        }
        if (this.listeners.size === 0) {
          this.shutDown();
        }
      },
    };
  }

  private open(): void {
    if (this.socket) {
      return;
    }
    const socket = new WebSocket(this.url, 'mqtt');
    const reader = new PacketReader();
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('open', () => {
      socket.send(connectPacket(this.clientId, KEEP_ALIVE_SECONDS));
    });
    socket.addEventListener('message', (event) => {
      if (!(event.data instanceof ArrayBuffer)) {
        return;
      }
      this.lastHeardAt = Date.now();
      for (const packet of reader.push(new Uint8Array(event.data))) {
        this.handle(packet.type, packet.body);
      }
    });
    socket.addEventListener('close', () => {
      if (this.socket === socket) {
        this.dropped();
      }
    });
    this.socket = socket;
    this.lastHeardAt = Date.now();
    this.pingTimer = setInterval(() => {
      this.checkAlive(socket);
    }, this.pingIntervalMs);
  }

  /**
   * A connection that dies on a mobile network often never closes: the socket stays "open" and just
   * goes quiet. So every interval we ping, and if the broker has said nothing for a while we give up
   * on the socket ourselves. This also covers a connection attempt that never completes.
   */
  private checkAlive(socket: WebSocket): void {
    if (Date.now() - this.lastHeardAt > this.pingIntervalMs * SILENT_INTERVALS) {
      this.dropped();
      socket.close();
      return;
    }
    if (this.connected) {
      socket.send(pingPacket());
    }
  }

  private handle(type: number, body: Uint8Array): void {
    if (type === PacketType.ConnAck && body[1] === 0) {
      this.connected = true;
      for (const topic of this.listeners.keys()) {
        this.sendSubscribe(topic);
      }
      for (const resume of this.waiting.splice(0)) {
        resume();
      }
    } else if (type === PacketType.Publish) {
      const message = parsePublish(body);
      for (const listener of this.listeners.get(message.topic) ?? []) {
        listener(message.payload);
      }
    }
  }

  private sendSubscribe(topic: string): void {
    this.socket?.send(subscribePacket(this.nextPacketId, topic));
    this.nextPacketId = (this.nextPacketId % 0xffff) + 1;
  }

  /** The connection went away on its own: come back if anyone is still listening. */
  private dropped(): void {
    this.reset();
    if (this.listeners.size > 0) {
      this.reconnectTimer = setTimeout(() => {
        this.open();
      }, this.reconnectDelayMs);
    }
  }

  private shutDown(): void {
    const socket = this.socket;
    this.reset();
    clearTimeout(this.reconnectTimer);
    socket?.close();
  }

  private reset(): void {
    clearInterval(this.pingTimer);
    this.socket = undefined;
    this.connected = false;
  }

  private async whenConnected(): Promise<void> {
    if (this.connected) {
      return;
    }
    this.open();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((entry) => entry !== resume);
        reject(new Error('Could not reach the relay'));
      }, CONNECT_TIMEOUT_MS);
      const resume = (): void => {
        clearTimeout(timer);
        resolve();
      };
      this.waiting.push(resume);
    });
  }
}
