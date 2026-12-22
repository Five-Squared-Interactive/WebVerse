// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A file handed up while the card's code is still on its way. The page
 * fetches that code with the first file; a world closed, and another opened,
 * before it arrives gets no card, and neither does the world that replaced
 * it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountOuterPage, type OuterPage } from '../../src/outer/outerPage';
import { FRAMES_DOMAIN_META } from '../../src/outer/outerCore';
import { formatWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { secretOf } from '../../src/host/portHost';

const WORLD = 'https://worlds.example/a/world.veml';
const OTHER = 'https://other.example/b/world.veml';

/** The card's code, held back until a test lets it arrive. */
const held = vi.hoisted(() => {
  let arrive: () => void = () => undefined;
  const state = { asked: 0, arrived: false, gate: new Promise<void>((r) => (arrive = r)), arrive: () => arrive() };
  return state;
});
vi.mock('../../src/outer/fileHandUp', async (original) => {
  held.asked += 1;
  await held.gate;
  const code = await original();
  held.arrived = true;
  return code;
});

let page: OuterPage | undefined;
afterEach(() => {
  page?.dispose();
  page = undefined;
});

const post = (data: unknown, source: Window | null): void => void window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source }));

describe('a file handed up as its world is closed', () => {
  it('shows no card once the code arrives: the frame that sent it is no longer the one on show', async () => {
    document.head.innerHTML = `<meta name="${FRAMES_DOMAIN_META}" content="frames.example">`;
    document.body.innerHTML = '';
    window.history.replaceState(null, '', window.location.pathname + formatWorldUrlHash(WORLD));
    page = mountOuterPage(window, document, { activation: () => true, now: () => 0, spare: false, migrate: false });
    const frame = document.querySelector('iframe')!;
    const sent: unknown[][] = [];
    frame.contentWindow!.postMessage = ((_m: unknown, _t: string, transfer?: unknown[]) => void sent.push(transfer ?? [])) as typeof window.postMessage;
    post({ type: 'ready', secret: secretOf(new URL(frame.src).hash) }, frame.contentWindow);
    const port = sent[0]![0] as MessagePort;
    const heard: unknown[] = [];
    port.onmessage = (m) => void heard.push(m.data);
    await vi.waitFor(() => expect(heard.some((d) => (d as { type?: unknown }).type === 'begin')).toBe(true));

    port.postMessage({ type: 'file', id: 1, name: 'telemetry.csv', mime: 'text/csv', bytes: new ArrayBuffer(4) });
    // The page has heard the file and asked for the card's code, which has not arrived.
    await vi.waitFor(() => expect(held.asked).toBe(1));
    page.open(OTHER);
    expect(new URL(document.querySelector('iframe')!.src).hash).toContain(encodeURIComponent(OTHER));
    held.arrive();
    await vi.waitFor(() => expect(held.arrived).toBe(true));
    // Long enough for the page to hand the code the file it heard.
    await new Promise((r) => setTimeout(r, 100));
    expect(document.getElementById('outer-file-card')).toBeNull();
  });
});
