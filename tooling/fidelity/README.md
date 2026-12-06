# Fidelity harness — Eevee-parity verification

The adversarial review's B1 finding: "matches Blender Eevee" was being
asserted from untracked scratch scripts, and a regression (the window
reflections silently stripped by a per-material exclusion) shipped ONE
commit after the pane values had been verified — because nothing checked in
guarded them. This directory is the committed, reproducible form of that
verification.

## What "match" means (the defined property)

Parity is a **bounded claim**, not a pixel-identity claim:

- **Poses**: each corpus world defines poses (feet position + yaw/pitch)
  in its `*.json` spec here. The shell frame comes from the world's entry
  point at that pose; the golden comes from `lookdev_render.py` at the
  IDENTICAL pose.
- **Regions**: rectangular regions per pose (window pane, wall, counter…)
  compared by mean RGB.
- **Tolerance**: per-region max channel delta (default 12/255). Inside the
  band = match.
- **Out of scope, by design** (declared, not hidden): screen-space
  reflections of the room (opt-in prototype), emissive bloom, soft
  shadows, and everything past the LDR bake's dynamic range. The exposure /
  tone-mapping story owns the residual global curve difference.

## Scripts

- `shot.cjs <app-url> <world-url> <out.png> [x,y,z,yawRad[,pitchRad]]` —
  loads the world in REAL
  Chrome with WebGPU (`channel:'chrome'`, `--enable-unsafe-webgpu`;
  bundled Chromium silently falls back to WebGL2 on Windows — dxil.dll)
  and screenshots after settle. Prints `{engine, distinctColors, verdict}`
  so a black frame can never pass silently.
- `sample.cjs <png> <spec.json> <pose-name>` — mean RGB of each region.
- `compare.cjs <spec.json> <pose-name> <shell.png> [golden.png]` — asserts
  each region against the golden render (or the pinned values recorded in
  the spec when no golden is present); exit 1 on breach, with a per-region
  report.
- `lookdev_render.py` — Blender-headless golden generator: renders a
  `.blend` at a VEML pose with a given HDRI as the world (Eevee, Standard
  view transform). VEML→Blender mapping: `blender = (−x, −z, y + 1.75)`.
  **Golden-mode alignment depends on the FOV match**: the script sets
  `angle_y = 0.8` rad DELIBERATELY equal to Babylon's default vertical
  `camera.fov` (0.8) — change either side and every region rect misaligns.

## Two corpus worlds, two HDRIs

The harness gates against two deployments of the same living room, each
with its own spec beside the corpus:

| world | spec | HDRI | poses |
|---|---|---|---|
| `/worlds/living-room/` | `corpus/fidelity/living-room.json` | forest.exr | closewin, desk, wide-living |
| `/worlds/living-room-city/` | `corpus/fidelity/living-room-city.json` | city.exr | closewin, wide-living |

The city world exists so the pipeline's numbers are shown to hold under a
second, brighter sky, measured rather than inherited. Its spec records the
measurement in full: the exposure E the bake divided city.exr by and the
ratio it measured, the intensity, diffuse and glazing boost derived from
them, the shell's pinned values at both poses (the Blender-free regression
gate, 12/255), and per region the Eevee golden mean and the band between
the two, with the owner of any band wider than the gate named. Under the
exposure model the lit surfaces of both
worlds hold the gate against the golden; the bands that remain are
materials (a magenta missing-texture wall and counter, white-in-Eevee
curtains) and the panes' room reflection, never the sky's exposure. Read
the numbers from the spec, not from here; the spec is what the gate runs.

Two spec fields carry the split between the two kinds of claim:
`goldenTolerance` on a region is the tolerance used only against a golden
(absent: `tolerance`), and `goldenSkip: true` marks a region never compared
against a golden. Pane regions carry the latter by standing decision:
Eevee's viewport panes show the room by screen-space reflection, and the
corpus decision is the ENVIRONMENT in reflections (room
reflections stay opt-in). Both regions are still gated against their pins.

Two reproducibility notes: (a) parity is a LOOK claim, not a BYTES claim —
Cycles bakes are not guaranteed byte-stable across runs, so re-ingesting can
mint a new content hash for a visually identical glb; (b) pinned tolerances
are per-region: every lit region holds 12/255 against its pin, and the few
that carry a wider band (`tolerance` or `goldenTolerance` on the region)
say in their note which difference owns it. The uncalibrated 30/255 band
that `wide-living` once carried for a uniform warm shift on whites is gone:
the exposure model removed the shift (floor, couch and console land within
3 to 8 levels of the golden in both worlds).

## Running (manual/integration — the deviations-register I.16 pattern)

CI cannot run this tier (it needs real Chrome+WebGPU on a GPU host and a
local Blender for goldens), so it is a DOCUMENTED manual step, run before
merging any change that touches environment/lighting/material policy:

```sh
# 1. dev server serving the corpus world
pnpm dev &

# 2. shell frame at the spec's pose. The optional 4th argument overrides
#    the entry point (position + yaw + pitch via the dev-handle test
#    surface) — REQUIRED for pitched poses like wide-living, which no VEML
#    entry-point can express.
# world URL WITHOUT a leading slash — Git Bash rewrites /worlds/… into its
# install prefix (MSYS path conversion); the script prepends the slash.
node tooling/fidelity/shot.cjs http://localhost:5173/ \
  worlds/living-room/index.veml out/shell.png

# 3. golden (only when the .blend or HDRI changed). The corpus scene lives at
#    corpus/scene/ so its relative "//../ASSETS/…" library link resolves
#    (corpus/README.md layout note); give the HDRI as a full path.
"C:/Program Files/Blender Foundation/Blender 4.5/blender.exe" --background \
  --factory-startup ../../corpus/scene/living-room.blend \
  --python tooling/fidelity/lookdev_render.py -- \
  out/golden.png 800 450 3.0 0.1 5.0 0.708 \
  "C:/Program Files/Blender Foundation/Blender 4.5/4.5/datafiles/studiolights/world/forest.exr"

# 4. verdict
node tooling/fidelity/compare.cjs ../../corpus/fidelity/living-room.json \
  closewin out/shell.png out/golden.png
```

Pose/region/pin SPECS are corpus DATA and live with the corpus
(`corpus/fidelity/*.json`) — the scripts here are generic and take the spec
path as an argument (maintainer rule: nothing corpus-specific inside
webverse). Both specs PIN the last verified shell values, so
step 4 works as a pure regression gate without Blender: any environment
change that moves a region beyond tolerance fails loudly instead of
shipping silently. For the city world the same four steps apply with
`worlds/living-room-city/index.veml`, `corpus/scene/living-room-city.blend`,
`corpus/fidelity/living-room-city.json` and the city.exr path; `wide-living`
needs the pose override `3.5,0.1,6.5,3.1,0.15` on the shot.
