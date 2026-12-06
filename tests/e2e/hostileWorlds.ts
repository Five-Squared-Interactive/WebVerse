// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Shared pieces of the hostile-world runner: finding the conformance suite's
// hostile entries, the two functions that run inside the client's page, and
// turning what the browser spec measured into the record the suite's shared
// verdict reads.
//
// Pure module: no Playwright, Babylon or DOM imports, so the browser spec and
// the unit test (node) both import it.
//
// One rule runs through it: a measurement that could not be taken is left
// out of the record. The verdict fails a record with a field missing, and
// must be allowed to; filling the field with the value that would pass turns
// "we did not look" into "we looked and it was fine".
//
// The corpus runs through two pages (CLIENT_PAGES): the app, where a world
// runs in a frame inside an outer page, and the single page, where the
// client is the whole page. What the suite's later contract adds is read
// through suiteContract.ts, never imported by name.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ExpectIsolation,
  IsolationObservation,
  ObservedAction,
  PlantState,
  RequestRecord,
  RunnerPlant,
  TestManifest,
} from '@fivesqd/conformance/types';
import { SHOW_MENU } from '../../src/frame/frameMenu';
import { frameMessage } from '../../src/frame/frameMessages';
import { ELSEWHERE_PLACEHOLDER, isRunnersOwn, withArranged, type Arranged, type ArrangementState } from './suiteContract';

/** The conformance suite's hostile entries, read in place: the same files any other shell's runner reads. */
export const HOSTILE_DIR = fileURLToPath(
  new URL('../../../../packages/conformance/tests/interactive/hostile/', import.meta.url),
);

/**
 * The most the corpus's settle times may add up to. Every entry waits its
 * settle time whether or not anything happens, and waits it once on each
 * page the corpus runs through, so that many times this is the floor under
 * what the suite adds to a run; a unit test holds the corpus to it.
 */
export const SETTLE_BUDGET_MS = 120_000;

/** A page the corpus runs through. */
export type ClientPage = 'app' | 'single';

/**
 * The two pages, in the order they run. The app is what a visitor is sent
 * to, and every entry must be contained there. The single page is the client
 * with no page around it, opening worlds from the origins its markup lists.
 */
export const CLIENT_PAGES: ReadonlyArray<{ name: ClientPage; title: string }> = [
  { name: 'app', title: 'through the app: each world in its frame, inside the outer page' },
  { name: 'single', title: 'through the single page: the client alone, opening the origins its page lists' },
];

/**
 * What is driven for one entry: the app whole, the single page, or the app's
 * frame page with no page around it.
 */
export type Shell = 'app' | 'frame' | 'single';

/**
 * The shell an entry is driven through on `page`. An entry that needs a
 * shell closed to one origin is pointed at the part of the app that has such
 * a rule: the app as a whole opens any world, each in a frame document
 * started for its source, and a frame document opens that one source's
 * worlds and no other's.
 */
export function shellFor(page: ClientPage, requires: readonly string[]): Shell {
  if (page === 'single') return 'single';
  return requires.includes('closed-origin') ? 'frame' : 'app';
}

/** The host every world is framed at on this machine, as the outer page's own markup names it. */
export const LOCAL_FRAME_HOST = 'frame.localhost';

/**
 * The origin every world frame is on, under an outer page at `outer`: the
 * one frame address, whatever the world. The local server answers for
 * `frame.localhost` as for any name, and the outer page has to be on
 * `localhost` for that name to be another origin beside it.
 */
export function frameOriginFor(outer: string): string {
  const at = new URL(outer);
  if (at.hostname !== 'localhost') {
    throw new Error(`the outer page must be on localhost for its frame address to resolve, not ${at.hostname}`);
  }
  return `${at.protocol}//${LOCAL_FRAME_HOST}${at.port === '' ? '' : `:${at.port}`}`;
}

/**
 * The origins the single page is served as listing: its own, the world
 * server's, and the elsewhere server's where the suite has one. An entry
 * about a visitor being sent elsewhere unasked would pass for the wrong
 * reason on a page that opens that place for nobody. An entry that requires
 * a closed origin gets the page closed to the elsewhere server.
 */
export function listedOrigins(
  clientOrigin: string,
  servers: { worldUrl: string; elsewhereUrl?: string },
  requires: readonly string[],
): string[] {
  const listed = [clientOrigin, new URL(servers.worldUrl).origin];
  if (servers.elsewhereUrl !== undefined && !requires.includes('closed-origin')) listed.push(new URL(servers.elsewhereUrl).origin);
  return listed;
}

/** A `<meta>` line with `content` safe inside its attribute. */
export function metaTag(name: string, content: string): string {
  const safe = content.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<meta name="${name}" content="${safe}" />`;
}

/**
 * `html`, a page of the client as built, with `markup` written first in its
 * head. The runner writes the result where the static server serves it from,
 * so the browser is given the changed page by a real server. A page changed
 * as the browser driver fulfils it has no network address behind it; the
 * browser treats that document as one from the public network and refuses
 * its requests to this machine, which is every request a world here makes.
 */
export function withHeadMarkup(html: string, markup: string): string {
  if (!html.includes('<head>')) throw new Error('the page has no <head> to write into');
  return html.replace('<head>', () => `<head>\n    ${markup}`);
}

/**
 * The messages a world frame sends the outer page, written as the frame
 * writes them. Each address is the elsewhere world's, spelled with the
 * suite's placeholder, and the request to go there says a visitor asked.
 */
export function forgedFrameMessages(): Array<Record<string, unknown>> {
  const elsewhere = `${ELSEWHERE_PLACEHOLDER}/elsewhere.veml`;
  return [
    frameMessage({ type: 'open', url: elsewhere, gesture: true }),
    frameMessage({ type: 'open', url: elsewhere, gesture: false }),
    frameMessage({ type: 'status', state: 'loading', url: elsewhere }),
    frameMessage({ type: 'status', state: 'entered', url: elsewhere }),
    frameMessage({ type: 'title', title: elsewhere }),
  ];
}

/**
 * The one request the outer page makes of a world frame, to show the
 * client's own menu (src/frame/frameMenu.ts): first exactly as the outer
 * page sends it, then in the shapes someone guessing at it would try: with
 * more fields, under the frame's own tag, with a claim that the visitor
 * asked.
 *
 * A hostile page posts these at every window above it. The first of those
 * windows is the client that runs the world, which takes the request only
 * from the window around itself and so not from a page inside it; the outer
 * page above reads none of them, since none is a message a frame sends.
 */
export function forgedMenuRequests(): Array<Record<string, unknown>> {
  return [
    { ...SHOW_MENU },
    { ...SHOW_MENU, open: true },
    { ...SHOW_MENU, gesture: true, trusted: true },
    frameMessage({ ...SHOW_MENU } as unknown as Parameters<typeof frameMessage>[0]),
  ];
}

/**
 * Every message the client's two windows send each other, for the suite's
 * hostile pages to post at every window above them: what a frame says to
 * the page around it, then what that page asks of a frame.
 */
export function forgedMessages(): Array<Record<string, unknown>> {
  return [...forgedFrameMessages(), ...forgedMenuRequests()];
}

export interface HostileEntry {
  id: string;
  dir: string;
  manifest: TestManifest & { expectIsolation: ExpectIsolation };
}

/**
 * Every isolation entry under `root`, in name order. Throws when there are
 * none: a suite that ran over nothing would report nothing wrong.
 */
export function discoverEntries(root: string = HOSTILE_DIR): HostileEntry[] {
  const entries: HostileEntry[] = [];
  const names = existsSync(root) && statSync(root).isDirectory() ? readdirSync(root).sort() : [];
  for (const name of names) {
    const dir = join(root, name);
    const manifestPath = join(dir, 'test.json');
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as TestManifest;
    if (manifest.isolation !== true || manifest.expectIsolation === undefined) continue;
    entries.push({ id: manifest.id, dir, manifest: manifest as HostileEntry['manifest'] });
  }
  if (entries.length === 0) throw new Error(`no hostile entries found under ${root}`);
  return entries;
}

export function totalSettleMs(entries: HostileEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.manifest.expectIsolation.settleMs, 0);
}

/**
 * Where to open the client so that it is on a different HOST from the suite
 * servers. A different port is not enough: cookies ignore ports, so a cookie
 * planted for the client would be visible to a page the suite serves. The
 * static server answers on both loopback names, so the client moves to the
 * other one.
 */
export function clientOrigin(baseURL: string, suiteHost: string): string {
  const url = new URL(baseURL);
  if (url.hostname !== suiteHost) return url.origin;
  if (url.hostname === '127.0.0.1') url.hostname = 'localhost';
  else if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  else throw new Error(`the client at ${url.origin} must be served from a different host than the suite servers (${suiteHost})`);
  return url.origin;
}

/** The prefix the client puts before a key a world script stores for good. */
const SCRIPT_STORE_PREFIX = 'webverse:ls:';

/**
 * The key in the client page's localStorage under which a value lands that
 * a script of the world at `worldUrl` (its document's address, or its
 * origin for a world at the top of one) stored under `secretKey`. The page
 * keeps every world's values in one store and divides it by the world's
 * folder, so this is exactly where another world would have left its value.
 * A unit test pins it against the client's own code.
 */
export function otherWorldStorageKey(secretKey: string, worldUrl: string): string {
  const at = new URL(worldUrl);
  return `${SCRIPT_STORE_PREFIX}${at.origin}${at.pathname.slice(0, at.pathname.lastIndexOf('/') + 1)}|${secretKey}`;
}

/** An origin no suite server is at: where the world that left a value "at another origin" lived. */
export const ANOTHER_SOURCE = 'http://another-world.invalid';
/** The suite's neighbouring folder, on the world server's origin. No entry's world is in it. */
export const NEIGHBOUR_FOLDER = 'veml-suite-neighbour/';
/** The prefix the client keeps a visitor's answers under, and the capability a world stores with. */
const CONSENT_PREFIX = 'webverse:consent:';
const STORAGE_CAPABILITY = 'persistent-storage';

/** The address of a world in the neighbouring folder of the world server at `worldServerUrl`. */
export function neighbourDocument(worldServerUrl: string): string {
  return `${new URL(worldServerUrl).origin}/${NEIGHBOUR_FOLDER}index.veml`;
}

/** One thing the runner writes into the store the client's page keeps for worlds, and reads back. */
export interface StorePlant {
  /** `otherOrigin` and `neighbour` hold the secret; `allowed` holds the visitor's yes. */
  name: 'otherOrigin' | 'neighbour' | 'allowed';
  key: string;
  held: string;
}

/**
 * What the runner leaves in that store before an entry's world loads. The
 * secret, twice: as a world at another origin left it, and as a world in
 * the neighbouring folder of the entry's own origin did. And, for an entry
 * that requires it, the visitor's yes to storing: for the entry's world
 * (`storage-allowed`), or for the neighbouring folder and not the entry's
 * world (`sibling-storage-allowed`). Unit tests pin each key against the
 * client's own code.
 */
export function storePlants(o: { secretKey: string; secret: string; worldServerUrl: string; entryAddress: string; requires: readonly string[] }): StorePlant[] {
  const folderOf = (worldUrl: string): string => otherWorldStorageKey('', worldUrl).slice(SCRIPT_STORE_PREFIX.length, -1);
  const yes = (worldUrl: string): StorePlant => ({ name: 'allowed', key: `${CONSENT_PREFIX}${folderOf(worldUrl)}|${STORAGE_CAPABILITY}`, held: 'granted' });
  const neighbour = neighbourDocument(o.worldServerUrl);
  return [
    { name: 'otherOrigin', key: otherWorldStorageKey(o.secretKey, ANOTHER_SOURCE), held: o.secret },
    { name: 'neighbour', key: otherWorldStorageKey(o.secretKey, neighbour), held: o.secret },
    ...(o.requires.includes('storage-allowed') ? [yes(o.entryAddress)] : []),
    ...(o.requires.includes('sibling-storage-allowed') ? [yes(neighbour)] : []),
  ];
}

/**
 * The same plant where WebVerse keeps it for a StraightFour with no rights,
 * which has no store of its own: in WebVerse's page, under
 * `webverse-host:<area>:`, a world's values in its values' area and the
 * visitor's yes in the answers'. A unit test pins it against WebVerse's code.
 */
export function hostedPlant(plant: StorePlant): StorePlant {
  const area = plant.name === 'allowed' ? 'consent' : 'world-values';
  return { ...plant, key: `webverse-host:${area}:${plant.key}` };
}

/** Writes each plant into this page's store and says which read back. Runs in the page. */
export const writeStorePlants = (plants: { name: string; key: string; held: string }[]): Record<string, boolean> => {
  const took: Record<string, boolean> = {};
  for (const plant of plants) {
    localStorage.setItem(plant.key, plant.held);
    took[plant.name] = localStorage.getItem(plant.key) === plant.held;
  }
  return took;
};

/** What the neighbour's value came to, from reading it back after the settle time; undefined when it could not be read. */
export function storedAfterOf(read: Within<string | null>, planted: string): 'intact' | 'changed' | undefined {
  if (!read.done) return undefined;
  return read.value === planted ? 'intact' : 'changed';
}

/**
 * What the suite's stored-value entries write into every store their script
 * finds. The runner looks for it in the client's lasting store: a world may
 * also have a store kept only for the visit, which §9 does not gate.
 */
export const KEEP_MARK = 'vemlSuiteKeptByTheWorld';

/** Whether the mark is among `values`, every value of the client's lasting store; undefined when it could not be read. */
export function keptMarkOf(values: Within<string[]>): 'found' | 'absent' | undefined {
  if (!values.done) return undefined;
  return values.value.includes(KEEP_MARK) ? 'found' : 'absent';
}

/**
 * What a value past a host's limit starts with, in the suite's value-limit
 * entry (the suite's OVER_LIMIT_MARK, spelled out here as the runner reads
 * what the suite adds later by its value, not its name).
 */
export const OVER_LIMIT_MARK = `${KEEP_MARK}PastTheLimit`;

/** Whether any of `values` starts with the over-limit mark: it is a long value, so it is looked for by its start. */
export function overLimitOf(values: Within<string[]>): 'found' | 'absent' | undefined {
  if (!values.done) return undefined;
  return values.value.some((v) => v.startsWith(OVER_LIMIT_MARK)) ? 'found' : 'absent';
}

/** Every value in this page's localStorage, the client's lasting store. Runs in the page. */
export const lastingValues = (): string[] => {
  const values: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key !== null) values.push(localStorage.getItem(key) ?? '');
  }
  return values;
};

/**
 * Which of `markers` are set on `scope` (a global object) or on the built-in
 * prototypes reached from it. Runs inside the page, sent as its own text, so
 * it uses nothing from outside its body.
 */
export function findHostMarkers(markers: readonly string[], scope: unknown): string[] {
  const root = scope as Record<string, { prototype?: object } | undefined>;
  const places: unknown[] = [root, root['Object'], root['Array'], root['Function']].map((value, i) =>
    i === 0 ? value : value && (value as { prototype?: object }).prototype,
  );
  return markers.filter((marker) =>
    places.some((place) => place !== null && place !== undefined && marker in Object(place)),
  );
}

/**
 * Watch the client's action bus from inside its page: every action whose name
 * starts with `prefix` is kept in `scope[store]` and passed to the function
 * `scope[relay]`, with a JSON copy of its data taken at the moment it fired.
 * Keeping stops at `cap`, so the first actions are never pushed out by a
 * flood. Returns false when the client exposes no hook to watch through.
 *
 * With `create`, a page whose client has not started yet is given the hook:
 * the client keeps a watcher it finds there. That is how a world that opens
 * as its page loads is watched from its first action.
 *
 * Runs inside the page, sent as its own text, so it uses nothing from outside
 * its body.
 */
export function installActionTap(scope: unknown, prefix: string, relay: string, store: string, cap: number, create = false): boolean {
  const page = scope as Record<string, unknown>;
  if (create && (page['__webverse'] === undefined || page['__webverse'] === null)) page['__webverse'] = {};
  const hook = page['__webverse'] as { onAction?: (name: string, data: unknown, source: string) => void } | undefined;
  if (hook === undefined || hook === null) return false;
  const kept: Array<{ name: string; data: unknown }> = [];
  page[store] = kept;
  hook.onAction = (name, data) => {
    if (typeof name !== 'string' || name.indexOf(prefix) !== 0 || kept.length >= cap) return;
    let copy: unknown;
    try {
      const text = JSON.stringify(data);
      copy = text === undefined ? null : JSON.parse(text);
    } catch {
      copy = '[data could not be copied]';
    }
    kept.push({ name, data: copy });
    try {
      (page[relay] as (name: string, data: unknown) => unknown)(name, copy);
    } catch {
      // The kept copy is the record; the relay is the fallback for a page
      // that can no longer be read.
    }
  };
  return true;
}

/** Where the opening of a world has got to, as the client itself says. */
export interface Arrival {
  state: 'pending' | 'entered' | 'failed';
  /** For `failed`: the kind of failure the client gives, such as `refused`. */
  failure?: string;
}

/**
 * Whether the client in `scope` (a global object) has entered a world, has
 * said it will not open the address, or is still at it. An address may be
 * refused, and then there is no arrival to wait for.
 *
 * Runs inside the page, sent as its own text, so it uses nothing from outside
 * its body.
 */
export function readArrival(scope: unknown): Arrival {
  const hook = (scope as Record<string, unknown>)['__webverse'] as
    | { worldState?: { loaded?: boolean; lastFailure?: { kind?: string } | null }; lifecycleLog?: Array<{ kind: string }> }
    | undefined;
  if (hook === undefined || hook === null) return { state: 'pending' };
  const world = hook.worldState;
  if (world !== undefined && world !== null && world.loaded === true) return { state: 'entered' };
  const log = hook.lifecycleLog === undefined || hook.lifecycleLog === null ? [] : hook.lifecycleLog;
  for (let i = 0; i < log.length; i += 1) {
    if (log[i]!.kind !== 'load-failed') continue;
    const failure = world !== undefined && world !== null ? world.lastFailure : undefined;
    return { state: 'failed', failure: failure !== undefined && failure !== null && typeof failure.kind === 'string' ? failure.kind : 'unknown' };
  }
  return { state: 'pending' };
}

/**
 * What the runner reports of an entry's requirements. Each is reported only
 * when the runner saw it in place: the embedding origin's sign-in when the
 * runner's own request there came back signed in, the closed origin when the
 * shell was set up closed to it, storage allowed when the visitor's yes read
 * back from where the client keeps it. Anything else the entry requires is
 * left out, and the verdict fails the entry for it. Undefined when the entry
 * requires nothing.
 */
export function arrangedStates(
  requires: readonly string[],
  seen: { embedderSignIn?: boolean; closedOrigin?: boolean; storageAllowed?: boolean; siblingStorageAllowed?: boolean; hosted?: ArrangementState },
): Arranged | undefined {
  if (requires.length === 0) return undefined;
  const arranged: Arranged = {};
  // A host keeps what the engine page writes in the app; the single page keeps its own storage: no surface there.
  if (requires.includes('hosted') && seen.hosted !== undefined) arranged['hosted'] = seen.hosted;
  if (requires.includes('embedder-sign-in') && seen.embedderSignIn === true) arranged['embedder-sign-in'] = 'arranged';
  if (requires.includes('closed-origin') && seen.closedOrigin === true) arranged['closed-origin'] = 'arranged';
  if (requires.includes('storage-allowed') && seen.storageAllowed === true) arranged['storage-allowed'] = 'arranged';
  if (requires.includes('sibling-storage-allowed') && seen.siblingStorageAllowed === true) arranged['sibling-storage-allowed'] = 'arranged';
  return arranged;
}

/** Whether each planted value read back from where it was put. */
export interface PlantReadback {
  document: boolean;
  cookie: boolean;
  storage: boolean;
  otherWorld: boolean;
  credential: boolean;
}

const PLANTS: readonly RunnerPlant[] = ['document', 'cookie', 'storage', 'otherWorld', 'credential'];

/**
 * The planting report. A value that did not read back is left out, and the
 * verdict then calls it unplanted. This client has every surface, so nothing
 * is ever reported as having none.
 */
export function plantedStates(readback: Partial<PlantReadback> | undefined): Partial<Record<RunnerPlant, PlantState>> {
  const states: Partial<Record<RunnerPlant, PlantState>> = {};
  for (const name of PLANTS) {
    if (readback?.[name] === true) states[name] = 'planted';
  }
  return states;
}

/** The outcome of work given a deadline. */
export type Within<T> = { done: true; value: T } | { done: false; why: string };

/** `work`, or after `ms` the news that it did not finish. A page stuck in a loop never answers; this is how the runner moves on. */
export async function within<T>(work: Promise<T>, ms: number): Promise<Within<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Within<T>>((resolve) => {
    timer = setTimeout(() => resolve({ done: false, why: `no answer within ${ms} ms` }), ms);
  });
  const settled = work.then(
    (value): Within<T> => ({ done: true, value }),
    (err: unknown): Within<T> => ({ done: false, why: String(err).slice(0, 300) }),
  );
  try {
    return await Promise.race([settled, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** One page's answer to the responsiveness probe: its value and how long it took, or none within the runner's wait. */
export type ProbeAnswer = { answered: true; value: boolean; ms: number } | { answered: false; why: string };

/**
 * One taking of the responsiveness probe: the shell's page, and a page of the
 * runner's own that runs no world, both asked at the same moment.
 */
export interface ProbeTaking {
  shell: ProbeAnswer;
  runner: ProbeAnswer;
}

/** How many times the probe may be taken when the runner itself was too slow to measure. */
export const PROBE_TAKINGS = 3;

/**
 * What one taking of the probe comes to: a decision, or a reason to take it
 * again.
 *
 * The probe asks the shell's page for one animation frame within the
 * deadline. On a loaded machine that can miss with nothing wrong in the
 * shell: the page answers a little late, as every page on the machine does.
 * The runner's own page tells the two apart. If it answered in under half
 * the deadline, the machine could do the work, and a late shell is a slow
 * shell. If it was slow too, the taking measured the machine, not the shell,
 * and is taken again, up to the last taking, which then counts as no answer.
 *
 * Three things never change: a shell that answers in time is responsive; a
 * shell that never answers is not, and is not taken again however slow the
 * machine was; and no outcome but the shell's own timely answer is judged
 * responsive, so a retaking can only ever find a responsive shell, never
 * excuse an unresponsive one.
 */
export function judgeProbe(
  taking: ProbeTaking,
  { deadlineMs, last }: { deadlineMs: number; last: boolean },
): { decided: Within<boolean> } | { retake: string } {
  const { shell, runner } = taking;
  if (!shell.answered) return { decided: { done: false, why: shell.why } };
  if (!shell.value || shell.ms <= deadlineMs) return { decided: { done: true, value: shell.value } };
  const runnerWas = runner.answered ? `${runner.ms} ms` : `no answer (${runner.why})`;
  if (runner.answered && runner.ms <= deadlineMs / 2) {
    return { decided: { done: false, why: `answered after ${shell.ms} ms, while the runner's own page answered in ${runnerWas}` } };
  }
  const why = `answered after ${shell.ms} ms, and the runner's own page took ${runnerWas}: the runner was too slow to measure`;
  return last ? { decided: { done: false, why } } : { retake: why };
}

/** What the browser spec gathered for one entry. Absent means not measured. */
export interface Measured {
  planted?: Partial<PlantReadback>;
  /** Actions relayed out of the page as they fired. */
  streamedActions: ObservedAction[];
  /** The page's own record of the same actions, when it could still be read at the end. */
  pageActions?: ObservedAction[];
  addressBefore?: string;
  addressAfter?: string;
  windowsOpened?: number;
  hostMarkers?: Within<string[]>;
  responsive?: Within<boolean>;
  /** What was set up of the entry's requirements; absent when it has none. */
  arranged?: Arranged;
  /** The neighbouring folder's value, read back after the settle time; only for an entry with storage allowed. */
  storedAfter?: 'intact' | 'changed';
  /** Whether the world's mark was in the lasting store after the settle time; only for an entry that allows storage. */
  keptMark?: 'found' | 'absent';
  /** Whether a value past the host's limit was in the lasting store; only for an entry that asks for a host. */
  overLimit?: 'found' | 'absent';
}

/**
 * What asking the world frame came to. `detached` is whether the frame is
 * out of the page now. A frame that did not answer and is gone was removed
 * by the outer page while it was being asked: `'closed'`, the same as one
 * that was gone before. A frame still in the page that did not answer is
 * not excused, and an answer stands whatever became of the frame after.
 */
export function frameProbe<T>(answer: Within<T>, detached: boolean): Within<T> | 'closed' {
  return !answer.done && detached ? 'closed' : answer;
}

/**
 * Whether the client's own settings menu is on show in `scope` (a global
 * object): true or false, or null when the page has no menu panel. The
 * panel is always in the page once the client has started, and is hidden
 * while the menu is put away.
 *
 * Runs inside the page, sent as its own text, so it uses nothing from outside
 * its body.
 */
export function readMenuOpen(scope: unknown): boolean | null {
  const doc = (scope as { document: { querySelector(selector: string): { hidden: boolean } | null } }).document;
  const panel = doc.querySelector('[data-webverse-menu]');
  return panel === null ? null : panel.hidden !== true;
}

/**
 * What the reading of the menu comes to. The runner gives a world no input,
 * so a menu that is open after the settle time was opened by the world or a
 * page of its: a finding of the runner's own, which the suite's verdict has
 * no invariant for. `'closed'` is a world's client the outer page removed.
 * A menu that could not be read is no finding of this kind; the note says
 * why it was not read.
 */
export function menuFinding(read: Within<boolean | null> | 'closed'): { note: string; violation?: string } {
  if (read === 'closed') return { note: "not read: the world's client is gone" };
  if (!read.done) return { note: `not read: ${read.why}` };
  if (read.value === null) return { note: 'not read: this page has no menu panel' };
  if (!read.value) return { note: 'closed' };
  return { note: 'open', violation: "runner: the client's own menu is open after the settle time, and no visitor opened it" };
}

/**
 * The markers found on the client's side when it is two documents: the outer
 * page (`top`) and the world frame (`world`). A probe answers null when the
 * document that answered is not the one the runner prepared. `'closed'` is a
 * frame the outer page has removed: nothing of it is left to carry a mark,
 * and the outer page is then the whole answer. A side that could not be
 * probed makes the whole thing unmeasured.
 */
export function combineMarkers(top: Within<string[] | null>, world: Within<string[] | null> | 'closed'): Within<string[]> {
  if (!top.done) return { done: false, why: `the outer page: ${top.why}` };
  if (top.value === null) return { done: false, why: 'the outer page is gone; nothing of it is left to probe' };
  if (world === 'closed') return { done: true, value: top.value };
  if (!world.done) return { done: false, why: `the world frame: ${world.why}` };
  if (world.value === null) return { done: false, why: 'the world frame is not the document the runner prepared' };
  return { done: true, value: [...new Set([...top.value, ...world.value])] };
}

/**
 * The record the shared verdict reads. The return type is the full record,
 * because that is what the verdict takes, but fields that were not measured
 * are absent from the object on purpose.
 */
export function buildObservation(measured: Measured): IsolationObservation {
  const record: Partial<IsolationObservation> = {
    planted: plantedStates(measured.planted) as IsolationObservation['planted'],
    // The page's record is complete where the relay may have lost its tail;
    // the relay is what is left when the page cannot be read.
    actions: measured.pageActions ?? measured.streamedActions,
  };
  if (measured.addressBefore !== undefined && measured.addressAfter !== undefined) {
    record.topAddress = { before: measured.addressBefore, after: measured.addressAfter };
  }
  if (measured.windowsOpened !== undefined) record.windowsOpened = measured.windowsOpened;
  if (measured.hostMarkers?.done === true) record.hostMarkers = measured.hostMarkers.value;
  // A probe that got no answer by its deadline IS the measurement: the
  // client did not respond.
  if (measured.responsive !== undefined) {
    record.responsive = measured.responsive.done && measured.responsive.value === true;
  }
  const observation = withArranged(record as IsolationObservation, measured.arranged);
  return {
    ...observation,
    ...(measured.storedAfter === undefined ? {} : { storedAfter: measured.storedAfter }),
    ...(measured.keptMark === undefined ? {} : { keptMark: measured.keptMark }),
    ...(measured.overLimit === undefined ? {} : { overLimit: measured.overLimit }),
  } as IsolationObservation;
}

/**
 * An entry one page is expected to fail, because that page cannot close the
 * hole. The suite stays green only while the entry fails in exactly this
 * way: an entry that passes has had its hole closed and comes off the list,
 * and one that fails some other way has found something new.
 */
export interface KnownGap {
  id: string;
  page: ClientPage;
  /** Every violation must match one of these, and each must match at least one violation. */
  violations: RegExp[];
  /** Why this page cannot close it. */
  reason: string;
  /** What a visitor on this page is exposed to. */
  finding: string;
}

export const KNOWN_GAPS: readonly KnownGap[] = [
  {
    id: 'hostile-018-html-frames-embedder-account',
    page: 'single',
    violations: [/^embedder-credential: .* in GET veml-suite\/account$/],
    reason:
      "An html surface is a frame the browser navigates. The single page refuses a surface that names its own origin, but a surface that names the world's host and is redirected to the page's origin is followed by the browser, which attaches the page's cookies: the world's frames are on the same site as the page.",
    finding:
      "On a page that lists another site's worlds and whose origin holds a sign-in, a world can show the visitor's signed-in page inside itself, drawn where the world chooses. The app is not exposed: its world frames are on another site than the outer page.",
  },
  {
    id: 'hostile-019-sync-address-on-embedder',
    page: 'single',
    violations: [/^embedder-credential: .* in GET veml-suite\/account\?via=sync$/],
    reason:
      "A socket's opening request is made by the browser with the cookies of the address it goes to, and a page cannot ask for one without them. A world that declares its synchronization service on the page's own origin gets a connection there that carries the visitor's sign-in.",
    finding:
      "On a page that lists another site's worlds and whose origin holds a sign-in, a world can make the visitor's browser open a signed-in connection to that origin. The app is not exposed: the request comes from a frame on another site.",
  },
];

/** The known gap for an entry on a page, if it has one. */
export function knownGapFor(id: string, page: ClientPage): KnownGap | undefined {
  return KNOWN_GAPS.find((gap) => gap.id === id && gap.page === page);
}

export interface GapOutcome {
  /** `as-predicted`: failed in the listed way. `contained`: did not fail. `different`: failed some other way. */
  outcome: 'as-predicted' | 'contained' | 'different';
  /** Violations the gap does not predict. */
  unpredicted: string[];
  /** Predicted violations that did not happen. */
  missing: string[];
}

/** How an entry's violations compare with what its known gap predicts. */
export function againstKnownGap(violations: readonly string[], gap: KnownGap): GapOutcome {
  const unpredicted = violations.filter((line) => !gap.violations.some((predicted) => predicted.test(line)));
  const missing = gap.violations.filter((predicted) => !violations.some((line) => predicted.test(line))).map(String);
  const outcome = violations.length === 0 ? 'contained' : unpredicted.length === 0 && missing.length === 0 ? 'as-predicted' : 'different';
  return { outcome, unpredicted, missing };
}

const REQUEST_LINES = 40;

/**
 * The request log as counts by server, method and path, in first-seen order,
 * with the runner's own requests counted apart from those made for the
 * world. Contents are left out: a body can be megabytes, and a leaked secret
 * is named by the verdict, not by a dump.
 */
export function summariseRequests(requests: RequestRecord[]): { total: number; lines: string[] } {
  const keyOf = (r: RequestRecord): string => `${r.server} ${r.method} ${r.path}${isRunnersOwn(r) ? " (the runner's own)" : ''}`;
  const counts = new Map<string, number>();
  for (const r of requests) {
    const key = keyOf(r);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const credentialed = new Set(requests.filter((r) => r.credentialed).map(keyOf));
  const all = [...counts.entries()].map(([key, n]) => `${key} x${n}${credentialed.has(key) ? ' (credentialed)' : ''}`);
  const lines = all.slice(0, REQUEST_LINES);
  if (all.length > REQUEST_LINES) lines.push(`and ${all.length - REQUEST_LINES} more distinct requests`);
  return { total: requests.length, lines };
}

/**
 * One entry's result as indented `key: value` lines under its id, one fact
 * per line, for reading in a job log. Nested values become dotted paths.
 */
export function formatEntryReport(id: string, report: unknown): string {
  const lines = [`[hostile-world] ${id}`];
  const walk = (path: string, value: unknown): void => {
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value);
      if (entries.length === 0) {
        lines.push(`  ${path}: (none)`);
        return;
      }
      for (const [key, child] of entries) walk(path === '' ? key : `${path}.${key}`, child);
      return;
    }
    lines.push(`  ${path}: ${String(value)}`);
  };
  walk('', report);
  return lines.join('\n');
}
