// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world's file, handed up to the page around its frame, through the page
 * as a browser drives it: a frame, its start, and the one port the page
 * gave it.
 *
 *  - the frame stays as locked as it was: the page asks, the frame cannot;
 *  - a file is heard only on the port of the frame on show; one posted at
 *    the page's window, by that frame or any other window, is not heard;
 *  - the port of a world no longer open is not heard;
 *  - the card names the site the page opened, and a click a script makes up
 *    saves nothing;
 *  - closing the world, opening another, or ending the page takes the card
 *    down;
 *  - the card's code is fetched with the first file, not with the page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountOuterPage, type OuterPage } from '../../src/outer/outerPage';
import { FRAMES_DOMAIN_META, WORLD_FRAME_SANDBOX } from '../../src/outer/outerCore';
import { SAVE_STRINGS } from '../../src/outer/fileHandUpStrings';
import { frameMessage } from '../../src/frame/frameMessages';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { secretOf } from '../../src/host/portHost';

const WORLD = 'https://worlds.example/a/world.veml';
const OTHER = 'https://other.example/b/world.veml';

let page: OuterPage | undefined;

function mount(): OuterPage {
  document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example">`;
  document.body.innerHTML = '';
  window.history.replaceState(null, '', window.location.pathname + formatWorldUrlHash(WORLD));
  page = mountOuterPage(window, document, { activation: () => true, now: () => 0, spare: false, migrate: false });
  return page;
}

const theFrame = (): HTMLIFrameElement => {
  const all = [...document.querySelectorAll('iframe')];
  if (all.length !== 1) throw new Error(`expected one frame, found ${all.length}`);
  return all[0]!;
};

/** Post `data` at the page's window, as the browser delivers a message from `source`. */
const post = (data: unknown, source: Window | null): void => void window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source }));

/** Start the frame as StraightFour does: `ready` with the secret; the port the page hands back, begun. */
async function start(frame: HTMLIFrameElement): Promise<{ port: MessagePort; heard: unknown[] }> {
  const sent: unknown[][] = [];
  const win = frame.contentWindow!;
  win.postMessage = ((_message: unknown, _target: string, transfer?: unknown[]) => void sent.push(transfer ?? [])) as typeof win.postMessage;
  post({ type: 'ready', secret: secretOf(new URL(frame.src).hash) }, win);
  const port = sent[0]![0] as MessagePort;
  const heard: unknown[] = [];
  port.onmessage = (m) => void heard.push(m.data);
  await vi.waitFor(() => expect(heard.some((d) => (d as { type?: unknown }).type === 'begin')).toBe(true));
  heard.length = 0;
  return { port, heard };
}

const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const file = (id = 1): Record<string, unknown> => ({ type: 'file', id, name: 'telemetry.csv', mime: 'text/csv', bytes: bytesOf('a,b\n') });
const card = (): HTMLElement | null => document.getElementById('outer-file-card');
/** Long enough for a port's message to arrive and the card's code to load. */
const wait = (ms = 60): Promise<void> => new Promise((r) => setTimeout(r, ms));
const cardUp = (): Promise<void> => vi.waitFor(() => expect(card()).not.toBeNull());

afterEach(() => {
  page?.dispose();
  page = undefined;
  vi.restoreAllMocks();
});

describe('a world hands a file up to the page around its frame', () => {
  it('leaves the frame as locked as it was: scripts and the pointer, and no downloads', () => {
    mount();
    expect(WORLD_FRAME_SANDBOX).toBe('allow-scripts allow-pointer-lock');
    expect(theFrame().getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock');
  });

  it('shows its own card for a file on the port of the frame on show, naming the site it opened, and tells the frame the card is up', async () => {
    mount();
    const { port, heard } = await start(theFrame());
    const sent = file();
    port.postMessage(sent, [sent.bytes as ArrayBuffer]);
    await cardUp();
    expect(card()!.closest('#outer')).not.toBeNull();
    expect(document.getElementById('outer-file-lead')!.textContent).toBe(SAVE_STRINGS.lead('worlds.example'));
    expect(document.getElementById('outer-file-name')!.textContent).toBe('telemetry.csv');
    await vi.waitFor(() => expect(heard).toEqual([{ type: 'file', id: 1, card: true }]));
  });

  it('starts no download for a click a script makes up, and tells the frame no on Cancel', async () => {
    mount();
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { port, heard } = await start(theFrame());
    port.postMessage(file());
    await cardUp();
    await wait(600);
    document.getElementById('outer-file-save')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(clicks).not.toHaveBeenCalled();
    expect(card()).not.toBeNull();
    document.getElementById('outer-file-cancel')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(card()).toBeNull();
    await vi.waitFor(() => expect(heard[heard.length - 1]).toEqual({ type: 'file', id: 1, saved: false }));
    expect(clicks).not.toHaveBeenCalled();
  });

  it('does not hear a file posted at its window: by the world’s frame, tagged as a frame’s message or not, or by any other window', async () => {
    mount();
    const frame = theFrame();
    await start(frame);
    post(file(), frame.contentWindow);
    post(frameMessage({ ...file(), type: 'file' } as never), frame.contentWindow);
    post(file(), window);
    post(file(), null);
    const stranger = document.createElement('iframe');
    document.body.appendChild(stranger);
    post(file(), stranger.contentWindow);
    await wait();
    expect(card()).toBeNull();
    stranger.remove();
  });

  it('does not hear a second port: the frame is let go instead', async () => {
    mount();
    const frame = theFrame();
    await start(frame);
    const mine = new MessageChannel();
    frame.contentWindow!.postMessage = (() => undefined) as typeof window.postMessage;
    post({ type: 'ready', secret: secretOf(new URL(frame.src).hash) }, frame.contentWindow);
    mine.port2.postMessage(file());
    await wait();
    expect(card()).toBeNull();
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('takes the card down when another world is opened, and does not hear the old world’s port after', async () => {
    const outer = mount();
    const { port } = await start(theFrame());
    port.postMessage(file());
    await cardUp();
    outer.open(OTHER);
    await vi.waitFor(() => expect(card()).toBeNull());
    expect(new URL(theFrame().src).hash).toContain(encodeURIComponent(OTHER));
    port.postMessage(file(2));
    await wait();
    expect(card()).toBeNull();
  });

  it('names the new world’s site for the new world’s file', async () => {
    const outer = mount();
    await start(theFrame());
    outer.open(OTHER);
    const { port } = await start(theFrame());
    port.postMessage(file());
    await cardUp();
    expect(document.getElementById('outer-file-lead')!.textContent).toBe(SAVE_STRINGS.lead('other.example'));
  });

  it('takes the card down when the frame says it is loading a world, or is in another', async () => {
    mount();
    const frame = theFrame();
    const { port } = await start(frame);
    post(frameMessage({ type: 'status', state: 'entered', url: WORLD }), frame.contentWindow);
    port.postMessage(file(1));
    await cardUp();
    post(frameMessage({ type: 'status', state: 'loading', url: WORLD }), frame.contentWindow);
    await vi.waitFor(() => expect(card()).toBeNull());
    post(frameMessage({ type: 'status', state: 'entered', url: WORLD }), frame.contentWindow);
    port.postMessage(file(2));
    await cardUp();
    post(frameMessage({ type: 'status', state: 'entered', url: 'https://worlds.example/a/next.veml' }), frame.contentWindow);
    await vi.waitFor(() => expect(card()).toBeNull());
  });

  it('takes the card down when the page ends', async () => {
    mount();
    const { port } = await start(theFrame());
    port.postMessage(file());
    await cardUp();
    page!.dispose();
    page = undefined;
    await vi.waitFor(() => expect(card()).toBeNull());
  });

  it('refuses a second file while the card is up', async () => {
    mount();
    const { port, heard } = await start(theFrame());
    port.postMessage(file(1));
    await cardUp();
    port.postMessage(file(2));
    await vi.waitFor(() => expect(heard).toContainEqual({ type: 'file', id: 2, saved: false }));
    expect(document.querySelectorAll('#outer-file-card')).toHaveLength(1);
  });
});

describe('the card is not part of the page’s first paint', () => {
  const source = (name: string): string => fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/outer', name), 'utf8');

  it('the page reaches the card’s code only by a later import, and the file rules and the card’s words only through it', () => {
    for (const name of ['outerPage.ts', 'outerCore.ts', 'outerMain.ts', 'outerStrings.ts']) {
      const text = source(name);
      expect(text, name).not.toMatch(/from\s+['"][^'"]*(fileHandUp|fileHandUpStrings|files\/)[^'"]*['"]/);
      expect(text, name).not.toMatch(/import\s+['"][^'"]*fileHandUp/);
    }
    expect(source('outerPage.ts')).toContain("import('./fileHandUp')");
  });
});
