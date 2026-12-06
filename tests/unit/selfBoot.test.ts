// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit: the self-boot bootstrap CORE helpers
// (src/boot/selfBootCore.ts). These are the pure, DOM-only pieces the Vite
// entry (selfBoot.ts) wires up; runSelfBoot itself (which calls createEngine)
// is exercised by the e2e against the built dist. jsdom provides DOMParser,
// customElements, and document.documentElement.outerHTML.
import { afterEach, describe, expect, it } from 'vitest';
import {
  ensureScaffold,
  resolveWorldSource,
  serializeDocument,
  visitorAvatarFromPage,
  visitorNameFromPage,
  roomTicketFromPage,
  visitorSessionFromPage,
} from '../../src/boot/selfBootCore';
import { namedBySignIn } from '../../src/boot/namedBySignIn';
import { roomTicket } from '../../src/boot/roomTicket';
import { parseVemlHtml } from '../../src/veml/htmlDialect';
import { parseInlineWorldDocument, lastParseResult } from '../../src/veml/loadWorld';

const BASE = 'https://worlds.example.com/demo/self-boot.html';

function docFrom(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

const INLINE_WORLD = `<!doctype html><html><head><title>W</title></head><body>
  <veml-world title="W">
    <veml-background color="#20242eff"></veml-background>
    <veml-spawn position="0 0 0" rotation="0 0 0 1"></veml-spawn>
    <veml-cubemesh tag="floor" position="0 -0.5 0" size="40 1 40" color="#333a44ff"></veml-cubemesh>
    <veml-cubemesh tag="marker" position="0 1 -4" scale="1 1 1" color="#c05a3cff"></veml-cubemesh>
  </veml-world>
</body></html>`;

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('visitorSessionFromPage and namedBySignIn: a sign-in made in the world names the visitor', () => {
  it('the page may name where its host takes a sign-in: a path on this origin, on the pointer form only', () => {
    expect(visitorSessionFromPage(docFrom('<body><veml-world src="w.veml" visitor-session="/auth/session"></veml-world></body>'))).toBe('/auth/session');
    expect(visitorSessionFromPage(docFrom('<body><veml-world src="w.veml"></veml-world></body>'))).toBeUndefined();
    // Never another origin: the visitor's sign-in goes only to the host that served the page.
    for (const elsewhere of ['https://evil.example/take', '//evil.example/take', 'auth/session', 'javascript:alert(1)']) {
      expect(visitorSessionFromPage(docFrom(`<body><veml-world src="w.veml" visitor-session="${elsewhere}"></veml-world></body>`)), elsewhere).toBeUndefined();
    }
    expect(visitorSessionFromPage(docFrom('<body><veml-world visitor-session="/auth/session"><veml-cubemesh tag="f"></veml-cubemesh></veml-world></body>'))).toBeUndefined();
  });

  it('hands the sign-in to the host and takes back the name and avatar it answers, bounded as the page attributes are', async () => {
    const asked: Array<{ url: string; method?: string; authorization?: string }> = [];
    const answer = (body: unknown, status = 200) => async (url: string, init?: RequestInit) => {
      asked.push({ url, ...(init?.method ? { method: init.method } : {}), ...(init?.headers ? { authorization: (init.headers as Record<string, string>)['authorization'] } : {}) });
      return new Response(JSON.stringify(body), { status });
    };
    expect(await namedBySignIn('/auth/session', 'up-token', answer({ name: '  Dylan ', avatar: 'https://avatars.example/d.glb' }))).toEqual({ name: 'Dylan', avatar: 'https://avatars.example/d.glb' });
    expect(asked[0]).toEqual({ url: '/auth/session', method: 'POST', authorization: 'Bearer up-token' });
    expect(await namedBySignIn('/auth/session', 't', answer({ name: 'N'.repeat(120), avatar: 'http://insecure.example/x.glb' }))).toEqual({ name: 'N'.repeat(40) });
    expect(await namedBySignIn('/auth/session', 't', answer({}, 401))).toBeNull();
    expect(await namedBySignIn('/auth/session', 't', async () => { throw new Error('offline'); })).toBeNull();
  });
});

describe('roomTicketFromPage and roomTicket: a private room admits on a ticket from the page\'s host', () => {
  it('the page may name where its host gives a room ticket: a path on this origin, on the pointer form only', () => {
    expect(roomTicketFromPage(docFrom('<body><veml-world src="w.veml" room-ticket="/w/x/room-ticket"></veml-world></body>'))).toBe('/w/x/room-ticket');
    expect(roomTicketFromPage(docFrom('<body><veml-world src="w.veml"></veml-world></body>'))).toBeUndefined();
    for (const elsewhere of ['https://evil.example/t', '//evil.example/t', 'w/x/room-ticket']) {
      expect(roomTicketFromPage(docFrom(`<body><veml-world src="w.veml" room-ticket="${elsewhere}"></veml-world></body>`)), elsewhere).toBeUndefined();
    }
  });

  it('asks for a fresh ticket each time, with the page\'s own cookies, and takes no ticket as no admission', async () => {
    const asked: Array<{ url: string; credentials?: RequestCredentials; cache?: RequestCache }> = [];
    const answer = (body: unknown, status = 200) => async (url: string, init?: RequestInit) => {
      asked.push({ url, ...(init?.credentials ? { credentials: init.credentials } : {}), ...(init?.cache ? { cache: init.cache } : {}) });
      return new Response(JSON.stringify(body), { status });
    };
    expect(await roomTicket('/w/x/room-ticket', answer({ ticket: 'abc.def', session: 'private.x' }))).toBe('abc.def');
    expect(asked[0]).toEqual({ url: '/w/x/room-ticket', credentials: 'same-origin', cache: 'no-store' });
    expect(await roomTicket('/w/x/room-ticket', answer({}, 401))).toBeNull();
    expect(await roomTicket('/w/x/room-ticket', answer({}, 403))).toBeNull();
    expect(await roomTicket('/w/x/room-ticket', answer({ ticket: 42 }))).toBeNull();
    // Offline is not a refusal: it throws, and the session retries on its ladder.
    await expect(roomTicket('/w/x/room-ticket', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  });
});

describe('visitorNameFromPage: the page may say who the visitor is', () => {
  it('a <veml-world visitor-name="..."> gives the name, trimmed', () => {
    expect(visitorNameFromPage(docFrom('<body><veml-world src="w.veml" visitor-name="  Dylan Baker "></veml-world></body>'))).toBe(
      'Dylan Baker',
    );
  });

  it('absent or blank, there is no name and the visitor keeps the browser one', () => {
    expect(visitorNameFromPage(docFrom('<body><veml-world src="w.veml"></veml-world></body>'))).toBeUndefined();
    // The inline form is the world document itself; a page fact does not ride on it.
    expect(
      visitorNameFromPage(docFrom('<body><veml-world visitor-name="Dylan"><veml-cubemesh tag="floor"></veml-cubemesh></veml-world></body>')),
    ).toBeUndefined();
    expect(visitorNameFromPage(docFrom('<body><veml-world src="w.veml" visitor-name="   "></veml-world></body>'))).toBeUndefined();
    expect(visitorNameFromPage(docFrom('<body><h1>Just a page</h1></body>'))).toBeUndefined();
  });

  it('is bounded like a chosen name, so a page cannot hand the room a paragraph', () => {
    const long = 'N'.repeat(120);
    expect(visitorNameFromPage(docFrom(`<body><veml-world src="w.veml" visitor-name="${long}"></veml-world></body>`))).toBe(
      'N'.repeat(40),
    );
  });
});

describe('resolveWorldSource (D-Source / G.8)', () => {
  it('an inline veml-world body → { kind: inline } carrying the serialized source', () => {
    const src = resolveWorldSource(docFrom(INLINE_WORLD));
    expect(src.kind).toBe('inline');
    if (src.kind === 'inline') expect(src.html).toContain('veml-cubemesh');
  });

  it('a <veml-world src="…"> → { kind: referenced } with the URL', () => {
    const src = resolveWorldSource(
      docFrom('<body><veml-world src="/fixtures/equivalence.veml"></veml-world></body>'),
    );
    expect(src).toEqual({ kind: 'referenced', url: '/fixtures/equivalence.veml' });
  });

  it('a [data-world] element → { kind: referenced } with the URL', () => {
    const src = resolveWorldSource(docFrom('<body><div data-world="world-b.veml"></div></body>'));
    expect(src).toEqual({ kind: 'referenced', url: 'world-b.veml' });
  });

  it('src/data-world WINS over inline markup (an explicit pointer)', () => {
    // The page has BOTH a src pointer AND inline veml-* entities.
    const src = resolveWorldSource(
      docFrom(
        '<body><veml-world src="heavy.veml"><veml-cubemesh tag="floor"></veml-cubemesh></veml-world></body>',
      ),
    );
    expect(src).toEqual({ kind: 'referenced', url: 'heavy.veml' });
  });

  it('no veml-* and no src/data-world → { kind: none }', () => {
    const src = resolveWorldSource(docFrom('<body><h1>Just a page</h1></body>'));
    expect(src).toEqual({ kind: 'none' });
  });
});

describe('serializeDocument — the inline self-parse round-trip (D-Inline / G.7)', () => {
  it('parsing the serialized document deep-equals parsing the original source', () => {
    // THE CRUX: serialize the running document to a STRING, feed THAT to the
    // inert HTML-dialect parser — the result is the SAME VemlDocument as parsing
    // the original page source (the self-parse is faithful, one-way, inert).
    const doc = docFrom(INLINE_WORLD);
    const fromSerialized = parseVemlHtml(serializeDocument(doc), BASE);
    const fromOriginal = parseVemlHtml(INLINE_WORLD, BASE);
    if (!fromSerialized.ok || !fromOriginal.ok) throw new Error('both must parse');
    expect(fromSerialized.document).toEqual(fromOriginal.document);
    // Anti-tautology: an ABSENT attribute took the XSD default, not a mirror of
    // an omission — the marker's transform is a scaletransform with (1,1,1).
    const marker = fromSerialized.document.environment.entities.find((e) => e.tag === 'marker');
    expect(marker?.transform).toMatchObject({ kind: 'scaletransform', scale: { x: 1, y: 1, z: 1 } });
  });

  it('honors the hard constraint: no custom elements registered, pure/inert parse', () => {
    const doc = docFrom(INLINE_WORLD);
    const html = serializeDocument(doc);
    parseVemlHtml(html, BASE);
    // Inert: nothing registered as a custom element.
    expect(customElements.get('veml-world')).toBeUndefined();
    expect(customElements.get('veml-mesh')).toBeUndefined();
    expect(customElements.get('veml-cubemesh')).toBeUndefined();
    // Pure function — parse-twice yields deep-equal documents (no shared state).
    const a = parseVemlHtml(html, BASE);
    const b = parseVemlHtml(html, BASE);
    expect(a).toEqual(b);
  });
});

describe('ensureScaffold (D-Scaffold)', () => {
  it('injects #renderCanvas + #webverse-feedback splash + CSS when absent', () => {
    document.body.innerHTML = '<veml-world><veml-cubemesh tag="floor"></veml-cubemesh></veml-world>';
    const canvas = ensureScaffold(document);
    expect(canvas.id).toBe('renderCanvas');
    expect(canvas.getAttribute('tabindex')).toBe('0');
    const splash = document.getElementById('webverse-feedback');
    expect(splash).not.toBeNull();
    expect(splash?.getAttribute('data-webverse-feedback-state')).toBe('splash');
    expect(splash?.querySelector('.webverse-feedback-spinner')).not.toBeNull();
    expect(document.getElementById('webverse-feedback-styles')).not.toBeNull();
  });

  it('is idempotent — reuses an author-included canvas + splash, never double-injects', () => {
    document.body.innerHTML =
      '<canvas id="renderCanvas" tabindex="0"></canvas>' +
      '<div id="webverse-feedback" data-webverse-feedback-state="splash"></div>' +
      '<veml-world></veml-world>';
    const canvas = ensureScaffold(document);
    expect(canvas).toBe(document.getElementById('renderCanvas'));
    expect(document.querySelectorAll('#renderCanvas').length).toBe(1);
    expect(document.querySelectorAll('#webverse-feedback').length).toBe(1);
  });
});

// A page with no mobile viewport tag lays out at 980 px on a phone:
// the sticks, the buttons and the chat line all come out tiny. The world is
// the whole page, so the scaffold adds the tag when the page has none, and
// leaves an author's own alone.
describe('ensureScaffold: the mobile viewport (#422)', () => {
  const viewport = (): HTMLMetaElement | null => document.head.querySelector('meta[name="viewport"]');

  it('adds a device-width viewport when the page has none', () => {
    ensureScaffold(document);
    expect(viewport()?.getAttribute('content')).toMatch(/width=device-width/);
  });

  it("keeps the author's own, and never adds a second", () => {
    const own = document.createElement('meta');
    own.name = 'viewport';
    own.content = 'width=device-width, initial-scale=1, user-scalable=no';
    document.head.appendChild(own);
    ensureScaffold(document);
    ensureScaffold(document);
    expect(document.head.querySelectorAll('meta[name="viewport"]')).toHaveLength(1);
    expect(viewport()!.content).toBe('width=device-width, initial-scale=1, user-scalable=no');
  });
});

describe('parseInlineWorldDocument (D-Session)', () => {
  it('parses an HTML string and records it as the last parse result', async () => {
    const result = await parseInlineWorldDocument(INLINE_WORLD, BASE);
    expect(result.ok).toBe(true);
    expect(lastParseResult()).toBe(result);
    if (result.ok) expect(result.document.metadata.title).toBe('W');
  });
});

describe('visitorAvatarFromPage: the page may say what the visitor wears', () => {
  const AV = 'https://files.example.test/avatars/k3j4.glb';
  it('a <veml-world visitor-avatar="https://…"> gives the URL', () => {
    expect(visitorAvatarFromPage(docFrom(`<body><veml-world src="w.veml" visitor-avatar=" ${AV} "></veml-world></body>`))).toBe(AV);
  });

  it('only an absolute https URL of at most 2048 characters, and only on the pointer form', () => {
    for (const bad of ['http://files.example.test/a.glb', 'avatars/a.glb', 'javascript:alert(1)', `https://f.test/${"x".repeat(2048)}`, '   ']) {
      expect(visitorAvatarFromPage(docFrom(`<body><veml-world src="w.veml" visitor-avatar="${bad}"></veml-world></body>`)), bad).toBeUndefined();
    }
    expect(visitorAvatarFromPage(docFrom(`<body><veml-world visitor-avatar="${AV}"><veml-cubemesh tag="floor"></veml-cubemesh></veml-world></body>`))).toBeUndefined();
    expect(visitorAvatarFromPage(docFrom('<body><veml-world src="w.veml"></veml-world></body>'))).toBeUndefined();
  });
});
