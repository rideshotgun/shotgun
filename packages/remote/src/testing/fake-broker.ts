import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { PacketReader, PacketType, parsePublish } from '../mqtt-packets.js';

const CONNACK = Uint8Array.of(0x20, 0x02, 0x00, 0x00);
const PINGRESP = Uint8Array.of(0xd0, 0x00);

/** A minimal MQTT-over-WebSocket broker for tests: QoS 0 publish and exact-topic subscribe. */
export class FakeBroker {
  private readonly server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  private readonly subscriptions = new Map<WebSocket, Set<string>>();
  private readonly stalled = new WeakSet<WebSocket>();
  private accepted = 0;

  constructor() {
    this.server.on('connection', (socket) => {
      this.accept(socket);
    });
  }

  public async start(): Promise<string> {
    if (!this.server.address()) {
      await new Promise<void>((resolve) => {
        this.server.once('listening', resolve);
      });
    }
    const address = this.server.address() as AddressInfo;
    return `ws://127.0.0.1:${address.port}`;
  }

  public async stop(): Promise<void> {
    this.dropConnections();
    await new Promise<void>((resolve) => {
      this.server.close(() => {
        resolve();
      });
    });
  }

  /** Cuts every client off, the way a flaky network would. */
  public dropConnections(): void {
    for (const socket of this.subscriptions.keys()) {
      socket.terminate();
    }
    this.subscriptions.clear();
  }

  /** How many connections have been made in total. */
  public get connectionCount(): number {
    return this.accepted;
  }

  /**
   * Leaves current connections open but stops answering them, the way a mobile network does when it
   * silently loses a connection. New connections work normally.
   */
  public stallConnections(): void {
    for (const socket of this.subscriptions.keys()) {
      this.stalled.add(socket);
    }
  }

  private accept(socket: WebSocket): void {
    const reader = new PacketReader();
    this.accepted += 1;
    this.subscriptions.set(socket, new Set());
    socket.on('message', (data: Buffer) => {
      if (this.stalled.has(socket)) {
        return;
      }
      for (const packet of reader.push(new Uint8Array(data))) {
        this.handle(socket, packet.type, packet.body, new Uint8Array(data));
      }
    });
    socket.on('close', () => {
      this.subscriptions.delete(socket);
    });
  }

  private handle(socket: WebSocket, type: number, body: Uint8Array, raw: Uint8Array): void {
    switch (type) {
      case PacketType.Connect:
        socket.send(CONNACK);
        break;
      case PacketType.Subscribe: {
        const topicLength = ((body[2] ?? 0) << 8) | (body[3] ?? 0);
        const topic = new TextDecoder().decode(body.subarray(4, 4 + topicLength));
        this.subscriptions.get(socket)?.add(topic);
        socket.send(Uint8Array.of(0x90, 0x03, body[0] ?? 0, body[1] ?? 0, 0x00));
        break;
      }
      case PacketType.Publish: {
        const { topic } = parsePublish(body);
        for (const [subscriber, topics] of this.subscriptions) {
          if (topics.has(topic) && !this.stalled.has(subscriber)) {
            subscriber.send(raw);
          }
        }
        break;
      }
      case PacketType.PingRequest:
        socket.send(PINGRESP);
        break;
      default:
        break;
    }
  }
}
