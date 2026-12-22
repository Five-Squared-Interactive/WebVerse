# Building a world

A world is a document at a URL. It opens in a browser with no install and no
account, it can link to other worlds, and it does not depend on us to exist. If
you can serve two files over HTTP, you can publish one.

This guide is for someone making a world, by hand or with an assistant. For the
script API, see [WORLD-API.md](WORLD-API.md).

## The shortest real world

Two files:

```
my-world/
├── index.veml
└── assets/
    └── room.glb
```

`index.veml` is the document. Everything else sits beside it and is named from
it by relative path.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata>
    <title>My Room</title>
  </metadata>
  <environment>
    <entry-point id="default">
      <position x="0" y="1.7" z="5"/>
    </entry-point>
    <entity tag="room">
      <transform>
        <position x="0" y="0" z="0"/>
      </transform>
      <mesh src="assets/room.glb"/>
    </entity>
  </environment>
</veml>
```

Serve that folder over HTTP and open the client at the document's address. That
is the whole contract.

## Two routes in

**From Blender.** Install the
[VEML add-on](https://github.com/Five-Squared-Interactive/WorldKit-VEML-Blender-Plugin),
build a room, press one button. It writes the document, exports your geometry
as glTF named by content hash, works out an entry point from a camera you mark,
and can upload the folder and hand you the link. Nothing in this guide is
needed to use it.

**By hand, or with an assistant.** Write the XML. This is the route worth
knowing even if you use the add-on, because it is what the add-on produces and
what you will edit afterwards.

## The document, part by part

### `<metadata>`

`<title>` at minimum. This is what a visitor sees named.

### `<environment>`

Everything in the world. Entry points, entities, and the background.

### `<entry-point>`

Where a visitor arrives. `id="default"` is the one used when the address names
none; `…/index.veml#gallery-east` arrives at the entry point with that id.

```xml
<entry-point id="default">
  <position x="0" y="1.7" z="5"/>
</entry-point>
```

Put the position where a person would stand — about 1.7 on the vertical axis,
inside the room rather than in a wall. Two of the first worlds we built spawned
the camera in solid geometry, which looks like a broken world rather than a
misplaced number.

An address naming an entry point that does not exist falls back to the default
rather than failing.

### `<entity>`

A thing. It carries a `transform`, something to show, and optionally a `tag` so
a script can find it.

```xml
<entity tag="crate">
  <transform>
    <position x="2" y="0.5" z="-3"/>
    <rotation x="0" y="0" z="0" w="1"/>
    <scale x="1" y="1" z="1"/>
  </transform>
  <primitive shape="cube" color="#8b5a2b"/>
</entity>
```

What an entity can show:

- `<mesh src="assets/thing.glb"/>` — your geometry.
- `<primitive shape="cube" color="#8b5a2b"/>` — a shape with no asset, which is
  how you block out a space before you have models.
- `<link href="…" label="…"/>` — a doorway. See below.

Entities nest. A child's transform is relative to its parent, so group a room's
furniture under one entity and move the lot.

### Splitting a world across documents

A large world does not have to be one file. An entity can name another
document, and that document's entities appear under it, in its frame:

```xml
<entity tag="annex">
  <transform><position x="40" y="0" z="0"/></transform>
  <include href="annex/index.veml"/>
</entity>
```

The included document is a complete world document of its own — the Blender
add-on can export it from its own file — and it is fetched **after** the
visitor is already standing in the root, so a split world opens as fast as its
root alone. Addresses inside it resolve against *its* URL, so the annex and
its assets move together. Up to sixteen such references per document count,
nested up to eight deep; a reference that cannot be fetched is left out with
a note in the client's log, and the rest of the world is unaffected.

An included document contributes its entities and nothing else: its scripts,
input bindings, session declaration, entry points and locomotion settings are
the root's business, and the client says so in its log if the included file
declares any. Put those in the root.

### Repeating a thing

A chair you place forty times is a **prototype**: declared once in
`<metadata>`, placed with an `<instance>` wherever it goes. Parameters are
plain attributes on the instance and `{name}` placeholders in the template:

```xml
<metadata>
  <title>Reading room</title>
  <prototype name="lamp">
    <param name="glow" default="#fff4e0"/>
    <template>
      <entity>
        <primitive shape="sphere" color="{glow}"/>
      </entity>
    </template>
  </prototype>
</metadata>
<environment>
  <entity tag="desk-lamp">
    <transform><position x="2" y="1" z="0"/></transform>
    <instance prototype="lamp" glow="#ff4040"/>
  </entity>
  <entity tag="hall-lamp">
    <transform><position x="-6" y="1" z="0"/></transform>
    <instance prototype="lamp"/>
  </entity>
</environment>
```

The template's entities appear under the entity that holds the instance, in
its frame, so the containing entity is where you position, tag and observe
the thing. A placeholder goes in string attributes — `color`, `src`,
`label`, `tag` — and a value is only ever a value: it cannot add elements or
attributes. A template holds entities, shapes, meshes, links and transforms,
nothing else; `id` and `on-load` inside one are dropped, because every copy
gets its own id.

A prototype can also live at its own address — `<prototype name="chair"
href="parts/chair.vemlp"/>` — a small file whose root is `<prototype>` with
its `<param>`s and `<template>`. It is fetched after the visitor is already
in the world, only if something instances it, once however many times it is
placed; add `integrity="sha256-…"` when it lives on another site, so what you
tested is what loads. Addresses inside it resolve against *its* URL.

### Detail by distance

A heavy model does not need to be heavy from across the map. A `<lod>` holds
several versions of one thing, each from a distance in metres:

```xml
<lod tag="statue">
  <transform><position x="0" y="0" z="-30"/></transform>
  <level range="0"><asset src="assets/statue.glb"/></level>
  <level range="40"><asset src="assets/statue-low.glb"/></level>
  <level range="150"><primitive shape="cube" color="#888888"/></level>
  <level range="400"/>
</lod>
```

The visitor sees one level at a time, the one for how far away they are; an
empty level means "nothing from here out". Only the level for where the
visitor arrives is loaded with the world — the others load the first time
someone walks into their range, so a visitor who never comes close never
downloads the detailed model. Anything in the `<lod>` outside a `<level>`
shows at every distance.

### Linking worlds

A `<link>` on an entity makes it a doorway. This is the part that makes a world
a web page rather than a scene.

```xml
<entity tag="gallery-door">
  <transform><position x="0" y="0" z="-5"/></transform>
  <link href="https://example.org/worlds/next.veml#gallery-east"
        label="To the gallery"/>
  <primitive shape="cube" color="#8b5a2b"/>
</entity>
```

Absolute URLs. A world is addressed the way a page is, and the fragment picks
the entry point you arrive at.

A visitor is shown where they are going before they go — a destination is
displayed before traversal, and walking into something never teleports you. If
you are used to game engines, that restraint is deliberate: it is an
anti-phishing measure, and it is not configurable.
On a touch screen the first tap on a doorway shows where it goes, and a second
tap on it goes through; a drag that ends over one does nothing.

### Interaction without a script

A world is interactive before it has any code. Four inputs exist on every
client — `move`, `look`, `interact` (the primary press), `use` (the secondary
press) — and each can be bound to an **action**, a name you choose:

```xml
<metadata>
  <input-binding input="use" action="lamp.toggle"/>
</metadata>
```

`move`, `look` and `interact` have defaults (walking, looking, activating the
thing you aim at) and keep them unless you bind them; `use` does nothing until
you do. On a touch screen a tap is the primary press: a touch that lifts
close to where it started, within a moment, is `interact` on what it landed
on, and fires `left`/`endleft` handlers and an on-click as a mouse click does.
A drag is looking around and presses nothing. An entity can name an action to
fire once it is loaded:

```xml
<primitive tag="lamp" id="lamp-1" shape="sphere" on-load="lamp.ready">…</primitive>
```

Actions ride a bus a script listens to — `world.actions.on('lamp.toggle',
handler)` — and firing one nobody listens to is harmless. Names starting with
`veml.` are the client's own and cannot be fired by content.

### Embedding a web page

```xml
<html tag="guestbook" url="guestbook/index.html" on-message="guestbook.signed">
  <transform>
    <position x="0" y="1.6" z="-3"/>
    <rotation x="0" y="0" z="0" w="1"/>
    <scale x="2" y="1.2" z="1"/>
  </transform>
</html>
```

That is the whole 2D UI story: an ordinary web page, on a panel in the world,
sized by the transform. The page runs sandboxed — a null origin, no access to
the world or its script — and its one way to speak is `postMessage`: whatever
it posts fires the `on-message` action with the payload as data. The panel
occludes like any surface, but the page is drawn over the view, so it stays
visible through a wall; keep panels where people stand in front of them.

### Scripts

```xml
<script src="behaviour.js"/>
```

Runs in a sandbox with no DOM and no network — see
[WORLD-API.md](WORLD-API.md). The seam between document and script is `tag`:
author the thing in XML, find it with `Entity.GetByTag`, give it behaviour.

A script can also make a thing physical: `crate.SetInteractionState(
InteractionState.Physical)` gives it a rigid body that falls, rests on the
floor and moves when the visitor walks into it. The physics engine loads the
first time a world asks; a world that never asks never pays for it.

```js
const door = Entity.GetByTag('gallery-door');
if (door) door.SetHighlight(true);
```

`GetByTag` returns `null` when nothing carries the tag — a renamed element in
the document, a typo in the script — so check it rather than assume.

### Asking the visitor

Two things a script can do are the visitor's to give, and your world has to
ask for them in its `<metadata>`:

```xml
<capability>persistent-storage</capability>
<capability>position-reporting</capability>
```

`persistent-storage` is `LocalStorage` — remembering something about this
visitor between visits. `position-reporting` is `Camera.GetPosition` —
knowing where the visitor is standing. When a world declares one, the client
shows a small card naming your site and asks the visitor to allow or block
each. The world runs while they decide, and until they allow it the script
gets nothing: `LocalStorage.GetItem` returns `null` and `Camera.GetPosition`
returns `null`. Write the script to cope with that, because a visitor may
also say no. Their answer is remembered for your site, so they are asked once,
and they can forget it from the menu.

A world that does not declare a capability does not get it. Names outside the
spec's list (`microphone`, `camera`, `persistent-storage`,
`position-reporting`, `network:<origin>`) are ignored with a warning; the
first two and `network:` are recognised but there is nothing in the client
they could unlock yet, so they are never asked about.

### Listing what your world uses

Most of what a script does needs nothing declared: finding, moving, showing and
hiding your world's things, making shapes, lights and sky, actions, timers,
input, and sending the visitor to another world. Six groups of commands are
listed in `<metadata>` when your script uses them:

```xml
<capability>physics</capability>
<capability>sound</capability>
```

- `physics`: giving something a body (`InteractionState.Physical` or
  `Placing`), and `SetPhysicalProperties` and `GetPhysicalProperties`.
- `sound`: `Sound.PlayFile` and an entity's `PlaySound`, `StopSound`,
  `SetSoundVolume` and `GetSoundNames`.
- `view-control`: taking over the visitor's view, with `Camera.SetPosition`,
  `Camera.SetRotation`, `Camera.AttachToEntity` and `PlaceCameraOn`.
- `shell-tools`: your own buttons in the client's bar (`Dock`), and `Chat`.
- `world-server`: asking the programs your world's own store runs, and hearing what
  they tell visitors (`WorldServer`).
- `files`: offering the visitor a file to save and asking for one of theirs
  (`File.Save`, `File.Open`), and a camera's `Capture`. Each dialog opens only
  after the visitor presses something in your world.

Listing one asks the visitor nothing. It tells the client what your world will
use: the client fetches that part early, once the world is walkable, and a
client without it says so when the world loads, rather than when the script
first calls. A script that uses a group its world does not list still works
for now, and the client says so once in the console; list it and the message
goes. A client that lacks a group answers its commands with `null`, or
`false` for one that changes something, and your world stays walkable.

A script can ask what the client has: `world.supports('vehicles')` is true for
a capability or a profile this client has. `world.system` gives four facts
and nothing finer: `presentation` (`'flat'` or `'headset'`), `touch`,
`quality` (the visitor's own setting, `'low'` to `'ultra'`) and
`soundReady` (the visitor has tapped, clicked or pressed a key, so sound may
play). Read it when you need it; it changes while the world is open.

### Unknown elements are ignored

A client that meets an element it does not know ignores it and carries on. It
never fails the load. That is a guarantee you can build on: a newer world opens
in an older client, with less in it.

## Assets

glTF — `.glb` preferred. Name files by the hash of their contents and a
visitor's browser can cache them forever, because the same bytes are always the
same URL and changed bytes are a new one. The Blender add-on does this for you.

Hashed names are awkward to write by hand, and they change every time a model
does. A `manifest` lets the document use a name of your choosing and keeps the
real address in one small file:

```xml
<metadata>
  <title>Gallery</title>
  <manifest href="manifest.json"/>
</metadata>
…
<asset tag="statue" src="manifest:statue"/>
```

```json
{ "statue": "https://cdn.example/models/statue-3f9a2c.glb" }
```

`manifest:` names work in an asset's `src`, an `include` or `prototype`
`href`, and a script's `src`; the file maps each name to a full `http(s)`
address, one step, no name pointing at another name. The client fetches the
manifest once, only if the document uses a name. Re-export the model, update
one line in the manifest, and every world that names it follows. A name the
manifest does not have fails that one reference, with a note in the log, and
nothing else.

Keep the first load small. A visitor should be walking around in about two
seconds, and that budget is mostly spent on the first mesh.

The way to keep a heavy thing off that first load is to say how big it is:

```xml
<asset tag="statue" src="assets/statue.glb">
  <transform><position x="0" y="0" z="-80"/></transform>
  <bounds center="0 2 0" size="3 4 3"/>
</asset>
```

`bounds` is a box in metres, in the entity's own space. With one declared, the
client does not download the model until the visitor is within about 150
metres of the box and looking at it; until then only the box is known, which
costs nothing. The same works on an entity that holds an `<include>` and on a
`<lod>`. Declare the box a little generous rather than tight: it only decides
*when* something loads, never what is shown — a model larger than its box is
drawn whole, with a note in the client's log. A world with no entry point
opens facing its declared boxes, so a visitor sees the heavy thing arrive.

### Lighter versions for smaller devices

A phone should not have to download and hold what a desktop can. Give a model
a lighter version and say which devices it is for:

```xml
<asset tag="hall" src="hall.glb">
  <source quality="medium" src="hall-light.glb"/>
</asset>
```

- `src` on the `asset` is the full version. It is also what any client that
  does not know `source` loads, so nothing breaks for anyone.
- Each `source` is another file for the same thing, and `quality` is the
  highest level it is meant for: `low`, `medium`, `high` or `ultra`. The client
  loads the lightest version that is not below the visitor's level. Above, a
  visitor on `low` or `medium` gets `hall-light.glb`; on `high` or `ultra`,
  `hall.glb`.
- One `source` is enough. Add more only where a middle version is worth
  making.
- A lighter version is a whole file, so make it lighter however suits it:
  smaller pictures, fewer triangles, a simpler model. A lightmap is named
  inside the glb, so the lighter glb names its own smaller one.
- Keep every version the same size and in the same place. Visitors on
  different devices stand in the same room, and the entity's position, link
  and children are the same whichever file is drawn.
- Put `source` after the asset's other children.

The visitor's level is the Quality setting in the client's menu; left on
automatic, the client picks one from what the browser says about the device.
Changing it reloads the models whose file changes, in place, without leaving
the world. A lighter file that fails to load gives way to the full one.

## Light and shadow

A world that says nothing about how it looks gets the client's default look:
no light of its own, no environment map, no sky (a panorama or the `sky`
profile), no planet and none of `hints:view`'s look attributes (`tone`,
`exposure` and the eye's other settings, `bloom`, `sun-flare`, `sunbeams`,
`grade`; the detail and camera settings do not count). The default look is a cool sky light
from above, a darker warm one from the ground, a warm sun part way up the sky
that casts shadows (so what stands in the world stands on its ground), a soft
graded environment for shiny surfaces, the tone curve described below, and, on
the high and ultra tiers, ambient occlusion. If a visitor arrives under a roof,
the default sun casts no shadow, since the roof would leave the inside in the
dark; the client looks again as the world's content arrives in its first few
seconds. A surface drawn unlit (its light painted in) is never a roof, and
under the default look never casts or takes a shadow.

A world that declares any of those things keeps the view it always had: a
plain white sky light and sun that cast nothing, a flat grey environment, no
curve and no occlusion, apart from a curve its `tone` asks for. If a light
arrives after the world is entered (an included document, a script), the
default look stands down at once and the world keeps that plain lighting
alongside its new light. To light a
world yourself, light it in Blender and declare the profile:

```xml
<metadata>
  <title>Gallery</title>
  <profile>lighting</profile>
</metadata>
```

The lights in your `.glb` files (sun, point and spot, as glTF carries them)
then light the world, and the default lighting steps aside. A world that
declares the profile but whose files carry no lights still gets the defaults:
nobody opens a black world.

The sun in a glb casts shadows onto everything in the world, without being
asked (glTF has no flag to ask with): the brightest directional light in a glb
is its sun, and a dimmer one beside it is a fill that lights without casting.
One sun per world casts, so a second glb's sun lights but does not shadow, and
the log says so. The first spot light in a glb casts its shadow too, one such
spot per world; the rest light without casting. Point lights from a glb cast
none. A light declared in the document with `cast-shadows` (the older `light`
entity and the HTML dialect carry it) gets the same: one cascaded shadow for the
world's directional light and one per spot light. How sharp shadows are is the
visitor's choice, a client setting (`graphics.shadowMapSize`: 1024 by default,
at most 2048, 0 turns shadows off), so do not make a scene that needs a shadow
to be readable. Light colours arrive as authored; the client adds no tint of
its own.

A script can change a light afterwards with `SetLightProperties`: colour,
intensity, range, a colour temperature in kelvin (2700 is a warm bulb, 6500
leaves the colour as set, higher is cooler) and, on a spot light, the inner and
outer cone angles. See `docs/WORLD-API.md`.

### How light is shown

Light can be brighter than the screen's white: a sunlit wall, a strong lamp.
A tone curve pales the brightest things toward white instead of cutting them
off there and changing their color. Under the default look the client draws
lit surfaces through Khronos PBR Neutral, which leaves a surface's color as you
made it under neutral light and compresses only what would pass white. A
surface drawn unlit (a glTF material marked `KHR_materials_unlit`, such as a
wall with its light painted in) and the world's background (its panorama) are
drawn through no curve, so they show exactly as painted. A world can choose its
curve with `tone` on `hints:view` (the `client-hints` profile): `neutral`,
`aces` (more contrast, colors shift as they brighten), `none` (no curve), or
`auto`, the default look's curve for a world that declares no look and no
curve for any other. `agx` is reserved: it is drawn with the default look's
curve, in any world, with a warning.
Naming a tone is declaring a look, so the rest of the default look stays away:

```xml
<hints:hints>
  <hints:view tone="aces"/>
</hints:hints>
```

A world's `exposure` is applied to the view after the curve.

### The sun in the visitor's eyes

A world can ask for the sun to flare when the visitor looks toward it, with
`sun-flare` on `hints:view` (the `client-hints` profile). The sun is the
world's first directional light. The flare shows while nothing hides the sun,
and what hides it is decided by the materials in your models:

- A solid material hides it: a wall, a post, a cut-out (alpha-clipped) leaf.
- A blended material does not: the visitor sees the sun through window glass.
- A material you mark as backdrop does not. A sky or a distant ground you
  model as a mesh with a picture on it is not in front of the sun, it is where
  the sun is drawn. Give that material the custom property `veml_backdrop`,
  ticked (or 1); Blender's glTF export writes it as the material's `extras`:

```json
"extras": { "veml_backdrop": true }
```

Without the mark a mesh sky is a wall like any other and the flare never
shows. A sky declared in the document (`background`) needs no mark.

### Baked light

Lamps that never move can be baked into a picture instead of lit live: soft
pools, bounced light and contact shadow at no cost per frame. A material names
its picture with two custom properties, which Blender's glTF export writes as
the material's `extras` when custom properties are exported:

```json
"extras": { "veml_lightmap": "lounge_light.png", "veml_lightmap_intensity": 4 }
```

- `veml_lightmap` is a PNG, JPEG or WebP file beside the glb, addressed the way
  a glb addresses any picture it links. Several materials may name the same
  file; it is fetched once.
- The picture is laid out on the mesh's **second** UV map (`TEXCOORD_1`), a
  layout where no two faces overlap. Give that UV map no texture transform.
- It holds light only: bake the diffuse light (direct and bounced) **without**
  the surface colour. The client multiplies it by the material's own colour, so
  the sharp detail stays in the material's pictures and the baked light can be
  much coarser. A bake with the colour already in it would be coloured twice.
- Store it as a colour picture is stored (sRGB, 8 bits is enough).
  `veml_lightmap_intensity` multiplies it on the way in, so light brighter than
  white fits: divide the bake by 4, write 4 here. It is 1 when left out.

Live lights still add on top, so keep the sun and anything that should glint
out of the bake and in the glb's lights. Reflections are not touched. A
material exported as unlit takes no baked light, and a picture that cannot be
fetched leaves the model as it would have been without one.

The file has to be in the world's folder to be published with it. A folder
you assemble yourself carries whatever you put in it.

**From a .blend** you set none of this by hand. Bake in Blender and save; the
export, from the add-on, from `veml-ingest`, or when the .blend is opened in
WebVerse, finds the bake, writes the picture into the world's folder and
writes the two properties:

1. Give the model a second UV map with no overlapping faces, second in the
   list of UV maps. The picture is always read on the second one, whatever it
   is called.
2. Make an image whose name starts with `lightmap` (any case), tick **32-bit
   Float** if any light is brighter than white, and bake into it: Bake Type
   **Diffuse**, with **Direct** and **Indirect** on and **Color** off. Blender
   bakes into the selected Image Texture node; leave that node unconnected.
   A Combined bake, or Diffuse with Color on, has the surface colour in it and
   will draw too dark.
3. Save the .blend with the image packed, or saved beside it.

A float image is divided to fit 8 bits, by 2, 4, 8 or 16 as its brightest
value needs, and `veml_lightmap_intensity` is set to match; light more than 16
times white is clipped. An 8-bit image is carried as it is, and whatever was
brighter than white in it was already lost when Blender baked.

To use an image with another name, set the custom property `veml_lightmap` on
the material to the image's name. `veml_lightmap_intensity` beside it, if you
set one, multiplies the result.

A material is left without its baked light, and the import report says why,
when a mesh using it has no second UV map, when the mark names no image in the
file, or when the image's file is missing. The model still loads.

## Water

A lake, a sea, a pool: declare the `water` profile and place a body in the
environment. A body is a box; its top face is the surface, at the transform's
`y`, and the water fills the box below it.

```xml
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:water="http://www.fivesqd.com/schemas/veml/4.0/profiles/water"
      version="4.0">
  <metadata>
    <title>Lakeside</title>
    <profile>water</profile>
  </metadata>
  <environment>
    <entry-point id="default"><position x="0" y="1" z="30"/></entry-point>
    <primitive tag="shore" shape="cube" color="#6b7a4aff">
      <transform><position x="0" y="-0.5" z="40"/><scale x="80" y="1" z="20"/></transform>
    </primitive>
    <water:body color="#2a6f97ff" deep-color="#0b2a3aff" clarity="6" waves="0.2">
      <transform><position x="0" y="0" z="-20"/><scale x="200" y="4" z="120"/></transform>
    </water:body>
    <water:blocker>
      <transform><position x="10" y="0" z="-15"/><scale x="8" y="4" z="6"/></transform>
    </water:blocker>
  </environment>
</veml>
```

`color` is the water where it is shallow, `deep-color` where it is deep,
`clarity` the depth in metres at which it has become the deep colour, `waves`
(0 to 1) how much the surface moves. All four have defaults; `<water:body/>`
alone is a metre of water at the origin.

Water is not solid. A visitor who walks off the shore swims: slower than
walking, on all three axes, drifting gently up to the surface when idle. Space
is a stroke upward, Shift goes down, and ground within a step of the surface
is climbed onto, which is how they get out. Give a body a bed (the shore here
continues under it; a plane or the terrain does too) so a client without the
profile shows a dry lakebed rather than a hole, and so the visitor has
something to stand on in the shallows.

A `water:blocker` is a box where water does not apply: a boat's hull, a room
below the waterline. Inside it the visitor is dry and the surface is not
drawn. Both elements sit in the environment beside the entities and are not
entities themselves: nothing can be parented to them and scripts do not see
them. Flow, buoyancy and shaped bodies are outside the profile; compose a
winding river from several boxes, or carve one with blockers.

## Cars

A car a visitor can get into and drive is an entity carrying `vehicle:car`,
in a world that declares the `vehicles` profile:

```xml
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:vehicle="http://www.fivesqd.com/schemas/veml/4.0/profiles/vehicles"
      version="4.0">
  <metadata>
    <title>Harbour street</title>
    <profile>vehicles</profile>
  </metadata>
  <environment>
    <asset tag="cab" id="cab" src="cab.glb">
      <vehicle:car seat="-0.4 1.15 0.1" speed="14" exit="left" wheels="wheel_*"/>
    </asset>
  </environment>
</veml>
```

A visitor clicks or taps it from a few metres away to get in, and sits where
`seat` says (the driver's eyes, in the car's own frame; +z is its nose). W
and S, the stick or the touch pad drive it; A and D steer; they can still look
around. It stays on the ground, climbs kerbs, and stops at walls. A click or
tap, or the Get out button, puts them on the `exit` side, or on another
side if that one is blocked.

- `speed`: top speed in metres a second, 1 to 60 (default 12, a town street).
- `exit`: `left`, `right` or `back` (default `left`).
- `wheels`: your model's wheel node names, `*` for any characters. Those
  wheels spin as it drives, and the front pair turns with the steering. Leave
  it out and the car still drives, wheels still.

One person drives a car at a time. Add `<synchronizer service="main"/>` to
the same entity and everyone in the room sees it driven (see "Moving things
together" under Multi-user). A car is not a physics object: it does not skid
or push things, and there are no aircraft yet. Your world loads the code for
cars only if it declares the profile and has one.

## Multi-user

The protocol is WorldSync, and a world opts in by declaring where its session
lives — in the document, with no script:

```xml
<synchronization-service type="worldsync"
                         address="wss://sync.example/"
                         id="main"
                         session="My Room"/>
```

Visitors then meet by opening the same link. The first visitor's tab holds the
room and a rendezvous at that address introduces each newcomer. The Blender
add-on writes this declaration for you. A world with no session, or whose
session is unreachable, still opens — it is simply solo. Nothing about being
walkable depends on the sync working.

`type` is an open identifier; a client uses the first declaration whose type it
implements and ignores the rest. This client implements `worldsync`, in both of
its modes — a room held by the first visitor's tab, or a room held by an
instance an operator runs — and the declaration is the same line either way.
There is nothing to script: no global, no join call. Declare the room.

In a room held by a visitor's tab, the others connect to that tab directly.
Two home networks manage that through public STUN servers the client already
knows about. Some office, mobile and university networks allow no direct
connection at all; for those you need a TURN relay, which carries the room's
traffic, and you name it on the declaration:

```xml
<synchronization-service type="worldsync" address="wss://sync.example/"
                         id="main" session="My Room"
                         ice-servers="stun:stun.example:3478 turn:user:secret@relay.example:3478"/>
```

Anything in a world document is public, that credential included. Use a
managed TURN service that issues short-lived credentials, and prefer putting
them in the client's own setting (`network.iceServers`, which replaces the
document's list) on the page that serves your world. A visitor whose network
cannot reach the others is told so in the messages panel; the world stays
walkable for them, alone.

### Moving things together

A thing everyone should see in the same place (a tram, a ball, a door) names
the session too, by the declaration's `id`:

```xml
<primitive tag="tram" id="tram" shape="cube">
  <transform><scale x="4" y="0.5" z="12"/></transform>
  <synchronizer service="main"/>
</primitive>
```

Then whoever's tab moves it, by its script, by physics, or by walking into
it, moves it for everyone, and the others see it travel there smoothly. One
visitor moves it at a time. While they do, any other tab's script that tries
to move it is refused (`SetPosition` and the rest return `false`) and the
thing does not budge. Two seconds after they stop, anyone may. A visitor who
arrives later finds it where it is now. Someone standing on it is carried, on
every visitor's screen.

So a tram written the simple way, with a script that drives it on every
visitor's tab, needs nothing more. The first tab to drive it is the driver,
and everyone else sees what that tab does. If that visitor leaves, the next
tab whose script moves it takes over from where its own script has it, which
can mean a jump.

Its position, rotation and scale are shared, and its children go with it.
Give it an `id`, or a `tag` nothing else in the document has, so every
visitor knows it by the same name; without one it stays on each visitor's
own tab, and the console says so. Other changes a script makes, such as
hiding it or changing its text, are not shared.

### Running your own instance

If the room must exist before anyone arrives and stay after everyone leaves —
a standing exhibit, a classroom — run an instance: a long-lived process that
holds the room, so no visitor's tab ever does. It is the
`@fivesqd/worldsync` package's `bin/instance.mjs`, and that package carries a
`Dockerfile` for it. You give it
the room's name, your world's `index.veml` address, and the public `wss://`
address you will put in front of it; it prints the exact
`<synchronization-service …/>` line to paste into your document. If your world
shares moving things, start it with `--snapshot-from ops` instead of the
document's address, so a visitor who arrives later finds them where they are.
A restart
empties the room — nothing is persisted — and when the instance is down the
world still opens, solo. Five Squared runs no instances; the default rendezvous
is the only sync service it operates.

## Serving it

Any static host. Two rules:

- **Serve `index.veml` with no-cache or an ETag**, and hashed assets with a far
  future expiry. The document changes; the assets do not.
- **If the client is on another origin, allow it CORS.** Same-origin is simpler,
  which is why the publishing service serves the client beside the worlds.
- **Who may open it is the host's call, with the web's own answers.** A world is
  the same bytes whether anyone may read it or only the people its owner names.
  A host that restricts one answers 401 (sign in) or 403 (not allowed) and the
  client tells the visitor so; nothing in the document changes. The publishing
  service does this when the add-on's *Only People I Allow* box is ticked.

## Checking a world before you show anyone

- **Validate the document against the schema.** The Blender add-on refuses to
  write a world that does not validate; by hand, validate it yourself. An
  invalid document is the one failure that is entirely avoidable.
- **Open it and walk around.** Look for the two classic faults: an entry point
  inside geometry, and materials that render flat magenta, which means a texture
  the document references is not beside it.
- **Open it on a phone.** The controls differ and the budget bites harder.

## What a world must never need

Not an account, not our servers, not our permission. If something you are
building only works because of a service we run, that is worth questioning
before you build on it — the format is designed so a world outlives any one
tool or company that made it, including ours.
