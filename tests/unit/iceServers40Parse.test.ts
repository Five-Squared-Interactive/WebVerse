// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `ice-servers` on a `synchronization-service` (VEML 4.0 §7) is carried from
 * the document to the chosen declaration verbatim, and absent stays absent.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';
import { chooseSession, IMPLEMENTED_SYNC_TYPES, selectSynchronization } from '../../src/veml/syncSelection';

const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const WORLD = (attrs: string): string => `<veml xmlns="${NS}" version="4.0">
  <metadata>
    <title>t</title>
    <synchronization-service type="worldsync" address="wss://rv.example/" id="main" session="lobby"${attrs}/>
  </metadata>
  <environment><entry-point id="default"><position x="0" y="0" z="0"/></entry-point></environment>
</veml>`;

describe('ice-servers on the synchronization declaration', () => {
  it('is carried to the chosen declaration verbatim, and is a known attribute', () => {
    const list = 'stun:a.example:3478 turn:u:p@relay.example:3478';
    const r = parseWorld40Xml(WORLD(` ice-servers="${list}"`), 'https://w.example/i.veml');
    if (!r.ok) throw new Error('parse failed');
    expect(r.document.metadata.synchronizationServices[0]).toMatchObject({ iceServers: list });
    // Nothing in the report mentions the attribute: it is known, not an unknown-attribute warning.
    expect(JSON.stringify(r.report)).not.toMatch(/ice-servers/);
    const chosen = chooseSession(selectSynchronization(r.document.metadata.synchronizationServices, IMPLEMENTED_SYNC_TYPES));
    expect(chosen?.iceServers).toBe(list);
  });

  it('absent stays absent', () => {
    const r = parseWorld40Xml(WORLD(''), 'https://w.example/i.veml');
    if (!r.ok) throw new Error('parse failed');
    expect(r.document.metadata.synchronizationServices[0]?.iceServers).toBeUndefined();
    const chosen = chooseSession(selectSynchronization(r.document.metadata.synchronizationServices, IMPLEMENTED_SYNC_TYPES));
    expect(chosen?.iceServers).toBeUndefined();
  });
});
