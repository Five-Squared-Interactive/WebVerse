# Building WebVerse worlds — context for an agent

Hand this to whatever agent you build worlds with, before asking it for one.
On export this file becomes the public WebVerse repository's agent context file —
the one a coding agent reads on its own when it opens the repository.

Read [BUILDING-WORLDS.md](BUILDING-WORLDS.md) for the document format and
[WORLD-API.md](WORLD-API.md) for the script API. The rules below are the ones
an assistant gets wrong without being told.

## What you are making

A world is one XML document plus assets beside it, served over HTTP. Not a game
project, not a scene graph in code. The document is the artefact; a script is
optional and adds behaviour to things the document already made.

## Do not invent API

`docs/WORLD-API.md` lists every global a world script can see, and
`docs/world-api.d.ts` is the same surface as type declarations. Both are
generated against the code and checked by a test, so they are complete. **If a
name is not in them, it does not exist** — and the sandbox will not tell you
politely.

This is the surface the client's conformance document calls section B, and it is
the one to build against. VEML 4.0 adds the action bus beside it —
`world.actions.on` / `world.actions.fire`, `input-binding` elements and the
`veml.*` built-ins — and the client implements it; the one lower-case global is
`world`. A name you fire that nobody listens to is harmless; a `veml.*` name is
the client's and cannot be fired by content.

Most common inventions, all wrong: there is no `window`, no `document`, no
`fetch`, no `XMLHttpRequest`, no `require`, no `import`, no DOM, no WebSocket,
and no file system. A world script cannot reach the network at all.

## The namespace and version are not decoration

```xml
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
```

VEML **4.0**. If you have seen 3.0 or 3.1 examples — including in older files
in this repository — they are a different format. The giveaway is the
namespace ending in `/3.0`. Do not copy those.

## Units and conventions

- Metres, and a vertical axis that is up for a standing person. An entry point
  at about `y="1.7"` is eye height.
- glTF is Y-up; Blender is Z-up. The add-on converts. If you are writing
  transforms by hand against an asset exported from Blender yourself, check
  which convention you are in before debugging the maths.
- Rotations in the document are quaternions: `x y z w`, identity `0 0 0 1`.
- Colours are hex strings in the document, and `Color(r, g, b, a)` with
  components 0–1 in a script.

## Seconds or milliseconds

`Time.SetTimeout` takes **seconds**. The native `setTimeout` takes
**milliseconds**. Both exist in the same sandbox. This is the single most
likely bug in generated code.

## Prefer the async factories

Every entity factory has an `Async` twin that resolves when the entity is
really there. `MeshEntity.CreateCube` returns before loading finishes;
`MeshEntity.CreateCubeAsync` is awaited. Code that creates a mesh and
immediately measures it will read the wrong thing with the sync form.

## Find things by tag

Put `tag="something"` on an `<entity>` in the document, then
`Entity.GetByTag('something')` in the script. That is the intended seam. Do not
build a world entirely in script because it is easier to reason about: a world
that exists only as code is invisible to every tool that reads the format, and
unreadable to the next person.

## Do not spin

The script has a cooperative time budget and a long synchronous loop gets
interrupted. Use `Time.SetInterval`, a timer, or a promise. Polling input in a
`while` loop will not work.

## Unknown elements are ignored, never fatal

A client that meets an element it does not understand ignores it and keeps
loading. Do not write defensive wrappers around that, and do not treat it as
permission to invent elements — an invented element is silently absent, which
is worse to debug than an error.

## Things that are deliberately not configurable

Do not try to work around these; they are design, not oversight.

- A visitor sees where a link goes before traversal. Walking into geometry
  never teleports anyone.
- A world owns its lighting. A glb's embedded lights are stripped on import
  unless the world declared the lighting profile.
- The sandbox cannot reach the network or the DOM.

## Check your work

- Validate the document against the 4.0 schema. The schema travels inside the
  Blender add-on, and validity is the one failure that is entirely avoidable.
- An entry point inside solid geometry and magenta materials from a missing
  texture are the two faults that reach a visitor most often. Both are visible
  in five seconds of walking around and invisible in the XML.
- Keep the first load small. Two seconds to walkable is a budget, and the first
  mesh spends most of it.

## When you are unsure

Say so rather than producing plausible code. A world that fails to validate, or
a script calling a function that does not exist, costs the person more time
than a question does.
