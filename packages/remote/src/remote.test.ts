import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageCodec } from './codec.js';
import { registerStandardCommands } from './commands.js';
import { RemoteCommandError, RemoteController } from './controller.js';
import { RemoteDevice } from './device.js';
import type { DeviceMessage, EventMessage } from './protocol.js';
import { MqttTransport } from './mqtt-transport.js';
import { normalizeSessionCode, openSession } from './session.js';
import { PingWatch } from './ping-watch.js';
import { generatePairingSecret } from './session-code.js';
import { FakeBroker } from './testing/fake-broker.js';
import { FakeRelay } from './testing/fake-relay.js';
import { MemoryTransport } from './testing/memory-transport.js';
import { NtfyTransport } from './transport.js';

const CODE = 'ABCD2345';

function eventMessage(payload: string): EventMessage {
  return {
    v: 1,
    id: 'message-1',
    kind: 'event',
    at: '2026-11-28T00:00:00.000Z',
    data: { name: 'test', payload },
  };
}

describe('MessageCodec', () => {
  it('sends a small batch as one body', () => {
    const codec = new MessageCodec();
    const bodies = codec.encode([eventMessage('hi'), eventMessage('there')]);
    expect(bodies).toHaveLength(1);
    expect(new MessageCodec().decode(bodies[0] ?? '')).toEqual([
      eventMessage('hi'),
      eventMessage('there'),
    ]);
  });

  it('splits a large message into relay-sized ASCII parts and reassembles it', () => {
    const message = eventMessage('日本語 ✓ '.repeat(1500));
    const bodies = new MessageCodec().encode([message]);
    expect(bodies.length).toBeGreaterThan(1);
    for (const body of bodies) {
      expect(new TextEncoder().encode(body).length).toBeLessThan(4096);
    }
    const receiver = new MessageCodec();
    const decoded = bodies.map((body) => receiver.decode(body));
    expect(decoded.slice(0, -1).every((messages) => messages.length === 0)).toBe(true);
    expect(decoded.at(-1)).toEqual([message]);
  });

  it('ignores bodies that are not JSON', () => {
    expect(new MessageCodec().decode('not json')).toEqual([]);
    expect(new MessageCodec().decode('{"kind":"event"}')).toEqual([]);
  });
});

describe('sessions', () => {
  it('makes pairing secrets that are long, unambiguous and different every time', () => {
    const first = generatePairingSecret();
    const second = generatePairingSecret();
    expect(first).toMatch(/^[A-HJKMNP-Z2-9]{26}$/);
    expect(second).not.toBe(first);
  });

  it('accepts a code however it was typed', async () => {
    expect(normalizeSessionCode('abcd 2345')).toBe(CODE);
    const typed = await openSession('abcd-2345', new MemoryTransport());
    const exact = await openSession(CODE, new MemoryTransport());
    expect(typed.topics).toEqual(exact.topics);
  });

  it('keeps the code and the messages off the wire', async () => {
    const wire = new MemoryTransport();
    const session = await openSession(CODE, wire);
    const received: string[] = [];
    session.transport.subscribe(session.topics.up, (body) => received.push(body));
    await session.transport.publish(session.topics.up, 'top secret');
    await vi.waitFor(() => {
      expect(received).toEqual(['top secret']);
    });
    expect(session.topics.up).not.toContain(CODE);
    expect(wire.published.join('')).not.toContain('top secret');
  });

  it('cannot read a session opened with a different code', async () => {
    const wire = new MemoryTransport();
    const mine = await openSession(CODE, wire);
    const theirs = await openSession('ZZZZ9999', wire);
    const overheard: string[] = [];
    theirs.transport.subscribe(mine.topics.up, (body) => overheard.push(body));
    await mine.transport.publish(mine.topics.up, 'top secret');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(overheard).toEqual([]);
  });
});

describe('device and controller', () => {
  let transport: MemoryTransport;
  let device: RemoteDevice;
  let controller: RemoteController;
  let received: DeviceMessage[];

  beforeEach(async () => {
    transport = new MemoryTransport();
    device = new RemoteDevice({ code: CODE, transport, captureConsole: false, label: 'build-1' });
    controller = new RemoteController({ code: CODE, transport });
    received = [];
    controller.onMessage((message) => received.push(message));
    controller.start();
    await controller.ready();
  });

  afterEach(() => {
    device.stop();
    controller.stop();
  });

  it('announces itself with the commands it accepts', async () => {
    registerStandardCommands(device);
    device.start();
    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });
    expect(received[0]).toMatchObject({
      kind: 'hello',
      data: { label: 'build-1', commands: ['ping', 'describe', 'recent', 'reload', 'navigate'] },
    });
  });

  it('answers a command', async () => {
    registerStandardCommands(device);
    device.start();
    await expect(controller.command('ping')).resolves.toBe('pong');
  });

  it('replays events to a controller that was not listening when they happened', async () => {
    registerStandardCommands(device);
    device.emit('drive-state', 'driving');
    device.emit('drive-state', 'parked');
    device.start();
    const recent = await controller.command('recent');
    expect(recent).toMatchObject([
      { name: 'drive-state', payload: 'driving' },
      { name: 'drive-state', payload: 'parked' },
    ]);
  });

  it('runs eval only when it was allowed', async () => {
    registerStandardCommands(device, { allowEval: true });
    device.start();
    await expect(controller.command('eval', '6 * 7')).resolves.toBe(42);
    await expect(controller.command('eval', 'Promise.resolve([1, 2])')).resolves.toEqual([1, 2]);
  });

  it('refuses eval by default', async () => {
    registerStandardCommands(device);
    device.start();
    await expect(controller.command('eval', '1')).rejects.toThrow('Unknown command: eval');
  });

  it('reports a failing handler as an error', async () => {
    device.handle('explode', () => {
      throw new TypeError('boom');
    });
    device.start();
    await expect(controller.command('explode')).rejects.toThrow(RemoteCommandError);
    await expect(controller.command('explode')).rejects.toThrow('TypeError: boom');
  });

  it('carries a large result across several parts', async () => {
    const big = 'x'.repeat(20_000);
    device.handle('big', () => big);
    device.start();
    await expect(controller.command('big')).resolves.toBe(big);
    expect(transport.published.length).toBeGreaterThan(6);
  });

  it('times out when no device answers', async () => {
    await expect(controller.command('ping', null, 30)).rejects.toThrow('No answer to ping');
  });

  it('sends a burst of events as one relay request', async () => {
    device.start();
    for (let index = 0; index < 20; index++) {
      device.emit('tick', index);
    }
    await vi.waitFor(() => {
      expect(received.filter((message) => message.kind === 'event')).toHaveLength(20);
    });
    expect(transport.published).toHaveLength(1);
  });

  it('waits and retries when the relay is rate limiting, without losing messages', async () => {
    transport.busyFor = 3;
    device.start();
    device.emit('important', 1);
    await vi.waitFor(() => {
      expect(received.map((message) => message.kind)).toEqual(['hello', 'event']);
    });
    expect(transport.busyFor).toBe(0);
  });

  it('delivers application events', async () => {
    device.start();
    device.emit('sample', { fps: 60 });
    await vi.waitFor(() => {
      expect(received.at(-1)).toMatchObject({
        kind: 'event',
        data: { name: 'sample', payload: { fps: 60 } },
      });
    });
  });

  it('ignores commands that are not well-formed', async () => {
    device.handle('ping', () => 'pong');
    device.start();
    const session = await openSession(CODE, transport);
    await session.transport.publish(session.topics.down, JSON.stringify([{ kind: 'command' }]));
    await session.transport.publish(session.topics.down, 'garbage');
    await transport.publish(session.topics.down, 'not even encrypted');
    await expect(controller.command('ping')).resolves.toBe('pong');
  });
});

describe('console capture', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mirrors console output to the controller in batches', async () => {
    const transport = new MemoryTransport();
    const device = new RemoteDevice({ code: CODE, transport });
    const controller = new RemoteController({ code: CODE, transport });
    const received: DeviceMessage[] = [];
    controller.onMessage((message) => received.push(message));
    controller.start();
    await controller.ready();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    device.start();

    console.warn('low battery', { percent: 12 });
    console.warn(new RangeError('too far'));

    await vi.waitFor(
      () => {
        expect(received.some((message) => message.kind === 'log')).toBe(true);
      },
      { timeout: 4500 },
    );
    const logs = received.filter((message) => message.kind === 'log');
    expect(logs).toHaveLength(1);
    expect(logs[0]?.data.entries.map((entry) => entry.level)).toEqual(['warn', 'warn']);
    expect(logs[0]?.data.entries[0]?.text).toBe('low battery {"percent":12}');
    expect(logs[0]?.data.entries[1]?.text).toContain('RangeError: too far');

    device.stop();
    controller.stop();
  });
});

describe('NtfyTransport', () => {
  let relay: FakeRelay;
  let transport: NtfyTransport;

  beforeEach(async () => {
    relay = new FakeRelay();
    transport = new NtfyTransport(await relay.start());
  });

  afterEach(async () => {
    await relay.stop();
  });

  it('delivers only messages published after subscribing', async () => {
    await transport.publish('topic', 'before');
    const received: string[] = [];
    const subscription = transport.subscribe('topic', (body) => received.push(body));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await transport.publish('topic', 'after');
    await vi.waitFor(() => {
      expect(received).toEqual(['after']);
    });
    subscription.close();
  });

  it('replays earlier messages when asked', async () => {
    await transport.publish('topic', 'earlier');
    const received: string[] = [];
    const subscription = transport.subscribe('topic', (body) => received.push(body), {
      replay: '10m',
    });
    await vi.waitFor(() => {
      expect(received).toEqual(['earlier']);
    });
    subscription.close();
  });

  it('resumes after a dropped connection without losing or repeating messages', async () => {
    const received: string[] = [];
    const subscription = transport.subscribe('topic', (body) => received.push(body));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await transport.publish('topic', 'one');
    await vi.waitFor(() => {
      expect(received).toEqual(['one']);
    });
    relay.dropStreams();
    await transport.publish('topic', 'two');
    await vi.waitFor(
      () => {
        expect(received).toEqual(['one', 'two']);
      },
      { timeout: 5000 },
    );
    subscription.close();
  });

  it('runs a full device and controller session through a real HTTP relay', async () => {
    const device = new RemoteDevice({ code: CODE, transport, captureConsole: false });
    const controller = new RemoteController({ code: CODE, transport });
    registerStandardCommands(device, { allowEval: true });
    device.start();
    controller.start();
    await Promise.all([device.ready(), controller.ready()]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(controller.command('eval', '"a".repeat(9000).length')).resolves.toBe(9000);
    device.stop();
    controller.stop();
  });
});

describe('PingWatch', () => {
  it('keeps a connection whose pings are answered', () => {
    const watch = new PingWatch(0);
    expect(watch.check(15_000, true)).toBe('ping');
    watch.heard(15_040);
    expect(watch.check(30_000, true)).toBe('ping');
  });

  it('gives up when a ping went unanswered until the next check', () => {
    const watch = new PingWatch(0);
    expect(watch.check(15_000, true)).toBe('ping');
    expect(watch.check(30_000, true)).toBe('dead');
  });

  it('does not mistake a late timer for a dead connection', () => {
    // A background tab: checks arrive a minute apart, but every ping was answered at once.
    const watch = new PingWatch(0);
    expect(watch.check(60_000, true)).toBe('ping');
    watch.heard(60_050);
    expect(watch.check(120_000, true)).toBe('ping');
    watch.heard(120_050);
    expect(watch.check(180_000, true)).toBe('ping');
  });

  it('gives up on a connection that was never accepted', () => {
    expect(new PingWatch(0).check(15_000, false)).toBe('dead');
  });
});

describe('MqttTransport', () => {
  let broker: FakeBroker;
  let url: string;

  beforeEach(async () => {
    broker = new FakeBroker();
    url = await broker.start();
  });

  afterEach(async () => {
    await broker.stop();
  });

  it('delivers published messages to subscribers of that topic only', async () => {
    const sender = new MqttTransport(url);
    const receiver = new MqttTransport(url);
    const received: string[] = [];
    const other: string[] = [];
    const subscription = receiver.subscribe('a/topic', (body) => received.push(body));
    const otherSubscription = receiver.subscribe('b/topic', (body) => other.push(body));
    const keepOpen = sender.subscribe('sender/idle', () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await sender.publish('a/topic', 'héllo ✓');
    await vi.waitFor(() => {
      expect(received).toEqual(['héllo ✓']);
    });
    expect(other).toEqual([]);
    subscription.close();
    otherSubscription.close();
    keepOpen.close();
  });

  it('reconnects and resubscribes after the broker drops it', async () => {
    const transport = new MqttTransport(url);
    const received: string[] = [];
    const subscription = transport.subscribe('topic', (body) => received.push(body));
    await new Promise((resolve) => setTimeout(resolve, 100));
    broker.dropConnections();
    await vi.waitFor(
      async () => {
        await transport.publish('topic', 'back');
        expect(received).toContain('back');
      },
      { timeout: 8000, interval: 500 },
    );
    subscription.close();
  });

  it('notices a connection that went silent without closing, and reconnects', async () => {
    const transport = new MqttTransport(url, { pingIntervalMs: 50, reconnectDelayMs: 50 });
    const received: string[] = [];
    const subscription = transport.subscribe('topic', (body) => received.push(body));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(broker.connectionCount).toBe(1);
    broker.stallConnections();
    await vi.waitFor(
      async () => {
        expect(broker.connectionCount).toBe(2);
        await transport.publish('topic', 'back');
        expect(received).toContain('back');
      },
      { timeout: 4000, interval: 100 },
    );
    subscription.close();
  });

  it('runs an encrypted device and controller session through a broker', async () => {
    const device = new RemoteDevice({
      code: CODE,
      transport: new MqttTransport(url),
      captureConsole: false,
    });
    const controller = new RemoteController({ code: CODE, transport: new MqttTransport(url) });
    registerStandardCommands(device, { allowEval: true });
    device.start();
    controller.start();
    await Promise.all([device.ready(), controller.ready()]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(controller.command('eval', '"b".repeat(9000).length')).resolves.toBe(9000);
    await expect(controller.command('describe')).resolves.toMatchObject({
      commands: ['ping', 'describe', 'recent', 'reload', 'navigate', 'eval'],
    });
    device.stop();
    controller.stop();
  });
});
