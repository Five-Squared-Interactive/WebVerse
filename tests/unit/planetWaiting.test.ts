// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * @vitest-environment jsdom
 *
 * A sign while a planet's ground is on its way. A planet's pieces come from
 * its server, and one building them for the first time may take a while;
 * meanwhile the visitor saw black ground and no sign that anything was
 * coming. The sign shows while nothing is under the visitor yet and
 * something is still coming, or while pieces have been coming for longer
 * than a moment without a pause; it goes as soon as neither holds.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { WAIT_SIGN_MS, createWaitingWatch, createWaitingSign } from '../../src/scene/planet/waiting';
import { createPlanetSystem } from '../../src/scene/planet/planetSystem';
import { anchorTransform, type PlanetViewOptions } from '../../src/scene/planet/planetView';
import { HINT_DEFAULTS, validateHint } from '../../src/veml/clientHintsVocabulary';
import type { VemlPlanet } from '../../src/veml/documentModel';

describe("the world's say over the sign (hints:planet loading)", () => {
  it('is a hint a world sets, auto or none, auto by default', () => {
    expect(HINT_DEFAULTS['planet.loading' as keyof typeof HINT_DEFAULTS]).toBe('auto');
    expect(validateHint('planet.loading', 'none')).toMatchObject({ ok: true, value: 'none' });
    expect(validateHint('planet.loading', 'auto')).toMatchObject({ ok: true, value: 'auto' });
    expect(validateHint('planet.loading', 'yes').ok).toBe(false);
  });

  /** A planet system around one stand-in view, which says when it is waiting as a real one does. */
  const system = async (hints: Record<string, string>) => {
    const scene = new Scene(new NullEngine());
    const camera = new FreeCamera('c', new Vector3(0, 0, 0), scene);
    const planet = { radius: 25000, reach: 25000, spawn: [0, 0] } as unknown as VemlPlanet;
    let said: ((on: boolean) => void) | undefined;
    const createView = async (opts: PlanetViewOptions) => {
      said = opts.onWaiting;
      const anchor = anchorTransform(25000, 0, 0, 0);
      return {
        arrival: { feet: new Vector3(0, 0, 0), yaw: 0, pitch: 0 },
        attachController() {},
        walkableMeshes: () => [],
        terrainBacklogS: () => 0,
        waterAt: () => null,
        tick() {},
        wheel() {},
        idle: async () => {},
        dispose() {},
        anchorNow: () => anchor,
        setAnchor() {},
        setHeld() {},
        arriveAt() {},
        setShown() {},
        setSunFromAfar() {},
        skyNow: () => ({ sun: new Vector3(1, 0, 0), stars: null }),
        setSystemSky() {},
        height: () => 10,
      };
    };
    const made = await createPlanetSystem({
      scene,
      camera,
      fragment: '',
      root: { planet, url: 'https://worlds.example/p/world.veml' },
      worldUrl: 'https://worlds.example/p/world.veml',
      fetchImpl: async () => new Response(null, { status: 404 }),
      loadGlb: async () => {
        throw new Error('no tiles');
      },
      warn: () => undefined,
      hint: (n: string) => hints[n] ?? null,
      createView: createView as never,
      fade: (go: () => void) => go(),
    } as never);
    const shown = () => {
      const el = document.querySelector('[data-webverse-waiting]') as HTMLElement | null;
      return el !== null && !el.hidden;
    };
    return { say: (on: boolean) => said?.(on), shown, dispose: () => made.dispose() };
  };

  it('the sign shows for the planet holding the visitor while the world leaves it at auto', async () => {
    const s = await system({});
    s.say(true);
    expect(s.shown()).toBe(true);
    s.say(false);
    expect(s.shown()).toBe(false);
    s.dispose();
  });

  it('a world that says none gets no sign, read as it stands, so a script setting it takes effect at once', async () => {
    const hints: Record<string, string> = { 'planet.loading': 'none' };
    const s = await system(hints);
    s.say(true);
    expect(s.shown()).toBe(false);
    hints['planet.loading'] = 'auto';
    s.say(true);
    expect(s.shown()).toBe(true);
    hints['planet.loading'] = 'none';
    s.say(true);
    expect(s.shown()).toBe(false);
    s.dispose();
  });
});

describe('createWaitingWatch', () => {
  it('waits at once while nothing is under the visitor and something is coming', () => {
    const watch = createWaitingWatch();
    expect(watch.step(16, { busy: true, grounded: false })).toBe(true);
  });

  it('does not wait while something is coming but the visitor stands on ground, for a moment', () => {
    const watch = createWaitingWatch();
    expect(watch.step(16, { busy: true, grounded: true })).toBe(false);
    expect(watch.step(WAIT_SIGN_MS - 100, { busy: true, grounded: true })).toBe(false);
  });

  it('waits once pieces have been coming without a pause for longer than the moment', () => {
    const watch = createWaitingWatch();
    watch.step(16, { busy: true, grounded: true });
    expect(watch.step(WAIT_SIGN_MS, { busy: true, grounded: true })).toBe(true);
  });

  it('a pause starts the moment again', () => {
    const watch = createWaitingWatch();
    watch.step(WAIT_SIGN_MS - 100, { busy: true, grounded: true });
    watch.step(16, { busy: false, grounded: true });
    expect(watch.step(WAIT_SIGN_MS - 100, { busy: true, grounded: true })).toBe(false);
  });

  it('stops waiting as soon as nothing is coming, ground or none', () => {
    const watch = createWaitingWatch();
    watch.step(16, { busy: true, grounded: false });
    expect(watch.step(16, { busy: false, grounded: false })).toBe(false);
  });

  it('is two seconds', () => {
    expect(WAIT_SIGN_MS).toBe(2000);
  });
});

describe('createWaitingSign', () => {
  it('shows one quiet status line, and hides it again', () => {
    const sign = createWaitingSign(document);
    sign.show(true);
    sign.show(true);
    const shown = document.querySelectorAll('[data-webverse-waiting]');
    expect(shown).toHaveLength(1);
    const el = shown[0] as HTMLElement;
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.textContent).toBe('Loading the ground…');
    expect(el.hidden).toBe(false);
    // It never takes a click from the world under it.
    expect(el.style.pointerEvents).toBe('none');
    sign.show(false);
    expect(el.hidden).toBe(true);
    sign.dispose();
    expect(document.querySelector('[data-webverse-waiting]')).toBeNull();
  });
});

describe('the planet uses them', () => {
  const read = (file: string) => readFileSync(join(__dirname, '../../src/scene/planet', file), 'utf8');

  it('the view steps the watch each frame with what it fetches, tiles and chunks, and says when waiting changes', () => {
    const view = read('planetView.ts');
    expect(view).toMatch(/createWaitingWatch\(\)/);
    expect(view).toMatch(/chunks\?\.inFlight\(\)/);
    expect(view).toMatch(/o\.onWaiting\?\.\(/);
  });

  it("the chunks say how many are on their way", () => {
    expect(read('areaChunks.ts')).toMatch(/inFlight\(\): number/);
  });

  it('the system shows the sign for the planet that holds the visitor, and hides it when it lets go', () => {
    const system = read('planetSystem.ts');
    expect(system).toMatch(/onWaiting: \(on\) => \{[\s\S]{0,200}held\?\.view !== me/);
    expect(system).toMatch(/createWaitingSign\(/);
  });
});
