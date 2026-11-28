# Shotgun

An open-source, pluggable media player for the Tesla browser. Bring any source (YouTube, Jellyfin, Plex,
IPTV, a plain URL) as a plugin, and Shotgun plays it on the car's screen.

> **For passengers and parked cars.** Never watch video while you're driving.

## Status

Early. What exists today:

- `@rideshotgun/core` – the plugin contracts every source implements.
- `@rideshotgun/remote` – a remote console for the car's browser: read its logs and run commands on it from
  your own machine, with no cable and no DevTools.
- `@rideshotgun/tesla` – utilities for pages running in the car: tell Park from Drive, recognise a Tesla's
  browser, and check which codecs it decodes.
- `@rideshotgun/video` – `<shotgun-video>`, used like `<video>`, which decodes with WebCodecs and draws to a
  canvas. Picture only so far: MP4 files, no sound yet.
- `apps/probe` – a page you open in the car's browser to see exactly what it supports (WebCodecs codecs,
  Media Source, WebGL, WebTransport, frame pacing) and whether a native `<video>` freezes while the canvas
  keeps running.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the design.

## Development

```sh
corepack enable
pnpm install
pnpm check      # typecheck + lint + format
pnpm probe      # run the probe page locally
```

## Writing a source plugin

A plugin is a package that exports a `SourcePluginFactory` from `@rideshotgun/core`. It browses a catalog
and resolves an item to a `StreamDescriptor`. It never deals with rendering, codecs or the car. Name it
`@rideshotgun/plugin-<name>` (first-party) or `shotgun-plugin-<name>` (community).

## License

MIT
