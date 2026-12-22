// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */

/**
 * The visitor's next press over a page, taken for the world
 * (script-interface §7.2). The client cannot see a press made inside a
 * page's frame, and never takes a page's or a script's word for one: while a
 * script asks, a layer of the client's own lies over that frame, and only
 * the browser's own report of a press on it counts. One press, one ask at a
 * time, for five seconds, over a page that is drawn.
 *
 * jsdom marks every event a test makes as made by a script, which is what a
 * hostile page's or world's would be. So the tests that take a press hand
 * the pages a rule that trusts a marked event, and the hostile tests run on
 * the rule the client ships with.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createHtmlPages, HTML_PRESS_LAYER_ATTR, PRESS_ASK_MS, PRESS_ASKS_PER_MINUTE, type HtmlPages, type PressAt } from '../../src/scene/htmlPages';
import { createHtmlSurface, HTML_WORLD_LAYER, type HtmlSurface } from '../../src/scene/htmlEntity';
import { applyVemlTransform } from '../../src/scene/vemlTransform';
import { createFileGate } from '../../src/files/fileGate';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, SerializableValue } from '../../src/sandbox/sandboxTypes';
import type { EntityRegistry } from '../../src/scene/entityRegistry';

const REAL = Symbol('the browser’s own');
/** A press as the browser reports the visitor's own, for the pages made with `trusting`. */
const press = (target: Element, x = 0, y = 0, real = true): PointerEvent => {
  const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y }) as PointerEvent;
  if (real) (event as unknown as Record<symbol, boolean>)[REAL] = true;
  target.dispatchEvent(event);
  return event;
};
const layers = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`[${HTML_PRESS_LAYER_ATTR}]`)];

interface Rig {
  pages: HtmlPages;
  surfaces: HtmlSurface[];
  presses: number[];
  clock: { ms: number };
  /** Makes a page of the world's own, drawn at a rectangle of the window. */
  page(id: string, o?: { included?: boolean; shown?: boolean }): HtmlSurface;
  engine: NullEngine;
}

function rig(o: { trusting?: boolean } = {}): Rig {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const surfaces: HtmlSurface[] = [];
  const entities = new Map<string, { rootNode: unknown; included?: boolean; isDisposed(): boolean }>();
  const registry = { get: (id: string) => entities.get(id), register: () => {} } as unknown as EntityRegistry;
  const presses: number[] = [];
  const clock = { ms: 1_000_000 };
  const pages = createHtmlPages({
    scene, registry, host: { document }, surfaces, worldUrl: 'https://world.example/w.veml', refuses: () => false, screenChanged: () => {}, warn: () => {},
    createSurface: createHtmlSurface, badScheme: () => null, applyVemlTransform, Vector3,
    pressTaken: () => void presses.push(clock.ms),
    now: () => clock.ms,
    ...(o.trusting ? { trusted: (event: Event) => (event as unknown as Record<symbol, boolean>)[REAL] === true } : {}),
  });
  return {
    pages, surfaces, presses, clock, engine,
    page(id, p = {}) {
      const surface = createHtmlSurface({ type: 'html', id, tag: id, url: { raw: 'p.html', resolved: 'https://world.example/p.html' }, children: [], placementSockets: [] }, scene, { document });
      surfaces.push(surface);
      entities.set(id, { rootNode: surface.mesh, ...(p.included ? { included: true } : {}), isDisposed: () => false });
      const s = surface.iframe.style;
      if (p.shown !== false) {
        s.display = 'block';
        s.left = '100px';
        s.top = '50px';
        s.width = '400px';
        s.height = '200px';
      }
      return surface;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('asking for the visitor’s next press over a page', () => {
  it('lays a layer of the client’s own exactly over that page’s frame, with nothing drawn on it, under every control', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    expect(layers()).toEqual([]);
    expect(r.pages.takeNextPress('panel', () => {})).toBe(true);
    const [layer] = layers();
    expect(layer).toBeDefined();
    const s = layer!.style;
    expect([s.position, s.left, s.top, s.width, s.height, s.display]).toEqual(['fixed', '100px', '50px', '400px', '200px', 'block']);
    expect(s.background).toBe('transparent');
    expect(layer!.childNodes.length).toBe(0);
    expect(layer!.textContent).toBe('');
    // The page's own level, and after its frame in the page: over that frame, under the client's controls (8 and up).
    expect(s.zIndex).toBe(HTML_WORLD_LAYER);
    expect(Number(s.zIndex)).toBeLessThan(8);
    expect(r.surfaces[0]!.iframe.compareDocumentPosition(layer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The frame is as it was: the same sandbox, the same place, still taking the pointer.
    expect(r.surfaces[0]!.iframe.style.pointerEvents).toBe('auto');
    r.engine.dispose();
  });

  it('takes the press the browser reports on that layer: once, as a press on the world, answered with where it was', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    const answers: (PressAt | null)[] = [];
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    const layer = layers()[0]!;
    layer.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 200, right: 500, bottom: 250, x: 100, y: 50, toJSON: () => ({}) });
    const event = press(layer, 200, 200);
    expect(answers).toEqual([{ x: 0.25, y: 0.75 }]);
    expect(r.presses).toEqual([r.clock.ms]);
    // The press went no further: not to the page under the layer, nor to anything the client listens with.
    expect(event.defaultPrevented).toBe(true);
    // One press and no more: the layer is gone, and the page has the pointer again.
    expect(layers()).toEqual([]);
    press(layer, 200, 200);
    expect(answers.length).toBe(1);
    expect(r.presses.length).toBe(1);
    r.engine.dispose();
  });

  it('lets a file dialog follow that press, and only one', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    let latest: { id: number; at: number } | null = null;
    const gate = createFileGate({ now: () => r.clock.ms, press: () => latest });
    // Before the press: a page saying "the visitor pressed Save" opens nothing.
    expect(gate.admit()).toEqual({ ok: false, why: 'no-press' });
    r.pages.takeNextPress('panel', () => void (latest = { id: r.presses.length, at: r.presses.at(-1)! }));
    press(layers()[0]!);
    const first = gate.admit();
    expect(first.ok).toBe(true);
    if (first.ok) first.closed();
    expect(gate.admit()).toEqual({ ok: false, why: 'press-used' });
    r.engine.dispose();
  });

  it('lapses after five seconds, answering null, and takes nothing after', () => {
    vi.useFakeTimers();
    const r = rig({ trusting: true });
    r.page('panel');
    const answers: (PressAt | null)[] = [];
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    const layer = layers()[0]!;
    vi.advanceTimersByTime(PRESS_ASK_MS - 1);
    expect(answers).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(PRESS_ASK_MS).toBe(5000);
    expect(answers).toEqual([null]);
    expect(layers()).toEqual([]);
    press(layer);
    expect(r.presses).toEqual([]);
    expect(answers.length).toBe(1);
    r.engine.dispose();
  });

  it('is ended by the script that made it, answering null', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    r.page('other');
    const answers: (PressAt | null)[] = [];
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    expect(r.pages.leaveNextPress('other'), 'another page’s ask is not this one').toBe(false);
    expect(r.pages.leaveNextPress('nothing')).toBe(false);
    expect(answers).toEqual([]);
    expect(r.pages.leaveNextPress('panel')).toBe(true);
    expect(answers).toEqual([null]);
    expect(layers()).toEqual([]);
    expect(r.pages.leaveNextPress('panel')).toBe(false);
    r.engine.dispose();
  });

  it('stands one at a time: a second ask is refused, on that page or another, and leaves the first as it was', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    r.page('other');
    const answers: string[] = [];
    expect(r.pages.takeNextPress('panel', () => void answers.push('first'))).toBe(true);
    expect(r.pages.takeNextPress('panel', () => void answers.push('second'))).toBe(false);
    expect(r.pages.takeNextPress('other', () => void answers.push('third'))).toBe(false);
    expect(layers().length).toBe(1);
    press(layers()[0]!);
    expect(answers).toEqual(['first']);
    r.engine.dispose();
  });

  it('follows the frame as it moves, and ends when the frame is no longer drawn or has gone', async () => {
    const r = rig({ trusting: true });
    const surface = r.page('panel');
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    const answers: (PressAt | null)[] = [];
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    surface.iframe.style.left = '300px';
    surface.iframe.style.width = '120px';
    await frame();
    await frame();
    expect([layers()[0]!.style.left, layers()[0]!.style.width]).toEqual(['300px', '120px']);
    surface.iframe.style.display = 'none';
    await frame();
    await frame();
    expect(answers).toEqual([null]);
    expect(layers()).toEqual([]);
    // Removed with its entity: the same.
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    expect(layers()).toEqual([]);
    surface.iframe.style.display = 'block';
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    surface.iframe.remove();
    await frame();
    await frame();
    expect(answers).toEqual([null, null]);
    expect(layers()).toEqual([]);
    r.engine.dispose();
  });

  it('takes no press while the pointer is held to turn the view', async () => {
    const r = rig({ trusting: true });
    r.page('panel');
    const held = document.createElement('canvas');
    document.body.appendChild(held);
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => held });
    try {
      // Asked while the pointer is held: no ask is made.
      expect(r.pages.takeNextPress('panel', () => {})).toBe(false);
      expect(layers()).toEqual([]);
    } finally {
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => null });
    }
    // Held after the ask was made: the layer takes nothing until the pointer is free again.
    expect(r.pages.takeNextPress('panel', () => {})).toBe(true);
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => held });
    try {
      await frame();
      await frame();
      expect(layers()[0]!.style.display).toBe('none');
    } finally {
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => null });
    }
    await frame();
    await frame();
    expect(layers()[0]!.style.display).toBe('block');
    r.engine.dispose();
  });
});

describe('what is never taken for the visitor’s press', () => {
  it('an event a script made: the client ships trusting only the browser’s own report', () => {
    const r = rig();
    r.page('panel');
    const answers: (PressAt | null)[] = [];
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    const layer = layers()[0]!;
    // Everything a script can make of a press, on the layer itself.
    const made = press(layer, 10, 10, false);
    expect(made.isTrusted).toBe(false);
    layer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    layer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    layer.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    layer.dispatchEvent(new Event('touchstart', { bubbles: true }));
    layer.click();
    expect(answers).toEqual([]);
    expect(r.presses).toEqual([]);
    // The ask still stands for the visitor's own press.
    expect(layers().length).toBe(1);
    r.engine.dispose();
  });

  it('anything a page says: a message from the page is no press, whatever it claims', () => {
    const r = rig({ trusting: true });
    const surface = r.page('panel');
    r.pages.takeNextPress('panel', () => {});
    for (const data of ['pressed', { type: 'press', x: 0.5, y: 0.5 }, { isTrusted: true, type: 'pointerdown' }, { userActivation: { isActive: true } }]) {
      window.dispatchEvent(new MessageEvent('message', { data, source: surface.iframe.contentWindow }));
    }
    expect(r.presses).toEqual([]);
    r.engine.dispose();
  });

  it('a press anywhere but on the layer: on the view, on the frame, on a control of the client’s', () => {
    const r = rig({ trusting: true });
    const surface = r.page('panel');
    const control = document.createElement('button');
    control.style.zIndex = '8';
    document.body.appendChild(control);
    const answers: (PressAt | null)[] = [];
    r.pages.takeNextPress('panel', (at) => void answers.push(at));
    for (const target of [document.body, surface.iframe, control, document.documentElement]) press(target);
    expect(answers).toEqual([]);
    expect(r.presses).toEqual([]);
    r.engine.dispose();
  });

  it('a hover, a move, a wheel, a key or a release over the layer', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    r.pages.takeNextPress('panel', () => {});
    const layer = layers()[0]!;
    for (const type of ['pointermove', 'pointerenter', 'pointerover', 'pointerup', 'mouseup', 'wheel', 'keydown', 'focus', 'contextmenu']) {
      const event = new MouseEvent(type, { bubbles: true });
      (event as unknown as Record<symbol, boolean>)[REAL] = true;
      layer.dispatchEvent(event);
    }
    expect(r.presses).toEqual([]);
    expect(layers().length).toBe(1);
    r.engine.dispose();
  });

  it('a press for a page that is not the world’s own, not a page, not there, or not drawn', () => {
    const r = rig({ trusting: true });
    r.page('included', { included: true });
    r.page('hidden', { shown: false });
    const disabled = r.page('disabled');
    disabled.mesh.setEnabled(false);
    const called: string[] = [];
    for (const id of ['included', 'hidden', 'disabled', 'nothing', '', '__proto__', 'constructor']) {
      expect(r.pages.takeNextPress(id, () => void called.push(id)), id).toBe(false);
    }
    expect(layers()).toEqual([]);
    expect(called).toEqual([]);
    r.engine.dispose();
  });

  it('more asks in a minute than the bound: a world cannot keep a page from its visitor', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    let made = 0;
    for (let i = 0; i < PRESS_ASKS_PER_MINUTE + 20; i++) {
      if (r.pages.takeNextPress('panel', () => {})) made++;
      r.pages.leaveNextPress('panel');
      r.clock.ms += 100;
    }
    expect(made).toBe(PRESS_ASKS_PER_MINUTE);
    expect(PRESS_ASKS_PER_MINUTE).toBe(30);
    // A minute on, it may ask again.
    r.clock.ms += 60_000;
    expect(r.pages.takeNextPress('panel', () => {})).toBe(true);
    r.engine.dispose();
  });

  it('an old layer: one whose ask has ended takes nothing for the ask after it', () => {
    const r = rig({ trusting: true });
    r.page('panel');
    const answers: string[] = [];
    r.pages.takeNextPress('panel', () => void answers.push('first'));
    const old = layers()[0]!;
    r.pages.leaveNextPress('panel');
    r.pages.takeNextPress('panel', () => void answers.push('second'));
    press(old);
    expect(answers).toEqual(['first']);
    expect(r.presses).toEqual([]);
    r.engine.dispose();
  });
});

describe('TakeNextPress and LeaveNextPress, from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });
  const setup = (withPages = true) => {
    const asked: { id: string; done: (at: SerializableValue) => void }[] = [];
    const left: string[] = [];
    const logs: string[] = [];
    const host = {
      get: (id: string) => id,
      ...(withPages
        ? {
            htmlTakeNextPress: (id: string, done: (at: SerializableValue) => void) => {
              if (id !== 'panel') return false;
              asked.push({ id, done });
              return true;
            },
            htmlLeaveNextPress: (id: string) => (left.push(id), id === 'panel'),
          }
        : {}),
    } as unknown as EntityApiHost;
    const sandbox = createSandboxFromModule(baseModule, { entityApi: host, onLog: (message) => void logs.push(String(message)) });
    return { sandbox, asked, left, logs };
  };

  it('answers a promise of where the press was, as plain numbers and nothing else', () => {
    const s = setup();
    s.sandbox.runScript("Entity.Get('panel').TakeNextPress().then(function (at) { Logging.Log('at=' + JSON.stringify(at)); });", 'a.js');
    expect(s.asked.map((a) => a.id)).toEqual(['panel']);
    expect(s.logs).toEqual([]);
    s.asked[0]!.done({ x: 0.25, y: 0.75, extra: 'dropped', isTrusted: true });
    s.sandbox.tick(16);
    expect(s.logs).toEqual(['at={"x":0.25,"y":0.75}']);
    s.sandbox.dispose();
  });

  it('answers null when the ask ended with no press, for an entity the host refuses, and on a host without pages', () => {
    const s = setup();
    s.sandbox.runScript(
      "Entity.Get('panel').TakeNextPress().then(function (at) { Logging.Log('ended=' + at); });\n" +
        "Entity.Get('wall').TakeNextPress().then(function (at) { Logging.Log('refused=' + at); });",
      'a.js',
    );
    s.asked[0]!.done(null);
    s.sandbox.tick(16);
    s.sandbox.tick(16);
    expect(s.logs.sort()).toEqual(['ended=null', 'refused=null']);
    s.sandbox.dispose();
    const none = setup(false);
    none.sandbox.runScript("Entity.Get('panel').TakeNextPress().then(function (at) { Logging.Log('none=' + at); }); Logging.Log('left=' + Entity.Get('panel').LeaveNextPress());", 'a.js');
    none.sandbox.tick(16);
    expect(none.logs.sort()).toEqual(['left=false', 'none=null']);
    none.sandbox.dispose();
  });

  it('answers null for an answer that is not a place on the page', () => {
    const s = setup();
    for (const bad of ['yes', 7, true, { x: '0.5', y: 0.5 }, { x: 0.5 }, [0.5, 0.5]] as SerializableValue[]) {
      s.sandbox.runScript("Entity.Get('panel').TakeNextPress().then(function (at) { Logging.Log('bad=' + at); });", 'a.js');
      s.asked.at(-1)!.done(bad);
      s.sandbox.tick(16);
    }
    expect(s.logs).toEqual(Array(6).fill('bad=null'));
    s.sandbox.dispose();
  });

  it('LeaveNextPress answers what the host says, as a boolean', () => {
    const s = setup();
    expect(s.sandbox.evaluate("Entity.Get('panel').LeaveNextPress()")).toEqual({ ok: true, value: true });
    expect(s.sandbox.evaluate("Entity.Get('wall').LeaveNextPress()")).toEqual({ ok: true, value: false });
    expect(s.left).toEqual(['panel', 'wall']);
    s.sandbox.dispose();
  });

  it('gives a script no way to answer its own ask', () => {
    const s = setup();
    // The host functions take an id and a callback number; neither settles an ask, and the callback store is not the script's.
    const r = s.sandbox.evaluate(
      "var p = Entity.Get('panel'); var got = 'unsettled'; p.TakeNextPress().then(function (at) { got = at; });" +
        "try { __htmlTakePress('panel', 1); __htmlTakePress('panel', -1); __htmlTakePress('panel', 'x'); __htmlLeavePress(7); } catch (e) {} got",
    );
    expect(r).toEqual({ ok: true, value: 'unsettled' });
    // The host heard two asks: the script's own, and the raw call naming a callback number, which is only the
    // script asking again. The calls with no callback number asked nothing.
    expect(s.asked.length).toBe(2);
    s.sandbox.tick(16);
    expect(s.sandbox.evaluate('got')).toEqual({ ok: true, value: 'unsettled' });
    s.sandbox.dispose();
  });
});
