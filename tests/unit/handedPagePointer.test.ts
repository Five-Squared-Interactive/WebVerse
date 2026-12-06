// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world's page handed over as its start document. The address people share
 * for a published world is its page, which points at the world's document.
 * The host hands StraightFour the page; the document it points at is a second
 * address, and StraightFour asks for that one itself. The handed page is
 * read once and never stands in for another address.
 */
import { describe, expect, it } from 'vitest';
import { handedFetch, type HandedDocument } from '../../src/host/startDocument';
import { loadWorld } from '../../src/veml/loadWorld';

const PAGE = 'https://worlds.example/w/w_abc';
const DOCUMENT = 'https://worlds.example/w/w_abc/index.veml';
const VEML = '<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0"><metadata><title>t</title></metadata><environment></environment></veml>';
const pageTo = (src: string): HandedDocument => ({
  url: PAGE,
  finalUrl: PAGE,
  status: 200,
  contentType: 'text/html; charset=utf-8',
  text: `<!doctype html><html><body><veml-world src="${src}"></veml-world></body></html>`,
});

/** StraightFour's own fetch: records what it was asked, and answers with the document. */
function own() {
  const asked: string[] = [];
  const fetchImpl = (async (url: string) => {
    asked.push(String(url));
    const res = new Response(VEML, { status: 200, headers: { 'content-type': 'application/xml' } });
    Object.defineProperty(res, 'url', { value: String(url) });
    return res;
  }) as typeof fetch;
  return { asked, fetchImpl };
}

describe('a world page handed over as the start document', () => {
  it('opens the document the page points at, asked for once by StraightFour itself', async () => {
    const mine = own();
    const result = await loadWorld(PAGE, handedFetch(pageTo('/w/w_abc/index.veml'), mine.fetchImpl));
    expect(result.report.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.report.url).toBe(DOCUMENT);
    expect(mine.asked).toEqual([DOCUMENT]);
  });

  it('is not followed out of the folder the page is in: such a document is not asked for, and nothing opens', async () => {
    for (const elsewhere of ['https://other.example/w/w_abc/index.veml', 'https://worlds.example/index.veml']) {
      const mine = own();
      const result = await loadWorld(PAGE, handedFetch(pageTo(elsewhere), mine.fetchImpl));
      expect(result.ok, elsewhere).toBe(false);
      expect(mine.asked, elsewhere).toEqual([]);
    }
  });

  it('with no fetch of its own to ask, a second address is a failure and never the page again', async () => {
    const result = await loadWorld(PAGE, handedFetch(pageTo('/w/w_abc/index.veml')));
    expect(result.ok).toBe(false);
    expect(result.report.errors[0]).toMatchObject({ kind: 'fetch' });
  });
});
