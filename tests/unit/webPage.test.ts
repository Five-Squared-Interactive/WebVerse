// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A door whose destination is a web page, not a world. The client fetches
 * it as it fetches any world; what tells the two apart is what came back,
 * never the address: an HTML page with no world in it is a web page, and
 * that is told apart from a world that did not open.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isWebPageFailure } from '../../src/veml/webPage';
import { parseVemlHtml } from '../../src/veml/htmlDialect';
import { WEB_PAGE_CARD_ID, WEB_PAGE_WORDS, showWebPageCard } from '../../src/feedback/webPageCard';
import { failureReason } from '../../src/frame/frameChunk';
import { readFrameMessage, frameMessage } from '../../src/frame/frameMessages';

const root = join(__dirname, '../..');
afterEach(() => {
  document.body.innerHTML = '';
});

describe('what came back says whether it was a web page', () => {
  it('an HTML page with no world in it is a web page', () => {
    const page = parseVemlHtml('<!doctype html><html><head><title>Front</title></head><body><h1>Hello</h1></body></html>', 'https://site.example/');
    expect(page.ok).toBe(false);
    expect(isWebPageFailure(page.ok ? [] : page.report.errors)).toBe(true);
  });

  it('a world that did not open is not one: unreachable, refused, damaged, a page pointing at a page, or an address that served a page where a world was asked for', () => {
    for (const errors of [
      [{ kind: 'fetch', phase: 'network', message: 'Failed to fetch' }],
      [{ kind: 'fetch', phase: 'http', message: 'HTTP 404' }],
      [{ kind: 'refused', message: "refused: this page doesn't open worlds from that site" }],
      [{ kind: 'malformed-xml', message: 'bad' }],
      [{ kind: 'not-veml', message: 'https://a.example/x.html points at https://a.example/y.html and is not itself a world document.' }],
      [{ kind: 'served-html', message: 'https://a.example/w.veml served a web page, not a world document.' }],
      [],
    ]) {
      expect(isWebPageFailure(errors), JSON.stringify(errors)).toBe(false);
    }
  });
});

describe('a frame says so to the page around it, in one word', () => {
  it('the reason is "web-page", and the page reads it as one of the frame\'s words', () => {
    const page = parseVemlHtml('<html><body>x</body></html>', 'https://worlds.example/about.html');
    expect(failureReason(page.ok ? [] : page.report.errors)).toBe('web-page');
    const url = 'https://worlds.example/about.html';
    expect(readFrameMessage(frameMessage({ type: 'status', state: 'failed', url, reason: 'web-page' }))).toEqual({ type: 'status', state: 'failed', url, reason: 'web-page' });
  });
});

describe('the client\'s own page says so with a card of its own', () => {
  it('names the host, with a link to open it in a new tab and a way to stay where the visitor is', () => {
    let stayed = 0;
    showWebPageCard(document, 'https://site.example/front/index.html', () => (stayed += 1));
    const card = document.getElementById(WEB_PAGE_CARD_ID)!;
    expect(card.textContent).toContain(WEB_PAGE_WORDS.isWebPage('site.example'));
    const link = card.querySelector('a')!;
    expect(link.href).toBe('https://site.example/front/index.html');
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
    expect(link.textContent).toBe(WEB_PAGE_WORDS.openInNewTab);
    const stay = card.querySelector('button')!;
    expect(stay.textContent).toBe(WEB_PAGE_WORDS.stay);
    stay.click();
    expect(stayed).toBe(1);
    expect(document.getElementById(WEB_PAGE_CARD_ID)).toBeNull();
  });

  it('opens nothing by itself, and offers no link to an address that is not a web address', () => {
    const opened: unknown[] = [];
    const open = window.open;
    window.open = ((...args: unknown[]) => void opened.push(args)) as unknown as typeof window.open;
    try {
      showWebPageCard(document, 'https://site.example/', () => undefined);
      showWebPageCard(document, 'javascript:alert(1)', () => undefined);
    } finally {
      window.open = open;
    }
    expect(opened).toEqual([]);
    // One card at a time; the second address is not a web address, so it has no link.
    expect(document.querySelectorAll(`#${WEB_PAGE_CARD_ID}`)).toHaveLength(1);
    expect(document.getElementById(WEB_PAGE_CARD_ID)!.querySelector('a')).toBeNull();
  });

  it('an address given from the page\'s own site, without its host, is named by that host and linked in full', () => {
    showWebPageCard(document, '/front/index.html', () => undefined);
    const card = document.getElementById(WEB_PAGE_CARD_ID)!;
    expect(card.textContent).toContain(WEB_PAGE_WORDS.isWebPage(new URL(document.baseURI).host));
    expect(card.querySelector('a')!.href).toBe(new URL('/front/index.html', document.baseURI).href);
    card.remove();
  });

  it('once a world is entered the card goes: the client\'s page takes it away then', () => {
    const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
    expect(main).toMatch(/event\.kind === 'world-entered'\) document\.getElementById\('webverse-web-page'\)\?\.remove\(\)/);
    expect(WEB_PAGE_CARD_ID).toBe('webverse-web-page');
  });

  it('the words are plain', () => {
    expect(WEB_PAGE_WORDS.isWebPage('site.example')).toBe('site.example is a web page, not a place.');
    expect(WEB_PAGE_WORDS.openInNewTab).toBe('Open it in a new tab');
    expect(WEB_PAGE_WORDS.stay).toBe('Stay here');
  });

  it('the client\'s page shows it for a web page, loaded only then, in place of its error card, and not in a frame, whose page around it says so', () => {
    const main = readFileSync(join(root, 'src/main.ts'), 'utf8');
    expect(main).toMatch(/isWebPageFailure\(event\.errors\)/);
    expect(main).toMatch(/import\('\.\/feedback\/webPageCard'\)/);
    expect(main).not.toMatch(/import \{[^}]*\} from '\.\/feedback\/webPageCard'/);
  });
});
