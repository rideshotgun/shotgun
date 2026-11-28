# @rideshotgun/remote

A remote console and command channel for browsers you can't attach DevTools to, like the one in a Tesla.

The page being debugged (the **device**) and whoever is debugging it (the **controller**) never connect to
each other. Both talk to a public relay ([ntfy](https://ntfy.sh), or your own ntfy server) under a
session code, so it works from a car on LTE to a laptop behind a firewall.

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

## Security

The session code is the only secret. Anyone who has it can read what the device reports and run every
command it registered, so start sessions only when the person at the device asks for one, and leave
`allowEval` off unless they expect you to run code on their page.
