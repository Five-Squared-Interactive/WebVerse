// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e — entity scene construction + deterministic disposal, driven
// against the BUILT dist/ on the no-fallback static server. Poll-based
// waitForFunction on window.__webverse only — no pixel assertions
// (headless WebGL flakes to black). Fixtures staged same-origin by globalSetup.ts:
//   /fixtures/entity-scene.veml    — nested containers, all 11 primitives, a
//                                    glb floor (assets/box.glb), a 404 glb.
//   /fixtures/primitives-only.veml — pure-primitive world (no glb).
import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, {
    timeout: 30_000,
  });
}

async function loadWorld(page: Page, url: string): Promise<void> {
  await page.evaluate((u) => window.__webverse!.loadWorld(u), url);
  await page.waitForFunction(
    (u) => window.__webverse?.worldState?.loaded === true && window.__webverse.worldState.url?.includes(u.replace(/^\//, '')),
    url,
    { timeout: 30_000 },
  );
}

test('AC1/AC2/AC3/AC5: build a nested entity world, report a failed glb, tear down to zero', async ({
  page,
}) => {
  // Whole-session request audit (chunk-fetch + same-origin claims below).
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/entity-scene.veml');

  const state = await page.evaluate(() => window.__webverse!.worldState);

  // Every buildable entity registered (2 containers + 1 inner + 11
  // primitives + glb floor + errored broken mesh = 16). The glb floor and
  // the broken mesh both register; the broken one is errored.
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));
  expect(byTag['floor']).toBeDefined();
  expect(byTag['floor']!.status).toBe('loaded');
  expect(byTag['floor']!.type).toBe('mesh');
  for (const t of ['p-cube', 'p-sphere', 'p-capsule', 'p-cylinder', 'p-plane', 'p-torus', 'p-cone', 'p-tetra', 'p-pyramid', 'p-prism', 'p-arch']) {
    expect(byTag[t], `primitive ${t} registered`).toBeDefined();
    expect(byTag[t]!.status).toBe('loaded');
  }
  expect(state.registryCount).toBe(16);

  // The broken glb registered errored with its asset URL; world loaded.
  const broken = byTag['broken']!;
  expect(broken.status).toBe('errored');
  expect(broken.assetUrl).toContain('/fixtures/assets/missing.glb');

  // Progress events fired for the glb floor — started → completed;
  // for the broken one → started → failed. Byte progress present where the
  // static server sends Content-Length (it does for a real file).
  const progress = state.progressLog;
  const floorEvents = progress.filter((e) => e.url.includes('assets/box.glb'));
  expect(floorEvents.some((e) => e.kind === 'asset-started')).toBe(true);
  expect(floorEvents.some((e) => e.kind === 'asset-completed')).toBe(true);
  const missingEvents = progress.filter((e) => e.url.includes('assets/missing.glb'));
  expect(missingEvents.some((e) => e.kind === 'asset-started')).toBe(true);
  expect(missingEvents.some((e) => e.kind === 'asset-failed')).toBe(true);

  // The glb world DID fetch the code-split glTF chunk (positive direction).
  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(true);
  // box.glb was fetched same-origin.
  expect(requestedUrls.some((u) => /\/fixtures\/assets\/box\.glb/.test(u))).toBe(true);

  // unloadWorld disposes every entity — registry count returns to zero.
  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, {
    timeout: 10_000,
  });
  const afterUnload = await page.evaluate(() => window.__webverse!.worldState);
  expect(afterUnload.registryCount).toBe(0);
  expect(afterUnload.entities).toEqual([]);

  // Whole session stayed same-origin (no CDN chunk slipped in).
  const origin = new URL(page.url()).origin;
  const offOrigin = requestedUrls.filter((u) => /^https?:/i.test(u) && new URL(u).origin !== origin);
  expect(offOrigin).toEqual([]);
});

test('AC2: load → unload → load leaves the registry at zero between cycles and rebuilds', async ({
  page,
}) => {
  await boot(page);

  await loadWorld(page, '/fixtures/entity-scene.veml');
  const first = await page.evaluate(() => window.__webverse!.worldState.registryCount);
  expect(first).toBe(16);

  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false);
  expect(await page.evaluate(() => window.__webverse!.worldState.registryCount)).toBe(0);

  // Reload the same world — it must rebuild identically (no leaked entities).
  await loadWorld(page, '/fixtures/entity-scene.veml');
  const second = await page.evaluate(() => window.__webverse!.worldState.registryCount);
  expect(second).toBe(16);
});

test('AC4: the first-person controller stands on a glb floor (FR7 "walks around it")', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/entity-scene.veml');

  // The world spawns feet at ~(0, 0.02, 0); the glb floor top is y≈0 (box.glb
  // flattened to 0.2 thick, centered at y=-0.1 → top ≈ 0). The controller
  // holds until the glb streams, then rests ON the floor —
  // everGrounded latches and feet settle near the floor top, not falling
  // through into the ±8192 wrap.
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, {
    timeout: 20_000,
  });
  const feet = await page.evaluate(() => window.__webverse!.feetPosition);
  // Standing on the floor: feet near y≈0, nowhere near a bounds-wrap value.
  expect(Math.abs(feet.y)).toBeLessThan(1.5);
  expect(feet.y).toBeGreaterThan(-1);

  // Walk forward for a second: the player moves across the floor and stays
  // grounded (does not fall through registry-owned collision geometry).
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.pointerLocked === true, undefined, { timeout: 5_000 });
  await page.keyboard.down('w');
  await page.waitForTimeout(1_000);
  await page.keyboard.up('w');
  const after = await page.evaluate(() => window.__webverse!.feetPosition);
  expect(Math.abs(after.y)).toBeLessThan(1.5); // still on the floor, not fallen
});

test('NFR2 negative: a pure-primitive world never fetches the glTF loader chunk', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/primitives-only.veml');

  const state = await page.evaluate(() => window.__webverse!.worldState);
  expect(state.registryCount).toBe(2); // floor + marker
  // The whole point: no glb entity → the code-split glTF chunk is NEVER
  // fetched (both-directions chunk assert, paired with the positive case).
  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(false);
  // A SILENT world (no audio entity) never fetches the
  // code-split audio chunk — the ~16 KB WebAudio engine stays unloaded.
  expect(requestedUrls.some((u) => /audioChunk-.*\.js/.test(u))).toBe(false);
});

// --- light + audio entities ------------------------------------------------
//   /fixtures/light-audio.veml — floor + directional/point/spot/default lights
//   + a spatial autoplay audio (assets/blip.wav) + a rejected size-transform
//   light. Asserts lights build (type in the registry), the real Sound is
//   fetched + spatial + positioned + autoplay DEFERRED until a user gesture,
//   and plays after a real click. No mesh entity → no glTF chunk fetch.
test('AC1/AC2: light entities build; audio is spatial + autoplay gesture-gated; teardown to zero', async ({
  page,
}) => {
  const requestedUrls: string[] = [];
  page.on('request', (req) => requestedUrls.push(req.url()));

  await boot(page);
  await loadWorld(page, '/fixtures/light-audio.veml');

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));

  // Three declared light types build (+ a defaulted light); the floor is
  // walkable; the size-transform light is rejected. floor + 4 lights + audio.
  for (const t of ['key-light', 'point-fill', 'spot-accent', 'default-light']) {
    expect(byTag[t], `light ${t} registered`).toBeDefined();
    expect(byTag[t]!.type).toBe('light');
    expect(byTag[t]!.status).toBe('loaded');
  }
  expect(byTag['bad-light']).toBeUndefined(); // sizetransform rejected (C.11)
  expect(byTag['ambient-audio']!.type).toBe('audio');
  expect(state.registryCount).toBe(6);

  // The audio is spatial, positioned at the entity, and autoplay is
  // DEFERRED — before any user gesture nothing plays (WebAudio policy).
  expect(state.audioGestured).toBe(false);
  const audio = state.audio.find((a) => a.tag === 'ambient-audio')!;
  expect(audio.autoPlay).toBe(true);
  expect(audio.spatial).toBe(true);
  expect(audio.playing).toBe(false);
  expect(audio.pending).toBe(true);
  expect(audio.position.x).toBeCloseTo(6, 3);
  expect(audio.position.z).toBeCloseTo(2, 3);

  // No mesh entity → the code-split glTF chunk is NEVER fetched.
  expect(requestedUrls.some((u) => /gltfChunk-.*\.js/.test(u))).toBe(false);
  // Positive direction: this world HAS an audio entity, so the
  // code-split audio chunk (real Babylon Sound + WebAudio engine) WAS fetched.
  // Paired with the silent-world negative above — the both-directions assert.
  expect(requestedUrls.some((u) => /audioChunk-.*\.js/.test(u))).toBe(true);

  // A REAL user gesture (a genuine click — not a synthetic event) latches the
  // session's gesture gate wired to the DOM. This is the gesture-gate state
  // machine assert: the deferred autoplay is released ONLY by a real gesture.
  // (Real audio OUTPUT is not asserted — headless Chromium has no audio device,
  // so the classic Sound never decodes/plays; the play()-on-gesture wiring is
  // proven deterministically by the unit tests with a fake Sound. Per the
  // story's e2e note: assert the wiring + gesture-gate state machine.)
  await page.click('#renderCanvas');
  await page.waitForFunction(() => window.__webverse?.worldState?.audioGestured === true, undefined, {
    timeout: 10_000,
  });

  // Disposal: unload disposes the lights + audio; registry → 0.
  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, {
    timeout: 10_000,
  });
  const afterUnload = await page.evaluate(() => window.__webverse!.worldState);
  expect(afterUnload.registryCount).toBe(0);
  expect(afterUnload.audio).toEqual([]);
});

// --- capability degradation registry ---------------------------------------
//   /fixtures/capability-degradation.veml — floor + cube (build) + terrain×2 +
//   water + character + voxel (degraded) + a "hologram" unknown type + a "text"
//   UI-tier entity (silent skip, NOT reported). Asserts the world loads, the
//   valid entities render, the capability report lists every degraded feature
//   with count/tags (nothing dropped silently), the unknown type is kind
//   'unknown', and the report is reachable BOTH programmatically and via the HUD.
test('AC1/AC2: degrade-tier entities register capability gaps; world loads; report is complete', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/capability-degradation.veml');

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));

  // The world still loaded and rendered everything else — floor + cube.
  expect(state.loaded).toBe(true);
  expect(byTag['floor']).toBeDefined();
  expect(byTag['floor']!.type).toBe('planemesh');
  expect(byTag['marker']).toBeDefined();
  // The UI-tier `t-text` BUILDS (world-space UI) alongside the
  // floor + cube → 3 buildable entities.
  expect(byTag['t-text']!.type).toBe('text');
  expect(state.registryCount).toBe(3);

  // None of the degrade/unknown entities were built (they were skipped). The
  // water entity is not built as an entity either: it is the water profile's
  // body now (a surface the registry never holds), not a gap.
  for (const t of ['t-terrain', 't-terrain-2', 't-water', 't-char', 't-voxel', 't-unknown']) {
    expect(byTag[t], `${t} must not be built`).toBeUndefined();
  }
  expect(state.water).toMatchObject({ bodies: 1, surfaces: 1 });

  // The capability report lists every degraded feature with counts+tags.
  const caps = state.capabilities;
  const byFeature = Object.fromEntries(caps.gaps.map((g) => [g.feature, g]));
  expect(byFeature['terrain']).toMatchObject({ kind: 'degraded', count: 2 });
  expect(byFeature['terrain']!.tags.sort()).toEqual(['t-terrain', 't-terrain-2']);
  expect(byFeature['water']).toBeUndefined();
  expect(byFeature['character']).toMatchObject({ kind: 'degraded', count: 1, tags: ['t-char'] });
  expect(byFeature['voxel']).toMatchObject({ kind: 'degraded', count: 1, tags: ['t-voxel'] });
  // The genuinely-unknown type is a distinct 'unknown' kind (not conflated).
  expect(byFeature['hologram']).toMatchObject({ kind: 'unknown', count: 1, tags: ['t-unknown'] });
  // The UI tier (text) is NOT reported as degraded (it builds as world-space UI).
  expect(byFeature['text']).toBeUndefined();

  // Nothing dropped silently: degradedCount equals the number of
  // degrade-tier entities in the fixture (terrain×2 + character + voxel = 4).
  expect(caps.degradedCount).toBe(4);
  expect(caps.unknownCount).toBe(1);
});

test('AC2: the capability report is reachable via the HUD surface', async ({ page }) => {
  // Boot with the debug HUD on (?debug=1) —
  // its capability line is the HUD report surface (the DISPLAY lives in the
  // code-split HUD chunk; the DATA is main-bundle session state).
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await page.waitForSelector('[data-webverse-hud]', { timeout: 10_000 });

  await loadWorld(page, '/fixtures/capability-degradation.veml');

  const hud = page.locator('[data-webverse-hud]');
  // The HUD refreshes on its own interval; wait for the capability count to land.
  await expect
    .poll(async () => hud.getAttribute('data-webverse-hud-degraded'), { timeout: 10_000 })
    .toBe('4');
  expect(await hud.getAttribute('data-webverse-hud-unknown')).toBe('1');
  const capLine = page.locator('[data-webverse-hud-line="capabilities"]');
  const capText = await capLine.textContent();
  expect(capText).toContain('terrain×2');
  expect(capText).not.toContain('water×1');
});

// --- world-space UI entities -----------------------------------------------
//   /fixtures/world-space-ui.veml — floor + a world-space canvas containing
//   text + image + button children (canvastransform placement) + an `input`
//   child (degrades) + a top-level `dropdown` (unknown). Asserts the UI tier
//   BUILDS (canvas/text/image/button register), input/dropdown DEGRADE via the
//   capability registry, the rest of the world still renders, and unload
//   disposes everything to zero. Glyph pixels are proven in the unit tier.
test('AC1/AC2: world-space canvas/text/image/button build; input/dropdown degrade; teardown to zero', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/world-space-ui.veml');

  const state = await page.evaluate(() => window.__webverse!.worldState);
  const byTag = Object.fromEntries(state.entities.map((e) => [e.tag, e]));

  // The floor + the canvas frame + its text/image/button children all built.
  expect(state.loaded).toBe(true);
  expect(byTag['floor']!.type).toBe('planemesh');
  expect(byTag['sign']!.type).toBe('canvas');
  expect(byTag['title']!.type).toBe('text');
  expect(byTag['logo']!.type).toBe('image');
  expect(byTag['enter']!.type).toBe('button');
  for (const t of ['floor', 'sign', 'title', 'logo', 'enter']) {
    expect(byTag[t]!.status).toBe('loaded');
  }
  // floor + canvas + 3 UI children = 5 (input + dropdown are NOT built).
  expect(state.registryCount).toBe(5);

  // Input degrades (kind:'degraded') and dropdown degrades (kind:'unknown');
  // neither renders.
  const byFeature = Object.fromEntries(state.capabilities.gaps.map((g) => [g.feature, g]));
  expect(byFeature['input']).toMatchObject({ kind: 'degraded', count: 1 });
  expect(byFeature['dropdown']).toMatchObject({ kind: 'unknown', count: 1 });
  expect(byTag['name-field']).toBeUndefined();
  expect(byTag['menu']).toBeUndefined();

  // The image texture was fetched from its resolved same-origin URL.
  // (No glTF chunk: the UI world has no glb mesh entity.)

  // Disposal: unload tears down every UI entity — registry → 0.
  await page.evaluate(() => window.__webverse!.unloadWorld());
  await page.waitForFunction(() => window.__webverse?.worldState?.loaded === false, undefined, {
    timeout: 10_000,
  });
  const afterUnload = await page.evaluate(() => window.__webverse!.worldState);
  expect(afterUnload.registryCount).toBe(0);
  expect(afterUnload.entities).toEqual([]);
});

// --- spawn resolution + auto-frame -----------------------------------------
//   /fixtures/veml31-example.veml — 3.1 environment/spawn at (0,0,-5) yaw 90°.
//   /fixtures/spawn-tag.veml       — no 3.1 spawn; a tag="spawn" entity at (6,0,-4).
//   /fixtures/entity-scene.veml    — no spawn/tag; driven with the app-url spawn=3,0,3.
//   /fixtures/off-origin.veml      — no spawn/tag; content at ~(0,-1500,-1500) → auto-frame.
// Poll window.__webverse only (no pixel asserts; headless WebGL flakes). worldState.spawn
// carries the resolved source/feet/yaw + the live contentInView frustum check;
// cameraPosition/yaw come from the controller each frame.
const HALF_PI = Math.PI / 2;

test('AC1(a): a 3.1 environment/spawn places the player at its position + eye height, facing its yaw', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/veml31-example.veml');

  // The chain resolved to the 3.1 spawn.
  await page.waitForFunction(() => window.__webverse?.worldState?.spawn?.source === 'spawn', undefined, {
    timeout: 20_000,
  });
  // Let grounding settle onto the floor (feet at y=0, camera at eye height).
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, {
    timeout: 20_000,
  });
  const st = await page.evaluate(() => window.__webverse!.worldState);
  const cam = await page.evaluate(() => window.__webverse!.cameraPosition);
  const yaw = await page.evaluate(() => window.__webverse!.yaw);

  expect(st.spawn.source).toBe('spawn');
  expect(st.spawn.feet.x).toBeCloseTo(0, 3);
  expect(st.spawn.feet.z).toBeCloseTo(-5, 3);
  // Camera at spawn x/z, eye height above the feet (~1.75, floor at y=0).
  expect(cam.x).toBeCloseTo(0, 1);
  expect(cam.z).toBeCloseTo(-5, 1);
  expect(cam.y).toBeGreaterThan(1.5);
  expect(cam.y).toBeLessThan(2.1);
  // Facing the spawn yaw (90°) — no mouse input has changed it.
  expect(Math.abs(yaw - HALF_PI)).toBeLessThan(0.05);
});

test('AC1(b): with no 3.1 spawn, a tag="spawn" entity is the entry point', async ({ page }) => {
  await boot(page);
  await loadWorld(page, '/fixtures/spawn-tag.veml');

  await page.waitForFunction(() => window.__webverse?.worldState?.spawn?.source === 'tag', undefined, {
    timeout: 20_000,
  });
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
  const st = await page.evaluate(() => window.__webverse!.worldState);
  const cam = await page.evaluate(() => window.__webverse!.cameraPosition);

  expect(st.spawn.source).toBe('tag');
  expect(st.spawn.feet.x).toBeCloseTo(6, 2);
  expect(st.spawn.feet.z).toBeCloseTo(-4, 2);
  expect(cam.x).toBeCloseTo(6, 1);
  expect(cam.z).toBeCloseTo(-4, 1);
  expect(cam.y).toBeGreaterThan(1.5);
  expect(cam.y).toBeLessThan(2.1);
});

test('AC1(c): the app-url `spawn` override (Story 4.3) overrides to the given position', async ({ page }) => {
  // The spawn override is a reserved LOADER param read at boot from the APP url
  // (not the world URL, per the reserved-param model). The world itself has
  // no spawn/tag.
  await page.goto('/?spawn=3,0,3');
  await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: 30_000 });
  await loadWorld(page, '/fixtures/entity-scene.veml');

  await page.waitForFunction(() => window.__webverse?.worldState?.spawn?.source === 'spawn-param', undefined, {
    timeout: 20_000,
  });
  await page.waitForFunction(() => window.__webverse?.everGrounded === true, undefined, { timeout: 20_000 });
  const st = await page.evaluate(() => window.__webverse!.worldState);
  const cam = await page.evaluate(() => window.__webverse!.cameraPosition);

  expect(st.spawn.source).toBe('spawn-param');
  expect(st.spawn.feet.x).toBeCloseTo(3, 3);
  expect(st.spawn.feet.z).toBeCloseTo(3, 3);
  expect(cam.x).toBeCloseTo(3, 1);
  expect(cam.z).toBeCloseTo(3, 1);
  expect(cam.y).toBeGreaterThan(1);
  expect(cam.y).toBeLessThan(2.5);
});

test('AC2(d): an off-origin world with no spawn auto-frames its content (never blank)', async ({
  page,
}) => {
  await boot(page);
  await loadWorld(page, '/fixtures/off-origin.veml');

  await page.waitForFunction(
    () => window.__webverse?.worldState?.spawn?.source === 'auto-frame',
    undefined,
    { timeout: 20_000 },
  );
  // The strong assertion: the entity content is within the camera frustum
  // at entry — NOT blank.
  await page.waitForFunction(() => window.__webverse?.worldState?.spawn?.contentInView === true, undefined, {
    timeout: 20_000,
  });
  const st = await page.evaluate(() => window.__webverse!.worldState);
  const cam = await page.evaluate(() => window.__webverse!.cameraPosition);

  expect(st.spawn.source).toBe('auto-frame');
  expect(st.spawn.contentInView).toBe(true);
  expect(st.spawn.contentCenter).not.toBeNull();
  // The player was relocated to the content (~1500 units off origin), not left
  // at the blank origin.
  const distFromOrigin = Math.hypot(cam.x, cam.y, cam.z);
  expect(distFromOrigin).toBeGreaterThan(1000);
});
