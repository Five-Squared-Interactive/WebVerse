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

Sunlight: `GetSunlight`, `SetSunlight(share)`. How much of the sun's direct light
reaches the entity, from `0` (none) to `1` (all of it, which every entity
starts with); a number outside that is taken as the nearer end, and anything
that is not a finite number returns false. WebVerse does not work out what
stands between an entity and the sun beyond its own shadows: a world that
knows something is in shade, such as a craft behind a planet, says so here,
and WebVerse dims the sun on it to match. Only the sun's direct light changes;
other lights, the sky's light and what the entity glows with stay. The share
reaches the entities under it too, except one given its own. The sun is the
one the world's planets are lit by, or, in a world without planets, its first
directional light; with no sun the share is kept and nothing dims. An entity
with a share below `1` takes none of the sun's shadows, though it still
casts its own. `GetSunlight` answers what was set on that entity itself. It
is this visitor's only, and there is no VEML attribute for it.

The parts of a model: `GetNodeNames`, `GetNodeTransform(name)`,
`SetNodeTransform(name, position, rotation)`. A model's file names its nodes
(the joints of an arm, a door, a dish), and a script moves one by that name:

```js
const arm = Entity.GetByTag('arm');
if (arm) {
  arm.GetNodeNames();                                 // ['base', 'shoulder', 'elbow', 'wrist']
  const rest = arm.GetNodeTransform('elbow');         // { position, rotation }, or null
  if (rest) arm.SetNodeTransform('elbow', rest.position, new Quaternion(0, 0, 0.38, 0.92));
  arm.SetNodeTransform('elbow', null, new Quaternion(0, 0, 0, 1)); // turn it, leave its place
}
```

`position` (a `Vector3`) and `rotation` (a `Quaternion`) are the node's own, in
its parent's terms, exactly as the model's file gives a node's translation and
rotation, so the numbers are the ones you read in the tool the model was made
in. Give `null` for the one to leave alone. What hangs from the node moves with
it: the next joint, its meshes, and an entity carried on it. A call returns
false, and moves nothing, for a name the model does not have, numbers that are
not finite, a rotation of no length, or a place more than a million units from
the node's parent. The names are those of the entity's own model only: never
the entity itself (use `SetPosition` and `SetRotation`), and never a part of
another entity carried under it. Where two nodes share a name the first is the
one moved, and at most 1,024 names are reached. An animation playing on the
model sets its nodes again each frame, so stop it before moving them by hand.
What is solid does not follow a moved part. It is this visitor's only.

The same parts are shown, hidden and lit up by name: `GetNodeVisible(name)`,
`SetNodeVisible(name, visible)`, `GetNodeEmissive(name)`,
`SetNodeEmissive(name, color, strength)`.

```js
const ship = Entity.GetByTag('ship');
if (ship) {
  ship.SetNodeVisible('docking-probe', false);                    // the probe and what hangs from it
  ship.SetNodeEmissive('port-lamp', new Color(1, 0.1, 0, 1), 4);  // on: red, four times over
  ship.SetNodeEmissive('port-lamp', null, 0);                     // off, keeping its colour
  ship.GetNodeEmissive('port-lamp');                              // { color, strength }, or null
}
```

Hiding a node hides what hangs from it; `GetNodeVisible` answers for the node
itself, whatever is hidden above it. A node's glow is the light its own
surface gives off, as a model's file gives a material an emissive colour and
strength: the colour's parts are 0 to 1 (its alpha is not used), the strength
0 to 1,000, and where the model has an emissive picture the colour multiplies
it. Give `null` for the one to leave alone. Only that node's surface changes,
even where the model shares one material between several nodes, and nothing
hung from the node does. A call returns false, and changes nothing, for a name
the model does not have, a value out of those bounds, and, for a glow, a node
with no surface of its own. The names follow the same rule as above: the
entity's own model only. It is this visitor's only.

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

Creating an entity under an `id` another entity already has replaces that
entity, and the console says so. If the first entity's model was still
loading, it never appears, and the console names the id. A page is the
exception: `HTMLEntity.Create` never takes an id over, answers `null`, and
the console names the id.

Give a parent that has arrived. `Create(parent, …)` with a parent whose model
is still loading makes the child with no parent at all: `GetParent()` answers
`null` and its position is taken as the world's. Wait for the parent first
(`CreateAsync`), or call `SetParent` once both are there.

Give a model's address in full (`https://…`). A script's address is not read
against the world's document: a relative one such as `plane.glb` is read
against the page the client itself runs in, which the client refuses, and the
console says `failed to load plane.glb: refused: on this page's own site`. The
model does not arrive, and what your script is told then is as below.

How a script tells that a model did not arrive depends on the form. The
`Async` form rejects: with the loader's message when the model failed to
load, and with a message naming the id when the id was given to a new
entity. The sync form cannot say: its `onLoaded` is called with the
entity's handle in both cases, as it is when the model loaded. A handle is
an id, so after a replacement it is a handle to the new entity, not to the
one that was asked for. Use the `Async` form wherever the difference
matters.

A grid a script fills: `MeshEntity.CreateGrid(parent, grid, position, rotation,
id, onLoaded)`, and on the entity it returns `SetGridPositions(positions)` and
`SetGridShade(shade)`. It is for a surface the script works out itself and
keeps changing, such as ground that follows the view. You give the points of a
grid, row by row, and WebVerse draws the surface between them; you send no
triangles.

```js
const columns = 129, rows = 129;
const positions = new Float32Array(columns * rows * 3);  // x, y, z for each point, row by row
const shade = new Float32Array(columns * rows);          // one number for each point, 0 (black) to 1
for (let r = 0, i = 0; r < rows; r++) {
  for (let c = 0; c < columns; c++, i++) {
    positions[i * 3] = c * 60;
    positions[i * 3 + 1] = 0;
    positions[i * 3 + 2] = r * 60;
    shade[i] = 1;
  }
}
const ground = MeshEntity.CreateGrid(null, { columns, rows, positions, shade, color: new Color(0.6, 0.6, 0.6, 1) },
  new Vector3(0, 0, 0), Quaternion.identity);
if (ground) {
  ground.SetVisibility(true);
  // Later, as often as every frame: the same arrays, with new numbers in them.
  ground.SetGridPositions(positions);
  ground.SetGridShade(shade);
}
```

`positions` is a `Float32Array` of `columns * rows * 3` numbers, in the
entity's own terms: move the entity with `SetPosition` and the whole surface
moves with it, so keep the numbers small and move the entity. `shade` is a
`Float32Array` of `columns * rows` numbers; leave it out and every point is
`1`. The surface is unlit: each point is drawn in `color` times its shade (the
colour's alpha is not used), blended across each cell, and the world's lights,
the sun included, do not change it. So the shading is yours to work out. The
numbers are display values, as a mark's colour is: `0.8, 0.5, 0.2` at shade 1
is drawn as 204, 128, 51, through no tone curve. A model file's own vertex
colours are linear light, so the same numbers there look lighter. It is
drawn from both sides and casts no shadow.

`SetGridPositions` and `SetGridShade` replace every number at once and return
true. They return false, and change nothing, for anything that is not a
`Float32Array` of exactly the right length, for a position that is not a finite
number, and on an entity that is not a grid; the console says why, once for
each grid. A shade outside 0 to 1 is taken as the nearer end.

`columns` and `rows` are each a whole number from 2 to 1,025. A world has at
most 64 grids, and 2,097,152 points across all of them; deleting a grid gives
its points back. `CreateGrid` returns `null`, makes nothing, and says why in
the console, for a grid past those bounds or arrays that do not fit it. Like
every entity a script makes, a grid starts hidden.

A grid is never solid: nothing stands on it or collides with it, and
`SetSolid` does not change that. A pointer's ray passes through it. It is this
visitor's only.

To give visitors something to stand on where a grid shows ground, make a floor
of another kind beneath it (a primitive, or a model from `MeshEntity.Create`).
A visitor who has not yet stood on anything is held where they arrived, not
dropped, until there is a floor in the column under them: one that is shown
(`SetVisibility(true)`; everything a script makes starts hidden), solid (the
default), and facing up. A floor that is hidden, off to one side, or facing
down does not end the hold.

A world with a server of its own (see `WorldServer`) can have a grid filled
straight from it: `SetGridPositionsFrom(plugin, name)` and
`SetGridShadeFrom(plugin, name)`. You give the plugin and the name of its
data, never an address; WebVerse reads the bytes from the world's store and
writes the grid, and your script never holds them.

```js
const moon = Entity.GetByTag('moon-ground');
if (moon) {
  const placed = await moon.SetGridPositionsFrom('terrain', 'near-positions');
  const shaded = await moon.SetGridShadeFrom('terrain', 'near-shade');
  if (!placed || !shaded) Logging.LogWarning('the ground was not refreshed');
}
```

The data is the array's own numbers and nothing else: 32-bit floats, least
significant byte first, `columns * rows * 3` of them for positions and
`columns * rows` for shade. WebVerse asks the store with one `GET` of
`<plugins>/<plugin>/data/<name>`, with the visitor's pass for that store when
they hold one, and takes only an `application/octet-stream` answer of exactly
that length; anything else fills nothing. Each call resolves to true once the
grid is written and to false otherwise, and never rejects. The last call wins:
a later fill of the same grid, or a `SetGridPositions` of your own, overtakes
one still being read, which then resolves to false. Shade and positions are
separate. Ask for as many as you need at once, such as every grid's positions
and shade on one telling: 4 are under way at a time and the rest wait their
turn, in order. Only past 16 fills unanswered is a new one refused. Each read
has 30 seconds, and the calls need the `world-server` capability. A store that does not offer data
answers 404, and the call resolves to false.

A grid can show a second number at every point as colours, inside a circle:
`SetGridValues(values)`, `SetGridValuesFrom(plugin, name)` and
`SetGridRamp(ramp)`. It is for a band you move with sliders, such as the
steepness of the ground round where an instrument points.

```js
const slope = Entity.GetByTag('moon-ground');
if (slope) {
  slope.SetGridValues(new Float32Array(129 * 129));   // one number for each point, in any unit
  slope.SetGridRamp({
    low: 0, high: 20,                                   // the numbers the first and last colours stand for
    colors: [new Color(0, 0.6, 0, 1), new Color(1, 0.9, 0, 1), new Color(0.9, 0, 0, 1)],
    center: new Vector3(120, 0, 340), radius: 500,      // in the grid's own terms
    opacity: 0.8,
  });
  slope.SetGridRamp(null);                              // off: the grid's own colour everywhere
}
```

`values` is a `Float32Array` of `columns * rows` numbers, held to the same
rules as the shade, and fillable from the world's server the same way. Inside
the circle the surface is drawn in the ramp's colour for the point's number:
the first colour at `low` and below, the last at `high` and above, and evenly
through the 2 to 8 colours between. The ramp takes the place of the grid's
`color` only; the point's shade and the shade map still multiply it. `opacity`
(0 to 1, default 1) mixes the ramp with the grid's own colour. The circle is
every point within `radius` of `center`, measured in the grid's own terms in
all three directions. Changing the ramp writes nothing at the points: call
`SetGridRamp` as often as a slider moves.

Three more things a ramp may say, each left out being as above:
`outside: 'none'` shows nothing of the ramp where a point's number is below
`low` or above `high` (the default, `'clamp'`, shows the end colours there);
`shaded: false` shows the ramp's colour as given, laid over the shaded surface
by its `opacity`, so it is seen even where the ground is in shadow (the
default, `true`, lets the shade and the shade map darken it like the grid's
own colour); and `edge`, a width in the grid's own terms, fades the ramp out
evenly over that much at the circle's rim (the default, `0`, is a hard rim). It returns false, and keeps the ramp
it had, for anything that is not a ramp (`high` must be greater than `low`).

A grid can also be multiplied by a picture you fill, its shade map:
`SetGridShadeMap(map)` and `SetGridShadeMapFrom(plugin, name, width, height)`.
It is for shading finer than the points, such as the shadows of rocks.

```js
const shaded = Entity.GetByTag('moon-ground');
if (shaded) {
  const pixels = new Uint8Array(1024 * 1024).fill(255);  // 255 leaves the surface as it is, 0 is black
  shaded.SetGridShadeMap({ width: 1024, height: 1024, pixels });
  shaded.SetGridShadeMap(null);                          // taken away
}
```

The picture is laid once across the grid: its first row along the grid's first
row, its first column down the grid's first column, blended between pixels.
`pixels` is a `Uint8Array` of `width * height` numbers (a grey) or four times
that (red, green, blue and one that is not used), and `width` and `height` are
each 1 to 2,048. A world's shade maps hold at most 8,388,608 pixels together.
From the world's server the data is one byte a pixel, a grey, unless you say
four: `SetGridShadeMapFrom(plugin, name, width, height, 4)` reads red, green,
blue and one unused byte a pixel, as a script's own array may hold. A plugin
holds at most 8 MiB under one name, so a grey map from the server may be 2,048
a side and a full-colour one 1,024. One shade map a grid.

A script cannot fill a large map in one callback: 1,024 by 1,024 at four bytes
a pixel is four million writes, and the callback is stopped before it is done.
Fill it over several frames, or let the server make it.

A grid can carry a detail, a small picture repeated across it:
`SetGridDetail({ image, tile, strength, offset })`. It is for grain finer than
anything else on the grid, such as small stones on the ground.

```js
const ground = Entity.GetByTag('moon-ground');
if (ground) {
  // One repeat of the picture every 4 of the entity's units, at full strength.
  ground.SetGridDetail({ image: 'pictures/stones.png', tile: 4 });
  // When you slide the grid along under the visitor, say where it has got to and the stones stay on the ground.
  const slid = new Vector3(128, 0, -64);
  ground.SetPosition(slid, false);
  ground.SetGridDetail({ image: 'pictures/stones.png', tile: 4, offset: slid });
  ground.SetGridDetail(null);   // taken away
}
```

`image` is the address of a picture, named and loaded as `ImageEntity.Create`
names and loads one: read against the address of the world's document, at most
2,048 characters. `tile` is the size of one repeat in the entity's own units,
more than 0. `strength`, 0 to 1 and 1 unless you say, is how strongly the
picture multiplies the surface. The multiplying is about a middle grey: where
the picture is half-way between black and white the surface is as it was,
where it is white the surface is twice as bright, where it is black it is
black. Make the picture average a middle grey and it adds grain without
darkening the ground, and far away, where the picture is drawn small and
blurs to its average, it fades out by itself. There is no other fade with
distance.

Where a point falls in the picture comes from the point's own x and z in the
entity's frame, never from its column and row. So rewriting the points does
not move the stones, and moving the entity does: they go with it. `offset`, a
`Vector3` and zero unless you say, is added to each point's place before the
picture is looked up (its `y` is not used). A script that keeps a grid under
the visitor by moving the entity and rewriting the heights passes the entity's
position on the ground as `offset` each time, and the picture stays put. The
offset may be as large as a planet: only what is left of it after whole
repeats is used, worked out in full precision. Changing `tile`, `strength` or
`offset` with the same `image` costs a few numbers, and may be done every
frame; the picture is asked for once.

The surface is drawn without the detail until the picture has arrived, and
stays so if it never does (the console says). The detail is multiplied with
the grid's colour or ramp, and the shade and the shade map darken the result;
a ramp with `shaded: false` is drawn as its own colours, without the detail.
A hole cuts it like the rest. One detail a grid. `SetGridDetail` returns
false, and keeps the detail it had, for an entity that is not a grid or for
anything that is not a detail.

Many copies of one model: `SetCopies(copies)` and
`SetCopiesFrom(plugin, name, count)`, on any entity that draws something. It
is for a field of things that follows the visitor, such as rocks.

```js
const rock = await MeshEntity.CreateAsync(null, 'https://example.org/models/rock.glb', [], new Vector3(0, 0, 0));
rock.SetVisibility(true);
rock.SetSolid(false);
const copies = new Float32Array(2 * 11);
//          x   y   z    turn (a quaternion)  size  tint
copies.set([10, 0,  4,   0, 0, 0, 1,          1.5,  1, 1, 1], 0);
copies.set([-3, 0, 12,   0, 0.7071, 0, 0.7071, 0.8, 0.9, 0.85, 0.8], 11);
rock.SetCopies(copies);    // the model is drawn twice, at these places, and not where it was
rock.SetCopies(null);      // the one model again
```

Each copy is eleven numbers: where it stands, how it is turned (a quaternion
of any length but none), one size for all three directions, and a tint (red,
green, blue, each 0 to 1) that multiplies the model's own colour. For a size
along each of the model's own axes, give thirteen numbers a copy and say so:
`SetCopies(copies, 13)` and `SetCopiesFrom(plugin, name, count, 13)` read x y
z, the turn, three sizes, then the tint. Every size is more than 0. The places
are in the entity's own terms, so moving the entity moves every copy. Give the
array again to move them: the same count rewrites them in place. An entity is
drawn as at most 32,768 copies and a world's entities as 131,072 together.
Copies are only drawn: nothing stands on them or collides with them, and a
pointer finds the model where the entity is, not the copies. The entity keeps
its own solid shape where it is, so call `SetSolid(false)` on a model you only
want copies of. Copies cast and take shadows as the model does. `SetCopies`
returns false, and leaves what was drawn, for anything that is not such an
array; a grid is not copied.

A hole in what an entity draws:
`SetHole(center, rotation, halfX, halfY, depth, shape)` and `ClearHole()`, on
any entity. It is for one thing drawn over another of the
same place, such as a globe under finer ground: open the globe where the
ground lies, and its coarse triangles no longer poke through.

```js
const globe = Entity.GetByTag('moon-globe');
if (globe) {
  // A box about a point on the surface, 245 km to each side across it and 60 km to each side through it.
  globe.SetHole(new Vector3(0, 1737400, 0), Quaternion.identity, 245000, 245000, 60000);
  // A round one: a circle 242 km in radius, as deep.
  globe.SetHole(new Vector3(0, 1737400, 0), Quaternion.identity, 242000, 242000, 60000, 'round');
  globe.ClearHole();
}
```

The hole is a box in the entity's own terms: `center` is its middle,
`rotation` turns it, `halfX` and `halfY` are how far it reaches to each side
across its own x and y, and `depth` how far to each side along its own z.
Nothing of the entity's own models is drawn inside it. Leave `depth` out and
it is the greater of `halfX` and `halfY`: a hole is never endless, so one cut
in the near side of a globe does not come out of the far side. An entity has
one hole; setting it again moves it, which costs nothing, so move it as often
as you like. It moves and turns with the entity. Each size is more than 0 and
at most 100,000,000. `SetHole` returns false, and keeps the hole it had, for
anything else.

`shape` is `'box'`, which it is when left out, or `'round'`. A round hole has
the same middle, turn and depth, and across it is the ellipse that fits the
box: it reaches `halfX` along its own x and `halfY` along its own y, so with
the two equal it is a circle of that radius. It is straight-sided through its
depth. Everything else here is the same for both, and any other `shape` is
refused.

The sizes and the centre are in the entity's own terms, its scale included: on
a sphere scaled to 6, a half of 0.2 cuts 1.2 metres to each side. A hole may be
set before the entity's model has arrived: it is kept, and opened as the model
lands. `ClearHole` returns true whether or not there was a hole to take away;
false only for an entity that is not there.

Only what is drawn changes. What is solid is as it was, a pointer still finds
the entity there, and the part cut away still casts its shadow. A hole holes
its own entity only, never one carried under it. It works on a grid and on
copies as on a model. It is this visitor's only.

Passing the arrays costs little next to making them. In Chrome, one write of
a 513 by 513 grid's positions took 4 to 11 milliseconds and of its shade 2 to
4, most of it the hand-over to the graphics card. Filling an array that size
in a script took about 145 milliseconds, more than a callback is given: a
frame callback that does it is stopped and not called again, and a timer that
does it is stopped that time. So never fill a large grid in one callback.
Spread the work over frames (a few rows a frame, then one write), write only
the grid that has to change, or have the world's server work it out and fill
the grid from there.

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

A light lights everything in its reach. `SetLitEntities(entities)` limits one
to the entities you list and the entities under them, so a lamp for a
spacecraft does not also light the planet behind it:

```js
const craft = Entity.GetByTag('ship');
if (craft) {
  const lamp = LightEntity.Create(craft, new Vector3(0, 4, 0), Quaternion.identity);
  lamp.SetLightType(LightType.Point);
  lamp.SetLightProperties(new Color(1, 0.95, 0.85, 1), 0, 2);
  lamp.SetLitEntities([craft]);  // the ship and what it carries, nothing else
  lamp.SetVisibility(true);
  lamp.GetLitEntities();         // [craft]
  lamp.SetLitEntities(null);     // everything again
}
```

A part or a child added to a listed entity later is lit within a quarter of a
second. An empty list, or entities with nothing to draw yet (a model still
loading), light nothing. The list holds at most 64 entities. `SetLitEntities`
answers false for anything but a light a script created (a light the document
declares is not limited this way) and for a list that holds something other
than entities; `GetLitEntities` answers `null` for a light with no limit. It
is this visitor's only.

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

### HTMLEntity
A web page on a panel in the world (VEML 4.0 `html`). Find one by tag and
send its page plain data with `PostMessage(data)`: numbers, strings,
booleans, `null`, and lists or objects of those. The page receives a copy as
a `message` event, and only that panel's page receives it. What the page
sends back arrives as the action the entity's `on-message` names.

```js
const panel = Entity.GetByTag('mission-panel');
if (panel) panel.PostMessage({ selected: 'moon', linkBudgetDb: 3.2 });
```

`PostMessage` answers `false` for an entity that is not a page, a page not
yet loaded, or a message over 64 KB. A page's own message over 64 KB is not
passed on either.

The bound is 65,536 characters of the message written as JSON. A message
over it is not sent at all: `PostMessage` answers `false`, and the only
other trace is a warning in the console. So a page that has gone quiet may be
being sent a message that grew too big. Check what `PostMessage` answers,
and split large state across several messages.

**On the screen.** A page can sit in a rectangle of the visitor's view
instead of on a panel in the world: `screen="left top width height"` in
VEML, each a fraction of the view from its top left, or from a script:

```js
const card = HTMLEntity.Create({
  url: 'panels/attitude.html',
  screen: [0.02, 0.1, 0.25, 0.5],
  onMessage: 'attitude.picked',
});
if (card) {
  world.actions.on('attitude.picked', (data) => card.PostMessage({ ok: true, picked: data }));
  card.SetScreen([0.7, 0.1, 0.28, 0.5]); // move it
  card.SetScreen(null);                  // back to a panel in the world
}
```

`HTMLEntity.Create(options)` takes `url` (required) and optionally `screen`,
`passThrough`, `position`, `rotation`, `size`, `parent`, `tag`, `id` and
`onMessage`. It
answers `null` for an address a document could not name, a rectangle that is
not four numbers with a width and a height above zero, an `id` in use, and
past 16 pages made by scripts at one time. Without `screen` the page is a
panel in the world, one meter square unless `size` says otherwise.
`SetVisibility(false)` hides a page wherever it is.

A page on the screen is the same sandboxed page. It is drawn over the world
and under every control of the client, clipped to the view, and it is not
given the keyboard: the visitor turns to it by pressing in it, and any press
outside it, or taking the pointer to look around, returns the keyboard to the
world. Nothing of a page is kept between visits. An included world's pages
are never drawn on the screen.

**An overlay.** A page made with `passThrough: true` is drawn like any other
and takes no pointer input: every press, hover and turn of the wheel goes to
the world under it, as if the page were not there. It is for what is only
looked at, over the whole view or part of it: a glare where the sun is, a
tint, a vignette. Its own page draws it, on a transparent ground, and the
world tells it what to draw with `PostMessage`:

```js
const glare = HTMLEntity.Create({ url: 'overlays/glare.html', screen: [0, 0, 1, 1], passThrough: true });
if (glare) glare.PostMessage({ sunAt: [0.62, 0.31], strength: 0.4 }); // fractions of the view
```

It is set when the page is made and not changed after; `SetVisibility(false)`
hides an overlay. `TakeNextPress` answers `null` for one. Anything but
`true` or `false` for `passThrough` makes no page.

An overlay still draws whatever its address serves. Give its page a
transparent background, and check the address: a wrong one shows the
server's error page over the whole view, with every press passing through it
to a world the visitor can no longer see.

**A press over a page.** A press inside a page is the page's own: the world
does not see it, and a page's message saying "pressed" is not a press, so it
cannot lead to `File.Save`. `page.TakeNextPress()` asks the client to take
the visitor's next press over that page itself. It answers a promise of
`{ x, y }`, where on the page the press was made as fractions from its
top-left corner, or `null` when no press was taken. That press counts as a
press for `File.Save` and `File.Open`. The page does not receive it.

```js
// The page says only that the pointer is over its Save button, and where the button is.
const panel = Entity.GetByTag('card');
world.actions.on('card.said', (data) => {
  const said = Object(data); // { over, button: { left, top, right, bottom } }
  if (!panel) return;
  if (said.over !== true) return void panel.LeaveNextPress();
  const b = said.button;
  panel.TakeNextPress().then((at) => {
    if (at && at.x >= b.left && at.x <= b.right && at.y >= b.top && at.y <= b.bottom) {
      File.Save('notes.txt', 'hello', 'text/plain');
    }
  });
});
```

One ask stands at a time, for five seconds, and takes one press; a world
makes at most 30 in a minute. It answers `null` at once for an entity that
is not a page of the world's own, for a page that is not drawn, while the
pointer is held to look around, and while another ask stands.
`LeaveNextPress()` ends the ask early. If the visitor presses before the ask
is made, the page gets that press as usual, and can ask them to press again.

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
`AddCameraFollower`, `RemoveCameraFollower`, `GetFieldOfView`, and the
world's own cameras, `Create` and `GetAll` (see WorldCamera below).

`SetRotation` takes the whole rotation, its roll included, so a view can be
tilted: a horizon seen from a banking aircraft. Looking about keeps the roll
until a script sets another. `GetFieldOfView` is the main view's vertical
field of view in degrees, a headset's while the visitor wears one.

How near and how far the view draws, how wide it is, and how far shadows
reach are the world's to set in `hints:view` (`near`, `far`, `fov`,
`shadow-reach`), and a script changes them the same way:

```js
ClientHints.Set('view.fov', '10');        // zoom the main view like a telescope
ClientHints.Set('view.fov', '0.5');       // an instrument's view; 0.2 is the narrowest
ClientHints.Set('view.near', '0.00001');  // draw from 1 m in a world at 1 unit to 100 km
```

In a 4.0 world where the visitor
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

### WorldCamera
A camera of the world's own, beside the visitor's view: an instrument's
screen, a mirror, a monitor of another room. `Camera.Create(options)` makes
one (`position`, `rotation`, `fov` in degrees, default 60, and its own `near`
and `far`); a world holds at most four, and a fifth answers `null`. It is
drawn nowhere until it is shown:

- `ShowOnEntity(entity, options)` draws it as the picture on one of the
  world's own entities, glowing like a screen: every surface of the entity,
  or only the glTF material named `material`, at `width` by `height` texels
  (64 to 2048, default 512).
- `ShowInViewport(x, y, width, height)` draws it over the visitor's view, in
  a rectangle given as fractions of the view from its top left. A headset has
  no such rectangle, so there it answers `false`; show the camera on an entity
  instead.

`SetPosition`, `SetRotation`, `LookAt(position)` and
`AttachToEntity(entity, offset, rotation)` place and aim it; `SetFieldOfView`,
`SetClipPlanes(near, far)` and `SetRate(perSecond)` set its lens and how often
it is drawn again (default 30; `0` draws it once and holds the picture).
`Hide` shows it nowhere, and costs nothing; `Remove` lets it go. List
`<capability>view-control</capability>`.

A camera draws the world as the visitor's view does, never the client's own
interface, and nothing a script can call hands back its picture's contents:
what it sees is shown in the world, or, with `Capture`, kept as a `Picture`
the visitor may save (see `File`).

```js
const ship = Entity.GetByTag('spacecraft');
const moon = Entity.GetByTag('moon');
const screen = Entity.GetByTag('console-screen');
const instrument = Camera.Create({ fov: 2 });
if (instrument && ship && moon && screen) {
  instrument.AttachToEntity(ship, new Vector3(0, 0, 0.00006));
  const moonAt = moon.GetPosition(false);
  if (moonAt) instrument.LookAt(moonAt);
  instrument.ShowOnEntity(screen, { width: 1024, height: 1024 });
}
```

### Marks
Lines, sets of points and labels drawn in the world at a size counted in
pixels, so they stay as wide, as large and as readable at any distance: a
path, a ring round what is selected, a field of dots, a name over a place.
Declare `<profile>marks</profile>`; without it each `Create` answers `null`.
Ask `world.supports('marks')` first, for a client that has none.

- `Marks.CreateLine(options)`: `points` (a list of `Vector3`, or of numbers
  three to a point), `closed`, `color`, `width` in pixels (0.5 to 32, default
  1), `dash` and `gap` in pixels (a `dash` of 0, the default, is solid).
- `Marks.CreatePoints(options)`: `points`, and for each point its own
  `colors` (a list of `Color`, or of numbers four to a point) and `sizes`;
  `color` and `size` (1 to 64 pixels, default 2) for points with none.
  `atInfinity: true` keeps only each point's direction and draws it
  infinitely far away, behind everything, so the points turn with the view
  and never come nearer. `soft: true` draws each point as a glow in place of
  a flat disc: its whole colour at the middle, fading to nothing at its rim,
  so give it a larger `size` than a dot. `src` names a glTF file whose POINTS primitives are
  the points (`POSITION`, with `COLOR_0` and `_SIZE` where it has them).
- `Marks.CreateLabel(options)`: `text`, `point` (a `Vector3`), `color`,
  `size` (the text's height, 6 to 96 pixels, default 14) and `anchor`
  (`above`, `below`, `left`, `right` or `center`).

Every kind also takes `entity` (one of the world's own, which then carries
the mark, its points in that entity's coordinates), `occluded` (default
`true`: nearer content hides it; `false` draws it over everything),
`visible`, `opacity` and `additive` (default `false`; `true` adds the mark's
colour to what is behind it in place of covering it, so it only ever
brightens, and marks that overlap grow brighter).

```js
const craft = Entity.GetByTag('craft');
if (world.supports('marks') && craft) {
  const path = Marks.CreateLine({ color: new Color(0.4, 0.7, 1, 1), width: 2, dash: 8 });
  Marks.CreateLabel({ entity: craft, text: 'Craft', point: new Vector3(0, 1, 0) });
  let t = 0;
  Time.OnFrame((seconds) => {
    t += seconds;
    if (path) path.SetPoints([new Vector3(0, 1, 0), new Vector3(Math.cos(t) * 5, 1, Math.sin(t) * 5)]);
  });
}
```

### Mark
What `Marks.CreateLine`, `CreatePoints` and `CreateLabel` hand back. Every
call answers `true` when it was taken and `false` for an argument it cannot
read or a call the mark's kind does not have. A change made in a
`Time.OnFrame` callback is drawn in that frame.

- Any mark: `SetColor(color)`, `SetOccluded(on)`, `SetVisible(on)`,
  `SetOpacity(opacity)`, `SetAdditive(on)`, `SetEntity(entity)` (or `null`
  for the world's own coordinates), `Remove()`. Opacity is `0` to `1` over the whole mark, on
  top of its colour's own alpha and each point's; `opacity` is also an option
  as the mark is made. A flash on a craft is a set of points carried by its
  entity, made with `soft: true, additive: true` and faded in and out each
  frame.
- A line: `SetPoints(points)`, `SetWidth(pixels)`, `SetDash(dash, gap)`.
- A set of points: `SetPoints(points, colors, sizes)`, `SetSize(pixels)`,
  `SetSoft(on)`.
- A label: `SetText(text)`, `SetPoint(v)`, `SetSize(pixels)`.

A mark is never solid and never pressed, is hidden while its entity is
hidden, and is removed with its entity. Only this visitor sees a mark a
script makes; one every visitor must see is declared in the document.

### File
`Save`, `Open`, `GetLimits`. A world hands the visitor a file to keep and asks
for one of theirs. Both go through the visitor: the browser's own dialog, or
the client's own card where the browser has no save dialog. A script never
gets a path, a folder or a handle, only a yes or no, or the one file picked.
List `<capability>files</capability>`.

**Only after a press.** A dialog opens only within five seconds of the
visitor pressing on the world: a pointer button, a tap, a headset
controller's trigger or grip, or one of the world's own `Dock` tools. Keys
do not count, nor does the click that only takes the pointer to look around.
One press opens one dialog; a second call after the same press, a call while
a dialog is open, and more than six dialogs in a minute are refused. A
refused call shows nothing and answers as if the visitor had declined, and
the console says why (`veml:9:file-refused`). So call these from the handler
of a press, never from a timer or as the world loads.

`File.Save(name, data, type)` answers a promise of `true` when the visitor
saved the file and `false` otherwise. `data` is a string (written as UTF-8),
an `ArrayBuffer` or typed array (written byte for byte), or a `Picture`.
`type` is one of the six below; left out, it is `text/plain` for a string and
`application/octet-stream` for bytes. The name is made safe before the visitor
sees it: no path, no control characters, at most 100 characters, and always
ending in an extension of its type, so `orbit.oem` saved as `text/plain` is
offered as `orbit.oem.txt`.

| Type | Extension | `Open` gives |
|---|---|---|
| `text/plain` | `.txt` | text |
| `text/csv` | `.csv` | text |
| `application/json` | `.json` | text |
| `image/png` | `.png` | bytes |
| `image/jpeg` | `.jpg`, `.jpeg` | bytes |
| `application/octet-stream` | `.bin` to save; any file to open | bytes |

`File.Open(types, as)` answers a promise of `{ name, type, size, text }` or
`{ name, type, size, bytes }` for the one file the visitor picked, or `null`.
`types` is one type or a list (all six when left out); a file is of a type
by its extension, and a picked file of none of them is not handed over. `as`
is `'text'` or `'bytes'` to choose; `bytes` is an `ArrayBuffer`.

`File.GetLimits()` answers `{ saveBytes, openBytes, nameLength }`: 32 MiB to
save, 8 MiB to open, 100 characters. Anything larger is refused whole.

```js
function onSavePressed() {
  File.Save('telemetry.csv', 'time,value\n0,1\n', 'text/csv').then(function (saved) {
    WorldStorage.SetItem('last-save', saved ? 'saved' : 'not saved');
  });
}
function onOpenPressed() {
  File.Open(['application/json']).then(function (file) {
    if (file && file.text) WorldStorage.SetItem('scenario', file.text);
  });
}
```

In WebVerse a world runs in a frame that cannot save a file itself, so the
file is handed to WebVerse, which asks the visitor in a card of its own: the
site the world is on, the file's name, its type and size, Save and Cancel.
`File.Save` answers `true` only when the visitor pressed Save there. WebVerse
checks the name, type and size again and shows one card at a time. On a
world's own page the browser's save dialog is used, as before. Where a
world's page is put in some other page's frame, saving does not work and
`File.Save` answers `false`.

### Picture
What a world camera's `Capture(options)` answers: a still picture of what the
camera sees now, for the visitor to save. `options` is `width` and `height`
(64 to 2048 pixels; by default the size the camera is shown at on an entity,
otherwise 1280 by 720) and `type` (`'image/png'`, the default, or
`'image/jpeg'`). A picture has `width`, `height`, `type` and `Release()`, and
nothing that reads its contents: pass it to `File.Save` as `data`. Taking one
needs no press; saving it does. A world holds at most four, so `Release()`
one when it is done with; `Capture` answers `null` while four are held or
another is being taken.

```js
const lens = Camera.Create({ fov: 40 });
function onPicturePressed() {
  if (!lens) return;
  lens.Capture({ width: 1280, height: 720 }).then(function (picture) {
    if (!picture) return;
    File.Save('view.png', picture).then(function () { picture.Release(); });
  });
}
```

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

`SetSun(direction)` gives the world a sun of its own: a `Vector3` pointing
from the world toward its sun, in the world's own coordinates, of any length.
Every planet in the world is then lit from that direction in place of its own
day's sun (its `day-length`, `time` and `sun-latitude` place no sun), and the
stars stand still in the world's coordinates. Set it every frame from
`Time.OnFrame` to move the sun; WebVerse never moves it itself and works out
no orbit or date. It returns false for a direction of no length or one that is
not three finite numbers. `SetSun(null)` gives each planet its own day back,
and `GetSun()` answers the direction in force at length 1, or `null`. A world
that never calls it is lit exactly as before. In a world with no planets the
direction is kept and nothing is lit by it. It is this visitor's only: nothing
about it is sent to anyone else, so every visitor's copy of the script has to
set the same sun for them to see the same sky.

### Input
`GetMoveValue`, `GetLookValue` (both `Vector2`), `GetKeyValue`,
`GetPointerRaycast`, `AddRigFollower`, `RemoveRigFollower`, `GetGamepad`. In a 4.0 world,
`GetPointerRaycast` and `AddRigFollower` are held back until the visitor allows
`position-reporting`, as under Camera above.

`GetGamepad(index)` gives gamepad 0 to 3 as `{ buttons, axes }`: each button
from 0 to 1 and each stick axis from -1 to 1, in the standard gamepad layout
(17 buttons; the left stick's x and y, then the right stick's). It is `null`
for no pad, a pad without the standard layout, and any pad until one of its
buttons has been pressed afresh in this world (a button already held as the
world opened does not count, and another pad in the slot starts again).
Nothing names the pad, a stick near rest reads 0, and every value is rounded
to a hundredth.

A key your script asks about with `GetKeyValue` is the world's while the 3D
view has the keyboard: what the browser would do with it (F1 opens Help, F3
opens Find) is cancelled. So a script that polls `GetKeyValue('F1')` every
frame has F1 from its first frame. A script that hears keys by its key
handler instead should ask about each key it uses once as it starts
(`Input.GetKeyValue('F1')`), since the client cannot tell which keys a handler
cares for; a key pressed before any script has asked about it is the
browser's. Never cancelled: a key pressed with Ctrl, Alt or the command key,
and F5, F11, F12, Escape and Tab, which a visitor reloads, leaves and gets
about with. At most 64 keys are kept, and they are forgotten as the world
closes.

Poll input from `Time.OnFrame` rather than a loop.

The mouse wheel and a drag reach a world as actions, through `input-binding`:
`<input-binding input="zoom" action="cam.zoom"/>` fires `cam.zoom` with
`{ amount, x, y }` (`amount` in wheel notches, positive for zooming out), and
`<input-binding input="drag" action="cam.orbit"/>` fires `cam.orbit` with
`{ x, y, dx, dy, button }` while the pointer moves with a button held and the
cursor shown, `dx` and `dy` in the same pixels as `x` and `y`. Neither is
bound unless the world binds it. While `zoom` is bound the wheel is the
world's alone: the page does not scroll or zoom, a trackpad's pinch does not
zoom the page, and a planet's own wheel zoom stays off. While `drag` is bound
a right-drag does not open the browser's menu over the view. A world that orbits
its own camera with these also sets the `controls.pointer` hint to `world`, so
a click leaves the cursor shown and the mouse does not turn the view. In the
WebVerse app such a world also has the bar at the bottom step aside when the
visitor presses on the view, as it does for walking; the small menu button, or
Escape, brings it back.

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

### `WorldServer`
`Request`, `Subscribe`, `Unsubscribe`, `Send`, `GetSendCounts`. Your world's own server: the programs
(plugins) that the store named by your world's `hints:placements` runs for it.
You give names, never an address; the client builds the address from your
world's placements description, and sends nothing until that store vouches for
three things: the description, the plugins address the description gives, and
your world's own document. The last is the store's operator's to set (the
`documents` list in the store's settings, the same one that says which worlds
may edit it): until your world's address, or its origin, is on that list, every
call settles to `null`. This is what
stops another world from naming your description and using your plugins as
your visitors.

A plugin written in Python needs its own environment made once before the
store will start it: `worldos plugins setup <the world's folder>`. Without it
the plugin is refused as the store starts, and every call to it answers 404. A
plugin written for Node needs no such step.

A topic gives a listener only the newest thing told on it, never each
telling in turn. So a plugin that announces several things close together,
such as new data under several names, should tell the whole state every time
(every name with its version), not one telling a name: a listener that reads
only the last still learns of them all.

A world names its server in its document: it declares
`<profile>client-hints</profile>` and gives `hints:placements` a `src`. A world
that does neither has no server as far as the client can tell, so every
`WorldServer` call and every grid fill answers nothing; the console says so,
once, the first time a script makes such a call.

```js
async function startJob() {
  const answer = await WorldServer.Request('job-runner', 'start', { steps: 5 });
  // { status: 202, body: { job: '…' } }, or null where nothing could be sent
  return answer;
}

const id = WorldServer.Subscribe('job-runner', 'progress', (body, n) => {
  // what the plugin last told visitors, and the store's number for it
});
if (id !== null) WorldServer.Unsubscribe(id);
```

- `Request(plugin, verb, body)` sends `body` as JSON and answers something to
  `await`, which settles to `{ status, body }` (the store's own status and
  JSON) or to `null`; it never rejects. It answers `null` straight away for a
  name that is not lower-case letters, digits and `-` (1 to 32 characters),
  for a body over 64 KiB, or in a world that names no placements store. It
  settles to `null` where the description gives no `plugins`, the store does
  not vouch for it, more than four requests are already waiting, the world
  has asked more than sixty times in a minute, or the answer did not arrive
  or was not JSON. A status such as 401, 403 or 429 is the store's answer and
  reaches you as it is.
- The visitor's pass for that store goes with the request when they already
  hold one. A request never signs anyone in, and a script never sees the pass.
- `Subscribe(plugin, topic, fn)` answers an id, or `null` for a bad name, a
  seventeenth subscription, or a world with no placements store. `fn(body, n)`
  is called on a later tick: once with what the store holds when you
  subscribe, if anything was told, and again each time the plugin tells
  visitors something newer. What `fn` is given is always read from the store.
- `Subscribe(plugin, topic, fn, { rate: 30 })` asks for the topic up to that
  many times a second, from 1 to 30, where without it a topic is read about
  twice a second. It is still read from the store each time, so what `fn` is
  given is still the store's own. `fn` is called at most once a frame for a
  subscription, with the latest telling: one that was overtaken before the
  frame is not given. A telling over 16 KiB is read at the usual pace, and a
  world whose topics together ask for more than 60 fast reads a second has
  the rest read at the usual pace.
- `Unsubscribe(id)` answers `true`, or `false` for an id that is not live.
  Leaving the world ends every subscription.
- `Send(plugin, verb, body)` is a request with no answer, for steering: it
  answers `true` when WebVerse took it to send and `false` when it did not,
  and nothing comes back from the plugin. Up to 30 a second, each at most
  4 KiB of JSON, to a verb the plugin's manifest marks `"send": true`; who
  may send is the verb's `who`, as for `Request`, and the visitor's pass goes
  with it the same way. A send is never kept for later: one made before the
  store has been read, past the rate, or while eight are still on their way,
  is dropped.
- `GetSendCounts()` answers `{ sent, dropped }` since the world opened:
  `dropped` counts every send that did not arrive, whether WebVerse refused
  it, the store did (a 403 or 429, say), or it was lost. Watch it while you
  build: a world that steers and sees `dropped` rise is sending too fast, to
  a verb that takes no sends, or as a visitor who may not.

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
by that name: one of the six groups below, a capability it can ask the visitor
for, or a profile such as `vehicles`. `world.system` gives four facts, fresh
on each read and frozen: `presentation` (`'flat'` or `'headset'`),
`touch`, `quality` (the visitor's setting, `'low'` to `'ultra'`) and
`soundReady`. Nothing finer is given: no device name and no memory figure.

**Capabilities.** Commands outside the basic set are in six groups, which a
world lists in its metadata (`<capability>physics</capability>`) and the
visitor is not asked about. See BUILDING-WORLDS.md, "Listing what your world
uses".

| Group | Commands |
|---|---|
| `physics` | `SetInteractionState(Physical)` and `(Placing)`, `SetPhysicalProperties`, `GetPhysicalProperties` |
| `sound` | `Sound.PlayFile` and its handle, `PlaySound`, `StopSound`, `SetSoundVolume`, `GetSoundNames` |
| `view-control` | `Camera.SetPosition`, `Camera.SetRotation`, `Camera.AttachToEntity`, `PlaceCameraOn` |
| `shell-tools` | `Dock.*`, `Chat.*` |
| `world-server` | `WorldServer.*` |
| `files` | `File.Save`, `File.Open`, `File.GetLimits`, a camera's `Capture` |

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
`SetTimeout`, `SetInterval`, `StopInterval`, `CallAsynchronously`, `OnFrame`,
`StopOnFrame`, `SetWorldClock`, `GetWorldClock`. Takes **seconds**, where the native `setTimeout`/`setInterval` take milliseconds —
both are available and the units differ, which is worth reading twice.

`OnFrame(fn)` calls `fn(seconds)` once for every frame the world is drawn,
after that frame's input and before it is drawn, with the frame time since
it last ran (never more than 1). It returns an id for `StopOnFrame(id)`, or
`null` when refused (a world may have 64 at once). Move what should move
smoothly here, scaled by `seconds`, rather than from an interval. A callback
that runs past its time is stopped; one that throws keeps being called. All
of a world's frame callbacks, and its timers, share one time budget a frame:
when it is spent, the callbacks not yet run wait for the next frame and go
first then. One cut short by the end of the frame's time is called again,
from its start, first on the next frame; one that cannot finish even when it
goes first is stopped. So keep each one short.

The time is 100 milliseconds a frame for all of a world's callbacks
together; the callback that goes first in a frame always has at least 25. A
frame callback that is still running when its time ends, as the first of its
frame, is stopped for good: it is not called again, and the world goes on
being drawn without it. The browser's console says so once, in a line that
begins `[webverse] a world script's frame callback (Time.OnFrame) was stopped`
and gives the time it had and the time it took. Other callbacks that fail (a
timer cut off for time, a callback that throws) are named in the console too,
up to ten in any ten seconds. If a world goes still while it is still drawn,
look there first, and do heavy work in pieces across frames.

`SetWorldClock(time, rate)` gives the world a clock of its own: the world's
time is `time` seconds now, and from now it gains `rate` seconds for each
second that passes for the visitor (`1` if left out). Any finite rate works:
`1000` runs a day in under a minute and a half, `0` holds time still, and a
negative rate runs it backward. While it is set, the hour and the tide of
every planet that declares a day are read off the world's time in place of
the visitor's clock (so `time` is seconds since 1970-01-01T00:00:00Z where it
means a date), the clouds drift at the clock's rate, and a planet that
declares no day passes its hour at that rate too. It returns false for a time
or rate that is not a finite number. `SetWorldClock(null)` gives the planets
the visitor's clock back, and `GetWorldClock()` answers `{ time, rate }` as of
the call, or `null`. A world that never calls it keeps time exactly as
before. Like the sun, the clock is this visitor's only and is not sent to
anyone else: to show every visitor the same sky, set it from something they
share, such as a time the world's own server gives each of them.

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
