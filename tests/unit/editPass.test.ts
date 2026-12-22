// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Editing a world in WebVerse when its host gives edit passes (One WebVerse). The world runs in StraightFour's frame,
 * which holds no sign-in. Asked to edit, the page sends the tab to the world's host for an edit pass for that world
 * (`/auth/edit-pass`), comes back with a one-use ticket after the `#`, takes it off the address before anything reads
 * it, and trades it for the pass. The frame then writes with that pass alone, and asks the host's vouching file with
 * it, for that world's description. Nothing of the host's own sign-in reaches the page or the frame.
 */
import { describe, expect, it } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EDIT_FLOW_TTL_MS,
  editFlowText,
  keptEditFlow,
  takeEditReturn,
  tradeEditTicket,
  tradeFor,
  withVouchingPass,
} from '../../src/net/editPass';
import { editPassAddress, startEditFlow } from '../../src/net/editPassStart';
import { EDIT_FLOW_KEY, NOTED_KEYS } from '../../src/outer/outerStore';
import { createHostPassFlow } from '../../src/scene/placements/hostPassFlow';
import { frameMessage, readFrameMessage } from '../../src/frame/frameMessages';
import { bindStraightFour } from '../../src/host/hostPort';
import type { BeginMessage } from '../../src/host/portHost';

const DOC = 'https://worlds.example/w/abc123/index.veml';

const NOW = Date.UTC(2026, 11, 12, 12);
const sha256 = (text: string): string => createHash('sha256').update(text).digest('base64url');

describe('asking the world host for an edit pass', () => {
  it('goes to the host of a world at /w/<id>/, for that world, with the hash of a verifier the tab keeps', async () => {
    const back = `https://app.example/#world-url=${encodeURIComponent(DOC)}`;
    const started = await startEditFlow(DOC, 'https://worlds.example', back, NOW, webcrypto as unknown as Crypto);
    expect(started).not.toBeNull();
    const { address, flow } = started!;
    expect(flow).toEqual({ verifier: expect.stringMatching(/^[\w-]{43}$/), origin: 'https://worlds.example', world: 'abc123', at: NOW });
    expect(address).toBe(`https://worlds.example/auth/edit-pass?world=abc123&challenge=${sha256(flow.verifier)}&return_to=${encodeURIComponent(back)}`);
    // Each ask its own verifier.
    const again = await startEditFlow(DOC, 'https://worlds.example', back, NOW, webcrypto as unknown as Crypto);
    expect(again!.flow.verifier).not.toBe(flow.verifier);
  });

  it('only for a world on the host the page signs in at: a world elsewhere can never send the tab anywhere', async () => {
    const c = webcrypto as unknown as Crypto;
    expect(await startEditFlow('https://evil.example/w/x/index.veml', 'https://worlds.example', 'https://app.example/', NOW, c)).toBeNull();
    expect(await startEditFlow(DOC, null, 'https://app.example/', NOW, c)).toBeNull();
    expect(await startEditFlow('https://cdn.example/loft/index.veml', 'https://cdn.example', 'https://app.example/', NOW, c)).toBeNull();
    expect(editPassAddress('not an address', 'https://app.example/', 'c')).toBeNull();
    // This machine is allowed over plain http for development, and over nothing else that is not https.
    expect(editPassAddress('http://localhost/w/abc123/index.veml', 'https://app.example/', 'c')).not.toBeNull();
    for (const odd of ['ws://localhost/w/abc123/index.veml', 'ftp://127.0.0.1/w/abc123/index.veml', 'http://worlds.example/w/abc123/index.veml'])
      expect([odd, editPassAddress(odd, 'https://app.example/', 'c')]).toEqual([odd, null]);
  });
});

describe('the flow the tab keeps', () => {
  const flow = { verifier: 'v'.repeat(43), origin: 'https://worlds.example', world: 'abc123', at: NOW };

  it('is read back while fresh, and not when old, spoiled or missing', () => {
    expect(keptEditFlow(editFlowText(flow), NOW + 1000)).toEqual(flow);
    expect(keptEditFlow(editFlowText(flow), NOW + EDIT_FLOW_TTL_MS + 1)).toBeNull();
    expect(keptEditFlow(editFlowText({ ...flow, at: NOW + 5 }), NOW)).toBeNull();
    expect(keptEditFlow('{not json', NOW)).toBeNull();
    expect(keptEditFlow(editFlowText({ ...flow, verifier: 'short' }), NOW)).toBeNull();
    expect(keptEditFlow(null, NOW)).toBeNull();
  });

  it('a return is traded only for the flow this tab started: at its host, for its world, the world the host named', () => {
    expect(tradeFor(flow, DOC, 't')).toEqual({ origin: 'https://worlds.example', ticket: 't', verifier: flow.verifier, world: 'abc123' });
    // No flow: a return this tab did not ask for.
    expect(tradeFor(null, DOC, 't')).toBeNull();
    // Another host named on the way back: never traded there.
    expect(tradeFor(flow, 'https://evil.example/w/abc123/index.veml', 't')).toBeNull();
    // Another world on the same host.
    expect(tradeFor(flow, 'https://worlds.example/w/other/index.veml', 't')).toBeNull();
    expect(tradeFor(flow, null, 't')).toBeNull();
  });
});

describe('coming back from the host', () => {
  it('takes the ticket off the address, keeping everything else', () => {
    const hash = `#world-url=${encodeURIComponent(DOC)}&edit-ticket=tick-et_1`;
    expect(takeEditReturn(hash)).toEqual({ ticket: 'tick-et_1', refused: false, rest: `#world-url=${encodeURIComponent(DOC)}` });
  });

  it('notes a refusal, takes it off too, and is nothing for an address with neither', () => {
    expect(takeEditReturn('#edit=refused')).toEqual({ ticket: null, refused: true, rest: '' });
    expect(takeEditReturn(`#world-url=${encodeURIComponent(DOC)}`)).toBeNull();
  });

  it('trades the ticket once at the host, with the verifier, for the pass, and keeps it only for the world asked', async () => {
    const asked: Array<[string, string | undefined, string | undefined]> = [];
    const answering = (world: string) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        asked.push([String(input), init?.method, String(init?.body)]);
        return new Response(JSON.stringify({ pass: 'pay.sig', world, expires: 5 }), { status: 200 });
      }) as typeof fetch;
    const trade = { origin: 'https://worlds.example', ticket: 'tick', verifier: 'ver', world: 'abc123' };
    expect(await tradeEditTicket(trade, answering('abc123'))).toEqual({ pass: 'pay.sig', world: 'abc123', expires: 5 });
    expect(asked).toEqual([['https://worlds.example/auth/edit-pass', 'POST', 'ticket=tick&verifier=ver']]);
    expect(await tradeEditTicket(trade, answering('another'))).toBeNull();
    const refused = (async () => new Response('no such ticket', { status: 404 })) as typeof fetch;
    expect(await tradeEditTicket(trade, refused)).toBeNull();
  });
});

describe('the frame with an edit pass', () => {
  it("asks the host's vouching file with the pass, and nothing else", async () => {
    const seen: Array<[string, string | null]> = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push([String(input), new Headers(init?.headers).get('authorization')]);
      return new Response('{}');
    }) as typeof fetch;
    const passing = withVouchingPass(f, 'https://worlds.example', 'pay.sig');
    await passing('https://worlds.example/.well-known/placement-writes.json');
    await passing('https://worlds.example/w/abc123/placements.json');
    await passing('https://other.example/.well-known/placement-writes.json');
    expect(seen).toEqual([
      ['https://worlds.example/.well-known/placement-writes.json', 'Bearer pay.sig'],
      ['https://worlds.example/w/abc123/placements.json', null],
      ['https://other.example/.well-known/placement-writes.json', null],
    ]);
  });

  it('writes with the pass its host gave, and asking to sign in asks the host instead', () => {
    let asked = 0;
    const held = createHostPassFlow({ pass: 'pay.sig', ask: () => void asked++, here: true });
    expect([held.token(), held.trusted(), held.fromHost]).toEqual(['pay.sig', true, true]);
    const none = createHostPassFlow({ ask: () => void asked++, here: true });
    expect(none.token()).toBeNull();
    none.begin();
    none.beginHere('https://ignored.example/');
    expect(asked).toBe(2);
  });

  it('for a world the page cannot ask an edit pass for, the flow says it cannot sign in here, and is not from the host', () => {
    const elsewhere = createHostPassFlow({ ask: () => undefined, here: false });
    expect([elsewhere.trusted(), elsewhere.fromHost]).toEqual([false, false]);
  });

  it('the page tells its frame, in begin, whether it can ask this world’s host for an edit pass', () => {
    const begins = (start: { world: string; edits?: true }): BeginMessage | undefined => {
      const sent: unknown[] = [];
      let listener: ((e: { source: unknown; data: unknown; ports: readonly unknown[] }) => void) | undefined;
      const port1 = { postMessage: (m: unknown) => void sent.push(m), close: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, start: () => undefined };
      const frameWindow = { postMessage: () => undefined };
      bindStraightFour({
        secret: 's',
        frameWindow: () => frameWindow,
        listen: (h) => {
          listener = h;
          return () => undefined;
        },
        channel: () => ({ port1, port2: {} }),
        start,
        snapshot: () => ({}),
        write: () => undefined,
        onBreach: () => undefined,
      });
      listener!({ source: frameWindow, data: { type: 'ready', secret: 's' }, ports: [] });
      return sent.find((m) => (m as BeginMessage).type === 'begin') as BeginMessage | undefined;
    };
    expect(begins({ world: DOC, edits: true })?.edits).toBe(true);
    expect(begins({ world: DOC })?.edits).toBeUndefined();
  });

  it("the frame's ask is a message the page reads, carrying nothing", () => {
    expect(readFrameMessage(frameMessage({ type: 'edit' }))).toEqual({ type: 'edit' });
    expect(readFrameMessage({ ...frameMessage({ type: 'edit' }), url: 'https://elsewhere.example/' })).toEqual({ type: 'edit' });
  });
});

describe('the page, wired', () => {
  const source = (name: string): string =>
    readFileSync(join(__dirname, '../../src/outer', name), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  it('keeps the flow among its listed tab notes, and nowhere a frame can read', () => {
    expect(NOTED_KEYS as readonly string[]).toContain(EDIT_FLOW_KEY);
  });

  it('acts on a return only through the flow this tab kept, spends it at every start, and says a refusal only for a flow it started', () => {
    const main = source('outerMain.ts');
    expect(main).toMatch(/keptEditFlow\(notes\?\.getItem\(EDIT_FLOW_KEY\) \?\? null, Date\.now\(\)\)/);
    // Spent whether or not the tab came back with an answer: a visitor who came back another way leaves no verifier
    // behind for a window this tab opens later (which copies the tab's storage) to find.
    expect(main).toMatch(/\n\s*notes\?\.removeItem\(EDIT_FLOW_KEY\);/);
    expect(main).not.toMatch(/if \(edit !== null\) notes\?\.removeItem\(EDIT_FLOW_KEY\)/);
    expect(main).toMatch(/if \(edit\?\.refused && flow !== null\) options\.editRefused = true/);
    expect(main).toMatch(/tradeFor\(flow, editWorld, edit\.ticket\)/);
    expect(main).toMatch(/tradeEditTicket\(trade, /);
    expect(main).not.toMatch(/new URL\(editWorld\)\.origin/);
  });

  it("starts an edit only for a world on the host the page signs in at, through the flow, never at a host the world names", () => {
    const page = source('outerPage.ts');
    expect(page).toMatch(/const world = current\.place\.url;/);
    expect(page).toMatch(/startEditFlow\(world, editIssuer, win\.location\.href, Date\.now\(\), /);
    expect(page).toMatch(/const editIssuer = /);
    expect(page).not.toMatch(/editPassAddress\(/);
  });
});
