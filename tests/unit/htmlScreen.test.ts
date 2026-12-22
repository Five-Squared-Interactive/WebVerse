// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * An `html` surface on the screen (VEML 4.0 §4.6): the same sandboxed frame,
 * placed in a rectangle of the view given as fractions.
 *
 *  - the rectangle is measured from the view's top left and clipped to it;
 *  - the frame is the one an in-world surface has, with the same sandbox;
 *  - it sits over in-world surfaces and under every control of the client;
 *  - moving a surface between the screen and the world keeps its page;
 *  - a page that takes the keyboard unasked has it taken back, and a press
 *    outside a page always returns the keyboard to the world.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { createHtmlSurface, HTML_SANDBOX, HTML_WORLD_LAYER, type HtmlSurface, type ScreenRect } from '../../src/scene/htmlEntity';
import { createHtmlScreens, HTML_SCREEN_LAYER, type HtmlScreens } from '../../src/scene/htmlScreen';
import { screenRectOf } from '../../src/scene/htmlPages';
import type { VemlHtmlEntity } from '../../src/veml/documentModel';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(here, '../../src');

let engine: NullEngine | undefined;
let screens: HtmlScreens | undefined;
const made: HtmlSurface[] = [];
afterEach(() => {
  screens?.dispose();
  screens = undefined;
  for (const s of made.splice(0, made.length)) s.dispose();
  engine?.dispose();
  engine = undefined;
});

function setup() {
  engine = new NullEngine({ renderWidth: 800, renderHeight: 600, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const scene = new Scene(engine);
  const camera = new FreeCamera('cam', new Vector3(0, 1.6, -3), scene);
  camera.setTarget(new Vector3(0, 1.6, 0));
  scene.activeCamera = camera;
  screens = createHtmlScreens({ document });
  const page = (tag: string, screen?: ScreenRect): HtmlSurface => {
    const entity: VemlHtmlEntity = {
      type: 'html',
      tag,
      url: { raw: `${tag}.html`, resolved: `http://worlds.example/w/${tag}.html` },
      onMessage: `${tag}.event`,
      ...(screen ? { screen } : {}),
      children: [],
      placementSockets: [],
    };
    const surface = createHtmlSurface(entity, scene, { document });
    surface.mesh.position.set(0, 1.6, 0);
    made.push(surface);
    return surface;
  };
  const render = (): void => scene.render();
  return { scene, camera, page, render, screens: screens! };
}

const box = (s: HtmlSurface) => {
  const st = s.iframe.style;
  return { display: st.display, left: parseFloat(st.left), top: parseFloat(st.top), width: parseFloat(st.width), height: parseFloat(st.height) };
};

describe('a rectangle of the view', () => {
  it('is four finite numbers with a width and a height above zero', () => {
    expect(screenRectOf([0.02, 0.1, 0.25, 0.5])).toEqual([0.02, 0.1, 0.25, 0.5]);
    expect(screenRectOf([-0.5, 0.9, 2, 0.5])).toEqual([-0.5, 0.9, 2, 0.5]);
    for (const bad of [
      [0, 0, 0.5],
      [0, 0, 0.5, 0.5, 1],
      [0, 0, NaN, 0.5],
      [0, 0, Infinity, 0.5],
      [0, 0, 0, 0.5],
      [0, 0, 0.5, -1],
      ['0', '0', '1', '1'],
      '0 0 1 1',
      { 0: 0, 1: 0, 2: 1, 3: 1, length: 4 },
      null,
      undefined,
    ]) {
      expect(screenRectOf(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('a surface on the screen', () => {
  it('is placed by fractions of the view, from its top left, wherever the camera looks', () => {
    const { camera, page, render, screens } = setup();
    const panel = page('panel', [0.25, 0.1, 0.5, 0.4]);
    screens.adopt(panel);
    render();
    panel.project(camera, 800, 600, 10, 20);
    expect(box(panel)).toEqual({ display: 'block', left: 210, top: 80, width: 400, height: 240 });
    // Its place is the view's, not the quad's: facing away changes nothing.
    camera.setTarget(new Vector3(0, 1.6, -10));
    render();
    panel.project(camera, 800, 600, 10, 20);
    expect(box(panel)).toEqual({ display: 'block', left: 210, top: 80, width: 400, height: 240 });
    expect(panel.screen).toEqual([0.25, 0.1, 0.5, 0.4]);
  });

  it('is clipped to the view, and hidden when nothing of it is inside', () => {
    const { camera, page, render, screens } = setup();
    const over = page('over', [-0.5, -0.5, 1, 1]);
    const corner = page('corner', [0.9, 0.9, 0.5, 0.5]);
    const outside = page('outside', [1.2, 0, 0.5, 0.5]);
    const huge = page('huge', [-3, -3, 9, 9]);
    for (const s of [over, corner, outside, huge]) screens.adopt(s);
    render();
    for (const s of [over, corner, outside, huge]) s.project(camera, 800, 600, 10, 20);
    expect(box(over)).toEqual({ display: 'block', left: 10, top: 20, width: 400, height: 300 });
    expect(box(corner)).toEqual({ display: 'block', left: 730, top: 560, width: 80, height: 60 });
    expect(outside.iframe.style.display).toBe('none');
    // The whole view at most: never a pixel beyond the canvas.
    expect(box(huge)).toEqual({ display: 'block', left: 10, top: 20, width: 800, height: 600 });
  });

  it('stays hidden until its placing code has arrived, never shown at its quad', () => {
    const { camera, page, render } = setup();
    const panel = page('panel', [0, 0, 0.5, 0.5]);
    render();
    panel.project(camera, 800, 600);
    expect(panel.iframe.style.display).toBe('none');
    // And a surface put on the screen later is hidden at once, before anything places it.
    const later = page('later');
    later.project(camera, 800, 600);
    expect(later.iframe.style.display).toBe('block');
    later.screen = [0, 0, 0.5, 0.5];
    later.project(camera, 800, 600);
    expect(later.iframe.style.display).toBe('none');
  });

  it('several at once each keep their own place, later ones over earlier ones, all over the surfaces in the world', () => {
    const { camera, page, render, screens } = setup();
    const inWorld = page('in-world');
    const first = page('first', [0, 0, 0.5, 0.5]);
    const second = page('second', [0.25, 0.25, 0.5, 0.5]);
    screens.adopt(first);
    screens.adopt(second);
    render();
    for (const s of [inWorld, first, second]) s.project(camera, 800, 600);
    expect(box(first)).toEqual({ display: 'block', left: 0, top: 0, width: 400, height: 300 });
    expect(box(second)).toEqual({ display: 'block', left: 200, top: 150, width: 400, height: 300 });
    expect(first.iframe.style.zIndex).toBe(HTML_SCREEN_LAYER);
    expect(second.iframe.style.zIndex).toBe(HTML_SCREEN_LAYER);
    expect(inWorld.iframe.style.zIndex).toBe(HTML_WORLD_LAYER);
    expect(Number(HTML_SCREEN_LAYER)).toBeGreaterThan(Number(HTML_WORLD_LAYER));
    // Equal layers paint in document order: the later frame is the later node.
    expect(first.iframe.compareDocumentPosition(second.iframe) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(inWorld.screen).toBeNull();
  });

  it('moves to the screen and back to its quad without its frame leaving the page', () => {
    const { camera, page, render, screens } = setup();
    const panel = page('panel');
    render();
    panel.project(camera, 800, 600);
    const inWorld = box(panel);
    expect(inWorld.display).toBe('block');
    const src = panel.iframe.getAttribute('src');
    const watch = new MutationObserver(() => undefined);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'sandbox'] });

    panel.screen = [0.5, 0, 0.5, 1];
    screens.adopt(panel);
    panel.project(camera, 800, 600);
    expect(box(panel)).toEqual({ display: 'block', left: 400, top: 0, width: 400, height: 600 });
    expect(panel.mesh.isVisible).toBe(false);

    panel.screen = null;
    screens.adopt(panel);
    panel.project(camera, 800, 600);
    expect(box(panel)).toEqual(inWorld);
    expect(panel.mesh.isVisible).toBe(true);
    expect(panel.iframe.style.zIndex).toBe(HTML_WORLD_LAYER);
    expect(panel.screen).toBeNull();

    // A frame that is taken out of the page, or given its address again, loads its page again.
    expect(watch.takeRecords()).toEqual([]);
    watch.disconnect();
    expect(panel.iframe.getAttribute('src')).toBe(src);
  });

  it('shows no page for an entity that is hidden, on the screen or in the world', () => {
    const { camera, page, render, screens } = setup();
    const onScreen = page('on-screen', [0, 0, 0.5, 0.5]);
    const inWorld = page('in-world');
    screens.adopt(onScreen);
    render();
    onScreen.mesh.setEnabled(false);
    inWorld.mesh.setEnabled(false);
    onScreen.project(camera, 800, 600);
    inWorld.project(camera, 800, 600);
    expect(onScreen.iframe.style.display).toBe('none');
    expect(inWorld.iframe.style.display).toBe('none');
    onScreen.mesh.setEnabled(true);
    inWorld.mesh.setEnabled(true);
    onScreen.project(camera, 800, 600);
    inWorld.project(camera, 800, 600);
    expect(onScreen.iframe.style.display).toBe('block');
    expect(inWorld.iframe.style.display).toBe('block');
  });
});

describe('the same sandbox', () => {
  const attributes = (el: Element): string[] => [...el.attributes].map((a) => a.name).sort();

  it('allows scripts and forms and nothing else, as an in-world surface does', () => {
    // The flags themselves: a change here is a change to what every page may do.
    expect(HTML_SANDBOX).toBe('allow-scripts allow-forms');
    const { page, screens } = setup();
    const inWorld = page('in-world');
    const panel = page('panel', [0, 0, 0.5, 0.5]);
    screens.adopt(panel);
    const moved = page('moved');
    moved.screen = [0.5, 0.5, 0.5, 0.5];
    screens.adopt(moved);
    for (const s of [inWorld, panel, moved]) {
      expect(s.iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
      expect(s.iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
      // No feature policy grant, no document written by the client, no name a page could be found by.
      for (const name of ['allow', 'allowfullscreen', 'srcdoc', 'name', 'csp', 'credentialless']) expect(s.iframe.hasAttribute(name), name).toBe(false);
    }
    expect(attributes(panel.iframe)).toEqual(attributes(inWorld.iframe));
    expect(attributes(moved.iframe)).toEqual(attributes(inWorld.iframe));
  });
});

describe("under the client's own controls", () => {
  /** Every stacking level the client's own source sets, outside the html surfaces' two. */
  function shellLayers(): Array<{ file: string; z: number }> {
    const found: Array<{ file: string; z: number }> = [];
    const scan = (file: string, text: string): void => {
      for (const m of text.matchAll(/z-index\s*:\s*(\d+)|zIndex\s*[:=]\s*['"`](\d+)['"`]/g)) found.push({ file, z: Number(m[1] ?? m[2]) });
    };
    const walk = (dir: string): void => {
      for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        const rel = path.relative(srcRoot, p).replace(/\\/g, '/');
        if (fs.statSync(p).isDirectory()) {
          // The page around the world's frame is another document: nothing in a world's frame can be drawn on it.
          if (rel !== 'outer') walk(p);
        } else if (/\.(ts|css)$/.test(name) && rel !== 'scene/htmlEntity.ts' && rel !== 'scene/htmlScreen.ts') {
          scan(rel, fs.readFileSync(p, 'utf8'));
        }
      }
    };
    walk(srcRoot);
    for (const pageFile of ['index.html', 'app.html']) scan(pageFile, fs.readFileSync(path.resolve(srcRoot, '..', pageFile), 'utf8'));
    return found;
  }

  it('every layer the client draws its controls on is above the layer a page is on', () => {
    const layers = shellLayers();
    // The scan itself: it finds the menu button, the touch sticks and the messages panel.
    expect(layers.length).toBeGreaterThan(30);
    expect(layers.some((l) => l.file === 'settings/settingsMenu.ts')).toBe(true);
    expect(layers.some((l) => l.file === 'input/touchInput.ts')).toBe(true);
    expect(layers.some((l) => l.file === 'messages/messagesPanel.ts')).toBe(true);
    const under = layers.filter((l) => l.z <= Number(HTML_SCREEN_LAYER));
    expect(under, JSON.stringify(under)).toEqual([]);
  });

  it('a page is on its layer and no other, whatever its rectangle', () => {
    const { camera, page, render, screens } = setup();
    const panel = page('panel', [0, 0, 1, 1]);
    screens.adopt(panel);
    render();
    panel.project(camera, 800, 600);
    expect(panel.iframe.style.position).toBe('fixed');
    expect(panel.iframe.style.zIndex).toBe(HTML_SCREEN_LAYER);
    panel.screen = [0.1, 0.1, 0.2, 0.2];
    screens.adopt(panel);
    panel.project(camera, 800, 600);
    expect(panel.iframe.style.zIndex).toBe(HTML_SCREEN_LAYER);
  });
});

describe('the keyboard', () => {
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  /** What a browser does when a frame takes focus: the frame element is the page's active element, and the window blurs. */
  const pageTakesFocus = (s: HtmlSurface): void => {
    s.iframe.focus();
    expect(document.activeElement).toBe(s.iframe);
    window.dispatchEvent(new Event('blur'));
  };

  it('is never given to a page by the client', () => {
    const { camera, page, render, screens } = setup();
    const panel = page('panel', [0, 0, 0.5, 0.5]);
    screens.adopt(panel);
    render();
    panel.project(camera, 800, 600);
    expect(document.activeElement).not.toBe(panel.iframe);
    expect(panel.iframe.hasAttribute('autofocus')).toBe(false);
  });

  it('is taken back from a page that took it when the visitor had not turned to it', async () => {
    const { page, screens } = setup();
    const panel = page('panel', [0, 0, 0.5, 0.5]);
    screens.adopt(panel);
    pageTakesFocus(panel);
    await settle();
    expect(document.activeElement).not.toBe(panel.iframe);
  });

  it('stays with a page the visitor pressed in: the pointer was over it', async () => {
    const { page, screens } = setup();
    const panel = page('panel', [0, 0, 0.5, 0.5]);
    screens.adopt(panel);
    panel.iframe.dispatchEvent(new MouseEvent('mouseenter'));
    pageTakesFocus(panel);
    await settle();
    expect(document.activeElement).toBe(panel.iframe);
    // The pointer left, and the page takes focus again by itself: taken back.
    panel.iframe.blur();
    panel.iframe.dispatchEvent(new MouseEvent('mouseleave'));
    pageTakesFocus(panel);
    await settle();
    expect(document.activeElement).not.toBe(panel.iframe);
  });

  it('stays with a page the visitor reached with the Tab key', async () => {
    const { page, screens } = setup();
    const panel = page('panel', [0, 0, 0.5, 0.5]);
    screens.adopt(panel);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    pageTakesFocus(panel);
    await settle();
    expect(document.activeElement).toBe(panel.iframe);
  });

  it('is left alone once the visitor has used touch, where a press in a page cannot be seen', async () => {
    const { page, screens } = setup();
    const panel = page('panel', [0, 0, 0.5, 0.5]);
    screens.adopt(panel);
    const touch = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(touch, 'pointerType', { value: 'touch' });
    document.body.dispatchEvent(touch);
    pageTakesFocus(panel);
    await settle();
    expect(document.activeElement).toBe(panel.iframe);
  });

  it('returns to the world at any press outside a page', async () => {
    const { page, screens } = setup();
    const panel = page('panel', [0, 0, 1, 1]);
    screens.adopt(panel);
    panel.iframe.dispatchEvent(new MouseEvent('mouseenter'));
    pageTakesFocus(panel);
    await settle();
    expect(document.activeElement).toBe(panel.iframe);
    const press = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(press, 'pointerType', { value: 'mouse' });
    document.body.dispatchEvent(press);
    expect(document.activeElement).not.toBe(panel.iframe);
  });

  it('guards only pages on the screen, and stops when it is disposed', async () => {
    const { page, screens } = setup();
    const inWorld = page('in-world');
    pageTakesFocus(inWorld);
    await settle();
    expect(document.activeElement).toBe(inWorld.iframe);
    inWorld.iframe.blur();

    const panel = page('panel', [0, 0, 0.5, 0.5]);
    screens.adopt(panel);
    screens.dispose();
    pageTakesFocus(panel);
    await settle();
    expect(document.activeElement).toBe(panel.iframe);
  });
});
