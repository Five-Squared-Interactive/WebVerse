// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Handing a world to a service's own page, and coming back from it
 * (docs/HANDOFF.md): what the page sends, where it says to return, what it
 * believes of a return, and how the world is kept meanwhile.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PENDING_KEY,
  askAddress,
  buildHandover,
  clearPending,
  handoffTarget,
  keepWorld,
  newState,
  notePending,
  readHandoffTarget,
  readPending,
  readReturn,
  returnAddress,
  takeKeptWorld,
  withoutReturn,
  type Handover,
  type HandoffTarget,
  type KeptStore,
  type TabNotes,
} from '../../src/outer/handoff';
import { submitHandover } from '../../src/outer/handoffForm';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const VEML = bytes('<veml/>');
const MODEL = new Uint8Array(64).fill(7);
const WORLD = { title: 'beach-house', files: [{ path: 'index.veml', bytes: VEML }, { path: 'assets/model.glb', bytes: MODEL }] };
const TARGET: HandoffTarget = { address: 'https://worlds.example/handoff', origin: 'https://worlds.example', host: 'worlds.example' };
const PAGE = 'https://shell.example/app.html';
const STATE = 'st4te_0123456789abcdef';

const built = (over: Partial<Parameters<typeof buildHandover>[0]> = {}): Handover => {
  const h = buildHandover({ target: TARGET, pageHref: `${PAGE}#world-url=x`, world: WORLD, name: 'Beach house', restricted: false, state: STATE, ...over });
  if ('refused' in h) throw new Error(`refused: ${h.refused}`);
  return h;
};

describe('where a deployment hands worlds over', () => {
  it('is the address its configuration names, on https or this machine', () => {
    expect(handoffTarget('https://worlds.example/handoff')).toEqual(TARGET);
    expect(readHandoffTarget({ publish: { handoff: 'https://worlds.example/handoff' } })).toEqual({
      address: 'https://worlds.example/handoff',
      origin: 'https://worlds.example',
      host: 'worlds.example',
    });
    expect(readHandoffTarget({ publish: { handoff: 'http://localhost:8787/handoff' } })?.origin).toBe('http://localhost:8787');
  });

  it('is nowhere when the configuration names none, or names something that is not a plain web address', () => {
    for (const json of [
      null,
      {},
      { publish: {} },
      { publish: { endpoint: 'https://worlds.example' } },
      { publish: { handoff: 7 } },
      { publish: { handoff: 'http://worlds.example/handoff' } },
      { publish: { handoff: 'https://user:pw@worlds.example/handoff' } },
      { publish: { handoff: 'https://worlds.example/handoff#x' } },
      { publish: { handoff: 'javascript:alert(1)' } },
      { publish: { handoff: 'worlds.example/handoff' } },
      { publish: { handoff: `https://worlds.example/${'x'.repeat(2100)}` } },
    ]) {
      expect(readHandoffTarget(json), JSON.stringify(json)?.slice(0, 80)).toBeNull();
    }
  });
});

describe('where the visitor comes back to', () => {
  it("is the page's own address, without the fragment and without a world a link named", () => {
    expect(returnAddress('https://shell.example/app.html#world-url=https%3A%2F%2Fa.example%2Fw')).toBe('https://shell.example/app.html');
    expect(returnAddress('https://shell.example/app.html?world=https%3A%2F%2Fa.example&look=dark#x')).toBe('https://shell.example/app.html?look=dark');
    expect(returnAddress('http://localhost:4173/app.html')).toBe('http://localhost:4173/app.html');
  });

  it('is nowhere for an address that is not a web page', () => {
    for (const href of ['about:blank', 'file:///C:/app.html', 'not an address', 'https://user:pw@shell.example/app.html']) {
      expect(returnAddress(href), href).toBeNull();
    }
  });
});

describe('a state the page knows its own return by', () => {
  it('is 32 characters a form field and a fragment carry unchanged, from the random bytes it was given', () => {
    let asked = 0;
    const state = newState((into) => {
      asked = into.length;
      return into.fill(255);
    });
    expect(asked).toBe(24);
    expect(state).toBe('_'.repeat(32));
    expect(newState((into) => into.fill(0))).toBe('A'.repeat(32));
    expect(newState((into) => into.map((_, i) => i * 11))).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });
});

describe('what is handed over', () => {
  it('is the fields in the order the contract gives, then the files in the order the manifest names them', () => {
    const h = built();
    expect(h.action).toBe('https://worlds.example/handoff');
    expect(h.state).toBe(STATE);
    expect(h.fields.map(([name]) => name)).toEqual(['return_to', 'state', 'name', 'visibility', 'manifest']);
    const field = Object.fromEntries(h.fields);
    expect(field.return_to).toBe(PAGE);
    expect(field.state).toBe(STATE);
    expect(field.name).toBe('Beach house');
    expect(field.visibility).toBe('public');
    expect(JSON.parse(field.manifest!)).toEqual({ files: [{ path: 'index.veml', bytes: VEML.byteLength }, { path: 'assets/model.glb', bytes: 64 }] });
    expect(h.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb']);
    expect(h.files[1]!.bytes).toBe(MODEL);
  });

  it('names the picture taken of the place, when one of its files is that, just before the list of files', () => {
    const shot = { path: 'thumbnail.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 1]) };
    const h = built({ world: { title: WORLD.title, files: [...WORLD.files, shot] }, picture: true });
    expect(h.fields.map(([name]) => name)).toEqual(['return_to', 'state', 'name', 'visibility', 'picture', 'manifest']);
    expect(Object.fromEntries(h.fields).picture).toBe('thumbnail.jpg');
    expect(h.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb', 'thumbnail.jpg']);
    // With a ticket, the ticket and the version still come first.
    expect(built({ world: { title: WORLD.title, files: [...WORLD.files, shot] }, picture: true, ticket: 'tk_1' }).fields.map(([name]) => name).slice(0, 2)).toEqual(['ticket', 'version']);
  });

  it('names no picture for a place only some people may see, or when the file named is not among the files', () => {
    const shot = { path: 'thumbnail.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 1]) };
    expect(built({ world: { title: WORLD.title, files: [...WORLD.files, shot] }, picture: true, restricted: true }).fields.map(([name]) => name)).not.toContain('picture');
    expect(built({ picture: true }).fields.map(([name]) => name)).not.toContain('picture');
    expect(built().fields.map(([name]) => name)).not.toContain('picture');
  });

  it('says restricted when the visitor ticked Only People I Allow', () => {
    expect(Object.fromEntries(built({ restricted: true }).fields).visibility).toBe('restricted');
  });

  it("carries the name as one short line, and the world's own title when the visitor wrote none", () => {
    expect(Object.fromEntries(built({ name: '  Beach\n house\u0007  ' }).fields).name).toBe('Beach house');
    expect(Object.fromEntries(built({ name: 'x'.repeat(500) }).fields).name).toHaveLength(200);
    expect(Object.fromEntries(built({ name: '   ' }).fields).name).toBe('beach-house');
  });

  it("returns to the page's own address, whatever a world's title or a file's path says", () => {
    const h = built({ world: { title: 'https://evil.example/', files: WORLD.files }, name: '' });
    expect(Object.fromEntries(h.fields).return_to).toBe(PAGE);
  });

  it('is refused for anything that is not a world folder, a page with no address to return to, or a state the service would not echo', () => {
    const refusal = (over: Partial<Parameters<typeof buildHandover>[0]>): unknown =>
      buildHandover({ target: TARGET, pageHref: PAGE, world: WORLD, name: 'x', restricted: false, state: STATE, ...over });
    expect(refusal({ world: { title: 't', files: [{ path: 'assets/model.glb', bytes: MODEL }] } })).toEqual({ refused: 'not-a-world' });
    expect(refusal({ world: { title: 't', files: [...WORLD.files, { path: '../outside.glb', bytes: MODEL }] } })).toEqual({ refused: 'not-a-world' });
    expect(refusal({ world: { title: 't', files: [...WORLD.files, { path: 'index.veml', bytes: VEML }] } })).toEqual({ refused: 'not-a-world' });
    expect(refusal({ pageHref: 'about:blank' })).toEqual({ refused: 'no-return' });
    expect(refusal({ state: 'short' })).toEqual({ refused: 'no-state' });
  });
});

/** The least of a document that a form can be made in. */
function fakeDom() {
  const made: Array<Record<string, unknown> & { children: unknown[]; submitted: number }> = [];
  const element = (tag: string) => {
    const el = {
      tag,
      children: [] as unknown[],
      submitted: 0,
      append(...nodes: unknown[]) {
        el.children.push(...nodes);
      },
      submit() {
        el.submitted += 1;
      },
    } as Record<string, unknown> & { children: unknown[]; submitted: number };
    made.push(el);
    return el;
  };
  const body = element('body');
  class FakeFile {
    constructor(
      readonly parts: unknown[],
      readonly name: string,
      readonly options?: { type?: string },
    ) {}
  }
  class FakeTransfer {
    readonly files: FakeFile[] = [];
    readonly items = { add: (file: FakeFile) => void this.files.push(file) };
  }
  return { env: { document: { createElement: element, body }, File: FakeFile, DataTransfer: FakeTransfer } as never, body, made, FakeFile };
}

describe('the form that carries it', () => {
  it("is a plain form post to the service's address, in this tab, with the fields first and the files after", () => {
    const dom = fakeDom();
    const h = built();
    submitHandover(dom.env, h);
    expect(dom.body.children).toHaveLength(1);
    const form = dom.body.children[0] as (typeof dom.made)[number];
    expect(form.tag).toBe('form');
    expect(form.method).toBe('post');
    expect(form.enctype).toBe('multipart/form-data');
    expect(form.action).toBe('https://worlds.example/handoff');
    expect(form.target).toBe('_self');
    expect(form.hidden).toBe(true);
    expect(form.submitted).toBe(1);

    const inputs = form.children as Array<Record<string, unknown>>;
    expect(inputs.map((i) => i.name)).toEqual(['return_to', 'state', 'name', 'visibility', 'manifest', 'file']);
    expect(inputs.slice(0, 5).every((i) => i.type === 'hidden')).toBe(true);
    expect(inputs[1]!.value).toBe(STATE);
    const files = inputs[5]!;
    expect(files.type).toBe('file');
    expect(files.multiple).toBe(true);
    const carried = files.files as Array<InstanceType<typeof dom.FakeFile>>;
    expect(carried).toHaveLength(2);
    expect(carried[0]!.parts[0]).toBe(VEML);
    expect(carried[1]!.parts[0]).toBe(MODEL);
    // A path never rides in a file's name: the manifest has them.
    expect(carried.map((f) => f.name)).toEqual(['file', 'file']);
    expect(carried[0]!.options?.type).toBe('application/octet-stream');
  });
});

describe('what the page believes of a return', () => {
  const opens = (address: string): boolean => address.startsWith('https://');
  const hash = (params: Record<string, string>): string => `#${new URLSearchParams(params).toString()}`;
  const WORLD_URL = 'https://worlds.example/w/w_1/index.veml';

  it('a posted world: its address, its page when there is one, and who may come in', () => {
    expect(readReturn(hash({ handoff: 'posted', state: STATE, world: WORLD_URL, visibility: 'public' }), STATE, opens)).toEqual({
      kind: 'posted',
      world: WORLD_URL,
      visibility: 'public',
    });
    expect(
      readReturn(hash({ handoff: 'posted', state: STATE, world: WORLD_URL, page: 'https://worlds.example/w/w_1', visibility: 'restricted' }), STATE, opens),
    ).toEqual({ kind: 'posted', world: WORLD_URL, page: 'https://worlds.example/w/w_1', visibility: 'restricted' });
  });

  it('went back, or was refused: nothing more than that', () => {
    expect(readReturn(hash({ handoff: 'back', state: STATE }), STATE, opens)).toEqual({ kind: 'back' });
    expect(readReturn(hash({ handoff: 'refused', state: STATE, world: WORLD_URL }), STATE, opens)).toEqual({ kind: 'refused' });
  });

  it('nothing, unless this tab handed a world over and the state is the one it sent', () => {
    const posted = hash({ handoff: 'posted', state: STATE, world: WORLD_URL, visibility: 'public' });
    expect(readReturn(posted, null, opens)).toBeNull();
    expect(readReturn(posted, 'another_state_0123456789', opens)).toBeNull();
    expect(readReturn(hash({ handoff: 'posted', world: WORLD_URL, visibility: 'public' }), STATE, opens)).toBeNull();
    expect(readReturn('', STATE, opens)).toBeNull();
    expect(readReturn('#world-url=https%3A%2F%2Fa.example', STATE, opens)).toBeNull();
    expect(readReturn(hash({ handoff: 'published', state: STATE }), STATE, opens)).toBeNull();
  });

  it('no world address the page would not open if it were typed, and no outcome it does not know', () => {
    for (const world of ['javascript:alert(1)', 'http://worlds.example/w/w_1/index.veml', 'data:text/xml,<veml/>', '']) {
      expect(readReturn(hash({ handoff: 'posted', state: STATE, world, visibility: 'public' }), STATE, opens), world).toBeNull();
    }
    expect(readReturn(hash({ handoff: 'posted', state: STATE, world: WORLD_URL, visibility: 'everyone' }), STATE, opens)).toBeNull();
    expect(readReturn(hash({ handoff: 'posted', state: STATE, world: WORLD_URL }), STATE, opens)).toBeNull();
  });

  it("drops a page address that is not a plain web address, and carries nothing else a return might hold", () => {
    const got = readReturn(
      hash({ handoff: 'posted', state: STATE, world: WORLD_URL, visibility: 'public', page: 'javascript:alert(1)', token: 'secret', name: 'Dana' }),
      STATE,
      opens,
    );
    expect(got).toEqual({ kind: 'posted', world: WORLD_URL, visibility: 'public' });
    const named = readReturn(hash({ handoff: 'posted', state: STATE, world: WORLD_URL, visibility: 'public', page: 'https://u:p@worlds.example/w/w_1' }), STATE, opens);
    expect(named).toEqual({ kind: 'posted', world: WORLD_URL, visibility: 'public' });
  });

  it("takes the return out of the page's address and leaves what else was there", () => {
    expect(withoutReturn(hash({ handoff: 'back', state: STATE }))).toBe('');
    expect(withoutReturn(`#world-url=x&${hash({ handoff: 'posted', state: STATE, world: WORLD_URL, page: WORLD_URL, visibility: 'public' }).slice(1)}`)).toBe('#world-url=x');
    expect(withoutReturn('#world-url=x&state=mine')).toBe('#world-url=x&state=mine');
    expect(withoutReturn('')).toBe('');
  });
});

function fakeNotes(): TabNotes & { held: Map<string, string> } {
  const held = new Map<string, string>();
  return { held, getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v), removeItem: (k) => void held.delete(k) };
}

describe('the note the tab keeps while the visitor is away', () => {
  it('is the state and the name, and nothing of the world or of anyone', () => {
    const notes = fakeNotes();
    notePending(notes, { state: STATE, name: 'Beach house' });
    expect(JSON.parse(notes.held.get(PENDING_KEY)!)).toEqual({ state: STATE, name: 'Beach house' });
    expect(readPending(notes)).toEqual({ state: STATE, name: 'Beach house' });
    clearPending(notes);
    expect(readPending(notes)).toBeNull();
  });

  it('is read as a stranger wrote it', () => {
    const notes = fakeNotes();
    for (const raw of ['', 'not json', '[]', '{"state":7,"name":"x"}', '{"state":"short","name":"x"}', `{"state":"${STATE}"}`, `{"state":"${STATE}","name":"${'x'.repeat(201)}"}`]) {
      notes.held.set(PENDING_KEY, raw);
      expect(readPending(notes), raw.slice(0, 40)).toBeNull();
    }
    notes.held.set(PENDING_KEY, JSON.stringify({ state: STATE, name: 'n', token: 'secret' }));
    expect(readPending(notes)).toEqual({ state: STATE, name: 'n' });
  });

  it('a browser that keeps no notes is one with no hand-over, not an error', () => {
    const refusing: TabNotes = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(() => notePending(refusing, { state: STATE, name: 'n' })).not.toThrow();
    expect(readPending(refusing)).toBeNull();
    expect(() => clearPending(refusing)).not.toThrow();
  });
});

function fakeStore(): KeptStore & { held: Map<string, Uint8Array> } {
  const held = new Map<string, Uint8Array>();
  return {
    held,
    put: async (url, b) => void held.set(url, b),
    get: async (url) => held.get(url) ?? null,
    delete: async (url) => void held.delete(url),
  };
}

describe('the world, kept while the visitor is away', () => {
  const SCOPE = 'https://shell.example/';

  it("is every file under the page's own import folder, and comes back as it went, once", async () => {
    const store = fakeStore();
    expect(await keepWorld(store, SCOPE, WORLD)).toBe(true);
    expect([...store.held.keys()].every((url) => url.startsWith('https://shell.example/__import/handoff/'))).toBe(true);
    const back = await takeKeptWorld(store, SCOPE);
    expect(back?.title).toBe('beach-house');
    expect(back?.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb']);
    expect(back?.files[1]!.bytes).toEqual(MODEL);
    expect(store.held.size).toBe(0);
    expect(await takeKeptWorld(store, SCOPE)).toBeNull();
  });

  it('replaces a world kept before, so one never comes back with another\'s files', async () => {
    const store = fakeStore();
    await keepWorld(store, SCOPE, { title: 'first', files: [...WORLD.files, { path: 'extra.glb', bytes: MODEL }] });
    await keepWorld(store, SCOPE, WORLD);
    const back = await takeKeptWorld(store, SCOPE);
    expect(back?.title).toBe('beach-house');
    expect(back?.files).toHaveLength(2);
    expect(store.held.size).toBe(0);
  });

  it('says so when the browser would not keep it, and leaves nothing half kept', async () => {
    const store = fakeStore();
    let puts = 0;
    const full: KeptStore = {
      ...store,
      put: async (url, b, type) => {
        puts += 1;
        if (puts === 2) throw new Error('quota');
        await store.put(url, b, type);
      },
    };
    expect(await keepWorld(full, SCOPE, WORLD)).toBe(false);
    expect(store.held.size).toBe(0);
    expect(await takeKeptWorld(store, SCOPE)).toBeNull();
  });

  it('gives nothing back when what is kept is no longer a whole world', async () => {
    const store = fakeStore();
    await keepWorld(store, SCOPE, WORLD);
    const model = [...store.held.keys()].find((url) => url.endsWith('/files/1'))!;
    store.held.delete(model);
    expect(await takeKeptWorld(store, SCOPE)).toBeNull();
    expect(store.held.size).toBe(0);
  });
});

describe('a return is believed only of the service the tab left for', () => {
  const opens = (address: string): boolean => address.startsWith('https://');
  const hash = (params: Record<string, string>): string => `#${new URLSearchParams(params).toString()}`;
  const SERVICE = 'https://worlds.example';
  const posted = (more: Record<string, string>): string => hash({ handoff: 'posted', state: STATE, visibility: 'public', world: 'https://worlds.example/w/w_1/index.veml', ...more });

  it('the tab notes where it is going, beside the state', () => {
    const map = new Map<string, string>();
    const notes: TabNotes = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
    notePending(notes, { state: STATE, name: 'Beach house', service: SERVICE });
    expect(readPending(notes)).toEqual({ state: STATE, name: 'Beach house', service: SERVICE });
    // A note that says something other than an origin for it is no note.
    for (const service of ['https://worlds.example/handoff', 'worlds.example', 'javascript:alert(1)', 7]) {
      map.set(PENDING_KEY, JSON.stringify({ state: STATE, name: 'n', service }));
      expect(readPending(notes), String(service)).toBeNull();
    }
  });

  it('a world posted on that service, with its page there, is taken', () => {
    expect(readReturn(posted({ page: 'https://worlds.example/w/w_1' }), STATE, opens, SERVICE)).toEqual({
      kind: 'posted',
      world: 'https://worlds.example/w/w_1/index.veml',
      page: 'https://worlds.example/w/w_1',
      visibility: 'public',
    });
  });

  it('a world said to be anywhere else is not believed at all', () => {
    for (const world of ['https://evil.example/w/1/index.veml', 'https://sub.worlds.example/w/1/index.veml', 'https://worlds.example:8443/w/1/index.veml']) {
      expect(readReturn(posted({ world }), STATE, opens, SERVICE), world).toBeNull();
    }
  });

  it('nor is a return whose page is anywhere else, though its world is on the service', () => {
    for (const page of ['https://evil.example/sign-in', 'https://worlds.example.evil.example/w/1', 'https://worlds.example:444/w/1']) {
      expect(readReturn(posted({ page }), STATE, opens, SERVICE), page).toBeNull();
    }
  });

  it('going back, or being refused, names no address and is believed on the state alone', () => {
    expect(readReturn(hash({ handoff: 'back', state: STATE }), STATE, opens, SERVICE)).toEqual({ kind: 'back' });
    expect(readReturn(hash({ handoff: 'refused', state: STATE }), STATE, opens, SERVICE)).toEqual({ kind: 'refused' });
  });
});

describe('the visitor signs in before any file is sent', () => {
  const opens = (): boolean => true;
  const hash = (said: Record<string, string>): string => `#${new URLSearchParams(said).toString()}`;
  const TICKET = 'tk_0123456789.ABC-xyz';

  describe('asking: where the tab goes first, with no file', () => {
    it("is the service's address with where to come back to and the tab's state, and nothing else", () => {
      const address = askAddress(TARGET, `${PAGE}?world=x#world-url=y`, STATE)!;
      const url = new URL(address);
      expect(url.origin + url.pathname).toBe('https://worlds.example/handoff');
      expect([...url.searchParams.keys()]).toEqual(['return_to', 'state']);
      expect(url.searchParams.get('return_to')).toBe(PAGE);
      expect(url.searchParams.get('state')).toBe(STATE);
      expect(url.hash).toBe('');
    });

    it('keeps whatever the service has in its own address', () => {
      const url = new URL(askAddress({ ...TARGET, address: 'https://worlds.example/handoff?tenant=a' }, PAGE, STATE)!);
      expect([...url.searchParams.keys()]).toEqual(['tenant', 'return_to', 'state']);
    });

    it('is nowhere for a page with no address to come back to, or a state the service would not echo', () => {
      expect(askAddress(TARGET, 'about:blank', STATE)).toBeNull();
      expect(askAddress(TARGET, PAGE, 'short')).toBeNull();
    });

    it('comes back to the very address the form will name', () => {
      const asked = new URL(askAddress(TARGET, `${PAGE}#x`, STATE)!).searchParams;
      const sent = Object.fromEntries(built({ ticket: TICKET }).fields);
      expect(sent.return_to).toBe(asked.get('return_to'));
      expect(sent.state).toBe(asked.get('state'));
    });
  });

  describe('coming back ready', () => {
    it('is believed with the tab\'s own state, and carries the ticket and nothing else', () => {
      expect(readReturn(hash({ handoff: 'ready', state: STATE, ticket: TICKET, world: 'https://evil.example/w.veml', extra: 'x' }), STATE, opens, TARGET.origin)).toEqual({ kind: 'ready', ticket: TICKET });
    });

    it('is not believed with another tab\'s state, or when this tab noted none', () => {
      expect(readReturn(hash({ handoff: 'ready', state: 'another_state_0123456789', ticket: TICKET }), STATE, opens)).toBeNull();
      expect(readReturn(hash({ handoff: 'ready', state: STATE, ticket: TICKET }), null, opens)).toBeNull();
      expect(readReturn(hash({ handoff: 'ready', ticket: TICKET }), STATE, opens)).toBeNull();
    });

    it('the ticket is up to 200 characters of letters, digits, underscore, hyphen and dot, exactly', () => {
      const ready = (ticket: string): unknown => readReturn(hash({ handoff: 'ready', state: STATE, ticket }), STATE, opens);
      expect(ready('a')).toEqual({ kind: 'ready', ticket: 'a' });
      expect(ready('A'.repeat(200))).toEqual({ kind: 'ready', ticket: 'A'.repeat(200) });
      for (const bad of ['', 'A'.repeat(201), 'a b', 'a/b', 'a+b', 'a=b', 'a%2E', 'tïcket', 'a\nb', '<x>', 'a&b']) expect(ready(bad), bad).toBeNull();
      expect(readReturn(hash({ handoff: 'ready', state: STATE }), STATE, opens)).toBeNull();
    });

    it('is taken out of the address whole, ticket and all', () => {
      expect(withoutReturn(hash({ handoff: 'ready', state: STATE, ticket: TICKET }))).toBe('');
      expect(withoutReturn(`#world-url=x&handoff=ready&state=${STATE}&ticket=${TICKET}`)).toBe('#world-url=x');
    });
  });

  describe('sending, once ready', () => {
    it('the ticket and the version go first, then the fields of any hand-over in their order', () => {
      const h = built({ ticket: TICKET, restricted: true });
      expect(h.fields.map(([name]) => name)).toEqual(['ticket', 'version', 'return_to', 'state', 'name', 'visibility', 'manifest']);
      expect(h.fields.slice(0, 2)).toEqual([['ticket', TICKET], ['version', '2']]);
      expect(Object.fromEntries(h.fields).visibility).toBe('restricted');
      expect(h.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb']);
    });

    it('is refused with a ticket that is not one', () => {
      for (const ticket of ['', 'a b', 'A'.repeat(201)]) {
        expect(buildHandover({ target: TARGET, pageHref: PAGE, world: WORLD, name: 'n', restricted: false, state: STATE, ticket }), ticket).toEqual({ refused: 'no-ticket' });
      }
    });
  });

  describe('the note says which step the tab is waiting on, and never holds the ticket', () => {
    it('carries the step and whether the place is for a few people, beside the state, the name and the service', () => {
      const notes = fakeNotes();
      notePending(notes, { state: STATE, name: 'Beach house', service: TARGET.origin, step: 'asking', restricted: true });
      expect(JSON.parse(notes.held.get(PENDING_KEY)!)).toEqual({ state: STATE, name: 'Beach house', service: TARGET.origin, step: 'asking', restricted: true });
      expect(readPending(notes)).toEqual({ state: STATE, name: 'Beach house', service: TARGET.origin, step: 'asking', restricted: true });
      notePending(notes, { state: STATE, name: 'Beach house', service: TARGET.origin, step: 'sent' });
      expect(readPending(notes)).toEqual({ state: STATE, name: 'Beach house', service: TARGET.origin, step: 'sent' });
    });

    it('a step it does not know is no step, and a ticket written beside it is not read', () => {
      const notes = fakeNotes();
      notes.held.set(PENDING_KEY, JSON.stringify({ state: STATE, name: 'n', step: 'ready', ticket: TICKET, restricted: 'yes' }));
      expect(readPending(notes)).toEqual({ state: STATE, name: 'n' });
    });

    it('has no way to be given a ticket', () => {
      const notes = fakeNotes();
      notePending(notes, { state: STATE, name: 'n', step: 'asking', ticket: TICKET } as unknown as Parameters<typeof notePending>[1]);
      expect(notes.held.get(PENDING_KEY)).not.toContain(TICKET);
    });
  });
});

describe('the module itself', () => {
  it('is not wired into the page yet, names no storage of its own, and holds nothing the page policy forbids', () => {
    const outer = join(__dirname, '../../src/outer');
    const source = readFileSync(join(outer, 'handoff.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(source).not.toMatch(/sessionStorage|localStorage|\.cookie|caches\b|indexedDB/);
    expect(source).not.toMatch(/\bFunction\s*\(|\beval\s*\(|WebAssembly/);
    expect(source).not.toMatch(/postMessage|fetch\s*\(/);
    expect(source).not.toMatch(/https?:\/\//);
  });
});
