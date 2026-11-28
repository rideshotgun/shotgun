import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

interface StoredMessage {
  readonly id: string;
  readonly time: number;
  readonly event: 'message';
  readonly topic: string;
  readonly message: string;
}

/** A minimal stand-in for an ntfy server: POST to publish, GET `/topic/json` to stream. */
export class FakeRelay {
  private readonly server: Server;
  private readonly messages: StoredMessage[] = [];
  private readonly streams = new Map<ServerResponse, string>();

  constructor() {
    this.server = createServer((request, response) => {
      void this.route(request, response);
    });
  }

  public async start(port = 0): Promise<string> {
    await new Promise<void>((resolve) => {
      this.server.listen(port, '127.0.0.1', resolve);
    });
    const address = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${address.port}`;
  }

  public async stop(): Promise<void> {
    this.dropStreams();
    await new Promise<void>((resolve) => {
      this.server.close(() => {
        resolve();
      });
    });
  }

  /** Cuts every open stream, the way a flaky connection would. */
  public dropStreams(): void {
    for (const response of this.streams.keys()) {
      response.destroy();
    }
    this.streams.clear();
  }

  private async route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('Access-Control-Allow-Origin', '*');
    const url = new URL(request.url ?? '/', 'http://relay');
    const [topic = '', suffix] = url.pathname.slice(1).split('/');
    if (request.method === 'POST') {
      const stored = this.store(topic, await readBody(request));
      response.end(JSON.stringify(stored));
      return;
    }
    if (request.method === 'GET' && suffix === 'json') {
      this.stream(topic, url.searchParams.get('since'), response);
      return;
    }
    response.statusCode = 404;
    response.end();
  }

  private store(topic: string, message: string): StoredMessage {
    const stored: StoredMessage = {
      id: `m${this.messages.length + 1}`,
      time: Math.floor(Date.now() / 1000),
      event: 'message',
      topic,
      message,
    };
    this.messages.push(stored);
    for (const [response, subscribedTopic] of this.streams) {
      if (subscribedTopic === topic) {
        response.write(`${JSON.stringify(stored)}\n`);
      }
    }
    return stored;
  }

  private stream(topic: string, since: string | null, response: ServerResponse): void {
    response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    response.write(`${JSON.stringify({ id: 'open', event: 'open', topic })}\n`);
    for (const stored of this.replay(topic, since)) {
      response.write(`${JSON.stringify(stored)}\n`);
    }
    this.streams.set(response, topic);
    response.on('close', () => {
      this.streams.delete(response);
    });
  }

  private replay(topic: string, since: string | null): StoredMessage[] {
    if (since === null) {
      return [];
    }
    const forTopic = this.messages.filter((stored) => stored.topic === topic);
    const index = forTopic.findIndex((stored) => stored.id === since);
    return index >= 0 ? forTopic.slice(index + 1) : forTopic;
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}
