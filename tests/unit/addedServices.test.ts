// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A service the visitor adds for Get a link: the address they paste, what
 * of it is believed, and what is kept of it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as addedServices from '../../src/outer/addedServices';
import { MAX_ADDED, readPastedService, readStoredServices, storedServices, type AddedService } from '../../src/outer/addedServices';
import { handoffTarget } from '../../src/outer/handoff';

const MINE: AddedService = { origin: 'https://worlds.example', address: 'https://worlds.example/handoff', host: 'worlds.example', name: 'worlds.example' };

describe('the address a visitor pastes', () => {
  it('is read by the reader that reads a service the page was built with', () => {
    for (const typed of ['https://worlds.example/handoff', 'https://worlds.example:8443/in?x=1', 'http://127.0.0.1:8787/handoff', 'http://localhost:8787/handoff']) {
      const target = handoffTarget(typed)!;
      expect(readPastedService(typed), typed).toEqual({ ...target, name: target.host });
    }
  });

  it('may have space around it, as pasted things do', () => {
    expect(readPastedService('  https://worlds.example/handoff\n')).toEqual(MINE);
  });

  it('is a whole address: a site\'s bare name is not one, and nothing is guessed for it', () => {
    for (const typed of ['worlds.example', 'worlds.example/handoff', 'www.worlds.example', '//worlds.example/handoff', 'two words', '']) {
      expect(readPastedService(typed), typed).toBeNull();
    }
  });

  it('is over https, and in the clear only on this machine', () => {
    for (const typed of [
      'http://worlds.example/handoff',
      'ftp://worlds.example/handoff',
      'javascript:alert(1)',
      'data:text/html,x',
      'file:///c:/handoff',
      'blob:https://worlds.example/1',
      'https://user:pass@worlds.example/handoff',
      'https://worlds.example/handoff#part',
    ]) {
      expect(readPastedService(typed), typed).toBeNull();
    }
  });

  // A site's name goes into the page's policy as it is. A browser reads `*`, `;`, `,` and quotes in a host
  // name without complaint, and each of them means something in a policy.
  it('names one plain site: letters, digits, dots and hyphens, and a port', () => {
    for (const typed of ['https://*.example/in', 'https://*/in', 'https://a.example;script-src/in', "https://a.example'/in", 'https://a.example,b.example/in', 'https://a_b.example/in']) {
      expect(readPastedService(typed), typed).toBeNull();
    }
    expect(readPastedService('https://xn--bcher-kva.example/in')?.host).toBe('xn--bcher-kva.example');
    expect(readPastedService('http://[::1]:8787/in')?.origin).toBe('http://[::1]:8787');
  });

  it('gives the service no name of its own: it is called by its site, always', () => {
    expect(readPastedService('https://worlds.example/handoff')?.name).toBe('worlds.example');
    expect(readPastedService('https://worlds.example:8443/handoff')?.name).toBe('worlds.example:8443');
  });

  it('is not looked at when it is longer than any address', () => {
    expect(readPastedService(`https://worlds.example/${'a'.repeat(5000)}`)).toBeNull();
  });
});

describe('what is kept of the services a visitor added', () => {
  it('is each one\'s address and nothing else', () => {
    const kept = storedServices([MINE, { origin: 'https://b.example', address: 'https://b.example/in', host: 'b.example', name: 'b.example' }]);
    expect(JSON.parse(kept)).toEqual([{ address: 'https://worlds.example/handoff' }, { address: 'https://b.example/in' }]);
    expect(readStoredServices(kept)).toEqual([MINE, { origin: 'https://b.example', address: 'https://b.example/in', host: 'b.example', name: 'b.example' }]);
  });

  it('is read back as a stranger\'s: each one checked again, and one that fails dropped without a word', () => {
    const raw = JSON.stringify([
      { address: 'https://worlds.example/handoff' },
      { address: 'http://evil.example/handoff' },
      { address: 'javascript:alert(1)' },
      { address: 'worlds.example' },
      { address: 'https://*.example/in' },
      { origin: 'https://evil.example', host: 'evil.example' },
      'not a service',
      null,
      { address: 'https://worlds.example/handoff' },
      { address: 'https://c.example/in' },
    ]);
    expect(readStoredServices(raw)).toEqual([MINE, { origin: 'https://c.example', address: 'https://c.example/in', host: 'c.example', name: 'c.example' }]);
  });

  // Where a service is, and what it is called, are worked out from its address each time. Nothing kept beside
  // the address can say otherwise, and nothing kept can say the visitor already agreed to send a place there.
  it('believes nothing kept beside the address: not a name, not an origin, not that it was confirmed', () => {
    const raw = JSON.stringify([{ address: 'https://worlds.example/handoff', name: 'Lobby', origin: 'https://evil.example', host: 'evil.example', confirmed: true }]);
    const [read] = readStoredServices(raw);
    expect(read).toEqual(MINE);
    expect(Object.keys(read!).sort()).toEqual(['address', 'host', 'name', 'origin']);
    expect('confirmed' in read!).toBe(false);
  });

  it('anything that is not a list of them is nothing kept', () => {
    for (const raw of [null, '', '{', '{"address":"https://worlds.example/handoff"}', '"x"', '7']) expect(readStoredServices(raw), String(raw)).toEqual([]);
  });

  it('is never more than a few', () => {
    expect(MAX_ADDED).toBe(8);
    const many = Array.from({ length: 30 }, (_, i) => ({ address: `https://s${i}.example/in` }));
    expect(readStoredServices(JSON.stringify(many))).toHaveLength(MAX_ADDED);
    expect(JSON.parse(storedServices(readStoredServices(JSON.stringify(many)).concat(MINE)))).toHaveLength(MAX_ADDED);
  });
});

describe('a service is not looked for: the page asks no site for anything', () => {
  it('the module has no way to ask a site what it is', () => {
    for (const gone of ['discoverService', 'manifestAddress', 'readManifest', 'MANIFEST_PATH', 'MAX_MANIFEST_BYTES']) {
      expect(gone in addedServices, gone).toBe(false);
    }
    const source = readFileSync(join(__dirname, '../../src/outer/addedServices.ts'), 'utf8');
    expect(source).not.toMatch(/fetch|well-known/);
  });
});
