# The world script API

Every global a world's `<script>` can see, and what it is for.

**This file is checked against the code.** `tools/world-api-surface.mjs` reads
the names installed by `src/sandbox/worldApiPrelude.ts` and by
`src/sandbox/callbackRegistry.ts` — the two places a global becomes visible to
a world — and a test fails if this document misses one or describes one that
does not exist. If you are reading this in a release, the
list below was true of that release.

[`world-api.d.ts`](world-api.d.ts) beside this file is the machine-readable
form, generated from the same two sources — use it for signatures, and this
file for what things are for.

## How a script runs

A world's script runs in a fresh QuickJS sandbox, one per world. It is not a
browser page: there is no `window`, no `document`, no DOM, no `fetch`, no
network. What it has is the list below.

Value types and their maths run inside the sandbox, so vector arithmetic costs
no boundary crossing. Only genuinely host-owned services — logging, storage,
timers, entity creation — cross to the client.

## Where this surface stands

This is the API the client's conformance document defines as **section B**,
the surface a 4.0 world's script receives. Every one of its deviation entries
is marked permanent, and it is still being extended: `ClientHints` and `Chat`
are recent. The conformance corpus calls it. Build against it.

VEML 4.0 §8 adds one thing beside all of this: the action bus,
`world.actions.on(name, handler)` and `world.actions.fire(name, data)`, with
the built-in `veml.*` actions (`veml.character.move`, `veml.character.look`,
`veml.interact`) that give a world its walking and its primary press with no
script at all. The client implements it: `input-binding` elements fire actions,
an entity's `on-load` fires one, and `world.actions` is a real global, described
under `world` below. Nothing below is replaced by it.

## Which of this to write today

Some members have newer twins. Prefer these, in this order:

- **`await MeshEntity.CreateCubeAsync(...)`** over `MeshEntity.CreateCube(...,
  onLoaded)`. The async twin resolves when the entity is really there; the sync
  form returns before loading finishes.
- **`console.log`** over `Logging.Log`. Same destination.
- **`setTimeout(fn, 1000)`** over `Time.SetTimeout(fn, 1)` — but read the units
  note under `Time`, because they differ.

Everything else — `Camera`, `Environment`, `Input`, `Entity`, `World`, `Chat`,
`ClientHints` — has no newer twin. The `PascalCase` name is not a legacy name
to avoid; it is the only name.

**Callbacks: pass a closure.** A callback may also be a string naming a global
function — that is conformance clause B.3, the convention worlds written against
the original runtime use, and closures are the v4 superset of it. Both work and
both will keep working. Write the closure: `Time.SetInterval(() => tick(), 1)`
rather than `Time.SetInterval('tick', 1)`. The type declarations say closure
only, deliberately, because that is the form to write next.

## Script budget

A script is time-boxed by a cooperative deadline. Long synchronous loops are
interrupted. Do work in timers or promises rather than spinning.

---

# Value types

### Vector3
`new Vector3(x, y, z)`. Carries `magnitude` and `GetNormalized()`. Positions,
sizes and Euler angles are all `Vector3`. The statics are the usual vector
maths, in degrees where an angle is involved: `GetDotProduct`,
`GetCrossProduct`, `GetDistance`, `GetAngle`, `GetSignedAngle(a, b, axis)`,
`Project`, `ProjectOnPlane`, `GetReflectedVector`, `GetMin`, `GetMax`,
`GetClampedVector3(v, maxLength)`, `LinearlyInterpolate(a, b, maxDistance)`
(toward `b` by at most a distance), `LinearlyInterpolatePercent` and its
unclamped form. `GetNormalizedAndOrthagonal(a, b)` returns a pair as
`Item1` (a normalised) and `Item2` (b made unit and perpendicular to it).

### Vector2
`new Vector2(x, y)` with `magnitude`. Used by input values and canvas
coordinates.

### Vector4
`new Vector4(x, y, z, w)`. Four-component values that are not rotations.

### Quaternion
`new Quaternion(x, y, z, w)`, or `new Quaternion(angle, axis)` for degrees
about a `Vector3`. Rotations. Prefer `SetEulerRotation` on an entity unless
you have a reason to compose quaternions yourself. When you do:
`FromEulerAngles(x, y, z)` (degrees; z about z, then x about x, then y about
y, about the world axes) and `GetEulerAngles()` back, each angle in 0..360;
`CreateLookRotation(forward, up)` (+z onto `forward`, `up` defaults to +y);
`GetRotationFromToVector3s(from, to)`; `GetInverse`; `GetAngle` (degrees);
`SphericallyInterpolate` (the shorter path) and its unclamped form;
`Interpolate(a, b, maxDegrees)` toward `b` by at most an angle;
`LinearlyInterpolatePercent` and its unclamped form; `GetAngleAxis()` as
`Item1` (degrees) and `Item2` (the unit axis). The frame is left-handed with
+y up, as everything else in this API.

### Color
`new Color(r, g, b, a)`, components 0–1.

### UUID
Entity identity. `ToString()`, and a new one from the host's randomness.
Compare entities with `BaseEntity.Compare`, not by string.

---

# Entities

An entity is a thing in the world. Create one with a factory, then move it,
parent it, hide it or delete it.

Every factory has a promise-returning twin ending in `Async`. The sync form
returns the entity and loads behind it; the async form resolves when the entity
is actually ready. **Prefer the `Async` form** — it is the one that tells you
when a mesh has finished loading.

### BaseEntity
The shared surface of everything in the world. Every entity type below has all
of it.

Transform: `GetPosition`, `SetPosition`, `GetRotation`, `SetRotation`,
`GetEulerRotation`, `SetEulerRotation`, `GetScale`, `SetScale`, `GetSize`,
`SetSize`, `GetTransform`.

Hierarchy: `GetParent`, `SetParent`, `GetChildren`.

Appearance and state: `GetVisibility`, `SetVisibility`, `GetHighlight`,
`SetHighlight`, `GetInteractionState`, `SetInteractionState`.

Physics: `SetInteractionState(InteractionState.Physical)` gives an entity a
rigid body with a collider from its shape, and it falls, rests and gets pushed.
The engine loads the first time a world asks for a body; a world that never
asks never pays for it, and the visitor's own walking never depends on it.
`SetPhysicalProperties` and `GetPhysicalProperties` set and read mass, drag,
angular drag, centre of mass and whether gravity applies (`gravitational:
false` holds the body in place, moved only by `SetPosition`). A walkable floor
is solid to bodies without being asked.

Moving floors: a visitor standing on something that moves is carried by it,
however it is moved (`SetPosition` and `SetRotation` each frame, a body, or an
animation). They keep its change of place and turn with its heading, and they
can still look around, walk on it and step off. Nothing needs asking for and
there is nothing to set: any solid entity a visitor can stand on carries them
when it moves. A floor moved more than 60 m in a second is taken as put
somewhere new, and does not take its rider along.

Solid: `GetSolid`, `SetSolid(solid)`. Everything is solid unless the world says
otherwise, in its document (`solid="false"` on an entity, taken by everything
inside it that says nothing) or from a script. Something that is not solid is
drawn as usual, but the visitor walks through it and never stands on it (a floor
below it holds them), bodies pass through it, and a click or the pointer's ray
goes through it to what is behind. It still takes a click when it has a link or
an on-click, so a sign or a pictured doorway stays pressable. `SetSolid` takes
effect at once, for the entity and whatever inside it says nothing, and returns
false for anything but `true` or `false`. A body and not being solid do not go
together: `SetInteractionState(Physical)` or `(Placing)` returns false while an
entity is not solid, and `SetSolid(false)` returns false while it has one; change
one, then the other. A Static entity's body goes while it is not solid and comes
back when it is solid again. A script's change is this visitor's: it is not sent
to anyone else.

Text, for the types that carry it: `GetText`, `SetText`.

Canvas: `MakeScreenCanvas`, `MakeWorldCanvas`, `IsScreenCanvas`.

Lights, on a light entity: `SetLightType`, `SetLightProperties`.

Movement: `Move`, `Jump`, `PlaceCameraOn`.

Lifetime: `Delete`, `Compare`.

### MeshEntity
Geometry. `Create` and `CreateAsync` load a glTF by URL; the primitive
factories need no asset at all:

`CreateCube`, `CreateSphere`, `CreateCylinder`, `CreateCapsule`, `CreateCone`,
`CreatePlane`, `CreatePrism`, `CreateRectangularPyramid`, `CreateTetrahedron`,
`CreateTorus`, `CreateArch` — each with an `Async` twin.

The primitive factories take `(parent, color, position, rotation, id)`, and the
sync forms take a trailing `onLoaded` callback instead of resolving:

```js
const grey = new Color(0.6, 0.6, 0.6, 1);
const floor = await MeshEntity.CreatePlaneAsync(null, grey, new Vector3(0, 0, 0));
floor.SetSize(new Vector3(20, 0.1, 20));

const brown = new Color(0.55, 0.35, 0.17, 1);
const crate = await MeshEntity.CreateCubeAsync(null, brown, new Vector3(0, 0.5, -3));
crate.SetInteractionState(InteractionState.Physical);
```

Exact parameter lists for all of it are in
[`world-api.d.ts`](world-api.d.ts), which is generated from the sandbox and so
cannot disagree with it. Point your editor at that file and you get the
signatures as you type.

### ContainerEntity
An empty entity. Use it as a parent to move a group as one thing.

### LightEntity
A light. Set its kind with `SetLightType` and one of `LightType.Directional`,
`LightType.Spot`, `LightType.Point`, then `SetLightProperties` in one of its
three forms: `(color, temperature, intensity)`, `(range, innerSpotAngle,
outerSpotAngle, color, temperature, intensity)` or `(range, intensity)`. The
temperature is in kelvin and tints the colour you gave: 6500 leaves it as
given, 2700 warms it to a bulb's orange, higher cools it towards blue; pass 0
to leave the temperature alone. The angles are full cone angles in degrees and
apply to a spot light only. A light a script creates casts no shadow.

### CharacterEntity
An avatar-shaped entity with character movement — `Move` and `Jump` are meant
for this one.

### CanvasEntity
A surface for interface entities, standing in the world. `MakeWorldCanvas`
keeps it there. `MakeScreenCanvas` is accepted and returns true, but this
client does not pin a canvas to the screen yet: the canvas stays where it
stands, and `IsScreenCanvas` answers false.

### TextEntity
Text on a canvas. `SetText`.

### ImageEntity
An image on a canvas.

### ButtonEntity
A pressable on a canvas, created with the function it calls.

### InputEntity
A text field on a canvas.

### EntityPhysicalProperties
The bag `GetPhysicalProperties` and `SetPhysicalProperties` carry:
`angularDrag`, `centerOfMass`, `drag`, `gravitational`, `mass`. On a body,
mass and centre of mass set its mass properties and the two drags its damping;
`gravitational: false` makes it kinematic. A field left `null` is unchanged.

### InteractionState
`Hidden`, `Static`, `Physical`, `Placing` — whether an entity is invisible,
immovable (a wall a crate can rest against), simulated (a rigid body), or
being positioned (a kinematic body that moves by its node and pushes what it
meets, never pushed).

### LightType
`Directional`, `Spot`, `Point`.

---

# The world around you

### Entity
Finding what already exists, including everything the VEML document created.
`Get`, `GetByTag`, `GetAllEntities`.

```js
const door = Entity.GetByTag('gallery-door');
```

`tag` is the attribute you put on an `<entity>` in the document, and it is the
seam between the document and the script: author the thing in VEML, find it by
tag, give it behaviour.

### World
`GetQueryParam`, `LoadWorld`, `LoadWebPage`, `GetWorldLoadState`. `LoadWorld`
is how a script sends a visitor to another world — the same traversal a `<link>`
performs.

### Camera
`GetPosition`, `SetPosition`, `GetRotation`, `SetRotation`, `AttachToEntity`,
`AddCameraFollower`, `RemoveCameraFollower`. In a 4.0 world where the visitor
stands is theirs to give. Until the world has declared
`<capability>position-reporting</capability>` and the visitor has allowed it
(see BUILDING-WORLDS.md, "Asking the visitor"), no call hands it over:

- `Camera.GetPosition` returns `null`.
- `Camera.AddCameraFollower` and `Input.AddRigFollower` return `false`, and
  the entity stays where it is.
- `Input.GetPointerRaycast` returns `null`. What is under the crosshair, asked
  for every frame, follows where the visitor looks and so where they stand.

Each says so once in the console, for example
`Input.GetPointerRaycast is null until the visitor allows position-reporting
(§9)`. Once the visitor allows it, each works on its next call. A 3.x world has
no capabilities and is not gated.

A press is not held back. An action bound with `input-binding`, or an
on-click, still carries the entity the press landed on (`data.entity`), so a
world can react to what was tapped, as a web page does to a click. That does
tell a world what the visitor pressed, press by press. Highlighting what the
crosshair is over is the client's job; a world that wants its own hover
effect asks for `position-reporting`.

### Environment
`SetSkyTexture(url)`, `SetSolidColorSky(color)`, and the two looks VEML 4.0
defines: `SetSky(options)` swaps in the sky profile's procedural sky with its
attributes by their script names (`zenith`, `horizon`, `blend`,
`groundEnabled`, `groundColor`, `groundHeight`, `groundFade`, `sunEnabled`,
`sunDiameter`, `sunColor`, `sunElevation`, `sunAzimuth`; what you leave out
takes the profile's default), and `SetEnvironmentMap(src, options)` sets the
environment profile's image-based light (`intensity`, `diffuse`, `specular`,
`glazingBoost`, `glazingF0`, `punctualLights`) while the backdrop stays what
it is. Numbers are held to the profiles' ranges, as a document's are.

### Input
`GetMoveValue`, `GetLookValue` (both `Vector2`), `GetKeyValue`,
`GetPointerRaycast`, `AddRigFollower`, `RemoveRigFollower`. In a 4.0 world,
`GetPointerRaycast` and `AddRigFollower` are held back until the visitor allows
`position-reporting`, as under Camera above.

Poll input from a timer rather than a loop.

### Sound
A world's sounds live in its models: a speaker placed in Blender, or any
`KHR_audio_emitter` sound in a glTF, plays from where it is in the model and
goes where the model goes. One the model names for its whole scene plays
everywhere. A script controls the sounds an entity's model carries:

```js
const tram = Entity.GetByTag('tram');
if (tram) {
  tram.GetSoundNames();          // ['audio:Bell', 'audio:Motor']
  tram.PlaySound('audio:Bell');  // one, by name
  tram.SetSoundVolume(0.3);      // all of them, 0 to 1, times the model's own volume
  tram.StopSound();              // all of them
}
```

Each returns `false` when the entity has no such sound.

`Sound.PlayFile(url, { at, loop, volume })` plays a sound from a file, at an
entity (`at`, following it as it moves) or everywhere, and returns a handle
with `Stop()` and `SetVolume(v)`, or `null`. The address follows the same
rules as the world's other assets: a path is resolved against the world's own
address, only `http` and `https` are played, and the file is fetched exactly
as the world fetches its models, with nothing added. A `data:`, `blob:`,
`javascript:` or `file:` address plays nothing and returns `null`. It is
not a way to reach the network a world could not already reach, and a script
learns nothing from the fetch: not whether it succeeded, not its headers, not
its bytes.

Nothing plays before the visitor's first click, tap or key; browsers allow
nothing sooner, and what was asked for in the meantime plays then. The
visitor has a Mute and a Volume in the menu (and N to mute): they apply to
every sound, a script's included, and no script can change them.

### ClientHints
`Get`, `Set`. The world's requests to the client — what a world asks for rather
than assumes, so a client that cannot honour a hint still loads the world. The
document can carry hints too; this is the scripted route to the same thing.

### Chat
`Post`, `OnMessage`. Messages between visitors.

### Dock
`AddTool`, `RemoveTool`, `ClearTools`. The world's own buttons in the client's
bar and Build menu, a dock of tools: `AddTool(name, picture,
callback)` answers the tool's id, or `null` where this world has no bar (no
placements store, or no editing offered) or the bar's nine slots are full; a
press calls back on the next tick. The picture is a URL or `null` for a plain
button; the callback is a function or a function's name.

---

# Multi-user

The protocol is **WorldSync**, and it has no script API: there is nothing in
this section to call, which is the point of the paragraph.

**Declare the room in the document.** A world names where its session lives
with `<synchronization-service type="worldsync" address="…" id="main"
session="…"/>`, and the client joins it — either a room the first visitor's tab
holds, with a rendezvous introducing each newcomer, or a room an instance an
operator runs holds; the declaration is the same line either way. That is what
the Blender add-on writes, and it needs **nothing from a script**: visitors see
each other move and read each other's chat.

**Share a moving thing by naming the session on it.** An entity with
`<synchronizer service="main"/>` (the declaration's `id`) is one thing for
everyone in the room. Whoever's tab moves it (its script, its physics, a push)
moves it for all, and the others see it travel there smoothly. Only one visitor
moves it at a time: while someone is, a script on anyone else's tab that tries
to move it gets `false` from `SetPosition`, `SetRotation`, `SetEulerRotation`,
`SetScale`, `SetSize` or `SetParent`, and the entity does not budge. Two
seconds after they stop, anyone may move it. Someone who arrives later finds
it where it is now. A tram whose script runs on every visitor's tab therefore
needs nothing more: the first tab drives it, the rest show what it does, and
anyone standing on it is carried.

What is shared is the entity's place: position, rotation and scale, which
its children follow. Every visitor must know it by the same name, so it needs
an `id`, or a `tag` no other entity in the document has; one without is not
shared, and the console says so. Other changes a script makes (visibility,
text, `solid`) stay on that tab.

There is no `WorldSync` global; the declarations are the whole opt-in. See BUILDING-WORLDS.md, "Multi-user".

### world
The VEML 4.0 action bus (§8), the one lower-case global, because the draft
names it so. `world.actions.on(name, handler)` registers a handler for an
action and returns the function that unregisters it; `world.actions.fire(name,
data)` fires one. Actions come from the document's input bindings, an entity's
`on-load`, an html entity's `on-message`, and scripts; a handler receives the
action's data on the next tick. An action name is any string without
whitespace; firing one nobody handles is harmless. Names beginning `veml.`
belong to the client and cannot be fired from a script (`fire` returns
`false`). See BUILDING-WORLDS.md, "Interaction without a script".

```js
const off = world.actions.on('lamp.toggle', (data) => {
  const lamp = Entity.GetByTag('lamp');
  if (lamp) lamp.SetVisibility(!lamp.GetVisibility());
});
world.actions.fire('lamp.toggle', { from: 'script' });
```

`world.supports(name)` is true when this client has a capability or a profile
by that name: one of the four groups below, a capability it can ask the visitor
for, or a profile such as `vehicles`. `world.system` gives four facts, fresh
on each read and frozen: `presentation` (`'flat'` or `'headset'`),
`touch`, `quality` (the visitor's setting, `'low'` to `'ultra'`) and
`soundReady`. Nothing finer is given: no device name and no memory figure.

**Capabilities.** Commands outside the basic set are in four groups, which a
world lists in its metadata (`<capability>physics</capability>`) and the
visitor is not asked about. See BUILDING-WORLDS.md, "Listing what your world
uses".

| Group | Commands |
|---|---|
| `physics` | `SetInteractionState(Physical)` and `(Placing)`, `SetPhysicalProperties`, `GetPhysicalProperties` |
| `sound` | `Sound.PlayFile` and its handle, `PlaySound`, `StopSound`, `SetSoundVolume`, `GetSoundNames` |
| `view-control` | `Camera.SetPosition`, `Camera.SetRotation`, `Camera.AttachToEntity`, `PlaceCameraOn` |
| `shell-tools` | `Dock.*`, `Chat.*` |

A command in a group the world does not list works and is said once for the
group. Where a client lacks a group, its commands answer `null`, or `false`
for one that changes something. `Camera.GetPosition`, the followers and
`Input.GetPointerRaycast` are not in a group: they wait on
`position-reporting`, which the visitor is asked for. A 3.x world lists
nothing and is never told. `MakeScreenCanvas` and `MakeWorldCanvas` are in no
group yet.

There is no `VOSSynchronization` and no `VSSTransport`. Those were the previous
generation's broker, joined from a script; the client no longer installs them,
and a world that calls them gets a script error and stays walkable. Multi-user
is the declaration above, never a call.

---

# Services

### Logging
`Log`, `LogDebug`, `LogWarning`, `LogError`, and `Type`. Goes to the client's
runtime log.

### console
The modern equivalent: `console.log` and friends, landing in the same place.
Use whichever reads better; both work.

### Time
`SetTimeout`, `SetInterval`, `StopInterval`, `CallAsynchronously`. Takes
**seconds**, where the native `setTimeout`/`setInterval` take milliseconds —
both are available and the units differ, which is worth reading twice.

### Context
`DefineContext`, `GetContext`. A place to hang values, including functions,
shared across a world's script files because they share one sandbox, and reset
per world because each world gets a fresh one.

### WorldStorage
`SetItem`, `GetItem`. Scoped to this world and cleared when the visitor leaves
it.

### LocalStorage
`SetItem`, `GetItem`, `RemoveItem`. Persistent in the visitor's browser and
shared across worlds, under a namespace the sandbox cannot escape. The sandbox
never touches the browser's `localStorage` directly. In a 4.0 world it is
empty — `GetItem` returns `null`, `SetItem` keeps nothing — until the world has
declared `<capability>persistent-storage</capability>` and the visitor has
allowed it; see BUILDING-WORLDS.md, "Asking the visitor".

---

# The native tier

Installed by the callback registry rather than the prelude, which is why they
look like ordinary JavaScript. **These take milliseconds**, where `Time`'s
equivalents take seconds.

### setTimeout
`setTimeout(fn, ms)` — once, after a delay. Returns an id.

### setInterval
`setInterval(fn, ms)` — repeatedly. Returns an id.

### clearTimeout
Cancels a pending `setTimeout`.

### clearInterval
Stops a running `setInterval`.

Also present, straight from the engine underneath: `Date`, `Math`, `JSON`,
`Promise`, and `async`/`await`. Nothing that reaches the network or the DOM.
