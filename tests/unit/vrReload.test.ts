// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Entering VR from a page drawn with WebGPU. WebXR presents only on WebGL2,
 * so the first press loads the page again in WebGL2, and says so; the
 * browser does not carry the press across a load, so the page comes back
 * with the button ready and a line asking for one more press. A visitor
 * who never presses it is never moved off WebGPU.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VR_NOTE_ID, VR_WORDS, armed, askHostForVr, reloadForVr, showArmed, vrAgainAddress, withoutVrAgain } from '../../src/xr/vrReload';

const root = join(__dirname, '../..');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the address a page loads again at, for VR', () => {
  it('is its own address with one fixed word added, and its place kept', () => {
    expect(vrAgainAddress('https://w.frames.example/frame.html#world-url=x')).toBe('https://w.frames.example/frame.html?vr=again#world-url=x');
    expect(vrAgainAddress('https://site.example/index.html?log=debug#world-url=x')).toBe('https://site.example/index.html?log=debug&vr=again#world-url=x');
    // Asked twice, it is still one word.
    expect(vrAgainAddress(vrAgainAddress('https://site.example/'))).toBe('https://site.example/?vr=again');
  });

  it('the word comes off the address once read, so loading again by hand is WebGPU again', () => {
    expect(withoutVrAgain('https://w.frames.example/frame.html?vr=again#world-url=x')).toBe('https://w.frames.example/frame.html#world-url=x');
    expect(withoutVrAgain('https://site.example/?log=debug&vr=again')).toBe('https://site.example/?log=debug');
  });
});

describe('the first press, on WebGPU', () => {
  it('says plainly what is happening, then loads the page again at that address', () => {
    const went: string[] = [];
    const button = document.createElement('button');
    button.id = 'webverse-xr-enter';
    document.body.appendChild(button);
    reloadForVr({ document, location: { href: 'https://w.frames.example/frame.html#world-url=x', replace: (to: string) => void went.push(to) } });
    expect(document.getElementById(VR_NOTE_ID)?.textContent).toBe(VR_WORDS.getting);
    expect(went).toEqual(['https://w.frames.example/frame.html?vr=again#world-url=x']);
  });

  it('a load that does not happen leaves no line saying it is getting ready', async () => {
    reloadForVr({
      document,
      location: {
        href: 'https://site.example/',
        replace: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(document.getElementById(VR_NOTE_ID)).toBeNull();
    // And one the browser simply never makes: the line goes after a while.
    reloadForVr({ document, location: { href: 'https://site.example/', replace: () => undefined } }, 20);
    expect(document.getElementById(VR_NOTE_ID)?.textContent).toBe(VR_WORDS.getting);
    await new Promise((r) => setTimeout(r, 40));
    expect(document.getElementById(VR_NOTE_ID)).toBeNull();
  });
});

describe('back, in WebGL2', () => {
  it('the button is armed, with a line asking for the press the browser could not carry across', () => {
    const button = document.createElement('button');
    button.id = 'webverse-xr-enter';
    document.body.appendChild(button);
    showArmed(document);
    expect(button.hasAttribute('data-webverse-xr-armed')).toBe(true);
    const note = document.getElementById(VR_NOTE_ID)!;
    expect(note.textContent).toBe(VR_WORDS.ready);
    expect(note.getAttribute('role')).toBe('status');
    // The press it asked for puts the line away.
    button.click();
    expect(document.getElementById(VR_NOTE_ID)).toBeNull();
    expect(button.hasAttribute('data-webverse-xr-armed')).toBe(false);
  });

  it('the words are plain', () => {
    expect(VR_WORDS).toEqual({ getting: 'Getting ready for VR…', ready: 'Ready. Press Enter VR again.' });
  });
});

describe('what the boots do with it', () => {
  const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
  const bootstrap = readFileSync(join(root, 'src/engine/bootstrap.ts'), 'utf8');

  it('the app reads the fixed word before its engine starts, and asks for WebGL2 only then', () => {
    expect(main).toMatch(/const vrAgain = new URLSearchParams\(search\)\.get\('vr'\) === 'again';/);
    expect(main).toMatch(/createEngine\(canvas, \{[^}]*webgl2: vrAgain/);
    // The rest of it is loaded only when it is needed: on the press, or on the load it asked for.
    expect(main).toMatch(/: \(\) => void import\('\.\/xr\/vrReload'\)\.then\(\(m\) => m\.reloadForVr\(window\)\)/);
    expect(main).toMatch(/if \(vrAgain\) void import\('\.\/xr\/vrReload'\)/);
    expect(main).not.toMatch(/import \{[^}]*\} from '\.\/xr\/vrReload'/);
  });

  it('a published world\'s own page does the same, by the same word', () => {
    const boot = readFileSync(join(root, 'src/boot/selfBootCore.ts'), 'utf8');
    expect(boot).toMatch(/const vrAgain = new URLSearchParams\(search\)\.get\('vr'\) === 'again';/);
    expect(boot).toMatch(/createEngine\(canvas, \{ webgl2: vrAgain \}\)/);
    expect(boot).toMatch(/reloadForVr: \(\) => void import\('\.\.\/xr\/vrReload'\)/);
    expect(boot).toMatch(/if \(vrAgain\) void import\('\.\.\/xr\/vrReload'\)/);
  });

  it('the engine skips WebGPU only when asked', () => {
    expect(bootstrap).toMatch(/webgl2\?: boolean;/);
    expect(bootstrap).toMatch(/if \(!opts\.webgl2 && nav\.gpu/);
  });
});

describe('under a host, which made the page and would let go of one that loaded itself again', () => {
  it('the first press asks the host and says what is happening; the page does not load itself', () => {
    let asked = 0;
    askHostForVr(document, () => {
      asked += 1;
      return true;
    });
    expect(asked).toBe(1);
    expect(document.getElementById(VR_NOTE_ID)?.textContent).toBe(VR_WORDS.getting);
  });

  it('with nobody to ask, no line is left saying it is getting ready', () => {
    askHostForVr(document, () => false);
    expect(document.getElementById(VR_NOTE_ID)).toBeNull();
  });

  it('an address the page may not rewrite still arms the button', () => {
    document.body.innerHTML = '<button id="webverse-xr-enter"></button>';
    const win = {
      document,
      location: { href: 'https://frames.example/frame.html?bar=1&vr=again#world-url=x' },
      history: {
        state: null,
        replaceState: () => {
          throw new DOMException('no', 'SecurityError');
        },
      },
    } as unknown as Window;
    armed(win);
    expect(document.getElementById('webverse-xr-enter')?.hasAttribute('data-webverse-xr-armed')).toBe(true);
    expect(document.getElementById(VR_NOTE_ID)?.textContent).toBe(VR_WORDS.ready);
  });

  it('the app asks its host when it has one, and loads itself again only on its own', () => {
    const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
    expect(main).toMatch(/reloadForVr: vrPress,/);
    // Under a host: ask it, through the one way the app loads again. Only on its own: load itself again.
    expect(main).toMatch(
      /const vrPress: \(\) => void =\s*startMode\.mode === 'hosted'\s*\? \(\) => void import\('\.\/xr\/vrReload'\)\.then\(\(m\) => m\.askHostForVr\(document, \(\) => loadAgain\(\{ vr: true \}\)\)\)\s*: \(\) => void import\('\.\/xr\/vrReload'\)\.then\(\(m\) => m\.reloadForVr\(window\)\);/,
    );
  });
});
