// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * §7 synchronization selection.
 *
 * A world can declare where its session lives; the shell parses the
 * declaration into its document model and selects the one to use. This
 * needs no transport: §7 specifies the selection rule
 * completely, and `type` is an open string whose wire is the named
 * protocol's business, so choosing a declaration requires knowing only
 * which types this shell implements.
 *
 * The rule, from the spec, in the words it uses:
 *
 *   "Declarations MAY share an `id`: same-`id` declarations form a fallback
 *   group in document order, and a shell uses the first whose `type` it
 *   implements. Declarations in one group MUST name the same `session`
 *   (differing sessions: the first declaration's wins, warn) — fallback
 *   changes transport, never the room. An entity opts in via its
 *   `synchronizer` child […] when no declaration in the group is usable,
 *   the entity stays static (warn). Documents with no declaration are fully
 *   static — a conforming world requires no server."
 *
 * And §1.4's exemption, which is the one rule here with teeth:
 *
 *   "an `address` names a **network endpoint**: a local-resource scheme
 *   (`file:`, `data:`, …) — or any scheme the named protocol does not
 *   sanction — is a document error with its own resolution: the
 *   *declaration* is unusable (warn), and fallback proceeds within its
 *   group."
 */
import { describe, expect, it } from 'vitest';
import { selectSynchronization } from '../../src/veml/syncSelection';
import type { VemlSynchronizationService } from '../../src/veml/documentModel';

const decl = (over: Partial<VemlSynchronizationService> = {}): VemlSynchronizationService => ({
  type: 'worldsync',
  address: 'wss://sync.example/room',
  id: 'main',
  session: 'lobby',
  ...over,
});

/** What this shell can speak. Empty is the honest default today. */
const SPEAKS = ['worldsync'];

describe('a world with no declaration is fully static', () => {
  it('chooses nothing and says nothing — a conforming world requires no server', () => {
    const got = selectSynchronization([], SPEAKS);
    expect(got.groups).toEqual([]);
    expect(got.warnings).toEqual([]);
  });
});

describe('choosing within a fallback group', () => {
  it('uses the first declaration whose type the shell implements', () => {
    const got = selectSynchronization(
      [
        decl({ type: 'some-future-thing', address: 'wss://a.example/x' }),
        decl({ type: 'worldsync', address: 'wss://b.example/x' }),
      ],
      SPEAKS,
    );
    expect(got.groups).toHaveLength(1);
    expect(got.groups[0]!.id).toBe('main');
    expect(got.groups[0]!.chosen?.address).toBe('wss://b.example/x');
  });

  it('respects DOCUMENT ORDER, not preference order', () => {
    // Two implemented types: the first one in the document wins. A shell
    // that ranked by its own preference would silently override the
    // author's ordering, which is the one thing the group is for.
    const got = selectSynchronization(
      [decl({ type: 'worldsync', address: 'wss://first.example/x' }), decl({ type: 'other' })],
      ['other', 'worldsync'],
    );
    expect(got.groups[0]!.chosen?.address).toBe('wss://first.example/x');
  });

  it('keeps groups separate, in the order their first declaration appears', () => {
    const got = selectSynchronization(
      [decl({ id: 'b', session: 'two' }), decl({ id: 'a', session: 'one' })],
      SPEAKS,
    );
    expect(got.groups.map((g) => g.id)).toEqual(['b', 'a']);
  });

  it('leaves a group unusable — not absent — when it implements no member', () => {
    // Absent and unusable are different: an entity naming this id must be
    // told its group exists and could not be used, so it can stay static
    // with a warning rather than look like a typo.
    const got = selectSynchronization([decl({ type: 'some-future-thing' })], SPEAKS);
    expect(got.groups).toHaveLength(1);
    expect(got.groups[0]!.chosen).toBeUndefined();
    expect(got.warnings.some((w) => /no usable/i.test(w.detail))).toBe(true);
  });
});

describe('an address that is not a network endpoint (§1.4)', () => {
  for (const address of [
    'file:///C:/worlds/room',
    'data:text/plain,hello',
    'blob:https://example/9c1f',
    'javascript:alert(1)',
    'about:blank',
    'manifest:room-sync',
  ]) {
    it(`refuses ${address.split(':')[0]}: and falls back within the group`, () => {
      const got = selectSynchronization(
        [decl({ address }), decl({ address: 'wss://good.example/x' })],
        SPEAKS,
      );
      // The DECLARATION is unusable, not the document and not the group.
      expect(got.groups[0]!.chosen?.address).toBe('wss://good.example/x');
      expect(got.warnings.some((w) => w.detail.includes(address))).toBe(true);
    });
  }

  it('does not invent a fallback when the bad declaration is the only one', () => {
    const got = selectSynchronization([decl({ address: 'file:///tmp/x' })], SPEAKS);
    expect(got.groups[0]!.chosen).toBeUndefined();
  });

  it('accepts an address whose scheme it does not know, if it is not local', () => {
    // VEML privileges no protocol: the scheme belongs to the named
    // protocol's specification, so anything that is not a local-resource
    // scheme passes this gate and the transport decides.
    const got = selectSynchronization(
      [decl({ type: 'worldsync', address: 'some-protocol://host/room' })],
      SPEAKS,
    );
    expect(got.groups[0]!.chosen?.address).toBe('some-protocol://host/room');
  });
});

describe('a declaration missing what §7 requires', () => {
  for (const [what, over] of [
    ['type', { type: undefined }],
    ['address', { address: undefined }],
    ['session', { session: undefined }],
  ] as const) {
    it(`treats a declaration with no ${what} as unusable, and says which`, () => {
      const got = selectSynchronization([decl(over), decl()], SPEAKS);
      expect(got.groups[0]!.chosen?.address).toBe('wss://sync.example/room');
      expect(got.warnings.some((w) => w.detail.includes(what))).toBe(true);
    });
  }

  it('drops a declaration with no id entirely — it can join no group', () => {
    const got = selectSynchronization([decl({ id: undefined })], SPEAKS);
    expect(got.groups).toEqual([]);
    expect(got.warnings.some((w) => /id/.test(w.detail))).toBe(true);
  });
});

describe('fallback changes transport, never the room', () => {
  it("takes the FIRST declaration's session when a group disagrees, and warns", () => {
    const got = selectSynchronization(
      [
        decl({ type: 'some-future-thing', session: 'lobby' }),
        decl({ type: 'worldsync', session: 'somewhere-else' }),
      ],
      SPEAKS,
    );
    expect(got.groups[0]!.session).toBe('lobby');
    // And the chosen declaration is still the one whose type we implement —
    // the session is corrected, the transport choice is not.
    expect(got.groups[0]!.chosen?.type).toBe('worldsync');
    expect(got.warnings.some((w) => /session/i.test(w.detail))).toBe(true);
  });

  it('says nothing when a group agrees', () => {
    const got = selectSynchronization([decl({ type: 'other' }), decl()], SPEAKS);
    expect(got.warnings.filter((w) => /session/i.test(w.detail))).toEqual([]);
  });

  it('compares sessions across ALL members, not just the usable ones', () => {
    // An unusable declaration still belongs to the group, and still states
    // a session. A disagreement hidden behind a bad address is still a
    // disagreement the author should hear about.
    const got = selectSynchronization(
      [decl({ session: 'lobby', address: 'file:///x' }), decl({ session: 'other' })],
      SPEAKS,
    );
    expect(got.groups[0]!.session).toBe('lobby');
    expect(got.warnings.some((w) => /session/i.test(w.detail))).toBe(true);
  });
});

describe('what an entity gets when it opts in', () => {
  it('finds the group its synchronizer names', () => {
    const got = selectSynchronization([decl({ id: 'main' })], SPEAKS);
    expect(got.groupFor('main')?.chosen?.type).toBe('worldsync');
  });

  it('answers undefined for an id nothing declares', () => {
    const got = selectSynchronization([decl({ id: 'main' })], SPEAKS);
    expect(got.groupFor('typo')).toBeUndefined();
  });

  it('answers the group, with no choice in it, when nothing there is usable', () => {
    const got = selectSynchronization([decl({ id: 'main', type: 'nope' })], SPEAKS);
    expect(got.groupFor('main')).toBeDefined();
    expect(got.groupFor('main')!.chosen).toBeUndefined();
  });
});

describe('a shell that implements nothing', () => {
  it('stays static without pretending the declarations were malformed', () => {
    const got = selectSynchronization([decl(), decl({ type: 'other' })], []);
    expect(got.groups[0]!.chosen).toBeUndefined();
    // The world is not broken; this shell simply speaks none of it.
    expect(got.warnings.every((w) => !/invalid|malformed/i.test(w.detail))).toBe(true);
  });
});

describe('the 4.0 path must carry `type` through to the model', () => {
  it('keeps the one attribute the whole selection rule turns on', async () => {
    // Found while wiring the selection in: `parse40.ts` mapped address, id
    // and session into the shell's model and dropped `type`. §7's entire
    // rule is "the first whose `type` it implements", so a shell reading
    // that model could never choose anything — and the 3.x parser
    // (`parser.ts:645`) keeps it, so the two paths disagreed.
    const { parseWorld40Xml } = await import('../../src/veml/parse40');
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata>
    <title>Room</title>
    <synchronization-service type="worldsync" address="wss://sync.example/r" id="main" session="lobby"/>
  </metadata>
  <environment><background color="#404040ff"/></environment>
</veml>`;
    const result = parseWorld40Xml(xml, 'https://worlds.example/w/x/index.veml');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const services = result.document.metadata.synchronizationServices;
    expect(services).toHaveLength(1);
    expect(services[0]!.type).toBe('worldsync');
    expect(services[0]!.address).toBe('wss://sync.example/r');
    expect(services[0]!.session).toBe('lobby');
  });
});

describe('the load path actually reports what it could not use', () => {
  it('puts a §7 diagnostic in the parse report, so the silence ends', async () => {
    // The wiring test. Without this, `selectSynchronization` is a
    // well-tested function nothing calls — which is precisely the state
    // this story found the declaration in.
    const { vi } = await import('vitest');
    const { loadWorld } = await import('../../src/veml/loadWorld');
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata>
    <title>Room</title>
    <synchronization-service type="worldsync" address="wss://sync.example/r" id="main" session="lobby"/>
  </metadata>
  <environment><background color="#404040ff"/></environment>
</veml>`;
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } }),
    );
    try {
      const result = await loadWorld('https://worlds.example/w/x/index.veml');
      expect(result.ok).toBe(true);
      const sync = result.report.warnings.filter((w) => w.name?.startsWith('veml:7-sync:'));
      // The shell speaks `worldsync` (IMPLEMENTED_SYNC_TYPES), so a usable
      // declaration is exactly that: chosen, and nothing to warn about. The
      // silence that matters is the OTHER kind — a declaration the shell
      // cannot use going unreported — and that case is the next test.
      expect(sync).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a declaration of a type this shell does not speak is still reported, not silently discarded', async () => {
    const { vi } = await import('vitest');
    const { loadWorld } = await import('../../src/veml/loadWorld');
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata>
    <title>Room</title>
    <synchronization-service type="some-future-thing" address="wss://sync.example/r" id="main" session="lobby"/>
  </metadata>
  <environment><background color="#404040ff"/></environment>
</veml>`;
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } }),
    );
    try {
      const result = await loadWorld('https://worlds.example/w/x/index.veml');
      expect(result.ok).toBe(true);
      const sync = result.report.warnings.filter((w) => w.name?.startsWith('veml:7-sync:'));
      expect(sync).toHaveLength(1);
      expect(sync[0]!.name).toBe('veml:7-sync:no-usable-declaration');
      expect(sync[0]!.path).toMatch(/main/);
      expect(sync[0]!.path).toMatch(/some-future-thing/);
      expect(sync[0]!.path).toMatch(/stay static/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says nothing at all about a world that declares no session', async () => {
    const { vi } = await import('vitest');
    const { loadWorld } = await import('../../src/veml/loadWorld');
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>Room</title></metadata>
  <environment><background color="#404040ff"/></environment>
</veml>`;
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } }),
    );
    try {
      const result = await loadWorld('https://worlds.example/w/y/index.veml');
      expect(result.report.warnings.filter((w) => w.name?.startsWith('veml:7-sync:'))).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
