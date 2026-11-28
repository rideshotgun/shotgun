# @rideshotgun/remote

A remote console and command channel for browsers you can't attach DevTools to, like the one in a Tesla.

The page being debugged (the **device**) and whoever is debugging it (the **controller**) never connect to
each other. Both talk to a relay under a session code, so it works from a car on LTE to a laptop behind a
firewall. With nothing configured that relay is a free public MQTT broker: no account, no server to run.
Topic names and an encryption key are derived from the code, so the broker and anyone else on it see only
ciphertext.

To use your own relay, pass a transport: `createTransport('wss://your-broker/mqtt')` for any MQTT broker
with a WebSocket listener, or `createTransport('https://your-ntfy-server')` for ntfy.

## In the page

```ts
import { generateSessionCode, registerStandardCommands, RemoteDevice } from '@rideshotgun/remote';

const code = generateSessionCode(); // show this to the person at the screen
const device = new RemoteDevice({ code });
registerStandardCommands(device, { allowEval: true });
device.handle('battery', () => getBatteryLevel()); // your own commands
device.start();

device.emit('sample', { fps: 60 }); // report anything you like
```

Console output and uncaught errors are mirrored to the controller automatically.

## From your machine

```sh
npx shotgun-remote ABCD2345 logs
npx shotgun-remote ABCD2345 eval "document.title"
npx shotgun-remote ABCD2345 reload
```

or in code:

```ts
import { RemoteController } from '@rideshotgun/remote';

const controller = new RemoteController({ code: 'ABCD2345' });
controller.onMessage((message) => console.log(message));
controller.start();
await controller.command('eval', 'navigator.userAgent');
```

## Missed events

Events are sent once and the relay does not store them, so a controller that was offline when something
happened never hears about it. The device keeps its last 100 events for that case:

```ts
await controller.command('recent'); // [{ at, name, payload }, …] oldest first
```

## Security

The session code is the only secret, and it never leaves the two ends. Anyone who has it can read what the
device reports and run every command it registered, so start sessions only when the person at the device asks for one, and leave
`allowEval` off unless they expect you to run code on their page.
