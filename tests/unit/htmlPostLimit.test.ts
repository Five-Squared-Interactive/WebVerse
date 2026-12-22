// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * A world's messages to a page (script-interface §7) are bounded as a page's
 * to the world are: 120 messages and 4 MB a second. Over it, a message is
 * refused for the rest of that second, and sending works again in the next.
 * Nothing is sent before the page's own load.
 */
import { describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { createHtmlSurface, postToHtmlPage } from '../../src/scene/htmlEntity';
import { HTML_MESSAGE_BYTES_PER_SECOND, HTML_MESSAGES_PER_SECOND, outgoingLimiter } from '../../src/scene/htmlMessageLimit';
import type { VemlHtmlEntity } from '../../src/veml/documentModel';

describe("a world's messages to a page", () => {
  it('admits as many a second as a page may send, then refuses until the next second', () => {
    const limit = outgoingLimiter();
    for (let i = 0; i < HTML_MESSAGES_PER_SECOND; i++) expect(limit.admit(1000, 10)).toBe(true);
    expect(limit.admit(1500, 10)).toBe(false);
    expect(limit.admit(2000, 10)).toBe(true);
  });

  it('refuses a second whose bytes would pass the bound, and counts nothing it refused', () => {
    const limit = outgoingLimiter();
    expect(limit.admit(0, HTML_MESSAGE_BYTES_PER_SECOND - 10)).toBe(true);
    expect(limit.admit(1, 20)).toBe(false);
    expect(limit.admit(2, 10)).toBe(true);
  });

  it("is refused before the page's own load, and over one bound shared by all of a world's pages", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const page = (tag: string) =>
      createHtmlSurface({ type: 'html', tag, url: { raw: 'https://panel.example/', resolved: 'https://panel.example/' }, children: [] } as unknown as VemlHtmlEntity, scene, { document });
    const a = page('a');
    const b = page('b');
    const surfaces = [a, b];
    const limit = outgoingLimiter();
    const warn = () => undefined;
    const send = (s: typeof a, data: unknown, now: number) => postToHtmlPage({ rootNode: s.mesh }, surfaces, data, warn, limit, now);
    const posted = [vi.spyOn(a.iframe.contentWindow!, 'postMessage'), vi.spyOn(b.iframe.contentWindow!, 'postMessage')];
    // Not loaded: refused, and not counted against the bound.
    expect(send(a, { n: 0 }, 0)).toBe(false);
    a.iframe.dispatchEvent(new Event('load'));
    b.iframe.dispatchEvent(new Event('load'));
    // One bound for the world's pages together: half to each page fills it.
    for (let i = 0; i < HTML_MESSAGES_PER_SECOND; i++) expect(send(i % 2 ? a : b, { n: i }, 10)).toBe(true);
    expect(send(a, { n: 'over' }, 20)).toBe(false);
    expect(send(b, { n: 'over' }, 20)).toBe(false);
    expect(posted[0]!.mock.calls.length + posted[1]!.mock.calls.length).toBe(HTML_MESSAGES_PER_SECOND);
    // The next second, sending works again.
    expect(send(a, { n: 'again' }, 1020)).toBe(true);
    a.dispose();
    b.dispose();
    engine.dispose();
  });
});
