# @rideshotgun/video

`<shotgun-video>` is used like `<video>`, but it does not play through the browser's video element. It
fetches the file itself, decodes it with WebCodecs and draws each frame onto a canvas. That matters
wherever the native element is blocked while a canvas is not, such as a Tesla's browser in Drive.

**Status: early.** It plays the picture of ordinary (non-fragmented) MP4 files in H.264, HEVC, VP9 or
AV1. Sound, fragmented MP4 and controls are not there yet.

```html
<script type="module">
  import '@rideshotgun/video/define';
</script>

<shotgun-video src="film.mp4" autoplay loop muted></shotgun-video>
```

```ts
const video = document.querySelector('shotgun-video');
await video.play();
video.currentTime = 30;
video.addEventListener('ended', () => console.log('done'));
```

## What it supports

| Like `<video>` |                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Attributes     | `src`, `autoplay`, `loop`, `muted`                                                                                      |
| Properties     | `currentTime`, `duration`, `paused`, `ended`, `videoWidth`, `videoHeight`, `error`                                      |
| Methods        | `play()`, `pause()`                                                                                                     |
| Events         | `loadedmetadata`, `canplay`, `play`, `playing`, `pause`, `waiting`, `seeking`, `seeked`, `timeupdate`, `ended`, `error` |

Extra, for seeing what it is doing:

- `engineKind` – `'webcodecs'` or `'native'`.
- `skippedEngines` – engines that turned the file down, and why.
- `stats` – frames decoded, drawn and dropped, and how often playback had to wait.

Size it with CSS like any other element. Without a size it takes the shape of the video.

## How it plays a file

1. Finds the file's index (`moov`), whether it is at the front or the end, reading only box headers on
   the way there.
2. Fetches compressed frames a couple of seconds at a time with HTTP Range requests.
3. Decodes a few frames ahead with `VideoDecoder`, in hardware where the browser has it.
4. On every animation frame, draws the frame that is due according to the media clock and drops any
   that are already late.

The server needs to answer Range requests and, for files on another origin, allow them with CORS.

## Fallback

The element tries its engines in order and uses the first that can play the file: WebCodecs, then the
browser's own `<video>`. So a file it cannot read still plays wherever `<video>` would. To change the
order or add your own engine, set `element.engines` before `src`.
