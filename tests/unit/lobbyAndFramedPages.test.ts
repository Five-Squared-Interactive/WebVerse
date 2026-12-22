// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The lobby a visitor lands in on a local page, and how the client looks
 * when it is a page inside the outer page.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseVeml } from '../../src/veml/parser';
import type { VemlEntity } from '../../src/veml/documentModel';
import { CONTROLS_HINT_ID } from '../../src/feedback/controlsHint';
import { FEEDBACK_CONTAINER_ID } from '../../src/feedback/feedbackSurface';
import { MESSAGES_CONTAINER_ID } from '../../src/messages/messagesPanel';
import { DEFAULT_TEXTURE_PX } from '../../src/scene/uiEntity';
import { framedPage } from '../../tooling/framed-pages.mjs';

const root = join(__dirname, '../..');

describe('the lobby', () => {
  const path = join(root, 'public/worlds/lobby/index.veml');
  const text = readFileSync(path, 'utf8');
  const parsed = parseVeml(text, 'http://localhost:4173/worlds/lobby/index.veml');
  if (!parsed.ok) throw new Error(`the lobby does not parse: ${JSON.stringify(parsed.report.errors)}`);
  const world = parsed.document;
  const every = (list: readonly VemlEntity[]): VemlEntity[] => list.flatMap((e) => [e, ...every(e.children)]);
  const all = every(world.environment.entities);
  const doors = all.filter((e) => e.link !== undefined);

  it('is a world like any other, with nothing to run and nothing to fetch but itself', () => {
    expect(parsed.report.warnings).toEqual([]);
    expect(world.metadata.title).toBe('Home base');
    expect(text).not.toMatch(/<script|capability|\.glb|\.js"|url=/);
  });

  it('has three doors, each to a world that is there, each with a name', () => {
    expect(doors).toHaveLength(3);
    for (const door of doors) {
      expect(door.link!.label, door.tag).not.toBe('');
      expect(existsSync(join(dirname(path), door.link!.href)), door.link!.href).toBe(true);
    }
  });

  it('shows each door\'s name over it, where a visitor can read it before going through', () => {
    const signs = all.filter((e) => e.type === 'text').map((e) => (e as unknown as { text: string }).text);
    expect(signs.sort()).toEqual(doors.map((d) => d.link!.label).sort());
  });

  it('starts the visitor near enough to read the signs, and far enough back to see all three doors', () => {
    const start = (world.environment as unknown as { spawn: { position: { x: number; z: number } } }).spawn.position;
    const doorZ = (doors[0]!.transform as unknown as { position: { z: number } }).position.z;
    const reach = Math.max(...doors.map((d) => Math.abs((d.transform as unknown as { position: { x: number } }).position.x))) + 1;
    const away = doorZ - start.z;
    expect(away).toBeLessThanOrEqual(10);
    // The outermost door, a metre past its middle, is within 33 degrees of straight ahead: inside a wide window's view.
    expect((Math.atan2(reach, away) * 180) / Math.PI).toBeLessThanOrEqual(33);
  });

  it('each sign\'s name fits its board: the picture a name is drawn on is not stretched, and the longest name is inside it', () => {
    const signs = all.filter((e) => e.type === 'canvas');
    for (const sign of signs) {
      const size = (sign.transform as unknown as { scale: { x: number; y: number } }).scale;
      // A name is drawn on a picture twice as wide as it is tall (uiEntity.ts); a plane of another shape stretches it.
      expect(size.x / size.y, sign.tag).toBeCloseTo(DEFAULT_TEXTURE_PX.width / DEFAULT_TEXTURE_PX.height, 5);
      const name = sign.children[0] as unknown as { text: string; fontSize: number };
      // A letter of a plain sans face averages about half its size in width; 0.6 leaves room at the edges.
      expect(name.text.length * name.fontSize * 0.6, name.text).toBeLessThanOrEqual(DEFAULT_TEXTURE_PX.width);
      expect(name.fontSize, name.text).toBeGreaterThanOrEqual(48);
      expect(size.y, sign.tag).toBeGreaterThanOrEqual(0.7);
    }
  });

  it('has a sky over it and a floor that is not white', () => {
    expect(text).toMatch(/<lite-procedural-sky/);
    const floor = all.find((e) => e.tag === 'floor') as unknown as { color: string } | undefined;
    expect(floor).toBeDefined();
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(floor!.color.slice(i, i + 2), 16));
    // Toned enough that a pale glass bar over it still has an edge.
    expect((r! + g! + b!) / 3).toBeLessThan(200);
  });

  // The client draws a text plane's picture without turning it over, so a sign placed the plain way reads
  // upside down, and only upside down: the visitor sees its front, and left and right are as written. Each
  // sign is tipped a half turn about its own width, which turns top and bottom over and nothing else.
  it('each sign is tipped a half turn about its own width, so it reads upright and the right way round', () => {
    const signs = all.filter((e) => e.type === 'canvas');
    expect(signs).toHaveLength(3);
    for (const sign of signs) {
      const turn = (sign.transform as unknown as { rotation: { x: number; y: number; z: number; w: number } }).rotation;
      expect(turn, sign.tag).toEqual({ x: 1, y: 0, z: 0, w: 0 });
    }
  });

  it('declares no light of its own, so the client lights every wall alike', () => {
    expect(all.filter((e) => e.type === 'light')).toEqual([]);
    expect(text).not.toMatch(/sun-entity-tag/);
  });
});

describe('the worlds the local page offers', () => {
  const html = readFileSync(join(root, 'app.html'), 'utf8');
  const list = JSON.parse(/<script type="application\/json" id="webverse-worlds">([\s\S]*?)<\/script>/.exec(html)![1]!) as Array<{ title: string; url: string; picture?: string }>;

  it('each has a picture, and each picture and each world is there', () => {
    expect(list.length).toBeGreaterThanOrEqual(3);
    for (const world of list) {
      expect(existsSync(join(root, 'public', world.url)), world.url).toBe(true);
      expect(world.picture, world.title).toMatch(/^worlds\/[\w-]+\/picture\.jpg$/);
      expect(existsSync(join(root, 'public', world.picture!)), world.picture).toBe(true);
    }
  });
});

describe('the keyboard\'s ring shows on any world, light or dark', () => {
  const outer = readFileSync(join(root, 'src/outer/outer.css'), 'utf8');
  it('is two colours: the ring, and a halo of the other tone inside it', () => {
    const ring = /#outer button:focus-visible,\s*#outer input:focus-visible,\s*#outer a:focus-visible\s*\{([^}]*)\}/.exec(outer)?.[1] ?? '';
    expect(ring).toMatch(/outline:\s*2px solid var\(--focus\)/);
    expect(ring).toMatch(/box-shadow:\s*0 0 0 2px var\(--focus-halo\)/);
    // Each look gives the halo the tone opposite its ring.
    expect(outer.match(/--focus-halo:/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe('the interface is not something to highlight', () => {
  const outer = readFileSync(join(root, 'src/outer/outer.css'), 'utf8');
  const framed = readFileSync(join(root, 'src/frame/framedPage.css'), 'utf8');
  const page = readFileSync(join(root, 'src/outer/outerPage.ts'), 'utf8');
  /** The declarations of the first rule whose selector list is exactly `selector`. */
  const rule = (css: string, selector: string): string => {
    const after = (block: string): string => (block.includes('*/') ? block.slice(block.lastIndexOf('*/') + 2) : block);
    const at = css.split('}').find((block) => after(block).split('{')[0]!.replace(/\s+/g, ' ').trim() === selector);
    return at === undefined ? '' : at.slice(at.indexOf('{') + 1);
  };

  it('dragging or double-clicking the outer page\'s own things selects nothing: one rule on what holds them all', () => {
    const own = rule(outer, '#outer');
    expect(own).toMatch(/(?<!-)user-select:\s*none/);
    expect(own).toMatch(/-webkit-user-select:\s*none/);
    // No grey flash under a thumb, either.
    expect(own).toMatch(/-webkit-tap-highlight-color:\s*transparent/);
    // Everything the page shows is built inside that one element: the bar, the cards, the panels, the messages.
    expect(page).toMatch(/const root = el\('div', 'outer', doc\.body\)/);
    expect(page.match(/doc\.body\.append|doc\.body\.insertBefore/g)).toBeNull();
  });

  it('every field the visitor types in or copies from stays selectable, said outright so it cannot be lost', () => {
    const fields = rule(outer, '#outer input, #outer textarea');
    expect(fields).toMatch(/(?<!-)user-select:\s*text/);
    expect(fields).toMatch(/-webkit-user-select:\s*text/);
    // And the sheet says "none" in one place only, so nothing takes it back from a field.
    expect(outer.match(/(?<!-)user-select:\s*none/g)).toHaveLength(1);
  });

  it('pictures and links in the page\'s own things cannot be dragged off it', () => {
    const drag = rule(outer, '#outer img, #outer a');
    expect(drag).toMatch(/-webkit-user-drag:\s*none/);
    expect(page).toMatch(/picture\.draggable = false/);
    for (const link of ['ownPage', 'manage', 'noticeLink']) expect(page, link).toMatch(new RegExp(`${link}\\.draggable = false`));
  });

  it('inside a framed page the client\'s own controls are the same, and its fields and what people say are left alone', () => {
    const own = rule(framed, '[data-webverse-menu-button], [data-webverse-menu], [data-webverse-portal-card], [data-webverse-portal-label], [data-webverse-import], #webverse-feedback');
    expect(own).toMatch(/(?<!-)user-select:\s*none/);
    expect(own).toMatch(/-webkit-user-select:\s*none/);
    const fields = rule(framed, '[data-webverse-menu] input, [data-webverse-menu] select, [data-webverse-menu] textarea');
    expect(fields).toMatch(/(?<!-)user-select:\s*text/);
    expect(fields).toMatch(/-webkit-user-select:\s*text/);
    // What people in a world say to each other can still be copied.
    expect(framed).not.toMatch(/#webverse-messages[^{]*\{[^}]*user-select:\s*none/);
  });

  it('the client\'s own page, outside a frame, is as it was: the rule is in the stylesheet for framed pages only', () => {
    const index = readFileSync(join(root, 'index.html'), 'utf8');
    expect(index).not.toMatch(/user-select/);
    expect(index).not.toMatch(/framedPage/);
    // The build writes that stylesheet into the two framed pages and into nothing else.
    const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
    expect(config.match(/framedCss\)/g)).toHaveLength(2);
    expect(config).toMatch(/fileName: 'frame\.html', source: framedPage\(html, 'webverse-frame', framedCss\)/);
    expect(config).toMatch(/fileName: 'import\.html', source: framedPage\(html, 'webverse-import-frame', framedCss\)/);
  });
});

describe('the world\'s own Enter VR button, inside the outer page', () => {
  const framed = readFileSync(join(root, 'src/frame/framedPage.css'), 'utf8');
  const block = (re: RegExp): string => re.exec(framed)?.[1] ?? '';

  it('is a glass headset button at the end of the bar, as the bar\'s own buttons are; the button places itself, so each line wins', () => {
    const own = block(/\n\[data-webverse-xr-button\]\s*\{([^}]*)\}/);
    for (const line of [/width:\s*44px !important/, /height:\s*44px !important/, /border-radius:\s*22px !important/, /font-size:\s*0 !important/, /right:\s*12px !important/, /bottom:\s*26px !important/, /top:\s*auto !important/, /background:[^;]*url\("data:image\/svg\+xml/]) {
      expect(own, String(line)).toMatch(line);
    }
  });

  it('on a phone or a headset it sits under the bar, at the top right', () => {
    const phone = /@media \(max-width: 720px\), \(pointer: coarse\) \{([\s\S]*)\}\s*$/.exec(framed)?.[1] ?? '';
    expect(phone).toMatch(/\[data-webverse-xr-button\]\s*\{[^}]*top:\s*82px !important[^}]*bottom:\s*auto !important/);
  });

  it('steps aside while the visitor walks, as the bar does; ready again after a load for VR, it stands out, with its line beside it', () => {
    expect(framed).toMatch(/\[data-webverse-walking\] \[data-webverse-xr-button\],\s*\[data-webverse-walking\] #webverse-xr-note\s*\{[^}]*display:\s*none !important/);
    expect(framed).toMatch(/\[data-webverse-xr-button\]\[data-webverse-xr-armed\]\s*\{[^}]*outline:/);
    expect(framed).toMatch(/#webverse-xr-note\s*\{/);
  });

  it('in full screen, when the bar is away, it is not the one thing left: the frame sees the full screen for itself', () => {
    expect(framed).toMatch(/@media \(display-mode: fullscreen\) \{\s*\[data-webverse-xr-button\],\s*#webverse-xr-note\s*\{[^}]*display:\s*none !important/);
  });
});

describe('the client as a page inside the outer page', () => {
  const css = readFileSync(join(root, 'src/frame/framedPage.css'), 'utf8');
  const page = '<!doctype html><html><head>\n<title>x</title></head><body></body></html>';

  it('is the client page with its mark and one stylesheet written into it', () => {
    const framed = framedPage(page, 'webverse-frame', css);
    expect(framed).toContain('<meta name="webverse-frame" content="1" />');
    expect(framed).toContain(css.trim());
    expect(framed.match(/<style/g)).toHaveLength(1);
    expect(framed.indexOf('<meta name="webverse-frame"')).toBeLessThan(framed.indexOf('<title>'));
  });

  it('refuses a page with no head to write into', () => {
    expect(() => framedPage('<html><body></body></html>', 'webverse-frame', css)).toThrow();
  });

  it('does not show the client\'s own first-run help: the page around it has said it', () => {
    expect(css).toMatch(new RegExp(`#${CONTROLS_HINT_ID}\\s*\\{[^}]*display:\\s*none\\s*!important`));
  });

  it('does not show the client\'s own running commentary ("entered ..."): the bar around it says where the visitor is', () => {
    expect(css).toMatch(/\[data-webverse-messages-line=["']shell["']\]\s*\{[^}]*display:\s*none\s*!important/);
    // What people in the world say to each other is still shown.
    expect(css).not.toMatch(/data-webverse-messages-line=["']people["']/);
    expect(css).not.toMatch(new RegExp(`#${MESSAGES_CONTAINER_ID}\\s*\\{[^}]*display:\\s*none`));
  });

  it('does not show the client\'s own card for a place that did not open: the page around it says so once, with the ways on', () => {
    expect(css).toMatch(new RegExp(`#${FEEDBACK_CONTAINER_ID}\\[data-webverse-feedback-state=["']error["']\\]\\s*\\{[^}]*display:\\s*none\\s*!important`));
    // Its word on how a load is going is still shown.
    expect(css).not.toMatch(new RegExp(`#${FEEDBACK_CONTAINER_ID}\\s*\\{[^}]*display:\\s*none`));
  });

  describe('scrollbars', () => {
    it('whatever the client draws that scrolls, scrolls with a thin bar and never the browser\'s own', () => {
      expect(css).toMatch(/\*\s*\{[^}]*scrollbar-width:\s*thin[^}]*scrollbar-color:/);
    });

    it('the settings panel is laid out to fit a laptop\'s window above the bar the page around it floats: two settings to a row', () => {
      expect(css).toMatch(/@media \(min-width: 721px\) and \(pointer: fine\)\s*\{\s*\[data-webverse-menu\]:not\(\[hidden\]\)\s*\{[^}]*display:\s*grid[^}]*grid-auto-flow:\s*dense/);
      const rule = /\[data-webverse-menu\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
      // Clear of the bar at the bottom, and never wider than the window.
      expect(rule).toMatch(/max-height:\s*calc\(100dvh - 132px\)\s*!important/);
      expect(rule).toMatch(/overflow-x:\s*hidden/);
    });

    it('the card for a file being converted sits above the bar, and scrolls inside itself if it must', () => {
      const rule = /\[data-webverse-import\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
      expect(rule).toMatch(/bottom:\s*92px\s*!important/);
      expect(rule).toMatch(/overflow-y:\s*auto/);
      expect(css).toMatch(/@media \(max-width: 720px\), \(pointer: coarse\)\s*\{[^@]*\[data-webverse-import\]\s*\{[^}]*bottom:\s*12px\s*!important/);
    });
  });

  describe('the outer page\'s own scrollbars', () => {
    const outer = readFileSync(join(root, 'src/outer/outer.css'), 'utf8');

    it('nothing of the page scrolls sideways, and a panel scrolls down only as a last resort, thinly', () => {
      const panel = /\n\.outer-panel\s*\{([^}]*)\}/.exec(outer)?.[1] ?? '';
      expect(panel).toMatch(/overflow-x:\s*hidden/);
      expect(panel).toMatch(/overflow-y:\s*auto/);
      // A word longer than a line, as an address can be, still breaks: everything in a panel may shrink to it.
      expect(panel).toMatch(/overflow-wrap:\s*break-word/);
      expect(outer).toMatch(/\.outer-panel\s*\{[^}]*scrollbar-width:\s*thin/);
      // The document itself never scrolls.
      expect(outer).toMatch(/html,\s*body\s*\{[^}]*overflow:\s*hidden/);
    });

    it('a long name on a button wraps inside its card and does not push the card wide', () => {
      const go = /#outer #outer-return-go\s*\{([^}]*)\}/.exec(outer)?.[1] ?? '';
      expect(go).toMatch(/white-space:\s*normal/);
      // In its row it may shrink to the card's width; a button that may not shrink is as wide as its words.
      expect(go).toMatch(/flex:\s*0 1 auto/);
      expect(go).toMatch(/max-width:\s*100%/);
    });

    it('nothing inside a panel or a message is wider than it: everything in them may shrink, and wraps', () => {
      for (const box of ['outer-panel', 'outer-message']) {
        const inside = new RegExp(`\\.${box} \\*\\s*\\{([^}]*)\\}`).exec(outer)?.[1] ?? '';
        expect(inside, box).toMatch(/min-width:\s*0/);
        expect(inside, box).toMatch(/max-width:\s*100%/);
      }
      const message = /\n\.outer-message\s*\{([^}]*)\}/.exec(outer)?.[1] ?? '';
      expect(message).toMatch(/overflow-wrap:\s*anywhere/);
      expect(message).toMatch(/overflow-x:\s*hidden/);
    });

    it('in the bar a long address is cut at its end with an ellipsis, and the name field in the card takes what room there is', () => {
      const rule = /\n#outer-address\s*\{([^}]*)\}/.exec(outer)?.[1] ?? '';
      expect(rule).toMatch(/min-width:\s*0/);
      expect(rule).toMatch(/text-overflow:\s*ellipsis/);
      expect(outer).toMatch(/#outer #outer-name\s*\{[^}]*flex:\s*1 1 auto[^}]*min-width:\s*0/);
    });

    it('the word Name beside its field keeps its width and its one line: the field is what gives way', () => {
      const rule = /#outer #outer-name-label > span\s*\{([^}]*)\}/.exec(outer)?.[1] ?? '';
      expect(rule).toMatch(/flex:\s*0 0 auto/);
      expect(rule).toMatch(/white-space:\s*nowrap/);
    });

    /** The rules of the `@media` block that starts with `head`, up to the next block at the top of the sheet. */
    const media = (css: string, head: string): string => {
      const at = css.indexOf(`@media ${head} {`);
      if (at < 0) return '';
      const rest = css.slice(at + head.length + 9);
      const end = rest.search(/\n\}\n/);
      return end < 0 ? rest : rest.slice(0, end);
    };

    it('at every width the bar is one pill, one row, the same height, corners and glass as on a wide window', () => {
      // Nothing wraps the bar into rows, and no narrow rule changes its height, corners or padding.
      expect(outer).not.toMatch(/#outer-bar\s*\{[^}]*flex-wrap:\s*wrap/);
      expect(outer).not.toMatch(/#outer\[data-chip\] #outer-bar\s*\{[^}]*flex-wrap/);
      const narrow = media(outer, '(max-width: 720px), (pointer: coarse)');
      const bar = /\n {2}#outer-bar\s*\{([^}]*)\}/.exec(narrow)?.[1] ?? '';
      expect(bar).not.toMatch(/min-height|border-radius|padding/);
      const place = /\n {2}#outer-place\s*\{([^}]*)\}/.exec(narrow)?.[1] ?? '';
      expect(place).not.toMatch(/order:|100%/);
      expect(outer).not.toMatch(/@media \(max-width: 420px\)|@media \(max-width: 600px\)/);
      // One offset under the bar, for panels and messages alike.
      expect(narrow).toMatch(/\.outer-panel,\s*#outer-menu-panel,\s*#outer-card\s*\{[^}]*top:\s*calc\(82px \+ env\(safe-area-inset-top\)\)/);
      expect(narrow).toMatch(/\.outer-message\s*\{[^}]*top:\s*calc\(82px \+ env\(safe-area-inset-top\)\)/);
    });

    it('as it narrows, the button back to the card keeps its colour and only its picture, then From your computer and Worlds go to the Menu', () => {
      const chip = media(outer, '(max-width: 559px)');
      expect(chip).toMatch(/#outer #outer-card-chip\s*\{[^}]*width:\s*44px/);
      expect(chip).toMatch(/#outer #outer-card-chip > span\s*\{[^}]*display:\s*none/);
      expect(chip).not.toMatch(/background/);
      // Below the width where the address would have less than about 120 px: with the card's button first.
      const withChip = media(outer, '(max-width: 459px)');
      expect(withChip).toMatch(/#outer\[data-chip\] #outer-file,\s*#outer\[data-chip\] #outer-worlds\s*\{[^}]*display:\s*none/);
      expect(withChip).toMatch(/#outer\[data-chip\] \.outer-narrow-only\s*\{[^}]*display:\s*flex/);
      const without = media(outer, '(max-width: 411px)');
      expect(without).toMatch(/#outer #outer-file,\s*#outer #outer-worlds\s*\{[^}]*display:\s*none/);
      expect(without).toMatch(/#outer \.outer-narrow-only\s*\{[^}]*display:\s*flex/);
      expect(outer).toMatch(/\n#outer \.outer-narrow-only\s*\{[^}]*display:\s*none/);
    });

    it('the words asking for a first click sit low, above the bar, so they cover nothing a world shows at its middle', () => {
      const rule = /\n#outer-cue\s*\{([^}]*)\}/.exec(outer)?.[1] ?? '';
      expect(rule).toMatch(/bottom:\s*104px/);
      expect(rule).not.toMatch(/top:/);
      expect(rule).toMatch(/transform:\s*translateX\(-50%\)/);
      expect(rule).toMatch(/pointer-events:\s*none/);
    });

    it('the framed page puts its own buttons under the bar, at one offset', () => {
      const narrow = media(css, '(max-width: 720px), (pointer: coarse)');
      expect(narrow).toMatch(/\[data-webverse-menu-button\]\s*\{[^}]*top:\s*82px !important/);
      expect(narrow).toMatch(/\[data-webverse-xr-button\]\s*\{[^}]*top:\s*82px !important/);
      expect(css).not.toMatch(/@media \(max-width: 420px\)/);
      expect(css).not.toMatch(/top:\s*(124|76)px/);
    });

    it('what is said over the middle of the world wraps inside the window, and is as wide as its words before it does', () => {
      for (const id of ['outer-loading', 'outer-cue']) {
        const rule = new RegExp(`\\n#${id}\\s*\\{([^}]*)\\}`).exec(outer)?.[1] ?? '';
        expect(rule, id).toMatch(/max-width:/);
        expect(rule, id).toMatch(/overflow-wrap:\s*anywhere/);
        // Placed at 50% from the left, a box may otherwise only be as wide as the half of the window that is left.
        expect(rule, id).toMatch(/width:\s*max-content/);
      }
    });
  });

  it('keeps the client\'s own menu, as a small glass button out of the outer page\'s way', () => {
    const rule = /\[data-webverse-menu-button\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/backdrop-filter/);
    expect(rule).not.toMatch(/display:\s*none/);
    // On a narrow window, and under a finger, the outer bar is at the top: the button sits under it, not behind it.
    expect(css).toMatch(/@media \(max-width: 720px\), \(pointer: coarse\)\s*\{\s*\[data-webverse-menu-button\]\s*\{[^}]*top:/);
  });

  it('adds no script: what a framed page does differently is in the frame chunk, and this is only how it looks', () => {
    expect(framedPage(page, 'webverse-frame', css)).not.toMatch(/<script/);
  });

  const dist = join(root, 'dist');
  it.skipIf(!existsSync(join(dist, 'frame.html')))('both built frame pages carry it, and the client\'s own page does not', () => {
    for (const name of ['frame.html', 'import.html']) expect(readFileSync(join(dist, name), 'utf8'), name).toContain(`#${CONTROLS_HINT_ID}`);
    expect(readFileSync(join(dist, 'index.html'), 'utf8')).not.toContain(`#${CONTROLS_HINT_ID}`);
  });
});
