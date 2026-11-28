# @rideshotgun/tesla

Small utilities for pages that run in a Tesla's browser. No dependencies, each one usable on its own.

Everything here was measured on one car: a Model 3 with the Ryzen infotainment computer, Chromium 148,
November 2026. Other models and the older Intel computer have not been measured yet.

## Park or Drive

In Drive the car blanks every `<video>` element. It does not pause them and it does not tell the page:
`play` state, `timeupdate` and `requestVideoFrameCallback` all carry on as if nothing happened. The one
thing a page can observe is that a video copied onto a canvas stops changing. `DriveStateMonitor` plays a
tiny generated video off-screen and watches for that.

```ts
import { DriveStateMonitor } from '@rideshotgun/tesla';

const monitor = new DriveStateMonitor();
monitor.onChange((state) => {
  // 'parked' | 'driving' | 'unknown'
  document.body.dataset.driveState = state;
});
await monitor.start();
```

- `parked` is reported as soon as a frame gets through, `driving` after 1.5 seconds without one. Pass a
  different settle time to the constructor if you need to.
- It reports `unknown` until the first measurement, and again whenever the tab is hidden, because a hidden
  tab stops playing video on its own.
- In any browser that is not a car it reports `parked`.
- If the browser refuses to play the test video at all, the state stays `unknown`.
- It needs no permissions and uses no camera, microphone or location.

`DriveStateTracker` is the timing logic on its own, without the DOM, if you already have a signal to feed
it.

## Is this a Tesla?

Current Tesla software reports an ordinary desktop Linux Chrome user agent, so there is nothing to read
the answer from. `detectTesla` is a fingerprint instead.

```ts
import { detectTesla } from '@rideshotgun/tesla';

const tesla = detectTesla();
tesla.verdict; // 'yes' | 'likely' | 'possible' | 'no'
tesla.isTesla; // true for 'yes' and 'likely'
tesla.computer; // 'ryzen' | 'unknown'
```

| Verdict    | Meaning                                                                       |
| ---------- | ----------------------------------------------------------------------------- |
| `yes`      | The user agent names Tesla, as older software did.                            |
| `likely`   | Desktop Linux, a multi-touch screen, and the Ryzen infotainment GPU.          |
| `possible` | Desktop Linux with a multi-touch screen, but a GPU we have not seen in a car. |
| `no`       | Anything else.                                                                |

## What can it play?

```ts
import { checkAudioDecoders, checkMediaSource, checkVideoDecoders } from '@rideshotgun/tesla';

const video = await checkVideoDecoders();
// [{ codec: { id: 'h264', … }, support: { '1080p': 'hardware', '4K': 'hardware' } }, …]

const audio = await checkAudioDecoders();
// [{ codec: { id: 'aac', … }, supported: true }, …]

const native = checkMediaSource();
// { available: true, video: ['h264', 'hevc', …], audio: ['aac', 'opus'] }
```

`checkVideoDecoders` and `checkAudioDecoders` ask WebCodecs, which is the path that keeps playing in Drive.
`checkMediaSource` asks the native `<video>` path, which does not.

`describeGraphics()` returns the WebGL version and the real GPU name.
