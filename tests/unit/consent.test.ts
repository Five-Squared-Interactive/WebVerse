// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Capabilities and consent (VEML 4.0 §9), as pure logic: the vocabulary and
 * the `network:<origin>` grammar; which names the client can actually gate;
 * the ledger of remembered decisions per (origin, capability); and the plan
 * a document's declarations turn into before anyone is asked.
 */
import { describe, expect, it } from 'vitest';
import {
  classifyCapability,
  createConsentLedger,
  describeCapability,
  planConsent,
  CONSENT_STORE_PREFIX,
} from '../../src/capabilities/consent';
import type { LocalStorageBackend } from '../../src/sandbox/sandboxTypes';

function stubStore(): LocalStorageBackend & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

const ORIGIN = 'https://worlds.example';

describe('the §9 vocabulary', () => {
  it('recognises the five names and nothing else, case-sensitively', () => {
    expect(classifyCapability('microphone')).toEqual({ recognized: true, kind: 'microphone' });
    expect(classifyCapability('camera')).toEqual({ recognized: true, kind: 'camera' });
    expect(classifyCapability('persistent-storage')).toEqual({ recognized: true, kind: 'persistent-storage' });
    expect(classifyCapability('position-reporting')).toEqual({ recognized: true, kind: 'position-reporting' });
    expect(classifyCapability('Microphone')).toEqual({ recognized: false });
    expect(classifyCapability('bogus')).toEqual({ recognized: false });
    expect(classifyCapability('')).toEqual({ recognized: false });
  });

  it('network:<origin> takes an RFC 6454 ASCII origin and nothing looser', () => {
    expect(classifyCapability('network:https://parts.example')).toEqual({
      recognized: true,
      kind: 'network',
      origin: 'https://parts.example',
    });
    expect(classifyCapability('network:http://parts.example:8080')).toEqual({
      recognized: true,
      kind: 'network',
      origin: 'http://parts.example:8080',
    });
    for (const bad of [
      'network:https://parts.example/',
      'network:https://parts.example/path',
      'network:*.example',
      'network:https://*.example',
      'network:parts.example',
      'network:HTTPS://parts.example',
      'network:https://pärts.example',
      'network:',
    ]) {
      expect(classifyCapability(bad), bad).toEqual({ recognized: false });
    }
  });

  it('says what each gated capability means to a visitor, in plain words', () => {
    expect(describeCapability('persistent-storage')).toMatch(/remember/i);
    expect(describeCapability('position-reporting')).toMatch(/where you/i);
  });
});

describe('the ledger of remembered decisions', () => {
  it('remembers per origin and capability, under its own key prefix', () => {
    const store = stubStore();
    const ledger = createConsentLedger(store);
    expect(ledger.decision(ORIGIN, 'persistent-storage')).toBeUndefined();
    ledger.remember(ORIGIN, 'persistent-storage', 'granted');
    ledger.remember(ORIGIN, 'position-reporting', 'denied');
    expect(ledger.decision(ORIGIN, 'persistent-storage')).toBe('granted');
    expect(ledger.decision(ORIGIN, 'position-reporting')).toBe('denied');
    expect(ledger.decision('https://other.example', 'persistent-storage')).toBeUndefined();
    expect(CONSENT_STORE_PREFIX).toBe('webverse:consent:');
    for (const k of store.map.keys()) expect(k.startsWith(CONSENT_STORE_PREFIX)).toBe(true);
  });

  it('keeps an answer for one folder of a site, and not for another folder of it', () => {
    const ledger = createConsentLedger(stubStore());
    ledger.remember(`${ORIGIN}/w/A/`, 'persistent-storage', 'granted');
    expect(ledger.decision(`${ORIGIN}/w/A/`, 'persistent-storage')).toBe('granted');
    for (const other of [`${ORIGIN}/w/B/`, `${ORIGIN}/w/`, `${ORIGIN}/w/A/sub/`, `${ORIGIN}/`]) {
      expect(ledger.decision(other, 'persistent-storage'), other).toBeUndefined();
    }
  });

  it('forgets every folder of one site without touching another site', () => {
    const store = stubStore();
    const ledger = createConsentLedger(store);
    ledger.remember(`${ORIGIN}/w/A/`, 'persistent-storage', 'granted');
    ledger.remember(`${ORIGIN}/w/B/`, 'position-reporting', 'denied');
    ledger.remember(`${ORIGIN}/`, 'persistent-storage', 'granted');
    ledger.remember('https://other.example/w/A/', 'persistent-storage', 'granted');
    // A site whose name only starts the same is another site.
    ledger.remember(`${ORIGIN}.other.example/`, 'persistent-storage', 'granted');
    ledger.forget(ORIGIN);
    for (const folder of [`${ORIGIN}/w/A/`, `${ORIGIN}/w/B/`, `${ORIGIN}/`]) {
      expect(ledger.decision(folder, 'persistent-storage'), folder).toBeUndefined();
      expect(ledger.decision(folder, 'position-reporting'), folder).toBeUndefined();
    }
    expect(ledger.decision('https://other.example/w/A/', 'persistent-storage')).toBe('granted');
    expect(ledger.decision(`${ORIGIN}.other.example/`, 'persistent-storage')).toBe('granted');
    // And a fresh ledger over the same store finds nothing left for that site.
    expect(createConsentLedger(store).decision(`${ORIGIN}/w/A/`, 'persistent-storage')).toBeUndefined();
  });

  it('works for the session with no store at all', () => {
    const ledger = createConsentLedger(undefined);
    ledger.remember(ORIGIN, 'persistent-storage', 'granted');
    expect(ledger.decision(ORIGIN, 'persistent-storage')).toBe('granted');
  });

  it('ignores a corrupt remembered value', () => {
    const store = stubStore();
    store.setItem(`${CONSENT_STORE_PREFIX}${ORIGIN}|persistent-storage`, 'maybe');
    expect(createConsentLedger(store).decision(ORIGIN, 'persistent-storage')).toBeUndefined();
  });
});

describe('the plan for a document’s declarations', () => {
  it('one entry per distinct name: gated ones pending or remembered, unsupported ones denied by construction, unknown ones denied', () => {
    const ledger = createConsentLedger(undefined);
    ledger.remember(ORIGIN, 'position-reporting', 'denied');
    const plan = planConsent(
      ['persistent-storage', 'persistent-storage', 'position-reporting', 'microphone', 'camera', 'network:https://x.example', 'bogus'],
      ORIGIN,
      ledger,
    );
    expect(plan).toEqual([
      { capability: 'persistent-storage', recognized: true, decision: 'pending' },
      { capability: 'position-reporting', recognized: true, decision: 'denied' },
      { capability: 'microphone', recognized: true, decision: 'unsupported' },
      { capability: 'camera', recognized: true, decision: 'unsupported' },
      { capability: 'network:https://x.example', recognized: true, decision: 'unsupported' },
      { capability: 'bogus', recognized: false, decision: 'unknown' },
    ]);
  });

  it('a remembered grant is granted without asking', () => {
    const ledger = createConsentLedger(undefined);
    ledger.remember(ORIGIN, 'persistent-storage', 'granted');
    expect(planConsent(['persistent-storage'], ORIGIN, ledger)).toEqual([
      { capability: 'persistent-storage', recognized: true, decision: 'granted' },
    ]);
  });
});
