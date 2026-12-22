// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Pages on the screen and pages a script makes, through a whole world
 * (VEML 4.0 §4.6, script-interface §7 and §7.1):
 *
 *  - a world declares several pages on the screen beside one in the world,
 *    and each is placed, sandboxed and spoken to on its own;
 *  - a message from the world reaches one page only, and a page's message
 *    fires its own entity's action only; one size bound holds both ways;
 *  - the code that places pages on the screen is fetched only by a world
 *    that has one;
 *  - a script makes a page as a document declares one, and gets no more by
 *    it: the same sandbox, the same refusals, a bound on how many;
 *  - an included document puts nothing on the visitor's view;
 *  - nothing outlives the world: loading again leaves only what is declared;
 *  - a page loses the keyboard when the pointer is taken to look around.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createFirstPersonController, EYE_HEIGHT_M } from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { HTML_SANDBOX, HTML_WORLD_LAYER } from '../../src/scene/htmlEntity';
import { HTML_SCREEN_LAYER } from '../../src/scene/htmlScreen';
import { HTML_SCRIPT_PAGES_MAX } from '../../src/scene/htmlPages';
import { HTML_MESSAGE_MAX_CHARS } from '../../src/scene/htmlMessageLimit';

let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await newQuickJSWASMModuleFromVariant(debugVariant);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const frame of [...document.querySelectorAll('iframe')]) frame.remove();
});

const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };

function noWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  return { scene, camera, controller: createFirstPersonController(scene, camera, input, Vector3.Zero(), () => []) };
}

function routed(routes: Record<string, string>): typeof fetch {
  return (async (req: RequestInfo | URL) => {
    const url = String(req);
    for (const [suffix, body] of Object.entries(routes)) if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
}

/** The hosts the session hands the sandbox, captured; the script itself is not run. */
function capturingSandbox() {
  const captured: { options?: SandboxOptions } = {};
  const module: SandboxModule = {
    createSandbox: async (options?: SandboxOptions) => {
      captured.options = options;
      return { runScript: () => null, evaluate: () => ({ ok: true, value: null }), dispatch: () => null, expose: () => {}, deferResume: () => {}, tick: () => {}, dispose: () => {} };
    },
  };
  return { captured, loader: async () => module };
}

type Fired = Array<{ name: string; data: unknown }>;

function session(o: { sandboxLoader?: () => Promise<SandboxModule>; pageOrigin?: string; worldOrigins?: readonly string[] } = {}) {
  const engine = new NullEngine({ renderWidth: 800, renderHeight: 600, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const fired: Fired = [];
  const screenLoader = vi.fn(() => import('../../src/scene/htmlScreen'));
  const pagesLoader = vi.fn(() => import('../../src/scene/htmlPages'));
  const s = createWorldSession({
    engine,
    input,
    noWorld: noWorld(new Scene(engine)),
    htmlHost: { document },
    sandboxLoader: o.sandboxLoader ?? (async () => { throw new Error('no sandbox'); }),
    htmlScreenLoader: screenLoader,
    htmlPagesLoader: pagesLoader,
    ...(o.pageOrigin ? { pageOrigin: o.pageOrigin } : {}),
    ...(o.worldOrigins ? { worldOrigins: o.worldOrigins } : {}),
    onAction: (name, data) => void fired.push({ name, data }),
  });
  return { s, engine, fired, screenLoader, pagesLoader };
}

const world = (entities: string, metadata = ''): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title>${metadata}</metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="0"/></entry-point>
    <primitive tag="floor" shape="plane"><transform><scale x="20" y="1" z="20"/></transform></primitive>
    ${entities}
  </environment>
</veml>`;

const THREE = `
  <html tag="left" url="https://panels.example/left.html" screen="0 0.1 0.25 0.5" on-message="left.said"/>
  <html tag="right" url="https://panels.example/right.html" screen="0.75 0.1 0.25 0.5" on-message="right.said"/>
  <html tag="wall" url="https://panels.example/wall.html" on-message="wall.said">
    <transform><position x="0" y="1.6" z="3"/><rotation x="0" y="0" z="0" w="1"/><scale x="2" y="1" z="1"/></transform>
  </html>`;
const SCRIPT = '<script src="a.js"/>';

const frameOf = (tag: string): HTMLIFrameElement => document.querySelector(`iframe[data-webverse-html-surface="${tag}"]`) as HTMLIFrameElement;
const frames = (): string[] => [...document.querySelectorAll('iframe')].map((f) => f.getAttribute('data-webverse-html-surface') ?? '');
const box = (f: HTMLIFrameElement) => ({ display: f.style.display, left: parseFloat(f.style.left), top: parseFloat(f.style.top), width: parseFloat(f.style.width), height: parseFloat(f.style.height) });
const says = (frame: HTMLIFrameElement, data: unknown): void => void window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow }));
const loaded = (...tags: string[]): void => tags.forEach((t) => frameOf(t).dispatchEvent(new Event('load')));

describe('a world with two pages on the screen and one in the world', () => {
  it('places each by its own rectangle, in the sandbox every page has, over the page in the world', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(THREE) }));
    const { s, engine, screenLoader, pagesLoader } = session();
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    expect(frames().sort()).toEqual(['left', 'right', 'wall']);
    // A world with no script makes no pages of its own, and fetches nothing for that.
    expect(pagesLoader).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      s.updateHtmlSurfaces(false);
      expect(frameOf('left').style.display).toBe('block');
    });
    expect(screenLoader).toHaveBeenCalledTimes(1);
    expect(box(frameOf('left'))).toEqual({ display: 'block', left: 0, top: 60, width: 200, height: 300 });
    expect(box(frameOf('right'))).toEqual({ display: 'block', left: 600, top: 60, width: 200, height: 300 });
    for (const tag of ['left', 'right', 'wall']) {
      expect(frameOf(tag).getAttribute('sandbox')).toBe(HTML_SANDBOX);
      expect(frameOf(tag).getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(frameOf(tag).hasAttribute('allow')).toBe(false);
    }
    expect(frameOf('left').style.zIndex).toBe(HTML_SCREEN_LAYER);
    expect(frameOf('right').style.zIndex).toBe(HTML_SCREEN_LAYER);
    expect(frameOf('wall').style.zIndex).toBe(HTML_WORLD_LAYER);
    // A page on the screen has no place in the world: its quad is not drawn. The page in the world keeps its own.
    const scene = s.active().scene;
    expect(scene.getMeshByName('html:left')?.isVisible).toBe(false);
    expect(scene.getMeshByName('html:right')?.isVisible).toBe(false);
    expect(scene.getMeshByName('html:wall')?.isVisible).toBe(true);
    s.dispose();
    engine.dispose();
  });

  it("sends the world's message to the one page it names, and fires only that page's action for what it says back", async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(THREE, SCRIPT), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine, fired } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/index.veml');
    const api = captured.options!.entityApi as EntityApiHost;
    const posts = Object.fromEntries(['left', 'right', 'wall'].map((t) => [t, vi.spyOn(frameOf(t).contentWindow!, 'postMessage')]));
    loaded('left', 'right', 'wall');

    expect(api.htmlPostMessage!(api.getByTag('right')!, { to: 'right' })).toBe(true);
    expect(posts.right).toHaveBeenCalledWith({ to: 'right' }, '*');
    expect(posts.left).not.toHaveBeenCalled();
    expect(posts.wall).not.toHaveBeenCalled();
    expect(api.htmlPostMessage!(api.getByTag('wall')!, { to: 'wall' })).toBe(true);
    expect(posts.wall).toHaveBeenCalledTimes(1);
    expect(posts.left).not.toHaveBeenCalled();
    expect(posts.right).toHaveBeenCalledTimes(1);

    fired.length = 0;
    says(frameOf('left'), { from: 'left' });
    says(frameOf('wall'), { from: 'wall' });
    expect(fired).toEqual([
      { name: 'left.said', data: { from: 'left' } },
      { name: 'wall.said', data: { from: 'wall' } },
    ]);
    s.dispose();
    engine.dispose();
  });

  it('holds a message to one size both ways: over it, neither the world nor a page is heard', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(THREE, SCRIPT), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine, fired } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/index.veml');
    const api = captured.options!.entityApi as EntityApiHost;
    const post = vi.spyOn(frameOf('left').contentWindow!, 'postMessage');
    loaded('left');
    const left = api.getByTag('left')!;
    // A string's JSON form is the string and its two quotes.
    const atBound = 'x'.repeat(HTML_MESSAGE_MAX_CHARS - 2);
    const over = 'x'.repeat(HTML_MESSAGE_MAX_CHARS - 1);

    expect(api.htmlPostMessage!(left, atBound)).toBe(true);
    expect(api.htmlPostMessage!(left, over)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);

    fired.length = 0;
    says(frameOf('left'), { text: 'x'.repeat(HTML_MESSAGE_MAX_CHARS - 11) });
    expect(fired).toHaveLength(1);
    says(frameOf('left'), { text: 'x'.repeat(HTML_MESSAGE_MAX_CHARS - 10) });
    says(frameOf('left'), over + 'xx');
    expect(fired).toHaveLength(1);
    // Too large is not a flood: the page is still there, and still heard.
    expect(frameOf('left').getAttribute('src')).toBe('https://panels.example/left.html');
    says(frameOf('left'), 'small');
    expect(fired).toHaveLength(2);
    s.dispose();
    engine.dispose();
  });
});

describe('only a world that uses it fetches it', () => {
  it('a world whose pages are all in the world never fetches the code for pages on the screen', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('<html tag="wall" url="https://panels.example/wall.html"/>', SCRIPT), 'a.js': '1;' }));
    const { loader } = capturingSandbox();
    const { s, engine, screenLoader, pagesLoader } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/index.veml');
    s.updateHtmlSurfaces(false);
    s.updateHtmlSurfaces(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screenLoader).not.toHaveBeenCalled();
    // The pages a script may make come with the script engine, once.
    expect(pagesLoader).toHaveBeenCalledTimes(1);
    s.dispose();
    engine.dispose();
  });
});

describe('a page a script makes', () => {
  async function scripted(entities = '') {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(entities, SCRIPT), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const made = session({ sandboxLoader: loader });
    await made.s.loadWorld('https://w.example/dir/index.veml');
    return { ...made, api: captured.options!.entityApi as EntityApiHost };
  }

  it('is an html entity of the world, on the screen, behind the same sandbox, with its own action', async () => {
    const { s, engine, api, fired } = await scripted();
    const id = api.htmlCreate!({ url: 'made.html', screen: [0.5, 0.5, 0.25, 0.25], tag: 'made', onMessage: 'made.said' })!;
    expect(typeof id).toBe('string');
    expect(api.getType(id)).toBe('html');
    expect(api.getByTag('made')).toBe(id);
    const frame = frameOf('made');
    expect(frame.getAttribute('src')).toBe('https://w.example/dir/made.html');
    expect(frame.getAttribute('sandbox')).toBe(HTML_SANDBOX);
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.hasAttribute('allow')).toBe(false);
    expect(api.htmlGetScreen!(id)).toEqual([0.5, 0.5, 0.25, 0.25]);
    await vi.waitFor(() => {
      s.updateHtmlSurfaces(false);
      expect(box(frame)).toEqual({ display: 'block', left: 400, top: 300, width: 200, height: 150 });
    });
    fired.length = 0;
    says(frame, { picked: 'moon' });
    expect(fired).toEqual([{ name: 'made.said', data: { picked: 'moon' } }]);
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    frame.dispatchEvent(new Event('load'));
    expect(api.htmlPostMessage!(id, { budget: 3.2 })).toBe(true);
    expect(post).toHaveBeenCalledWith({ budget: 3.2 }, '*');
    s.dispose();
    engine.dispose();
  });

  it('is in the world at its place and size when it names no rectangle, and moves to the screen and back', async () => {
    const { s, engine, api } = await scripted();
    const id = api.htmlCreate!({ url: 'made.html', tag: 'made', position: { x: 0, y: 1.5, z: 3 }, size: { x: 2, y: 1, z: 1 } })!;
    expect(api.htmlGetScreen!(id)).toBeNull();
    expect(api.getPosition(id, false)).toMatchObject({ x: 0, y: 1.5, z: 3 });
    expect(api.getSize(id)).toMatchObject({ x: 2, y: 1 });
    expect(frameOf('made').style.zIndex).toBe(HTML_WORLD_LAYER);
    s.active().scene.render();
    s.updateHtmlSurfaces(false);
    const overQuad = box(frameOf('made'));

    expect(api.htmlSetScreen!(id, [0, 0, 0.5, 1])).toBe(true);
    expect(api.htmlGetScreen!(id)).toEqual([0, 0, 0.5, 1]);
    await vi.waitFor(() => {
      s.updateHtmlSurfaces(false);
      expect(box(frameOf('made'))).toEqual({ display: 'block', left: 0, top: 0, width: 400, height: 600 });
    });
    expect(api.htmlSetScreen!(id, null)).toBe(true);
    expect(api.htmlGetScreen!(id)).toBeNull();
    await vi.waitFor(() => expect(frameOf('made').style.zIndex).toBe(HTML_WORLD_LAYER));
    // Back over its quad: placed by its projection again, exactly where it was.
    s.updateHtmlSurfaces(false);
    expect(box(frameOf('made'))).toEqual(overQuad);
    expect(overQuad.display).toBe('block');
    s.dispose();
    engine.dispose();
  });

  it('is refused for an address a document could not name, a rectangle that is not one, or an id in use', async () => {
    const { s, engine, api } = await scripted('<html tag="declared" id="declared-1" url="https://panels.example/p.html"/>');
    const before = frames();
    for (const bad of [
      {},
      { url: '' },
      { url: 42 },
      { url: 'javascript:alert(1)' },
      { url: 'data:text/html,<script>parent.postMessage(1,"*")</script>' },
      { url: 'blob:https://w.example/1' },
      { url: 'file:///etc/passwd' },
      { url: 'about:srcdoc' },
      { url: 'java\tscript:alert(1)' },
      { url: 'made.html', screen: [0, 0, 1] },
      { url: 'made.html', screen: [0, 0, 0, 1] },
      { url: 'made.html', screen: 'full' },
      { url: 'made.html', id: 'declared-1' },
      null,
      'made.html',
      ['made.html'],
    ]) {
      expect(api.htmlCreate!(bad as never), JSON.stringify(bad)).toBeNull();
    }
    expect(frames()).toEqual(before);
    // The page a document declared is untouched by the refused claim on its id.
    expect(frameOf('declared').getAttribute('src')).toBe('https://panels.example/p.html');
    s.dispose();
    engine.dispose();
  });

  it('made to let presses through takes no pointer input, locked or free, and a page made without that takes it as before', async () => {
    const { s, engine, api } = await scripted();
    const glare = api.htmlCreate!({ url: 'glare.html', screen: [0, 0, 1, 1], tag: 'glare', passThrough: true })!;
    const card = api.htmlCreate!({ url: 'card.html', screen: [0, 0, 0.25, 0.25], tag: 'card' })!;
    const unset = api.htmlCreate!({ url: 'card.html', screen: [0.5, 0, 0.25, 0.25], tag: 'unset', passThrough: false })!;
    expect([typeof glare, typeof card, typeof unset]).toEqual(['string', 'string', 'string']);
    await vi.waitFor(() => {
      s.updateHtmlSurfaces(false);
      expect(box(frameOf('glare'))).toEqual({ display: 'block', left: 0, top: 0, width: 800, height: 600 });
    });
    // The pointer is free: a page takes presses, the overlay takes none.
    expect(frameOf('glare').style.pointerEvents).toBe('none');
    expect(frameOf('card').style.pointerEvents).toBe('auto');
    expect(frameOf('unset').style.pointerEvents).toBe('auto');
    // Held to look around and freed again: the overlay is as it was.
    s.updateHtmlSurfaces(true);
    expect(frameOf('card').style.pointerEvents).toBe('none');
    s.updateHtmlSurfaces(false);
    expect(frameOf('glare').style.pointerEvents).toBe('none');
    expect(frameOf('card').style.pointerEvents).toBe('auto');
    // It is the same sandboxed page under every control, and is not a stop for the Tab key.
    expect(frameOf('glare').getAttribute('sandbox')).toBe(HTML_SANDBOX);
    expect(frameOf('glare').style.zIndex).toBe(frameOf('card').style.zIndex);
    expect(frameOf('glare').tabIndex).toBe(-1);
    expect(frameOf('card').tabIndex).not.toBe(-1);
    // Moved, it still takes none.
    expect(api.htmlSetScreen!(glare, [0, 0, 0.5, 0.5])).toBe(true);
    s.updateHtmlSurfaces(false);
    expect(frameOf('glare').style.pointerEvents).toBe('none');
    s.dispose();
    engine.dispose();
  });

  it('that lets presses through is never asked for the visitor’s next press', async () => {
    const { s, engine, api } = await scripted();
    const glare = api.htmlCreate!({ url: 'glare.html', screen: [0, 0, 1, 1], tag: 'glare', passThrough: true })!;
    const card = api.htmlCreate!({ url: 'card.html', screen: [0, 0, 0.25, 0.25], tag: 'card' })!;
    await vi.waitFor(() => {
      s.updateHtmlSurfaces(false);
      expect(frameOf('glare').style.display).toBe('block');
    });
    const before = document.body.children.length;
    expect(api.htmlTakeNextPress!(glare, () => {})).toBe(false);
    expect(document.body.children.length).toBe(before);
    expect(api.htmlTakeNextPress!(card, () => {})).toBe(true);
    expect(api.htmlLeaveNextPress!(card)).toBe(true);
    s.dispose();
    engine.dispose();
  });

  it('is refused when what it is given for letting presses through is not true or false', async () => {
    const { s, engine, api } = await scripted();
    const before = frames();
    for (const bad of [1, 'true', 'none', {}, []]) expect(api.htmlCreate!({ url: 'glare.html', passThrough: bad } as never), JSON.stringify(bad)).toBeNull();
    expect(frames()).toEqual(before);
    s.dispose();
    engine.dispose();
  });

  it('hands the script engine the page’s console for what it has to say of a stopped script', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('', SCRIPT), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/dir/index.veml');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(typeof captured.options!.warn).toBe('function');
      captured.options!.warn!('[webverse] a world script was stopped');
      expect(warn.mock.calls.map((call) => call[0])).toEqual(['[webverse] a world script was stopped']);
    } finally {
      warn.mockRestore();
      s.dispose();
      engine.dispose();
    }
  });

  it('says in the console which id was in use when it refuses one', async () => {
    const { s, engine, api } = await scripted('<html tag="declared" id="declared-1" url="https://panels.example/p.html"/>');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(api.htmlCreate!({ url: 'made.html', id: 'declared-1' })).toBeNull();
      const said = warn.mock.calls.map((call) => String(call[0])).filter((line) => /already in use/.test(line));
      expect(said).toHaveLength(1);
      expect(said[0]).toContain("'declared-1'");
      // A page that is made says nothing.
      warn.mockClear();
      expect(api.htmlCreate!({ url: 'made.html', id: 'made-1' })).toBe('made-1');
      expect(warn.mock.calls.filter((call) => /already in use/.test(String(call[0])))).toEqual([]);
    } finally {
      warn.mockRestore();
      s.dispose();
      engine.dispose();
    }
  });

  it("is refused an address on the client's own site, as a world from elsewhere is when it declares one", async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world('<html tag="declared" url="https://client.example/account"/>', SCRIPT), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ sandboxLoader: loader, pageOrigin: 'https://client.example', worldOrigins: ['https://w.example'] });
    expect((await s.loadWorld('https://w.example/index.veml')).ok).toBe(true);
    const api = captured.options!.entityApi as EntityApiHost;
    // The declared one was refused when the world was built: the rule this test leans on is in force.
    expect(frames()).toEqual([]);
    expect(api.htmlCreate!({ url: 'https://client.example/account', tag: 'theirs' })).toBeNull();
    expect(api.htmlCreate!({ url: 'https://client.example/account', tag: 'theirs', screen: [0, 0, 1, 1] })).toBeNull();
    expect(frames()).toEqual([]);
    expect(typeof api.htmlCreate!({ url: 'https://elsewhere.example/page', tag: 'fine' })).toBe('string');
    expect(frames()).toEqual(['fine']);
    s.dispose();
    engine.dispose();
  });

  it('takes nothing from its options but what the interface names: no sandbox, no markup, no permissions', async () => {
    const { s, engine, api } = await scripted();
    const hostile = { url: 'made.html', tag: 'made', sandbox: 'allow-same-origin allow-top-navigation', allow: 'camera; microphone', srcdoc: '<script>top.location="https://evil.example/"</script>', name: '_top', style: 'z-index:999999', zIndex: 999999 };
    api.htmlCreate!(hostile as never);
    const frame = frameOf('made');
    expect(frame.getAttribute('sandbox')).toBe(HTML_SANDBOX);
    for (const name of ['allow', 'srcdoc', 'name']) expect(frame.hasAttribute(name), name).toBe(false);
    expect(frame.style.zIndex).toBe(HTML_WORLD_LAYER);
    s.dispose();
    engine.dispose();
  });

  it('is one of a bounded number: past the bound none is made, until one is deleted', async () => {
    const { s, engine, api } = await scripted('<html tag="declared" url="https://panels.example/p.html"/>');
    const ids: string[] = [];
    for (let i = 0; i < HTML_SCRIPT_PAGES_MAX; i++) ids.push(api.htmlCreate!({ url: `p${i}.html`, tag: `p${i}`, screen: [0, 0, 0.1, 0.1] })!);
    expect(ids.every((id) => typeof id === 'string')).toBe(true);
    expect(api.htmlCreate!({ url: 'more.html', tag: 'more' })).toBeNull();
    expect(frames()).toHaveLength(HTML_SCRIPT_PAGES_MAX + 1);
    expect(api.delete(ids[3]!)).toBe(true);
    expect(frameOf('p3')).toBeNull();
    expect(typeof api.htmlCreate!({ url: 'more.html', tag: 'more' })).toBe('string');
    expect(api.htmlCreate!({ url: 'again.html', tag: 'again' })).toBeNull();
    s.dispose();
    engine.dispose();
  });

  it('answers false and null for an entity that is not a page, and for a rectangle that is not one', async () => {
    const { s, engine, api } = await scripted('<html tag="declared" url="https://panels.example/p.html"/>');
    const floor = api.getByTag('floor')!;
    expect(api.htmlSetScreen!(floor, [0, 0, 1, 1])).toBe(false);
    expect(api.htmlGetScreen!(floor)).toBeNull();
    expect(api.htmlSetScreen!('no-such-entity', [0, 0, 1, 1])).toBe(false);
    const declared = api.getByTag('declared')!;
    for (const bad of [[0, 0, 1], [0, 0, -1, 1], [0, 0, NaN, 1], 'full', {}, 7]) expect(api.htmlSetScreen!(declared, bad as never), JSON.stringify(bad)).toBe(false);
    expect(api.htmlGetScreen!(declared)).toBeNull();
    // A declared page moves as one a script made does.
    expect(api.htmlSetScreen!(declared, [0, 0, 0.5, 0.5])).toBe(true);
    expect(api.htmlGetScreen!(declared)).toEqual([0, 0, 0.5, 0.5]);
    s.dispose();
    engine.dispose();
  });

  it('is made by HTMLEntity.Create in a real script, and answers the page that spoke', async () => {
    const script = `
      var panel = HTMLEntity.Create({ url: 'made.html', tag: 'made', screen: [0, 0, 0.25, 0.25], onMessage: 'made.said' });
      var wall = HTMLEntity.Create({ url: 'wall.html', tag: 'wall', position: new Vector3(0, 1.6, 3), size: new Vector3(2, 1, 1) });
      world.actions.on('made.said', function (data) { panel.PostMessage({ echo: data, screen: panel.GetScreen(), wall: wall.GetScreen() }); });
    `;
    vi.stubGlobal('fetch', routed({ 'index.veml': world('', SCRIPT), 'a.js': script }));
    const { s, engine } = session({ sandboxLoader: async () => ({ createSandbox: async (options?: SandboxOptions) => createSandboxFromModule(quickjs, options ?? {}) }) });
    await s.loadWorld('https://w.example/index.veml');
    expect(frames().sort()).toEqual(['made', 'wall']);
    const posts = { made: vi.spyOn(frameOf('made').contentWindow!, 'postMessage'), wall: vi.spyOn(frameOf('wall').contentWindow!, 'postMessage') };
    loaded('made', 'wall');
    says(frameOf('made'), { picked: 'moon' });
    // A handler runs on the script engine's next turn.
    s.tickScripts(16);
    expect(posts.made).toHaveBeenCalledWith({ echo: { picked: 'moon' }, screen: [0, 0, 0.25, 0.25], wall: null }, '*');
    expect(posts.wall).not.toHaveBeenCalled();
    s.dispose();
    engine.dispose();
  });
});

describe('the sample world in tests/fixtures/panels', () => {
  const sample = (name: string): string => fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/panels', name), 'utf8');

  it('has a declared card and a made card on the screen and a page in the world, and answers only the one that speaks', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': sample('index.veml'), 'world.js': sample('world.js') }));
    const { s, engine } = session({ sandboxLoader: async () => ({ createSandbox: async (options?: SandboxOptions) => createSandboxFromModule(quickjs, options ?? {}) }) });
    const loadedWorld = await s.loadWorld('https://w.example/panels/index.veml');
    expect(loadedWorld.ok).toBe(true);
    expect(frames().sort()).toEqual(['left-card', 'right-card', 'wall-page']);
    expect(frameOf('left-card').getAttribute('src')).toBe('https://w.example/panels/card.html?name=left');
    expect(frameOf('right-card').getAttribute('src')).toBe('https://w.example/panels/card.html?name=right');
    await vi.waitFor(() => {
      s.updateHtmlSurfaces(false);
      // Fractions of an 800 by 600 view, to within a rounding of the last place.
      const at = (tag: string): number[] => {
        const b = box(frameOf(tag));
        expect(b.display).toBe('block');
        return [b.left, b.top, b.width, b.height].map((n) => Math.round(n * 1e6) / 1e6);
      };
      expect(at('left-card')).toEqual([16, 84, 176, 240]);
      expect(at('right-card')).toEqual([608, 84, 176, 240]);
    });
    expect(frameOf('wall-page').style.zIndex).toBe(HTML_WORLD_LAYER);

    const posts = Object.fromEntries(['left-card', 'right-card', 'wall-page'].map((t) => [t, vi.spyOn(frameOf(t).contentWindow!, 'postMessage')]));
    loaded('left-card', 'right-card', 'wall-page');
    says(frameOf('wall-page'), { from: 'wall', text: 'hello' });
    s.tickScripts(16);
    expect(posts['wall-page']).toHaveBeenCalledWith({ kind: 'answer', presses: 1, said: { from: 'wall', text: 'hello' } }, '*');
    expect(posts['left-card']).not.toHaveBeenCalled();
    expect(posts['right-card']).not.toHaveBeenCalled();

    // The made card asks to be moved: it goes to the other side of the view.
    says(frameOf('right-card'), { from: 'right', move: true });
    s.tickScripts(16);
    expect(posts['right-card']).toHaveBeenCalledTimes(1);
    s.updateHtmlSurfaces(false);
    expect(box(frameOf('right-card')).left).toBeCloseTo(0, 6);
    s.dispose();
    engine.dispose();
  });
});

describe('only the root world draws on the view', () => {
  it("an included document's page on the screen is not shown, and loads nothing", async () => {
    const child = world(
      '<html tag="theirs" url="https://panels.example/theirs.html" screen="0 0 1 1"/>' +
        '<html tag="theirs-wall" url="https://panels.example/theirs-wall.html"/><primitive tag="arrived" shape="cube"/>',
    );
    vi.stubGlobal('fetch', routed({ 'index.veml': world('<container tag="annex"><include href="child.veml"/></container>' + THREE, SCRIPT), 'child.veml': child, 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/index.veml');
    const api = captured.options!.entityApi as EntityApiHost;
    await vi.waitFor(() => expect(api.getByTag('arrived')).toBeTruthy());
    // Its page in the world is there; its page on the screen has no frame at all.
    expect(frames().sort()).toEqual(['left', 'right', 'theirs-wall', 'wall']);
    // And the root world's script cannot put either of them on the view.
    for (const tag of ['theirs', 'theirs-wall']) {
      const theirs = api.getByTag(tag);
      expect(theirs, tag).toBeTruthy();
      expect(api.htmlSetScreen!(theirs!, [0, 0, 1, 1])).toBe(false);
      expect(api.htmlGetScreen!(theirs!)).toBeNull();
    }
    s.updateHtmlSurfaces(false);
    expect(frameOf('theirs-wall').style.zIndex).toBe(HTML_WORLD_LAYER);
    expect(frames().sort()).toEqual(['left', 'right', 'theirs-wall', 'wall']);
    s.dispose();
    engine.dispose();
  });
});

describe('nothing outlives the world', () => {
  it('loading the world again leaves the pages it declares and none a script made; leaving it leaves none', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(THREE, SCRIPT), 'a.js': '1;' }));
    const { captured, loader } = capturingSandbox();
    const { s, engine } = session({ sandboxLoader: loader });
    await s.loadWorld('https://w.example/index.veml');
    const api = captured.options!.entityApi as EntityApiHost;
    api.htmlCreate!({ url: 'made.html', tag: 'made', screen: [0, 0, 0.1, 0.1] });
    const first = frameOf('left');
    expect(frames().sort()).toEqual(['left', 'made', 'right', 'wall']);

    await s.loadWorld('https://w.example/index.veml');
    expect(frames().sort()).toEqual(['left', 'right', 'wall']);
    expect(frameOf('left')).not.toBe(first);
    expect(first.isConnected).toBe(false);
    await vi.waitFor(() => {
      s.updateHtmlSurfaces(false);
      expect(frameOf('left').style.display).toBe('block');
    });

    s.dispose();
    expect(frames()).toEqual([]);
    engine.dispose();
  });
});

describe('looking around', () => {
  it('takes the pointer and the keyboard from every page while the pointer is held', async () => {
    vi.stubGlobal('fetch', routed({ 'index.veml': world(THREE) }));
    const { s, engine } = session();
    await s.loadWorld('https://w.example/index.veml');
    for (const tag of ['left', 'wall']) {
      frameOf(tag).focus();
      expect(document.activeElement).toBe(frameOf(tag));
      s.updateHtmlSurfaces(true);
      expect(document.activeElement).not.toBe(frameOf(tag));
      expect(frameOf(tag).style.pointerEvents).toBe('none');
    }
    s.updateHtmlSurfaces(false);
    expect(frameOf('left').style.pointerEvents).toBe('auto');
    s.dispose();
    engine.dispose();
  });
});
