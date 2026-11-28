# Architecture

Shotgun has three moving parts: **source plugins** that know where media lives, a **server** that turns
whatever a plugin resolves into one uniform stream, and a **player** that renders that stream in the
car's browser no matter what the browser allows.

```
 plugin.resolve(item) ──► StreamDescriptor ──► server pipeline ──► fragmented MP4 over HTTP ──► player
   (YouTube, Jellyfin,       (hls | dash |        (adapter per         (fetch + Range)           (renderer chain)
    Plex, IPTV, URL…)         progressive |        descriptor kind,
                              split)               ffmpeg -c copy)
```

## Packages

| Package                 | Role                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `@rideshotgun/core`     | Plugin contracts only: interfaces, error types, type guards. No runtime dependencies. |
| `@rideshotgun/remote`   | Remote console for the car's browser: logs, commands, events over a relay.            |
| `@rideshotgun/tesla`    | Car-browser utilities: Park/Drive detection, Tesla detection, codec checks.           |
| `@rideshotgun/server`   | NestJS. Loads plugins, resolves items, runs the remux pipeline. _(next)_              |
| `@rideshotgun/player`   | Browser renderer chain, fMP4 demuxer, audio-master clock. _(next)_                    |
| `@rideshotgun/plugin-*` | First-party source plugins. _(next)_                                                  |
| `apps/probe`            | One page you open in the car that reports what its browser can actually do.           |

## Patterns

- **Strategy** – every source is a `SourcePlugin`. The server never knows which one it is talking to.
- **Abstract Factory** – a plugin package exports a `SourcePluginFactory`; the server calls `create(context)`
  and gets back a configured plugin. Plugins never construct their own dependencies.
- **Interface segregation** – optional abilities (`SearchableSource`, `LiveSource`) are separate
  interfaces with type guards, not optional methods on one fat interface.
- **Registry** – the server keeps plugins in a registry keyed by manifest id; discovery is by package
  name (`@rideshotgun/plugin-*`, `shotgun-plugin-*`).
- **Adapter** – one pipeline adapter per `StreamDescriptor` kind (HLS, DASH, progressive, split
  audio/video). Supporting a new kind of stream means writing an adapter, never touching the player.
- **Chain of Responsibility** – the player tries renderers in order and falls through on failure or
  freeze:
  1. Native `<video>` + Media Source Extensions (cheapest; works parked).
  2. WebCodecs `VideoDecoder` → 2D canvas (`desynchronized: true`), audio through `AudioDecoder` → Web
     Audio. Takes over when a watchdog sees the native element freeze.
- **Observer** – the player emits state, stats and stall events; UI and the remote-debug channel subscribe.

## The clock

Audio is the master clock. Decoded audio is scheduled on an `AudioContext`; the current media time is read
from `getOutputTimestamp()` and smoothed. Video frames are presented on `requestAnimationFrame` when their
timestamp is due against that clock, and dropped when late. Getting this right is most of what separates a
watchable player from a slideshow.

## Server constraints

- The Tesla browser reportedly will not connect to private or local addresses, so a server must be
  reachable at a public URL: a VPS, or a home machine behind a tunnel.
- The pipeline remuxes (`ffmpeg -c copy` to fragmented MP4) instead of transcoding wherever the car can
  decode the source codec, so it runs on small hardware.

## Code rules

Enforced in `eslint.config.js`: no `any`, named interfaces instead of inline object types, `async`
functions instead of hand-built promises, explicit types on public surfaces.
