# WebVerse

A web page that opens VEML worlds. A world is a document at a URL; WebVerse
loads it in the browser, with no install and no account, and follows its
links to other worlds.

This repository is the browser client. The earlier desktop application built
on Unity is in this repository's history.

## Run it

It is built and tested with Node 22.

```
npm install
npm run dev        # the page, served by Vite
npm run build      # type-check, then build into dist/
npm run preview    # serve the built page
```

Open a world by adding `#world-url=<the world's address, URL-encoded>` to the
page's address. Sample worlds are in `public/worlds/`.

## Test it

```
npm test           # shader-import check, unit tests, requirement tests
npm run test:e2e   # Playwright, in a real browser
```

## What is where

- `src/`: the client. `src/scene` and `src/engine` draw the world, `src/veml`
  reads the document, `src/sandbox` runs a world's script, `src/net` shares a
  world between visitors, `src/xr` is WebXR.
- `docs/BUILDING-WORLDS.md`: how to make a world.
- `docs/WORLD-API.md` and `docs/world-api.d.ts`: what a world's script can
  call.
- `docs/HANDOFF.md`: how the page hands a world a visitor made to a service
  that will hold it.
- `docs/AGENT-WORLD-BUILDING.md`: the same, for an assistant building a world.
- `tooling/`: build steps and checks.

It depends on `@fivesqd/veml-parse`, `@fivesqd/worldsync` and
`@fivesqd/ingest`, and its tests on `@fivesqd/conformance`.

## Licence

MIT. See `LICENSE`.
