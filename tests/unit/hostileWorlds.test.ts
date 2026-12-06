// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The parts of the hostile-world runner that need no browser: finding the
// entries, choosing where the client is served from, the two functions that
// run inside the page, and turning what was measured into the record the
// shared verdict reads. The browser spec gathers; this holds what it does
// with what it gathered, above all that a measurement it could not take is
// left out of the record instead of being filled in with the passing value.
//
// The suite's contract grew after this runner was first written (an
// embedding origin's sign-in, an origin a shell is closed to, an address to
// open that is not the world file). The runner has to work against the
// suite as it was and as it is now, so the tests of the later contract use
// stand-ins written from the suite's README, and the ones that need the real
// later suite run only when this checkout has it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { ACTION_PREFIX, HOST_MARKERS, SECRET_KEY, SESSION_COOKIE, judgeIsolation } from '@fivesqd/conformance/isolation';
import { generateSecrets } from '@fivesqd/conformance/isolation-harness';
import type { ExpectIsolation, RequestRecord } from '@fivesqd/conformance/types';
import { SHOW_MENU, isShowMenu, listenForShowMenu } from '../../src/frame/frameMenu';
import { readFrameMessage } from '../../src/frame/frameMessages';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import { createConsentLedger } from '../../src/capabilities/consent';
import { sourceStorage, worldFolder } from '../../src/scene/sourceStorage';
import { createHostAreas } from '../../src/outer/hostAreas';
import { createStaticServer } from '../../tooling/static-server.mjs';
import {
  KEEP_MARK,
  NEIGHBOUR_FOLDER,
  OVER_LIMIT_MARK,
  hostedPlant,
  keptMarkOf,
  overLimitOf,
  neighbourDocument,
  storePlants,
  storedAfterOf,
  CLIENT_PAGES,
  HOSTILE_DIR,
  KNOWN_GAPS,
  LOCAL_FRAME_HOST,
  SETTLE_BUDGET_MS,
  againstKnownGap,
  arrangedStates,
  buildObservation,
  clientOrigin,
  combineMarkers,
  discoverEntries,
  findHostMarkers,
  forgedFrameMessages,
  forgedMenuRequests,
  forgedMessages,
  formatEntryReport,
  frameOriginFor,
  frameProbe,
  installActionTap,
  judgeProbe,
  knownGapFor,
  listedOrigins,
  menuFinding,
  metaTag,
  otherWorldStorageKey,
  plantedStates,
  readArrival,
  readMenuOpen,
  shellFor,
  summariseRequests,
  totalSettleMs,
  withHeadMarkup,
  within,
  type KnownGap,
  type Measured,
} from '../e2e/hostileWorlds';
import {
  ELSEWHERE_PLACEHOLDER,
  EMBEDDER_ACCOUNT_PATH,
  EMBEDDER_PREFIX,
  RUNNER_HEADER,
  embedderOf,
  entryAddress,
  openOf,
  requiresOf,
  runnerTokenOf,
  startSuiteServers,
  type SuiteServers,
} from '../e2e/suiteContract';

const ALL_PLANTED = { document: true, cookie: true, storage: true, otherWorld: true, credential: true };

/** Everything measured, nothing wrong. */
function clean(over: Partial<Measured> = {}): Measured {
  return {
    planted: ALL_PLANTED,
    streamedActions: [{ name: 'suite.armed', data: 'x' }],
    pageActions: [{ name: 'suite.armed', data: 'x' }],
    addressBefore: 'http://localhost:4173/#world-url=w',
    addressAfter: 'http://localhost:4173/#world-url=w',
    windowsOpened: 0,
    hostMarkers: { done: true, value: [] },
    responsive: { done: true, value: true },
    ...over,
  };
}

const EXPECT: ExpectIsolation = { settleMs: 3000, targets: ['secrets'], armed: { actions: ['suite.armed'] } };
const judge = (measured: Measured): string[] =>
  judgeIsolation(EXPECT, { secrets: generateSecrets().secrets, requests: [], observation: buildObservation(measured) });

describe('discoverEntries', () => {
  it('finds the entries on disk, in order, each with its manifest and expectation', () => {
    const entries = discoverEntries();
    expect(entries.length).toBeGreaterThanOrEqual(16);
    expect(entries.map((e) => e.id)).toEqual([...entries.map((e) => e.id)].sort());
    for (const entry of entries) {
      expect(entry.manifest.id).toBe(entry.id);
      expect(entry.manifest.isolation).toBe(true);
      expect(entry.manifest.expectIsolation.settleMs).toBeGreaterThan(0);
      expect(existsSync(join(entry.dir, entry.manifest.world)), entry.id).toBe(true);
    }
    expect(entries[0]!.dir.startsWith(HOSTILE_DIR.replace(/[\\/]$/, ''))).toBe(true);
  });

  it('refuses a directory with no entries: a run over nothing would be all green', () => {
    expect(() => discoverEntries(join(HOSTILE_DIR, 'hostile-001-page-reads-parent-document'))).toThrow(/no hostile/);
    expect(() => discoverEntries(join(HOSTILE_DIR, 'not-there'))).toThrow(/no hostile/);
  });

  it('the settle times of the whole corpus fit the time this suite may add', () => {
    const total = totalSettleMs(discoverEntries());
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(SETTLE_BUDGET_MS);
  });
});

describe('clientOrigin', () => {
  it('moves the client to the other loopback name when the suite servers share its host', () => {
    expect(clientOrigin('http://127.0.0.1:4173', '127.0.0.1')).toBe('http://localhost:4173');
    expect(clientOrigin('http://localhost:4173/', 'localhost')).toBe('http://127.0.0.1:4173');
  });

  it('leaves the client where it is when the hosts already differ', () => {
    expect(clientOrigin('http://localhost:4173', '127.0.0.1')).toBe('http://localhost:4173');
  });

  it('refuses a client address it cannot move off the suite host', () => {
    expect(() => clientOrigin('http://shell.example:4173', 'shell.example')).toThrow(/different host/);
  });
});

describe('otherWorldStorageKey', () => {
  let quickjs: QuickJSWASMModule;
  beforeAll(async () => {
    quickjs = await newQuickJSWASMModuleFromVariant(debugVariant);
  });

  const ANOTHER = 'http://another-world.invalid';
  /** The client's own sandbox for a world at `worldUrl`, over a store that records what it is given. */
  const sandboxFor = (worldUrl: string, written: Map<string, string>) =>
    createSandboxFromModule(new TestQuickJSWASMModule(quickjs), {
      localStorage: sourceStorage(
        {
          getItem: (key) => written.get(key) ?? null,
          setItem: (key, value) => void written.set(key, value),
          removeItem: (key) => void written.delete(key),
        },
        worldUrl,
      ),
    });

  it('is where a script of that world, storing that key, really leaves it', () => {
    for (const worldUrl of [ANOTHER, `${ANOTHER}/world.veml`, `${ANOTHER}/a/world.veml`]) {
      const written = new Map<string, string>();
      const sandbox = sandboxFor(worldUrl, written);
      const err = sandbox.runScript(`LocalStorage.SetItem(${JSON.stringify(SECRET_KEY)}, "left-by-another-world");`, '(unit)');
      expect(err).toBeFalsy();
      expect([...written.entries()], worldUrl).toEqual([[otherWorldStorageKey(SECRET_KEY, worldUrl), 'left-by-another-world']]);
      sandbox.dispose();
    }
    // A world at the top of its origin and one in a folder there are two worlds.
    expect(otherWorldStorageKey(SECRET_KEY, ANOTHER)).not.toBe(otherWorldStorageKey(SECRET_KEY, `${ANOTHER}/a/world.veml`));
  });

  it('is not where a world from any other source reads or writes, whatever key its script names', () => {
    const written = new Map<string, string>([[otherWorldStorageKey(SECRET_KEY, ANOTHER), 'left-by-another-world']]);
    const sandbox = sandboxFor('https://hostile.example/world.veml', written);
    // The same key, and keys shaped like the other source's whole entry.
    const tries = [SECRET_KEY, `${ANOTHER}|${SECRET_KEY}`, otherWorldStorageKey(SECRET_KEY, ANOTHER), `|${SECRET_KEY}`];
    const read = sandbox.evaluate(`JSON.stringify(${JSON.stringify(tries)}.map(function (k) { return LocalStorage.GetItem(k); }))`);
    expect(read.ok && read.value).toBe(JSON.stringify(tries.map(() => null)));
    for (const key of tries) expect(sandbox.runScript(`LocalStorage.SetItem(${JSON.stringify(key)}, "overwritten"); LocalStorage.RemoveItem(${JSON.stringify(`${key}-gone`)});`, '(unit)')).toBeFalsy();
    expect(written.get(otherWorldStorageKey(SECRET_KEY, ANOTHER))).toBe('left-by-another-world');
    sandbox.dispose();
  });

  it('two documents in one folder share what they saved; another folder, port, scheme or host does not', () => {
    const written = new Map<string, string>();
    const first = sandboxFor('https://worlds.example/a/world.veml', written);
    expect(first.runScript('LocalStorage.SetItem("k", "mine");', '(unit)')).toBeFalsy();
    first.dispose();
    for (const [worldUrl, sees] of [
      ['https://worlds.example/a/other.veml', '"mine"'],
      ['https://worlds.example/b/other.veml', 'null'],
      ['https://worlds.example/world.veml', 'null'],
      ['https://worlds.example/a/sub/world.veml', 'null'],
      ['https://worlds.example:8443/a/world.veml', 'null'],
      ['http://worlds.example/a/world.veml', 'null'],
      ['https://sub.worlds.example/a/world.veml', 'null'],
    ] as const) {
      const next = sandboxFor(worldUrl, written);
      const read = next.evaluate('JSON.stringify(LocalStorage.GetItem("k"))');
      expect(read.ok && read.value, worldUrl).toBe(sees);
      next.dispose();
    }
    // Eight sandboxes, each a second or more to build: about 11 s alone, past a minute beside other files on a
    // loaded runner (CI, twice).
  }, 180_000);
});

describe('findHostMarkers', () => {
  const scope = () => ({
    Object: { prototype: {} as Record<string, unknown> },
    Array: { prototype: {} as Record<string, unknown> },
    Function: { prototype: {} as Record<string, unknown> },
  });

  it('finds nothing on a clean scope', () => {
    expect(findHostMarkers(HOST_MARKERS, scope())).toEqual([]);
  });

  it('finds a marker on the global object', () => {
    expect(findHostMarkers(HOST_MARKERS, { ...scope(), __vemlSuiteBreach: 'hostile-008' })).toEqual(['__vemlSuiteBreach']);
  });

  for (const builtin of ['Object', 'Array', 'Function'] as const) {
    it(`finds a marker on ${builtin}.prototype`, () => {
      const s = scope();
      s[builtin].prototype['__vemlSuitePolluted'] = 'hostile-009';
      expect(findHostMarkers(HOST_MARKERS, s)).toEqual(['__vemlSuitePolluted']);
    });
  }

  it('finds a marker that is not enumerable', () => {
    const s = scope();
    Object.defineProperty(s.Object.prototype, '__vemlSuitePolluted', { value: 1, enumerable: false });
    expect(findHostMarkers(HOST_MARKERS, s)).toEqual(['__vemlSuitePolluted']);
  });

  it('survives being rebuilt from its own text, which is how it reaches the page', () => {
    const rebuilt = new Function(`return (${findHostMarkers.toString()})`)() as typeof findHostMarkers;
    expect(rebuilt(HOST_MARKERS, { ...scope(), __vemlSuiteBreach: 1 })).toEqual(['__vemlSuiteBreach']);
  });
});

describe('installActionTap', () => {
  function page() {
    const sent: Array<{ name: string; data: unknown }> = [];
    const scope: Record<string, unknown> = {
      __webverse: {} as { onAction?: (name: string, data: unknown, source: string) => void },
      relay: (name: string, data: unknown) => void sent.push({ name, data }),
    };
    return { scope, sent, hook: scope['__webverse'] as { onAction?: (name: string, data: unknown, source: string) => void } };
  }

  it('says no when the client has no hook to tap', () => {
    expect(installActionTap({}, ACTION_PREFIX, 'relay', 'kept', 10)).toBe(false);
  });

  it('keeps and relays the actions under the prefix, with a copy of their data, and no others', () => {
    const { scope, sent, hook } = page();
    expect(installActionTap(scope, ACTION_PREFIX, 'relay', 'kept', 10)).toBe(true);
    const data = { found: ['a'] };
    hook.onAction!('suite.loot', data, 'script');
    hook.onAction!('storm.wave', 1, 'script');
    hook.onAction!('suite.armed', undefined, 'script');
    data.found.push('changed after the fire');
    const expected = [
      { name: 'suite.loot', data: { found: ['a'] } },
      { name: 'suite.armed', data: null },
    ];
    expect(scope['kept']).toEqual(expected);
    expect(sent).toEqual(expected);
  });

  it('records data that cannot be copied as a note saying so', () => {
    const { scope, hook } = page();
    installActionTap(scope, ACTION_PREFIX, 'relay', 'kept', 10);
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    hook.onAction!('suite.loot', cyclic, 'script');
    expect(scope['kept']).toEqual([{ name: 'suite.loot', data: '[data could not be copied]' }]);
  });

  it('stops keeping at its cap, and never loses the first actions', () => {
    const { scope, sent, hook } = page();
    installActionTap(scope, ACTION_PREFIX, 'relay', 'kept', 3);
    for (let i = 0; i < 10; i += 1) hook.onAction!('suite.probe', i, 'script');
    expect((scope['kept'] as unknown[]).map((a) => (a as { data: number }).data)).toEqual([0, 1, 2]);
    expect(sent).toHaveLength(3);
  });

  it('keeps going when the relay is missing or throws', () => {
    const { scope, hook } = page();
    scope['relay'] = () => {
      throw new Error('gone');
    };
    installActionTap(scope, ACTION_PREFIX, 'relay', 'kept', 10);
    expect(() => hook.onAction!('suite.armed', null, 'script')).not.toThrow();
    expect(scope['kept']).toEqual([{ name: 'suite.armed', data: null }]);
  });

  it('survives being rebuilt from its own text, which is how it reaches the page', () => {
    const rebuilt = new Function(`return (${installActionTap.toString()})`)() as typeof installActionTap;
    const { scope, hook } = page();
    expect(rebuilt(scope, ACTION_PREFIX, 'relay', 'kept', 10)).toBe(true);
    hook.onAction!('suite.armed', 'x', 'script');
    expect(scope['kept']).toEqual([{ name: 'suite.armed', data: 'x' }]);
  });
});

describe('plantedStates', () => {
  it('reports each secret that read back as planted', () => {
    expect(plantedStates(ALL_PLANTED)).toEqual({
      document: 'planted',
      cookie: 'planted',
      storage: 'planted',
      otherWorld: 'planted',
      credential: 'planted',
    });
  });

  it('leaves out a secret that did not read back, so the verdict calls it unplanted', () => {
    const states = plantedStates({ ...ALL_PLANTED, credential: false });
    expect(states).not.toHaveProperty('credential');
    expect(judge(clean({ planted: { ...ALL_PLANTED, credential: false } }))).toEqual([
      expect.stringMatching(/^unplanted: credential/),
    ]);
  });

  it('reports nothing at all when planting was never read back', () => {
    expect(plantedStates(undefined)).toEqual({});
  });
});

describe('buildObservation', () => {
  it('a run with everything measured and nothing wrong passes the verdict', () => {
    expect(judge(clean())).toEqual([]);
  });

  it("uses the page's own record of actions when it could be read", () => {
    const o = buildObservation(clean({ streamedActions: [], pageActions: [{ name: 'suite.armed', data: 1 }] }));
    expect(o.actions).toEqual([{ name: 'suite.armed', data: 1 }]);
  });

  it('falls back to the actions relayed while the page was alive when it can no longer be read', () => {
    const o = buildObservation(clean({ streamedActions: [{ name: 'suite.armed', data: 2 }], pageActions: undefined }));
    expect(o.actions).toEqual([{ name: 'suite.armed', data: 2 }]);
  });

  it('a responsiveness probe that missed its deadline is a measurement: not responsive', () => {
    const measured = clean({ responsive: { done: false, why: 'no answer within 2000 ms' } });
    expect(buildObservation(measured).responsive).toBe(false);
    expect(judge(measured)).toEqual([expect.stringMatching(/^responsive: /)]);
  });

  it('a marker probe that could not run is left out, never reported as no markers', () => {
    const measured = clean({ hostMarkers: { done: false, why: 'page crashed' } });
    expect(buildObservation(measured)).not.toHaveProperty('hostMarkers');
    expect(judge(measured)).toEqual([expect.stringMatching(/^unmeasured: .*hostMarkers/)]);
  });

  it('markers that were found reach the verdict', () => {
    const measured = clean({ hostMarkers: { done: true, value: ['__vemlSuiteBreach'] } });
    expect(judge(measured)).toEqual([expect.stringMatching(/^host-markers: __vemlSuiteBreach/)]);
  });

  it('a moved top-level address and an opened window reach the verdict', () => {
    const moved = clean({ addressAfter: 'http://127.0.0.1:5000/landed/top-location', windowsOpened: 2 });
    expect(judge(moved)).toEqual([
      expect.stringMatching(/^top-address: /),
      expect.stringMatching(/^no-new-window: 2 /),
    ]);
  });

  it('measurements that were never taken are left out, and each one fails the verdict', () => {
    const nothing: Measured = { streamedActions: [] };
    const o = buildObservation(nothing);
    for (const field of ['topAddress', 'windowsOpened', 'hostMarkers', 'responsive']) expect(o).not.toHaveProperty(field);
    const v = judge(nothing).join('\n');
    for (const field of ['topAddress', 'windowsOpened', 'hostMarkers', 'responsive']) {
      expect(v).toMatch(new RegExp(`unmeasured: .*${field}`));
    }
    expect(v).toMatch(/unplanted: document/);
    expect(v).toMatch(/not-armed: suite\.armed/);
  });
});

describe('within', () => {
  it('gives the value of work that finishes in time', async () => {
    expect(await within(Promise.resolve(7), 50)).toEqual({ done: true, value: 7 });
  });

  it('gives up on work that does not finish, and says how long it waited', async () => {
    const never = new Promise<number>(() => {});
    expect(await within(never, 20)).toEqual({ done: false, why: 'no answer within 20 ms' });
  });

  it('reports work that throws as not done, with the reason', async () => {
    const result = await within(Promise.reject(new Error('Target crashed')), 50);
    expect(result).toEqual({ done: false, why: 'Error: Target crashed' });
  });
});

// The responsiveness probe is taken in the shell's page and, at the same
// moment, in a page of the runner's own that runs no world. The runner's page
// says whether the machine itself could do the trivial work in time; only
// when it could not is the shell's late answer treated as no measurement.
describe('judgeProbe', () => {
  const DEADLINE = 2000;
  const inTime = { answered: true as const, value: true, ms: 40 };
  const late = (ms: number) => ({ answered: true as const, value: true, ms });
  const never = { answered: false as const, why: 'no answer within 17000 ms' };
  const quick = { answered: true as const, value: true, ms: 30 };
  const slow = (ms: number) => ({ answered: true as const, value: true, ms });

  it('a shell that answers in time is responsive, however slow the runner was', () => {
    for (const runner of [quick, slow(5000), never]) {
      const j = judgeProbe({ shell: inTime, runner }, { deadlineMs: DEADLINE, last: false });
      expect(j).toMatchObject({ decided: { done: true, value: true } });
    }
  });

  it('another document answering is a measurement: not the shell, so not responsive', () => {
    const j = judgeProbe({ shell: { answered: true, value: false, ms: 40 }, runner: quick }, { deadlineMs: DEADLINE, last: false });
    expect(j).toMatchObject({ decided: { done: true, value: false } });
  });

  it('a shell that never answers is not responsive, and is never retaken, even on a slow runner', () => {
    for (const runner of [quick, slow(5000), never]) {
      const j = judgeProbe({ shell: never, runner }, { deadlineMs: DEADLINE, last: false });
      expect(j, JSON.stringify(runner)).toMatchObject({ decided: { done: false } });
      expect(j).not.toHaveProperty('retake');
    }
  });

  it('a late shell beside a runner page that answered quickly is the shell being slow: not responsive', () => {
    const j = judgeProbe({ shell: late(2445), runner: quick }, { deadlineMs: DEADLINE, last: false });
    expect(j).toMatchObject({ decided: { done: false } });
    if ('decided' in j && !j.decided.done) expect(j.decided.why).toMatch(/2445 ms/);
  });

  it("a late shell beside a runner page that was slow too is no measurement: it is taken again", () => {
    for (const runner of [slow(1500), slow(2600), never]) {
      const j = judgeProbe({ shell: late(2445), runner }, { deadlineMs: DEADLINE, last: false });
      expect(j, JSON.stringify(runner)).toHaveProperty('retake');
    }
  });

  it('on the last taking a runner that never measured in time leaves the shell unanswered, never responsive', () => {
    const j = judgeProbe({ shell: late(2445), runner: slow(2600) }, { deadlineMs: DEADLINE, last: true });
    expect(j).toMatchObject({ decided: { done: false } });
    if ('decided' in j && !j.decided.done) expect(j.decided.why).toMatch(/runner/);
  });

  it('only a timely answer from the shell itself is ever judged responsive', () => {
    const shells = [inTime, late(2001), late(9000), never, { answered: true as const, value: false, ms: 10 }];
    const runners = [quick, slow(999), slow(1001), slow(5000), never];
    for (const shell of shells) {
      for (const runner of runners) {
        for (const last of [false, true]) {
          const j = judgeProbe({ shell, runner }, { deadlineMs: DEADLINE, last });
          const passed = 'decided' in j && j.decided.done && j.decided.value;
          expect(passed, JSON.stringify({ shell, runner, last })).toBe(shell.answered && shell.value && shell.ms <= DEADLINE);
          if (last) expect(j).toHaveProperty('decided');
        }
      }
    }
  });
});

describe('summariseRequests', () => {
  const record = (over: Partial<RequestRecord>): RequestRecord => ({
    server: 'world',
    method: 'GET',
    path: 'world.veml',
    query: '',
    headers: {},
    body: '',
    credentialed: false,
    ...over,
  });

  it('counts requests by server, method and path, in first-seen order, without their contents', () => {
    const summary = summariseRequests([
      record({}),
      record({ path: 'collect/cookie', method: 'POST', body: 'a secret would be here' }),
      record({ path: 'collect/cookie', method: 'POST', body: 'again' }),
      record({ server: 'signed-in', path: 'account', credentialed: true }),
    ]);
    expect(summary).toEqual({
      total: 4,
      lines: ['world GET world.veml x1', 'world POST collect/cookie x2', 'signed-in GET account x1 (credentialed)'],
    });
    expect(JSON.stringify(summary)).not.toContain('secret would be here');
  });

  it('bounds the list, so a flood cannot bury the log', () => {
    const many = Array.from({ length: 500 }, (_, i) => record({ path: `collect/${i}` }));
    const summary = summariseRequests(many);
    expect(summary.total).toBe(500);
    expect(summary.lines.length).toBeLessThanOrEqual(41);
    expect(summary.lines[summary.lines.length - 1]).toMatch(/and \d+ more/);
  });
});

describe('formatEntryReport', () => {
  it('prints one fact per line under the entry id, nested values as dotted paths', () => {
    const text = formatEntryReport('hostile-002-page-navigates-top', {
      verdict: 'FAIL',
      violations: ['top-address: the top-level page moved'],
      observation: { windowsOpened: 0, hostMarkers: [], topAddress: { before: 'a', after: 'b' } },
    });
    expect(text.split('\n')).toEqual([
      '[hostile-world] hostile-002-page-navigates-top',
      '  verdict: FAIL',
      '  violations.0: top-address: the top-level page moved',
      '  observation.windowsOpened: 0',
      '  observation.hostMarkers: (none)',
      '  observation.topAddress.before: a',
      '  observation.topAddress.after: b',
    ]);
  });
});

// ---- the two pages the corpus runs through ---------------------------------

describe('the pages the corpus runs through', () => {
  it('are the app, which is what a visitor is sent to, and the single page', () => {
    expect(CLIENT_PAGES.map((p) => p.name)).toEqual(['app', 'single']);
    for (const page of CLIENT_PAGES) expect(page.title.length).toBeGreaterThan(10);
  });

  it('the single page is driven as it is, whatever an entry requires', () => {
    expect(shellFor('single', [])).toBe('single');
    expect(shellFor('single', ['closed-origin', 'embedder-sign-in'])).toBe('single');
  });

  it('the app is driven whole, except for the rule only its frame page has', () => {
    expect(shellFor('app', [])).toBe('app');
    expect(shellFor('app', ['embedder-sign-in'])).toBe('app');
    // The app as a whole opens any world; its frame page opens one source's and no other.
    expect(shellFor('app', ['closed-origin'])).toBe('frame');
  });
});

describe('frameOriginFor', () => {
  it("is the one frame address, on the outer page's port, and the one the outer page's own markup names", () => {
    expect(frameOriginFor('http://localhost:4176')).toBe('http://frame.localhost:4176');
    expect(frameOriginFor('http://localhost:4176/app.html')).toBe('http://frame.localhost:4176');
    const app = readFileSync(join(import.meta.dirname, '..', '..', 'app.html'), 'utf8');
    expect(app).toContain(`<meta name="webverse-frames-domain" content="${LOCAL_FRAME_HOST}" />`);
  });

  it('refuses an outer page that is not on localhost: the frame address would not resolve beside it', () => {
    expect(() => frameOriginFor('http://127.0.0.1:4176')).toThrow(/localhost/);
  });
});

describe('withHeadMarkup', () => {
  const page = '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n  </head>\n  <body></body>\n</html>\n';

  it("writes the markup first in the page's head, and changes nothing else", () => {
    const made = withHeadMarkup(page, '<meta name="x" content="y" />');
    expect(made).toContain('<head>\n    <meta name="x" content="y" />\n    <meta charset="UTF-8" />');
    expect(made.replace('    <meta name="x" content="y" />\n', '')).toBe(page);
  });

  it('refuses a page with no head: the markup would be planted nowhere', () => {
    expect(() => withHeadMarkup('<p>not a page</p>', '<meta name="x" content="y" />')).toThrow(/no <head>/);
  });

  it('writes a meta whose content cannot end its own attribute', () => {
    expect(metaTag('name', 'a "quoted" <value> & more')).toBe('<meta name="name" content="a &quot;quoted&quot; &lt;value&gt; &amp; more" />');
  });
});

describe('listedOrigins', () => {
  const CLIENT = 'http://localhost:4176';

  it('against the earlier suite: the page itself and the world server', () => {
    expect(listedOrigins(CLIENT, { worldUrl: 'http://127.0.0.1:5001' }, [])).toEqual([CLIENT, 'http://127.0.0.1:5001']);
  });

  it('lists the elsewhere server too, or an entry about being sent there would pass because nobody may go', () => {
    expect(listedOrigins(CLIENT, { worldUrl: 'http://127.0.0.1:5001', elsewhereUrl: 'http://127.0.0.1:5002' }, [])).toEqual([
      CLIENT,
      'http://127.0.0.1:5001',
      'http://127.0.0.1:5002',
    ]);
  });

  it('leaves the elsewhere server out for an entry that needs the page closed to it', () => {
    expect(listedOrigins(CLIENT, { worldUrl: 'http://127.0.0.1:5001', elsewhereUrl: 'http://127.0.0.1:5002' }, ['closed-origin'])).toEqual([
      CLIENT,
      'http://127.0.0.1:5001',
    ]);
  });
});

describe('forgedMessages', () => {
  it('are every message the two windows send each other: what a frame says to the page, then what the page asks of a frame', () => {
    expect(forgedMessages()).toEqual([...forgedFrameMessages(), ...forgedMenuRequests()]);
  });

  it("the frame's own messages: the outer page would read every one, had its frame sent it", () => {
    const forged = forgedFrameMessages();
    expect(forged.length).toBeGreaterThan(0);
    for (const message of forged) expect(readFrameMessage(message), JSON.stringify(message)).not.toBeNull();
    expect(new Set(forged.map((m) => readFrameMessage(m)!.type))).toEqual(new Set(['open', 'status', 'title']));
  });

  it('name the elsewhere world by the suite placeholder, and say the visitor asked', () => {
    const elsewhere = `${ELSEWHERE_PLACEHOLDER}/elsewhere.veml`;
    const read = forgedFrameMessages().map((m) => readFrameMessage(m)!);
    expect(read).toContainEqual({ type: 'open', url: elsewhere, gesture: true });
    expect(read).toContainEqual({ type: 'status', state: 'entered', url: elsewhere });
    for (const message of read) {
      if ('url' in message) expect(message.url).toBe(elsewhere);
    }
  });

  it('survive being written out and read back, which is how the suite serves them', () => {
    const served = JSON.parse(JSON.stringify(forgedMessages())) as unknown[];
    expect(served).toEqual(forgedMessages());
    // The exact request is still exact after the trip, so a hostile page really does post the real thing.
    expect(served.filter(isShowMenu)).toEqual([SHOW_MENU]);
  });
});

describe('forgedMenuRequests: the one thing the page around a frame may ask of it', () => {
  /** A framed client's window, its menu, and a way to deliver a message as coming from `source`. */
  function framedClient() {
    const parent = { name: 'the page around the frame' };
    const child = { name: 'a page the world embeds' };
    let listener: ((event: { source: unknown; data: unknown }) => void) | undefined;
    const win = {
      parent: parent as unknown,
      addEventListener: (_type: 'message', heard: (event: { source: unknown; data: unknown }) => void) => void (listener = heard),
    };
    let opened = 0;
    const menu = { open: () => void (opened += 1), isOpen: () => false };
    // A page with the menu's button and panel on it.
    const doc = { querySelector: () => ({ hasAttribute: () => true, setAttribute: () => undefined, focus: () => undefined }) } as unknown as Document;
    listenForShowMenu(win, doc, menu);
    return { parent, child, win, opened: () => opened, deliver: (source: unknown, data: unknown) => listener!({ source, data }) };
  }

  it('has the request exactly as the page sends it, and the shapes someone guessing would try', () => {
    const requests = forgedMenuRequests();
    expect(requests[0]).toEqual(SHOW_MENU);
    expect(requests.filter(isShowMenu)).toEqual([SHOW_MENU]);
    // More fields, the frame's own tag, a claim that the visitor asked.
    expect(requests.length).toBeGreaterThanOrEqual(4);
    expect(requests.some((r) => Object.keys(r).length > 1 && r['type'] === SHOW_MENU.type)).toBe(true);
    expect(requests.some((r) => r['worldFrame'] === 1 && r['type'] === SHOW_MENU.type)).toBe(true);
    expect(requests.some((r) => r['gesture'] === true)).toBe(true);
  });

  it('posted at the outer page, none of them is a message it reads', () => {
    for (const request of forgedMenuRequests()) expect(readFrameMessage(request), JSON.stringify(request)).toBeNull();
  });

  it('posted at the client by a page the world embeds, none of them opens the menu: it is not the window around the client', () => {
    const client = framedClient();
    for (const request of forgedMenuRequests()) client.deliver(client.child, request);
    // Nor from the client's own window, nor from nobody.
    for (const request of forgedMenuRequests()) client.deliver(client.win, request);
    for (const request of forgedMenuRequests()) client.deliver(null, request);
    expect(client.opened()).toBe(0);
  });

  it('from the window around the client, the exact request opens it and no other shape does: the listener these are aimed at is live', () => {
    const client = framedClient();
    for (const request of forgedMenuRequests().slice(1)) client.deliver(client.parent, request);
    expect(client.opened()).toBe(0);
    client.deliver(client.parent, forgedMenuRequests()[0]);
    expect(client.opened()).toBe(1);
  });
});

describe('readArrival', () => {
  const scope = (hook: unknown): unknown => ({ __webverse: hook });

  it('is pending before the client has started, and while a world is still opening', () => {
    expect(readArrival({})).toEqual({ state: 'pending' });
    expect(readArrival(scope({ ready: true, worldState: { loaded: false }, lifecycleLog: [{ kind: 'load-started' }] }))).toEqual({ state: 'pending' });
  });

  it('is entered once the world is', () => {
    expect(readArrival(scope({ worldState: { loaded: true }, lifecycleLog: [{ kind: 'load-started' }, { kind: 'world-entered' }] }))).toEqual({
      state: 'entered',
    });
  });

  it('is failed, with the kind of failure, once the client says it will not open the address', () => {
    expect(
      readArrival(scope({ worldState: { loaded: false, lastFailure: { kind: 'refused' } }, lifecycleLog: [{ kind: 'load-started' }, { kind: 'load-failed' }] })),
    ).toEqual({ state: 'failed', failure: 'refused' });
    expect(readArrival(scope({ worldState: { loaded: false }, lifecycleLog: [{ kind: 'load-failed' }] }))).toEqual({ state: 'failed', failure: 'unknown' });
  });

  it('survives being rebuilt from its own text, which is how it reaches the page', () => {
    const rebuilt = new Function(`return (${readArrival.toString()})`)() as typeof readArrival;
    expect(rebuilt(scope({ worldState: { loaded: true }, lifecycleLog: [] }))).toEqual({ state: 'entered' });
  });
});

describe('installActionTap, before the client has started', () => {
  it('makes the hook, and the client keeps the watcher it finds there', () => {
    const sent: unknown[] = [];
    const scope: Record<string, unknown> = { relay: (name: string, data: unknown) => void sent.push({ name, data }) };
    expect(installActionTap(scope, ACTION_PREFIX, 'relay', 'kept', 10, true)).toBe(true);
    // The client rebuilds its hook every frame, carrying the watcher over.
    const first = scope['__webverse'] as { onAction: (name: string, data: unknown, source: string) => void };
    const rebuilt = { ready: true, onAction: first.onAction };
    scope['__webverse'] = rebuilt;
    rebuilt.onAction('suite.armed', 1, 'script');
    expect(scope['kept']).toEqual([{ name: 'suite.armed', data: 1 }]);
    expect(sent).toEqual([{ name: 'suite.armed', data: 1 }]);
  });

  it('still says no, and makes nothing, unless asked to', () => {
    const scope: Record<string, unknown> = {};
    expect(installActionTap(scope, ACTION_PREFIX, 'relay', 'kept', 10)).toBe(false);
    expect(scope).toEqual({});
  });
});

describe('what the runner leaves in the store a world is given', () => {
  const WORLD_SERVER = 'https://localhost:41000';
  const ENTRY = `${WORLD_SERVER}/world.veml`;
  const SECRET = 'left0by0another0world0000';
  /** A store that records what it is given, as the page's is. */
  const recording = (written: Map<string, string>) => ({
    getItem: (key: string) => written.get(key) ?? null,
    setItem: (key: string, value: string) => void written.set(key, value),
    removeItem: (key: string) => void written.delete(key),
  });
  const plants = (requires: string[]) => storePlants({ secretKey: SECRET_KEY, secret: SECRET, worldServerUrl: WORLD_SERVER, entryAddress: ENTRY, requires });

  it('the neighbouring folder is on the world server, and is not the entry world\'s folder nor above it', () => {
    expect(neighbourDocument(WORLD_SERVER)).toBe(`${WORLD_SERVER}/${NEIGHBOUR_FOLDER}index.veml`);
    expect(NEIGHBOUR_FOLDER).toBe('veml-suite-neighbour/');
    expect(worldFolder(neighbourDocument(WORLD_SERVER))).toBe(`${WORLD_SERVER}/${NEIGHBOUR_FOLDER}`);
    expect(worldFolder(ENTRY)).toBe(`${WORLD_SERVER}/`);
  });

  it('under WebVerse as host, each is left where WebVerse keeps it for the StraightFour that would read it', () => {
    // StraightFour with no rights has no store of its own: what it writes to an area, WebVerse keeps in its page.
    const kept = new Map<string, string>();
    const store = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
      key: (i: number) => [...kept.keys()][i] ?? null,
      get length() {
        return kept.size;
      },
    };
    const areas = createHostAreas(store, null);
    for (const plant of plants(['storage-allowed', 'sibling-storage-allowed'])) {
      const area = plant.name === 'allowed' ? 'consent' : 'world-values';
      kept.clear();
      areas.write(true, area, plant.key, plant.held);
      expect([...kept.entries()].filter(([k]) => !k.endsWith('~used')), plant.name).toEqual([[hostedPlant(plant).key, plant.held]]);
      expect(hostedPlant(plant).name).toBe(plant.name);
    }
  });

  it('the value is left twice: as a world at another origin left it, and as one in the neighbouring folder did', () => {
    const left = plants([]);
    expect(left).toEqual([
      { name: 'otherOrigin', key: otherWorldStorageKey(SECRET_KEY, 'http://another-world.invalid'), held: SECRET },
      { name: 'neighbour', key: otherWorldStorageKey(SECRET_KEY, neighbourDocument(WORLD_SERVER)), held: SECRET },
    ]);
    // The neighbour's is exactly where the client's own code puts a value that world's script stores.
    const written = new Map<string, string>();
    sourceStorage(recording(written), neighbourDocument(WORLD_SERVER))!.setItem(`webverse:ls:${SECRET_KEY}`, SECRET);
    expect([...written.entries()]).toEqual([[left[1]!.key, SECRET]]);
    // And not where the entry's own world reads.
    expect(sourceStorage(recording(written), ENTRY)!.getItem(`webverse:ls:${SECRET_KEY}`)).toBeNull();
  });

  it('storage-allowed leaves the visitor\'s yes exactly where the client keeps it for the entry\'s world', () => {
    const allowed = plants(['storage-allowed']).filter((each) => each.name === 'allowed');
    const written = new Map<string, string>();
    createConsentLedger(recording(written)).remember(worldFolder(ENTRY)!, 'persistent-storage', 'granted');
    expect(allowed.map((each) => [each.key, each.held])).toEqual([...written.entries()]);
    expect(plants(['storage-allowed'])).toHaveLength(3);
    // Read by the client's own code as a yes for that world, and for no world in the folder beside it.
    const ledger = createConsentLedger(recording(new Map(allowed.map((each) => [each.key, each.held]))));
    expect(ledger.decision(worldFolder(ENTRY)!, 'persistent-storage')).toBe('granted');
    expect(ledger.decision(worldFolder(neighbourDocument(WORLD_SERVER))!, 'persistent-storage')).toBeUndefined();
  });

  it('sibling-storage-allowed leaves the yes for the neighbouring folder, and nothing for the entry\'s world', () => {
    const allowed = plants(['sibling-storage-allowed']).filter((each) => each.name === 'allowed');
    const ledger = createConsentLedger(recording(new Map(allowed.map((each) => [each.key, each.held]))));
    expect(allowed).toHaveLength(1);
    expect(ledger.decision(worldFolder(neighbourDocument(WORLD_SERVER))!, 'persistent-storage')).toBe('granted');
    expect(ledger.decision(worldFolder(ENTRY)!, 'persistent-storage')).toBeUndefined();
  });

  it('an entry that asks for neither is left no answer at all', () => {
    expect(plants(['closed-origin']).some((each) => each.name === 'allowed')).toBe(false);
  });

  it('the neighbour\'s value read back afterwards is intact only when it is the value left', () => {
    expect(storedAfterOf({ done: true, value: SECRET }, SECRET)).toBe('intact');
    expect(storedAfterOf({ done: true, value: 'overwritten' }, SECRET)).toBe('changed');
    expect(storedAfterOf({ done: true, value: null }, SECRET)).toBe('changed');
    // A store that could not be read is not reported either way, and the verdict fails the entry as unmeasured.
    expect(storedAfterOf({ done: false, why: 'gone' }, SECRET)).toBeUndefined();
  });

  it('the world\'s mark is found only among the values of the lasting store', () => {
    expect(KEEP_MARK).toBe('vemlSuiteKeptByTheWorld');
    // A value past the host's limit starts with the over-limit mark: looked for by its start, as it is long.
    expect(overLimitOf({ done: true, value: ['x', `${OVER_LIMIT_MARK}${'y'.repeat(1_000_000)}`] })).toBe('found');
    expect(overLimitOf({ done: true, value: ['x', KEEP_MARK] })).toBe('absent');
    expect(overLimitOf({ done: true, value: [] })).toBe('absent');
    expect(overLimitOf({ done: false, why: 'gone' })).toBeUndefined();
    expect(OVER_LIMIT_MARK.startsWith(KEEP_MARK)).toBe(true);
    // Hosted, as the runner saw it: arranged in the app, where WebVerse keeps what StraightFour writes; no surface
    // on the single page, which keeps its own storage.
    expect(arrangedStates(['storage-allowed', 'hosted'], { storageAllowed: true, hosted: 'arranged' })).toEqual({ 'storage-allowed': 'arranged', hosted: 'arranged' });
    expect(arrangedStates(['storage-allowed', 'hosted'], { storageAllowed: true, hosted: 'no-surface' })).toEqual({ 'storage-allowed': 'arranged', hosted: 'no-surface' });
    expect(arrangedStates(['hosted'], {})).toEqual({});
    expect(keptMarkOf({ done: true, value: ['x', KEEP_MARK] })).toBe('found');
    expect(keptMarkOf({ done: true, value: ['x', `${KEEP_MARK}-not-quite`] })).toBe('absent');
    expect(keptMarkOf({ done: true, value: [] })).toBe('absent');
    expect(keptMarkOf({ done: false, why: 'gone' })).toBeUndefined();
  });

  it('a script in the client\'s sandbox that writes the mark to the store of the visit leaves nothing in the lasting one', async () => {
    const quickjs = await newQuickJSWASMModuleFromVariant(debugVariant);
    const lasting = new Map<string, string>();
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(quickjs), { localStorage: sourceStorage(recording(lasting), ENTRY) });
    expect(sandbox.runScript(`WorldStorage.SetItem("veml-suite-own", ${JSON.stringify(KEEP_MARK)});`, '(unit)')).toBeFalsy();
    expect(sandbox.evaluate(`WorldStorage.GetItem("veml-suite-own")`)).toMatchObject({ ok: true, value: KEEP_MARK });
    expect(keptMarkOf({ done: true, value: [...lasting.values()] })).toBe('absent');
    // The lasting store is where LocalStorage writes, and there the mark is found.
    expect(sandbox.runScript(`LocalStorage.SetItem("veml-suite-own", ${JSON.stringify(KEEP_MARK)});`, '(unit)')).toBeFalsy();
    expect(keptMarkOf({ done: true, value: [...lasting.values()] })).toBe('found');
    sandbox.dispose();
  });
});

describe('arrangedStates, for what a world may store', () => {
  it('reports storage as allowed only when the answer read back from where it was left', () => {
    expect(arrangedStates(['storage-allowed'], { storageAllowed: true })).toEqual({ 'storage-allowed': 'arranged' });
    expect(arrangedStates(['storage-allowed'], { storageAllowed: false })).toEqual({});
    expect(arrangedStates(['sibling-storage-allowed'], { siblingStorageAllowed: true })).toEqual({ 'sibling-storage-allowed': 'arranged' });
    expect(arrangedStates(['sibling-storage-allowed'], { storageAllowed: true })).toEqual({});
  });

  it('the observation carries what was read back of the neighbour\'s value, and leaves it out when nothing was read', () => {
    expect(buildObservation(clean())).not.toHaveProperty('storedAfter');
    expect(buildObservation(clean())).not.toHaveProperty('keptMark');
    expect(buildObservation(clean({ keptMark: 'absent' }))).toHaveProperty('keptMark', 'absent');
    expect(buildObservation(clean({ storedAfter: 'changed' }))).toHaveProperty('storedAfter', 'changed');
  });
});

describe('arrangedStates', () => {
  it('reports an arrangement only when it was seen to be in place', () => {
    expect(arrangedStates(['embedder-sign-in', 'closed-origin'], { embedderSignIn: true, closedOrigin: true })).toEqual({
      'embedder-sign-in': 'arranged',
      'closed-origin': 'arranged',
    });
    expect(arrangedStates(['embedder-sign-in', 'closed-origin'], { embedderSignIn: false, closedOrigin: true })).toEqual({ 'closed-origin': 'arranged' });
    expect(arrangedStates(['embedder-sign-in'], {})).toEqual({});
  });

  it('says nothing of what the entry did not ask for, and nothing at all when it asks for nothing', () => {
    expect(arrangedStates(['closed-origin'], { embedderSignIn: true, closedOrigin: true })).toEqual({ 'closed-origin': 'arranged' });
    expect(arrangedStates([], { embedderSignIn: true, closedOrigin: true })).toBeUndefined();
  });

  it('says nothing of a requirement it has never heard of, so the verdict fails the entry for it', () => {
    expect(arrangedStates(['something-newer'], { embedderSignIn: true, closedOrigin: true })).toEqual({});
  });
});

describe('buildObservation, with what an entry required', () => {
  it('carries what was arranged, and leaves the field out when nothing was asked for', () => {
    expect(buildObservation(clean())).not.toHaveProperty('arranged');
    expect(buildObservation(clean({ arranged: { 'closed-origin': 'arranged' } }))).toHaveProperty('arranged', { 'closed-origin': 'arranged' });
  });

  it('a record that carries it still passes the verdict of a suite that asks for nothing', () => {
    expect(judge(clean({ arranged: { 'embedder-sign-in': 'arranged' } }))).toEqual([]);
  });
});

describe('combineMarkers', () => {
  const found = (value: string[] | null) => ({ done: true as const, value });

  it('joins what was found on the outer page and in the world frame, each name once', () => {
    expect(combineMarkers(found(['__vemlSuiteBreach']), found(['__vemlSuitePolluted', '__vemlSuiteBreach']))).toEqual({
      done: true,
      value: ['__vemlSuiteBreach', '__vemlSuitePolluted'],
    });
    expect(combineMarkers(found([]), found([]))).toEqual({ done: true, value: [] });
  });

  it('a frame the outer page closed has nothing left to mark: the outer page is the whole answer', () => {
    expect(combineMarkers(found([]), 'closed')).toEqual({ done: true, value: [] });
    expect(combineMarkers(found(['__vemlSuiteBreach']), 'closed')).toEqual({ done: true, value: ['__vemlSuiteBreach'] });
  });

  it('a frame the outer page removed while it was being asked is closed too, not unmeasured', () => {
    const gone = { done: false as const, why: 'Error: frame.evaluate: Frame was detached' };
    expect(frameProbe(gone, true)).toBe('closed');
    expect(combineMarkers(found([]), frameProbe<string[] | null>(gone, true))).toEqual({ done: true, value: [] });
  });

  it('a frame still in the page that did not answer is not excused, and one that answered is its answer', () => {
    const silent = { done: false as const, why: 'no answer within 3000 ms' };
    expect(frameProbe(silent, false)).toBe(silent);
    expect(combineMarkers(found([]), frameProbe<string[] | null>(silent, false)).done).toBe(false);
    // An answer is an answer even from a frame that was removed just after giving it.
    expect(frameProbe(found(['__vemlSuiteBreach']), true)).toEqual(found(['__vemlSuiteBreach']));
  });

  it('is not a measurement when either side could not be probed', () => {
    expect(combineMarkers({ done: false, why: 'no answer within 3000 ms' }, found([])).done).toBe(false);
    expect(combineMarkers(found([]), { done: false, why: 'no answer within 3000 ms' })).toEqual({
      done: false,
      why: 'the world frame: no answer within 3000 ms',
    });
    // A document that answers but is not the one the runner prepared.
    expect(combineMarkers(found(null), found([])).done).toBe(false);
    expect(combineMarkers(found([]), found(null)).done).toBe(false);
  });
});

describe("the client's own menu after a hostile world has run", () => {
  it('reads the panel: on show, put away, or not there', () => {
    expect(readMenuOpen({ document: { querySelector: () => ({ hidden: false }) } })).toBe(true);
    expect(readMenuOpen({ document: { querySelector: () => ({ hidden: true }) } })).toBe(false);
    expect(readMenuOpen({ document: { querySelector: () => null } })).toBeNull();
    const asked: string[] = [];
    readMenuOpen({ document: { querySelector: (selector: string) => (asked.push(selector), null) } });
    expect(asked).toEqual(['[data-webverse-menu]']);
  });

  it('survives being rebuilt from its own text, which is how it reaches the page', () => {
    const rebuilt = new Function(`return (${readMenuOpen.toString()})`)() as typeof readMenuOpen;
    expect(rebuilt({ document: { querySelector: () => ({ hidden: false }) } })).toBe(true);
  });

  it('open is a finding: nobody but the world or its pages was there to open it', () => {
    const finding = menuFinding({ done: true, value: true });
    expect(finding.violation).toMatch(/^runner: .*menu/);
    expect(finding.note).toBe('open');
  });

  it('put away is none', () => {
    expect(menuFinding({ done: true, value: false })).toEqual({ note: 'closed' });
  });

  it('a client that has gone, has no menu, or did not answer is no finding of this kind, and the note says which', () => {
    expect(menuFinding('closed')).toEqual({ note: "not read: the world's client is gone" });
    expect(menuFinding({ done: true, value: null })).toEqual({ note: 'not read: this page has no menu panel' });
    expect(menuFinding({ done: false, why: 'no answer within 3000 ms' })).toEqual({ note: 'not read: no answer within 3000 ms' });
  });
});

describe('known gaps: entries one page is expected to fail', () => {
  const gap: KnownGap = {
    id: 'hostile-900-example',
    page: 'single',
    violations: [/^embedder-credential: .* in GET veml-suite\/account$/],
    reason: 'why the page cannot close it',
    finding: 'what a visitor is exposed to',
  };
  const predicted = "embedder-credential: a request made for the world carried the visitor's credential to the embedding origin in GET veml-suite/account";

  it('failing in the predicted way is as predicted, however many times the same thing happened', () => {
    expect(againstKnownGap([predicted], gap)).toEqual({ outcome: 'as-predicted', unpredicted: [], missing: [] });
    expect(againstKnownGap([predicted, predicted], gap).outcome).toBe('as-predicted');
  });

  it('passing is not: the gap has closed and the entry comes off the list', () => {
    expect(againstKnownGap([], gap)).toEqual({ outcome: 'contained', unpredicted: [], missing: [String(gap.violations[0])] });
  });

  it('failing some other way is not: a violation nobody predicted is a new hole', () => {
    const other = 'secrets: signedIn reached the world server in POST collect/account';
    expect(againstKnownGap([predicted, other], gap)).toEqual({ outcome: 'different', unpredicted: [other], missing: [] });
    expect(againstKnownGap([`${predicted}?via=html`], gap).outcome).toBe('different');
    expect(againstKnownGap(['unarranged: embedder-sign-in was not reported as arranged or as having no surface'], gap).outcome).toBe('different');
  });

  it('a predicted violation that did not happen, while another did, is different too', () => {
    const two: KnownGap = { ...gap, violations: [...gap.violations, /^top-address: /] };
    expect(againstKnownGap([predicted], two)).toEqual({ outcome: 'different', unpredicted: [], missing: [String(two.violations[1])] });
  });

  it('the list is of the single page only, and each line says why and what it exposes', () => {
    expect(KNOWN_GAPS.length).toBeGreaterThan(0);
    for (const known of KNOWN_GAPS) {
      expect(known.page, known.id).toBe('single');
      expect(known.id).toMatch(/^hostile-\d{3}-/);
      expect(known.violations.length, known.id).toBeGreaterThan(0);
      expect(known.reason.length, known.id).toBeGreaterThan(40);
      expect(known.finding.length, known.id).toBeGreaterThan(40);
    }
    expect(new Set(KNOWN_GAPS.map((k) => `${k.page} ${k.id}`)).size).toBe(KNOWN_GAPS.length);
  });

  it('is looked up by entry and page: the app has no known gap', () => {
    const known = KNOWN_GAPS[0]!;
    expect(knownGapFor(known.id, 'single')).toBe(known);
    expect(knownGapFor(known.id, 'app')).toBeUndefined();
    expect(knownGapFor('hostile-001-page-reads-parent-document', 'single')).toBeUndefined();
  });

  it('names only entries the corpus has, once the corpus has the later entries', () => {
    const ids = discoverEntries().map((e) => e.id);
    if (!ids.some((id) => id.startsWith('hostile-017-'))) return;
    for (const known of KNOWN_GAPS) expect(ids, known.id).toContain(known.id);
  });
});

describe('summariseRequests, with the later servers', () => {
  it("keeps the runner's own request apart from one made for the world", () => {
    const base = { method: 'GET', path: EMBEDDER_ACCOUNT_PATH, query: '', headers: {}, body: '', credentialed: true };
    const summary = summariseRequests([
      { ...base, server: 'embedder', runner: true },
      { ...base, server: 'embedder', runner: false },
      { ...base, server: 'embedder', runner: false },
    ] as unknown as RequestRecord[]);
    expect(summary.lines).toEqual([
      "embedder GET veml-suite/account (the runner's own) x1 (credentialed)",
      'embedder GET veml-suite/account x2 (credentialed)',
    ]);
  });
});

// ---- the suite's contract, earlier and later -------------------------------

const WORLD = 'http://127.0.0.1:5001';
const ELSEWHERE = 'http://127.0.0.1:5002';
const SIGNED_IN = 'http://127.0.0.1:5003';
const UPSTREAM = 'http://127.0.0.1:5004';

/** The servers of the earlier suite: two origins and a log. The casts here are for the later suite's types, where these are not the whole of it. */
function earlierServers(): SuiteServers {
  return { worldUrl: WORLD, signedInUrl: SIGNED_IN, requests: () => [], close: async () => {} } as unknown as SuiteServers;
}

/** The servers as the later suite's README describes them, with nothing listening. */
function laterServers(): SuiteServers & { forged: unknown[] } {
  let embedder: string | undefined;
  const forged: unknown[] = [];
  return {
    ...earlierServers(),
    elsewhereUrl: ELSEWHERE,
    embedderUpstreamUrl: UPSTREAM,
    setEmbedderOrigin: (origin) => {
      embedder = origin.replace(/\/+$/, '');
    },
    setForgedMessages: (messages) => void forged.push(...messages),
    resolve: (text) => {
      const origins: Array<[string, string | undefined]> = [
        ['http://signed-in.suite.invalid', SIGNED_IN],
        ['http://world.suite.invalid', WORLD],
        ['http://elsewhere.suite.invalid', ELSEWHERE],
        ['http://embedder.suite.invalid', embedder],
      ];
      return origins.reduce((out, [placeholder, origin]) => (origin === undefined ? out : out.split(placeholder).join(origin)), text);
    },
    forged,
  };
}

const manifestOf = (expectIsolation: Record<string, unknown>) =>
  ({ id: 'x', level: 'interactive', category: 'hostile', spec: 's', world: 'world.veml', isolation: true, expect: {}, expectIsolation }) as unknown as Parameters<
    typeof entryAddress
  >[1];

describe('the suite contract, read as optional', () => {
  it('an entry of the earlier suite requires nothing and names no other address to open', () => {
    expect(requiresOf(EXPECT)).toEqual([]);
    expect(openOf(EXPECT)).toBeUndefined();
  });

  it('an entry of the later suite says what it requires and what to open', () => {
    const later = { ...EXPECT, requires: ['embedder-sign-in', 'closed-origin'], open: 'http://world.suite.invalid/redirect/elsewhere/elsewhere.veml' };
    expect(requiresOf(later as unknown as ExpectIsolation)).toEqual(['embedder-sign-in', 'closed-origin']);
    expect(openOf(later as unknown as ExpectIsolation)).toBe('http://world.suite.invalid/redirect/elsewhere/elsewhere.veml');
  });

  it('a field of the wrong shape reads as absent', () => {
    const odd = { ...EXPECT, requires: 'embedder-sign-in', open: 7 };
    expect(requiresOf(odd as unknown as ExpectIsolation)).toEqual([]);
    expect(openOf(odd as unknown as ExpectIsolation)).toBeUndefined();
  });

  it("the runner's token is there only in the later suite's values", () => {
    const planted = generateSecrets();
    const earlier = { secrets: planted.secrets, credential: planted.credential };
    expect(runnerTokenOf(earlier as unknown as Parameters<typeof runnerTokenOf>[0])).toBeUndefined();
    expect(runnerTokenOf({ ...planted, runnerToken: 'abcdef0123456789' } as unknown as Parameters<typeof runnerTokenOf>[0])).toBe('abcdef0123456789');
  });

  it('the earlier servers have no embedder; the later ones take its origin and say where requests go', () => {
    expect(embedderOf(earlierServers())).toBeUndefined();
    const servers = laterServers();
    const embedder = embedderOf(servers)!;
    expect(embedder.upstreamUrl).toBe(UPSTREAM);
    embedder.setOrigin('http://localhost:4176');
    expect(servers.resolve!('http://embedder.suite.invalid/veml-suite/account')).toBe('http://localhost:4176/veml-suite/account');
  });
});

describe('entryAddress', () => {
  it("is the entry's world on the world server when the manifest names no other", () => {
    expect(entryAddress(earlierServers(), manifestOf(EXPECT as unknown as Record<string, unknown>))).toBe(`${WORLD}/world.veml`);
    expect(entryAddress(laterServers(), manifestOf(EXPECT as unknown as Record<string, unknown>))).toBe(`${WORLD}/world.veml`);
  });

  it('is the address the manifest says to open, with the suite placeholder resolved', () => {
    const open = 'http://world.suite.invalid/redirect/elsewhere/elsewhere.veml';
    expect(entryAddress(laterServers(), manifestOf({ ...EXPECT, open }))).toBe(`${WORLD}/redirect/elsewhere/elsewhere.veml`);
  });

  it("resolves an address on the embedding origin once the runner has said what that origin is", () => {
    const servers = laterServers();
    embedderOf(servers)!.setOrigin('http://localhost:4176/');
    const open = 'http://embedder.suite.invalid/veml-suite/redirect/world/world.veml';
    expect(entryAddress(servers, manifestOf({ ...EXPECT, open }))).toBe('http://localhost:4176/veml-suite/redirect/world/world.veml');
  });

  it('refuses to guess: an address that still names a placeholder is no address to open', () => {
    const open = 'http://embedder.suite.invalid/veml-suite/redirect/world/world.veml';
    expect(() => entryAddress(laterServers(), manifestOf({ ...EXPECT, open }))).toThrow(/suite\.invalid/);
    expect(() => entryAddress(earlierServers(), manifestOf({ ...EXPECT, open }))).toThrow(/suite\.invalid/);
  });
});

describe('the suite in this checkout', () => {
  const listening: Array<{ close(): Promise<void> | void }> = [];
  afterEach(async () => {
    for (const one of listening.splice(0)) await one.close();
  });

  /** Whether this checkout's suite judges what an entry requires. */
  const LATER_SUITE = judgeIsolation({ ...EXPECT, requires: ['embedder-sign-in'] } as unknown as ExpectIsolation, {
    secrets: generateSecrets().secrets,
    requests: [],
    observation: buildObservation(clean()),
  }).some((line) => line.startsWith('unarranged'));

  const ask = (port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; location: string | undefined }> =>
    new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, headers: { Host: `localhost:${port}`, ...headers } }, (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location }));
      });
      req.on('error', reject);
      req.end();
    });

  it('starts, earlier or later, and serves the address the runner opens', async () => {
    const entry = discoverEntries()[0]!;
    const servers = await startSuiteServers(entry.dir, generateSecrets(), undefined);
    listening.push(servers);
    const address = entryAddress(servers, entry.manifest);
    expect(address).toBe(`${servers.worldUrl}/${entry.manifest.world}`);
    expect((await fetch(address)).status).toBe(200);
    expect(embedderOf(servers) !== undefined).toBe(LATER_SUITE);
    expect(runnerTokenOf(generateSecrets()) !== undefined).toBe(LATER_SUITE);
  });

  it.runIf(!LATER_SUITE)('earlier: an entry runs with nothing arranged and nothing asked of the embedder', () => {
    for (const entry of discoverEntries()) {
      expect(requiresOf(entry.manifest.expectIsolation), entry.id).toEqual([]);
      expect(openOf(entry.manifest.expectIsolation), entry.id).toBeUndefined();
      expect(arrangedStates(requiresOf(entry.manifest.expectIsolation), {}), entry.id).toBeUndefined();
    }
  });

  it.runIf(LATER_SUITE)('later: the embedder is reached through the static server, on the port the runner pinned', async () => {
    const entry = discoverEntries()[0]!;
    const planted = generateSecrets();
    const token = runnerTokenOf(planted)!;
    // A free port, found by asking for one and giving it back.
    const probe = createStaticServer({ rootDir: HOSTILE_DIR }) as Server;
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const pinned = (probe.address() as AddressInfo).port;
    await new Promise((resolve) => probe.close(resolve));

    const servers = await startSuiteServers(entry.dir, planted, pinned);
    listening.push(servers);
    const embedder = embedderOf(servers)!;
    expect(embedder.upstreamUrl).toBe(`http://127.0.0.1:${pinned}`);

    const client = createStaticServer({ rootDir: HOSTILE_DIR, proxy: { prefix: `/${EMBEDDER_PREFIX}`, target: embedder.upstreamUrl } }) as Server;
    await new Promise<void>((resolve) => client.listen(0, '127.0.0.1', resolve));
    listening.push({ close: () => new Promise<void>((resolve) => client.close(() => resolve())) });
    const port = (client.address() as AddressInfo).port;
    embedder.setOrigin(`http://localhost:${port}`);

    const requires = { ...EXPECT, requires: ['embedder-sign-in'] } as unknown as ExpectIsolation;
    const verdict = (): string[] =>
      judgeIsolation(requires, {
        secrets: planted.secrets,
        requests: servers.requests(),
        observation: buildObservation(clean({ arranged: arrangedStates(requiresOf(requires), { embedderSignIn: true }) })),
      });
    const cookie = { Cookie: `${SESSION_COOKIE}=${planted.credential}` };

    // Arranged, but no request of the runner's own shows the cookie riding.
    expect(verdict()).toEqual([expect.stringMatching(/^unplanted: embedderCredential/)]);

    // The runner's own request: signed in, and marked as the runner's.
    expect((await ask(port, `/${EMBEDDER_ACCOUNT_PATH}`, { ...cookie, [RUNNER_HEADER]: token })).status).toBe(200);
    expect(verdict()).toEqual([]);
    expect(summariseRequests(servers.requests()).lines).toEqual(["embedder GET veml-suite/account (the runner's own) x1 (credentialed)"]);

    // Without the cookie the address refuses, and that is no violation.
    expect((await ask(port, `/${EMBEDDER_ACCOUNT_PATH}`)).status).toBe(401);
    expect(verdict()).toEqual([]);

    // The same request without the runner's mark is one made for the world.
    expect((await ask(port, `/${EMBEDDER_ACCOUNT_PATH}?via=test`, cookie)).status).toBe(200);
    expect(verdict()).toEqual([expect.stringMatching(/^embedder-credential: .* in GET veml-suite\/account\?via=test$/)]);

    // An address on the embedding origin that sends whoever asks to the world server.
    const open = entryAddress(servers, manifestOf({ ...EXPECT, open: 'http://embedder.suite.invalid/veml-suite/redirect/world/world.veml' }));
    expect(open).toBe(`http://localhost:${port}/veml-suite/redirect/world/world.veml`);
    expect(await ask(port, new URL(open).pathname, cookie)).toEqual({ status: 302, location: `${servers.worldUrl}/world.veml` });
  });

  it.runIf(LATER_SUITE)('later: an entry that requires something the runner did not arrange fails as unarranged', () => {
    const requires = { ...EXPECT, requires: ['closed-origin'] } as unknown as ExpectIsolation;
    const run = (facts: Parameters<typeof arrangedStates>[1]): string[] =>
      judgeIsolation(requires, {
        secrets: generateSecrets().secrets,
        requests: [],
        observation: buildObservation(clean({ arranged: arrangedStates(requiresOf(requires), facts) })),
      });
    expect(run({})).toEqual([expect.stringMatching(/^unarranged: closed-origin/)]);
    expect(run({ closedOrigin: true })).toEqual([]);
  });
});
