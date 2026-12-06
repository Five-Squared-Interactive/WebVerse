// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tier: the loadWorld fetch→detect→parse pipeline.
// fetch is injected (loadWorld's second parameter) so the unit tier needs no
// network; the e2e tier (veml-parse.spec.ts) exercises the real fetch over
// the static server (the live world-load smoke).
import { describe, expect, it } from 'vitest';
import { hasVemlExtension, lastParseResult, loadWorld } from '../../src/veml/loadWorld';
import { FIXTURE_BASE_URL, readFixture } from '../helpers/fixtures';

function fetchReturning(body: string, status = 200): typeof fetch {
  return () => Promise.resolve(new Response(body, { status }));
}

// A fetch double that also carries a Content-Type header and a
// resolved `url` (loadWorld reads both for HTML-dialect detection).
function fetchHtml(body: string, url: string, contentType = 'text/html; charset=utf-8'): typeof fetch {
  return () =>
    Promise.resolve(
      Object.defineProperty(new Response(body, { status: 200, headers: { 'content-type': contentType } }), 'url', {
        value: url,
      }),
    );
}

const HTML_WORLD = `<!doctype html><html><body>
  <veml-world title="HTML World">
    <veml-cubemesh tag="floor" position="0 -0.5 0" size="40 1 40" color="#333"></veml-cubemesh>
  </veml-world></body></html>`;

describe('hasVemlExtension (AC1 detection)', () => {
  it('detects .veml pathnames, query and hash excluded', () => {
    expect(hasVemlExtension('https://x.example/world/index.veml')).toBe(true);
    expect(hasVemlExtension('https://x.example/index.veml?level=3')).toBe(true);
    expect(hasVemlExtension('https://x.example/INDEX.VEML')).toBe(true);
    expect(hasVemlExtension('https://x.example/world.html')).toBe(false);
    expect(hasVemlExtension('https://x.example/veml')).toBe(false);
  });
});

describe('loadWorld pipeline', () => {
  it('fetches, parses, returns AND stores the result (the __webverse observability contract)', async () => {
    const result = await loadWorld(
      FIXTURE_BASE_URL,
      fetchReturning(readFixture('veml31-example.veml')),
    );
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('3.1');
    expect(result.ok && result.document.metadata.title).toBe('VEML 3.1 Example');
    expect(lastParseResult()).toBe(result);
  });

  it('accepts a non-.veml URL whose document has a <veml> root (AC1 root detection)', async () => {
    const result = await loadWorld(
      'https://worlds.example.com/demo/world',
      fetchReturning(readFixture('gullfoss.veml')),
    );
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('none');
  });

  it('reports an HTTP failure as a fetch error naming status and URL (never rejects)', async () => {
    const result = await loadWorld(FIXTURE_BASE_URL, fetchReturning('nope', 404));
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('fetch');
    expect(result.report.errors[0]?.message).toContain('404');
    expect(result.report.errors[0]?.message).toContain(FIXTURE_BASE_URL);
    expect(lastParseResult()).toBe(result);
  });

  it('reports a network/CORS rejection as a fetch error with the CORS hint (never rejects)', async () => {
    const result = await loadWorld(FIXTURE_BASE_URL, () =>
      Promise.reject(new TypeError('Failed to fetch')),
    );
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('fetch');
    expect(result.report.errors[0]?.message).toContain('Failed to fetch');
    expect(result.report.errors[0]?.message).toContain('CORS');
  });

  it('resolves relative refs against the POST-redirect URL when fetch followed one (review 2026-07-08)', async () => {
    const finalUrl = 'https://worlds.example.com/moved/index.veml';
    const redirectedFetch = (() =>
      Promise.resolve(
        Object.defineProperty(new Response(readFixture('gullfoss.veml')), 'url', {
          value: finalUrl,
        }),
      )) as typeof fetch;
    const result = await loadWorld('https://worlds.example.com/old/index.veml', redirectedFetch);
    expect(result.ok).toBe(true);
    expect(result.report.url).toBe(finalUrl);
    if (!result.ok) return;
    expect(result.document.metadata.scripts[3]?.resolved).toBe(
      'https://worlds.example.com/moved/Scripts/index.js',
    );
  });

  it('keeps the world URL’s fragment, which a browser’s response URL never carries', async () => {
    // A real fetch reports the URL it fetched without its fragment; the world's own fragment (a planet's `at=`) is the visitor's.
    const served = (url: string) =>
      (() => Promise.resolve(Object.defineProperty(new Response(readFixture('gullfoss.veml')), 'url', { value: url }))) as typeof fetch;
    const kept = await loadWorld('https://worlds.example.com/w/index.veml#at=10,20&look=90,5', served('https://worlds.example.com/w/index.veml'));
    expect(kept.report.url).toBe('https://worlds.example.com/w/index.veml#at=10,20&look=90,5');
    // Through a redirect, as a browser does: the fragment goes on to the new URL unless that names its own.
    const moved = await loadWorld('https://worlds.example.com/old/index.veml#harbour', served('https://worlds.example.com/moved/index.veml'));
    expect(moved.report.url).toBe('https://worlds.example.com/moved/index.veml#harbour');
    const own = await loadWorld('https://worlds.example.com/old/index.veml#harbour', served('https://worlds.example.com/moved/index.veml#quay'));
    expect(own.report.url).toBe('https://worlds.example.com/moved/index.veml#quay');
  });

  it('propagates parse-level failure through the same surface (unsupported namespace)', async () => {
    const result = await loadWorld(
      FIXTURE_BASE_URL,
      fetchReturning(readFixture('wrong-namespace.veml')),
    );
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('unsupported-namespace');
  });
});

describe('HTML-dialect detection (Story 7.1 / G.1)', () => {
  it('a .html URL with veml-* elements routes to the dialect parser', async () => {
    const url = 'https://worlds.example.com/demo/world.html';
    const result = await loadWorld(url, fetchHtml(HTML_WORLD, url));
    expect(result.ok).toBe(true);
    expect(result.report.declaredVersion).toBe('none');
    if (!result.ok) return;
    expect(result.document.metadata.title).toBe('HTML World');
    expect(result.document.environment.entities[0]?.tag).toBe('floor');
  });

  it('an extensionless URL served as text/html with veml-* is a world', async () => {
    const url = 'https://worlds.example.com/demo/world';
    const result = await loadWorld(url, fetchHtml(HTML_WORLD, url));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.environment.entities[0]?.tag).toBe('floor');
  });

  it('an HTML page with NO veml-* element is "not a world document" (not-veml)', async () => {
    const url = 'https://worlds.example.com/demo/page.html';
    const result = await loadWorld(url, fetchHtml('<html><body><h1>hi</h1></body></html>', url));
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]?.kind).toBe('not-veml');
    expect(result.report.errors[0]?.message).toContain('not a world document');
  });

  // -------------------------------------------------------------------------
  // A world address that does not exist must not be reported as a
  // damaged world. A dev server (and any static host with SPA fallback)
  // answers a missing file with 200 and its own shell page, so the shell
  // fetches HTML, parses it as XML because the extension is authoritative,
  // and the only honest thing left to say is which of those two happened.
  // -------------------------------------------------------------------------
  const SPA_SHELL =
    '<!doctype html><html lang="en"><head><title>WebVerse</title></head><body><div id="app"></div></body></html>';

  it('a .veml that served an HTML page reports served-html, not malformed-xml', async () => {
    const url = 'http://localhost:5173/worlds/mine/index.veml';
    const result = await loadWorld(url, fetchHtml(SPA_SHELL, url));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.report.errors[0]?.kind).toBe('served-html');
  });

  it('says which address, and that it served a page rather than a world', async () => {
    // The message has to be actionable without a network tab: the two ways to
    // get here are a typo and a deploy that did not land, and both are "there
    // is nothing at this address".
    const url = 'http://localhost:5173/worlds/mine/index.veml';
    const result = await loadWorld(url, fetchHtml(SPA_SHELL, url));
    if (result.ok) return;
    const message = result.report.errors[0]?.message ?? '';
    expect(message).toContain(url);
    expect(message).toMatch(/web page/i);
    expect(result.report.errors[0]?.url).toBe(url);
  });

  it('does NOT reclassify when the server sent no content-type at all', async () => {
    // Only an HTML content-type licenses the diagnosis. A server that says
    // nothing has told us nothing, and guessing would relabel a genuinely
    // damaged world as a missing one.
    const url = 'https://worlds.example.com/demo/index.veml';
    const fetchNoType: typeof fetch = () =>
      Promise.resolve(Object.defineProperty(new Response(SPA_SHELL, { status: 200 }), 'url', { value: url }));
    const result = await loadWorld(url, fetchNoType);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.report.errors[0]?.kind).toBe('malformed-xml');
  });

  it('leaves a genuinely damaged .veml as malformed-xml when served as XML', async () => {
    // The fix must narrow to the HTML case and nothing else, or it would tell
    // someone their broken world is missing.
    const url = 'https://worlds.example.com/demo/index.veml';
    const broken = '<veml><metadata><title>unclosed';
    const result = await loadWorld(url, fetchHtml(broken, url, 'application/xml'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.report.errors[0]?.kind).toBe('malformed-xml');
  });

  it('a .veml served as text/html that PARSES still loads — precedence unchanged', async () => {
    const url = 'https://worlds.example.com/demo/index.veml';
    const result = await loadWorld(url, fetchHtml(readFixture('gullfoss.veml'), url));
    expect(result.ok).toBe(true);
    // Parsed by the XML parser (declaredVersion from the namespace, not forced 'none' by dialect).
    if (!result.ok) return;
    expect(result.document.metadata.title).toBeDefined();
  });
});

describe("a world's page address (#873)", () => {
  // The address people share for a published world is its PAGE, and a door
  // in another world names that page. The page is HTML with no veml-*
  // element of its own; what it has is the pointer its boot script follows,
  // `<veml-world src="…">`. Loading the page address therefore means
  // following that pointer to the document, the way the page itself does,
  // instead of reporting "a web page, not a world" and leaving the visitor
  // in an empty, dark world.
  const PAGE_URL = 'https://worlds.example.com/w/w_abc';
  const DOC_URL = 'https://worlds.example.com/w/w_abc/index.veml';
  const page = (src: string) =>
    `<!doctype html><html lang="en"><head><title>World</title></head><body>` +
    `<veml-world src="${src}" visitor-session="/auth/session"></veml-world>` +
    `<script type="module" src="/webverse/webverse-boot.js"></script></body></html>`;

  /** A fetch double answering by URL, recording what was asked for. */
  function fetchByUrl(answers: Record<string, { body: string; type: string }>, asked: string[]): typeof fetch {
    return (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      asked.push(url);
      const a = answers[url];
      if (!a) return Promise.resolve(new Response('nope', { status: 404 }));
      return Promise.resolve(
        Object.defineProperty(new Response(a.body, { status: 200, headers: { 'content-type': a.type } }), 'url', {
          value: url,
        }),
      );
    };
  }

  it("follows the page's <veml-world src> pointer to the document, which is then the world's url", async () => {
    const asked: string[] = [];
    const result = await loadWorld(
      PAGE_URL,
      fetchByUrl(
        {
          [PAGE_URL]: { body: page('/w/w_abc/index.veml'), type: 'text/html; charset=utf-8' },
          [DOC_URL]: { body: readFixture('gullfoss.veml'), type: 'application/xml; charset=utf-8' },
        },
        asked,
      ),
    );
    expect(asked).toEqual([PAGE_URL, DOC_URL]);
    expect(result.ok).toBe(true);
    // Relative references in the document resolve against the DOCUMENT, not the page.
    expect(result.report.url).toBe(DOC_URL);
    expect(lastParseResult()).toBe(result);
  });

  it('takes one hop only: a page whose pointer names another page is not a world', async () => {
    // The must-fail half. Two pages pointing at each other must end, and a
    // chain of pages is not how any publisher serves a world.
    const asked: string[] = [];
    const other = 'https://worlds.example.com/w/w_other';
    const result = await loadWorld(
      PAGE_URL,
      fetchByUrl(
        {
          [PAGE_URL]: { body: page(other), type: 'text/html' },
          [other]: { body: page(PAGE_URL), type: 'text/html' },
        },
        asked,
      ),
    );
    expect(asked).toEqual([PAGE_URL, other]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.report.errors[0]?.kind).toBe('not-veml');
  });

  it('a page with no pointer is still not a world, and nothing else is fetched', async () => {
    const asked: string[] = [];
    const result = await loadWorld(
      PAGE_URL,
      fetchByUrl({ [PAGE_URL]: { body: '<!doctype html><html><body><h1>Hello</h1></body></html>', type: 'text/html' } }, asked),
    );
    expect(asked).toEqual([PAGE_URL]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.report.errors[0]?.kind).toBe('not-veml');
  });
});
