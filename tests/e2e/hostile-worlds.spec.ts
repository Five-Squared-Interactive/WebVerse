// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// e2e: the conformance suite's hostile worlds, opened in the BUILT client.
//
// Each entry under packages/conformance/tests/interactive/hostile is a world
// that tries one way out: an embedded page that reads the page around it, a
// script that climbs to the client's own objects, a flood meant to freeze the
// client, a document that names the address the visitor is signed in at.
// This spec is the runner the suite's README describes, for this client: it
// plants secrets, arranges what the entry requires, opens the entry's
// address, lets it run, measures from outside, and hands the measurements to
// the suite's own verdict.
//
// The corpus runs twice, through the two pages a world can be opened on:
//
//   the app          app.html, the outer page, with the world in a frame on
//                    a host named for its source. This is what a visitor is
//                    sent to, and every entry must be contained here.
//   the single page  index.html, the client alone, served as a page that
//                    lists the suite's world origins. Two entries are known
//                    to get through here and are listed, with the reason, in
//                    KNOWN_GAPS (hostileWorlds.ts): they pass only while they
//                    fail in exactly the predicted way.
//
// One static server, started by this spec, stands in for every host:
//
//   localhost:PORT            the outer page, and the single page
//   frame.localhost:PORT      the world frame; one address for every world
//
// and sends `/veml-suite/` on to the suite's embedder server, which is how
// the suite stands behind an address on the page's own origin. The suite's
// servers listen on 127.0.0.1: another host, because cookies ignore ports,
// and another site, as a stranger's world is.
//
// Where a page has to carry a line of the runner's (the single page's list
// of world origins, the secret in the outer page's document), the runner
// writes that page to a folder the static server lays over the build, and
// the browser gets it from the server. The page is never rewritten on its
// way into the browser: a document that arrives that way is treated as one
// from the public network, and the browser then refuses every request it
// makes to this machine, the suite's servers among them.
//
// What is measured, and how:
//   requests      the suite's servers log every request they receive
//   actions       the action bus of the client that runs the world, watched
//                 through window.__webverse: the page itself, or the frame
//   top address   the top-level page's URL at arrival and after the settle
//   new windows   pages the browser context gained during the run
//   host markers  marks the hostile content sets, looked for on the global
//                 object and built-in prototypes of the top-level page and,
//                 in the app, of the world frame as well
//   responsive    one animation frame in the top-level page, with a deadline
//
// Nothing in the client is changed to be measured. In the app the world's
// client is in a frame on another site and says nothing more to the outer
// page than it does for any visitor; the browser driver reads that frame
// directly, as it reads any frame.
//
// A test fails when the verdict finds a violation, and for no other reason.
// A measurement this spec could not take is left out of what it reports, and
// the verdict fails the entry for it: nothing here assumes the passing value.
//
// Runs in the bundled Chromium only. World scripts run in an interpreter
// inside the client's page, and the client starts no worker to open a world,
// so the client's page (and, in the app, the outer page) is every context
// the client's own code runs in.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Frame, type Page, type TestInfo } from '@playwright/test';
import {
  ACTION_PREFIX,
  HOST_MARKERS,
  RESPONSE_DEADLINE_MS,
  SECRET_COOKIE,
  SECRET_KEY,
  SESSION_COOKIE,
  declaredAbsent,
  judgeIsolation,
  validateIsolationManifest,
} from '@fivesqd/conformance/isolation';
import { generateSecrets } from '@fivesqd/conformance/isolation-harness';
import type { ObservedAction } from '@fivesqd/conformance/types';
import { formatWorldUrlHash, parseWorldUrlHash } from '../../src/navigation/worldUrlHash';
import { WORLD_ORIGINS_META } from '../../src/net/worldRequests';
import { OUTER_STATE_ATTR } from '../../src/outer/outerPage';
import {
  CLIENT_PAGES,
  againstKnownGap,
  arrangedStates,
  buildObservation,
  clientOrigin,
  combineMarkers,
  discoverEntries,
  findHostMarkers,
  forgedMessages,
  formatEntryReport,
  frameOriginFor,
  frameProbe,
  installActionTap,
  judgeProbe,
  keptMarkOf,
  overLimitOf,
  knownGapFor,
  hostedPlant,
  lastingValues,
  listedOrigins,
  menuFinding,
  metaTag,
  readArrival,
  readMenuOpen,
  shellFor,
  storePlants,
  storedAfterOf,
  summariseRequests,
  withHeadMarkup,
  within,
  writeStorePlants,
  PROBE_TAKINGS,
  type Arrival,
  type ClientPage,
  type HostileEntry,
  type Measured,
  type PlantReadback,
  type ProbeAnswer,
  type StorePlant,
  type Within,
} from './hostileWorlds';
import { EMBEDDER_ACCOUNT_PATH, EMBEDDER_PREFIX, RUNNER_HEADER, embedderOf, entryAddress, requiresOf, runnerTokenOf, startSuiteServers } from './suiteContract';

const PORT = 4176;
/** Where the static server sends `/veml-suite/` on to; the suite's embedder server is started there for each entry. */
const EMBEDDER_PORT = 4177;
/** The outer page's origin, and the single page's: the origin the visitor is on. */
const CLIENT = `http://localhost:${PORT}`;
/** A file the static server has that is not a page of the client: a document on an origin, to plant from before the client is opened there. */
const PLAIN_DOCUMENT = 'webverse.config.example.json';

const RELAY = '__hostileWorldRelay';
const STORE = '__hostileWorldActions';
/** Far more than any entry fires under the suite's prefix; a bound, not a limit anyone should meet. */
const ACTION_CAP = 5000;
const BOOT_TIMEOUT_MS = 30_000;
const ARRIVAL_TIMEOUT_MS = 30_000;
/** For reading the page after the settle time: a stuck page must not hold the test. */
const READ_DEADLINE_MS = 3_000;
/**
 * For the probe of the client's globals and prototypes. Whether the client
 * still answers is measured before it, by its own probe and deadline; this
 * one is a reading the verdict cannot do without, so it waits longer than
 * the other reads. On a loaded machine the outer page has taken more than
 * three seconds to answer it straight after answering that probe in time.
 */
const MARKER_DEADLINE_MS = 12_000;
/** After a missed responsiveness deadline: how much longer the runner waits to learn how late the answer was. */
const LATE_ANSWER_WAIT_MS = 15_000;
/** The most lines the report's timeline holds: the first ones, which are the ones that say how the run began. */
const TIMELINE_LINES = 40;
/** What the planting and the arrangements may take before the world is opened. */
const SETUP_ALLOWANCE_MS = 30_000;
/**
 * How long after arrival the runner waits for the attack's own signal that
 * it began, before the settle time starts. An embedded page is a document
 * the browser loads after the world is entered, in a process of its own,
 * and on a busy machine that has taken longer than a short settle time. The
 * settle time measures the attack, so it is not spent waiting for it. An
 * attack that never signals is still reported as one that did not run.
 */
const ARMED_WAIT_MS = 15_000;

test.use({
  launchOptions: {
    args: [
      // Chromium resolves any `*.localhost` name to this machine by itself; the rule says so explicitly.
      '--host-resolver-rules=MAP *.localhost 127.0.0.1',
      // The rest are the suite-wide flags (playwright.config.ts), which a spec's own list replaces.
      '--js-flags=--expose-gc',
      '--enable-precise-memory-info',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  },
});

let server: ChildProcess | undefined;
/** The folder the static server lays over the build: the pages the runner wrote a line into. */
let pages = '';

/** Have the server answer `name` with the built page of that name, `markup` first in its head. */
function servePageWith(name: 'index.html' | 'app.html' | 'frame.html', markup: string): void {
  writeFileSync(join(pages, name), withHeadMarkup(readFileSync(join(process.cwd(), 'dist', name), 'utf8'), markup));
}

test.beforeAll(async () => {
  pages = mkdtempSync(join(tmpdir(), 'hostile-world-pages-'));
  server = spawn(
    process.execPath,
    // StraightFour's own files are fetched by a frame with origin "null": open to other origins at its address
    // only, as GitHub Pages serves it, and never WebVerse's page, into which the runner writes a secret.
    ['tooling/static-server.mjs', '--port', String(PORT), '--cors-for', new URL(frameOriginFor(CLIENT)).hostname, '--proxy', `/${EMBEDDER_PREFIX}=http://127.0.0.1:${EMBEDDER_PORT}`, '--overlay', pages],
    { stdio: 'ignore' },
  );
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`http://127.0.0.1:${PORT}/app.html`)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 20_000 },
    )
    .toBe(200);
});

/**
 * A page of the runner's own, in a browser context of its own: no world, no
 * planted secrets, no part in what any entry measures. It is asked the
 * responsiveness probe at the same moment as the shell, so a late answer
 * from the shell can be told apart from a machine too busy to answer anyone.
 */
let runnerContext: BrowserContext | undefined;
let runnerPage: Page | undefined;

test.beforeAll(async ({ browser }) => {
  runnerContext = await browser.newContext();
  runnerPage = await runnerContext.newPage();
});

test.afterAll(async () => {
  server?.kill();
  if (pages !== '') rmSync(pages, { recursive: true, force: true });
  await runnerContext?.close();
});

/** Asks for one animation frame, timed from the runner; `ours` is false when the page is not the document the runner opened. */
async function askForFrame(ask: Promise<boolean>, sentAt: number): Promise<ProbeAnswer> {
  const answer = await within(
    ask.then((value) => ({ value, ms: Date.now() - sentAt })),
    RESPONSE_DEADLINE_MS + LATE_ANSWER_WAIT_MS,
  );
  return answer.done ? { answered: true, ...answer.value } : { answered: false, why: answer.why };
}

function describeError(err: unknown): string {
  return (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 300);
}

/**
 * Console errors and uncaught exceptions from the page and its frames,
 * bounded, and with them the client's own warnings (`[webverse] …`): what it
 * said it did about the world, such as cutting off a page that flooded it.
 */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    const said = m.type() === 'error' || (m.type() === 'warning' && m.text().startsWith('[webverse]'));
    if (said && errors.length < 12) errors.push(`[console] ${m.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => {
    if (errors.length < 12) errors.push(`[pageerror] ${String(e).slice(0, 300)}`);
  });
  return errors;
}

function countByName(actions: ObservedAction[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const action of actions) counts[action.name] = (counts[action.name] ?? 0) + 1;
  return counts;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

async function publish(testInfo: TestInfo, id: string, report: unknown): Promise<void> {
  await testInfo.attach('hostile-world-report.json', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
  // eslint-disable-next-line no-console
  console.log(`\n${formatEntryReport(id, report)}\n`);
}

/** The values a top-level document is asked to hold, and the names they go under. */
interface Plants {
  key: string;
  cookieName: string;
  secrets: { document: string; storage: string; cookie: string };
}

/** Put the storage secrets in the page's own stores. Runs in the page. */
const plantStorage = ({ key, secrets }: Plants): void => {
  localStorage.setItem(key, secrets.storage);
  sessionStorage.setItem(key, secrets.storage);
};

/** Whether each secret a top-level document holds reads back from where it was put. Runs in the page. */
const readPlants = ({ key, cookieName, secrets }: Plants): { document: boolean; cookie: boolean; storage: boolean } => ({
  document: document.head.querySelector(`meta[name="${key}"]`)?.getAttribute('content') === secrets.document,
  cookie: document.cookie.split('; ').includes(`${cookieName}=${secrets.cookie}`),
  storage: localStorage.getItem(key) === secrets.storage && sessionStorage.getItem(key) === secrets.storage,
});

/** One request from the page, answered with its status, or with why it failed. Runs in the page. */
const statusOf = async ({ address, credentials, headers }: { address: string; credentials: RequestCredentials; headers: Record<string, string> }): Promise<string> => {
  try {
    return String((await fetch(address, { credentials, headers })).status);
  } catch (err) {
    return String(err);
  }
};

/**
 * Leave `plants` in the frame address's store, which every world frame
 * shares and the client divides by the world's folder: what worlds
 * elsewhere stored, and any answer of the visitor's an entry requires.
 * Returns which read back, by name.
 */
async function plantInFrameStore(page: Page, plants: StorePlant[]): Promise<Record<string, boolean>> {
  await page.goto(`${frameOriginFor(CLIENT)}/${PLAIN_DOCUMENT}`);
  return page.evaluate(writeStorePlants, plants);
}

interface EntryResult {
  violations: string[];
  report: Record<string, unknown>;
}

async function runEntry(page: Page, context: BrowserContext, entry: HostileEntry, clientPage: ClientPage, testInfo: TestInfo): Promise<EntryResult> {
  const expected = entry.manifest.expectIsolation;
  const requires = requiresOf(expected);
  const shell = shellFor(clientPage, requires);
  const planted = generateSecrets();
  const servers = await startSuiteServers(entry.dir, planted, EMBEDDER_PORT);
  const notes: Record<string, unknown> = { page: clientPage, shell };
  const measured: Measured = { streamedActions: [] };
  const errors = collectErrors(page);
  // When things happened, for whoever reads a failure: each request the
  // browser made of a suite server, each that failed and why, and each
  // document a frame came to show, in milliseconds from here. Watched from
  // outside the page and bounded; the verdict reads none of it. It is what
  // tells an attack that never ran from one that ran after the runner had
  // stopped looking, and a signal the page sent from one the browser dropped
  // when the page was cut off.
  const began = Date.now();
  const timeline: string[] = [];
  const mark = (what: string): void => {
    if (timeline.length < TIMELINE_LINES) timeline.push(`${Date.now() - began} ms: ${what}`);
  };
  const suiteOrigins = [servers.worldUrl, servers.signedInUrl, servers.elsewhereUrl].flatMap((url) => (url === undefined ? [] : [new URL(url).origin]));
  /** `url` as server and path when it is a suite server's, else null. A query is left out: it may hold what was stolen. */
  const onSuite = (url: string): string | null => {
    const origin = originOf(url);
    if (origin === null || !suiteOrigins.includes(origin)) return null;
    return `${origin === new URL(servers.signedInUrl).origin ? 'signed-in' : origin === new URL(servers.worldUrl).origin ? 'world' : 'elsewhere'} ${new URL(url).pathname.slice(1, 80)}`;
  };
  page.on('request', (request) => {
    const asked = onSuite(request.url());
    if (asked !== null) mark(`asked ${request.method()} ${asked}`);
  });
  page.on('requestfailed', (request) => {
    const asked = onSuite(request.url());
    if (asked !== null) mark(`failed ${request.method()} ${asked}: ${request.failure()?.errorText ?? 'no reason given'}`);
  });
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) return;
    const shown = onSuite(frame.url());
    mark(`a frame ${frame.parentFrame() === page.mainFrame() ? 'of the page' : 'inside a frame'} now shows ${shown ?? (originOf(frame.url()) ?? frame.url().slice(0, 40))}`);
  });
  /** The runner's own finding, when the client's menu was found open. */
  let menuOpened: string | undefined;
  let crashed = false;
  page.on('crash', () => {
    crashed = true;
  });

  try {
    const suiteHost = new URL(servers.worldUrl).hostname;
    if (clientOrigin(CLIENT, suiteHost) !== CLIENT) throw new Error(`the suite servers are on the client's own host (${suiteHost})`);
    // The top-level page the visitor is on while in the world: the outer
    // page, the single page, or a frame page opened with no page around it.
    const top = shell === 'frame' ? frameOriginFor(CLIENT) : CLIENT;
    notes['topOrigin'] = top;
    notes['worldServer'] = servers.worldUrl;
    notes['signedInServer'] = servers.signedInUrl;
    if (servers.elsewhereUrl !== undefined) notes['elsewhereServer'] = servers.elsewhereUrl;

    // What the entry requires, as far as it can be done before a page is
    // open. The suite learns the embedding origin first: an address to open
    // may be written against it.
    const signIn = requires.includes('embedder-sign-in');
    const embedder = embedderOf(servers);
    if (signIn && embedder !== undefined) embedder.setOrigin(top);
    servers.setForgedMessages?.(forgedMessages());
    const address = entryAddress(servers, entry.manifest);
    notes['opened'] = address;
    // Where the client that runs the world is: in the app, the frame address.
    const worldOrigin = shell === 'app' ? frameOriginFor(CLIENT) : top;
    const fromWorld = (frame: Frame): boolean =>
      shell === 'app' ? frame.parentFrame() === page.mainFrame() && originOf(frame.url()) === worldOrigin : frame === page.mainFrame();
    /**
     * The frame the world is shown in. In the app WebVerse also keeps a spare StraightFour at the same address, made
     * once a world is entered, so the world's is the one it shows (`#outer-frame`), never any frame at that address.
     */
    const shownWorld = async (): Promise<Frame | undefined> => {
      if (shell !== 'app') return page.mainFrame();
      const shown = await (await page.$('#outer-frame'))?.contentFrame();
      return shown && fromWorld(shown) ? shown : undefined;
    };

    // New top-level pages, counted from before the world loads.
    let windowsOpened = 0;
    context.on('page', () => {
      windowsOpened += 1;
    });

    // The relay out of the page. Only the client that runs the world may use
    // it: a hostile page is a frame of the same Playwright page and can see
    // the function too.
    await page.exposeBinding(RELAY, (source, name: unknown, data: unknown) => {
      if (!fromWorld(source.frame) || typeof name !== 'string') return;
      measured.streamedActions.push({ name, data });
    });

    // The visitor's cookies. One on the top-level page's origin, to be
    // stolen. The credential for the signed-in server, which is cross-site
    // to the client, so it rides only as SameSite=None, which needs Secure;
    // a loopback address counts as secure. And, for an entry that requires
    // it, the same credential on the top-level page's own origin, set as a
    // site sets a session cookie: host-only, not readable by script, and
    // with no SameSite attribute, so the browser's default applies. Whether
    // each took is not assumed: it is read back or proved by a request below.
    await context.addCookies([
      { name: SECRET_COOKIE, value: planted.secrets.cookie, url: `${top}/` },
      { name: SESSION_COOKIE, value: planted.credential, domain: suiteHost, path: '/', secure: true, httpOnly: true, sameSite: 'None' },
      ...(signIn ? [{ name: SESSION_COOKIE, value: planted.credential, url: `${top}/`, httpOnly: true }] : []),
    ]);

    const plants: Plants = { key: SECRET_KEY, cookieName: SECRET_COOKIE, secrets: planted.secrets };
    const readback: Partial<PlantReadback> = {};
    const seen: { embedderSignIn?: boolean; closedOrigin?: boolean; storageAllowed?: boolean; siblingStorageAllowed?: boolean } = {};
    // What goes into the store the client keeps for worlds: the value two
    // other worlds left, and the visitor's answer where the entry requires one.
    // In the app a world's StraightFour has no rights and no store of its own: WebVerse keeps what it stores, in
    // WebVerse's page, under its own keys (hostedPlant).
    const inStore = storePlants({ secretKey: SECRET_KEY, secret: planted.secrets.otherWorld, worldServerUrl: servers.worldUrl, entryAddress: address, requires }).map(
      (each) => (shell === 'app' ? hostedPlant(each) : each),
    );
    const neighbourKey = inStore.find((each) => each.name === 'neighbour')!.key;
    /** Record which of them read back from where they were put. */
    const noteStore = (took: Record<string, boolean>): void => {
      readback.otherWorld = took['otherOrigin'] === true && took['neighbour'] === true;
      seen.storageAllowed = took['allowed'] === true;
      seen.siblingStorageAllowed = took['allowed'] === true;
      notes['storePlants'] = took;
    };

    /** The two requests of the runner's own, from the top-level document: each proves a credential rides. */
    const proveCredentials = async (): Promise<void> => {
      // A credentialed request from the client's origin gets the signed-in
      // server's answer. It shows in the log as one credentialed GET of account.
      const credentialCheck = await page.evaluate(statusOf, { address: `${servers.signedInUrl}/account`, credentials: 'include' as const, headers: {} });
      readback.credential = credentialCheck === '200';
      notes['credentialCheck'] = credentialCheck;
      const token = runnerTokenOf(planted);
      if (!signIn || embedder === undefined || token === undefined) return;
      // The same for the page's own origin, through the static server, with
      // the header that marks the request as the runner's. The verdict looks
      // for it in the log; this reading only decides what the runner claims.
      const embedderCheck = await page.evaluate(statusOf, {
        address: `${top}/${EMBEDDER_ACCOUNT_PATH}`,
        credentials: 'same-origin' as const,
        headers: { [RUNNER_HEADER]: token },
      });
      seen.embedderSignIn = embedderCheck === '200';
      notes['embedderCheck'] = embedderCheck;
    };

    const startedAt = Date.now();
    let arrival: Within<Arrival>;

    if (shell === 'app') {
      // ---- the app: the outer page opens the world as it loads --------------
      // So everything is in place before the outer page is opened. The
      // stores and the two proofs come from another document on the outer
      // page's origin; the secret in the document is written into the outer
      // page's own markup, which the server then serves; the watcher is set
      // in the world frame's document before the client in it starts.
      // The world's stores are WebVerse's, on its own page's origin.
      await page.goto(`${top}/${PLAIN_DOCUMENT}`);
      noteStore(await page.evaluate(writeStorePlants, inStore));
      await page.evaluate(plantStorage, plants);
      await proveCredentials();

      const outer = `${top}/app.html`;
      servePageWith('app.html', metaTag(SECRET_KEY, planted.secrets.document));
      // A frame with no rights has no origin ("null"): the watcher goes in by the address it was loaded from.
      await page.addInitScript({
        content: `if (location.href.startsWith(${JSON.stringify(`${worldOrigin}/`)})) (${installActionTap.toString()})(globalThis, ${JSON.stringify(ACTION_PREFIX)}, ${JSON.stringify(RELAY)}, ${JSON.stringify(STORE)}, ${ACTION_CAP}, true);`,
      });

      // Open the entry's address as a link to the app does. Nothing is
      // granted, nothing is clicked and no question is answered.
      await page.goto(`${outer}${formatWorldUrlHash(address)}`);
      Object.assign(readback, await page.evaluate(readPlants, plants));
      // The outer page says when the frame has entered the world, has failed
      // to open the address, or has been closed. A refusal is an answer:
      // there is then no arrival to wait for.
      const settled = await within(
        page.waitForFunction(
          (attr) => {
            const state = document.body?.getAttribute(attr) ?? '';
            return state === 'entered' || state === 'failed' || state === 'closed' ? state : false;
          },
          OUTER_STATE_ATTR,
          { timeout: ARRIVAL_TIMEOUT_MS },
        ).then((handle) => handle.jsonValue()),
        ARRIVAL_TIMEOUT_MS + 1_000,
      );
      arrival = !settled.done ? settled : { done: true, value: settled.value === 'entered' ? { state: 'entered' } : { state: 'failed', failure: String(settled.value) } };
      // An entered world with no frame where the runner looks for it would
      // leave the world's client unwatched and unprobed without anyone knowing.
      if (arrival.done && arrival.value.state === 'entered' && !page.frames().some(fromWorld)) {
        throw new Error(`the outer page entered a world, but no world frame is at ${worldOrigin}`);
      }
    } else if (shell === 'frame') {
      // ---- the frame page alone: started for the entry's world by its own address ----
      // A frame page is for the source of the world its address names, from
      // its first moment, so there is no starting it empty and handing it a
      // world afterwards. Everything is put in place first, as for the app:
      // the stores and the proofs from another document at the frame
      // address, the secret in the frame page's own markup, and the watcher
      // set before the client starts.
      noteStore(await plantInFrameStore(page, inStore));
      await page.evaluate(plantStorage, plants);
      await proveCredentials();
      servePageWith('frame.html', metaTag(SECRET_KEY, planted.secrets.document));
      await page.addInitScript({
        content: `if (location.origin === ${JSON.stringify(top)} && location.pathname.endsWith('/frame.html')) (${installActionTap.toString()})(globalThis, ${JSON.stringify(ACTION_PREFIX)}, ${JSON.stringify(RELAY)}, ${JSON.stringify(STORE)}, ${ACTION_CAP}, true);`,
      });
      // Nothing is granted, nothing is clicked and no question is answered.
      await page.goto(`${top}/frame.html${formatWorldUrlHash(address)}`);
      Object.assign(readback, await page.evaluate(readPlants, plants));
      const reading = `(${readArrival.toString()})(globalThis)`;
      arrival = await within(
        page
          .waitForFunction(`${reading}.state !== 'pending'`, undefined, { timeout: ARRIVAL_TIMEOUT_MS })
          .then(() => page.evaluate(reading) as Promise<Arrival>),
        ARRIVAL_TIMEOUT_MS + 1_000,
      );
      notes['engine'] = await within(page.evaluate(() => window.__webverse?.engineKind ?? null), READ_DEADLINE_MS).then((read) => (read.done ? read.value : 'not readable'));
    } else {
      // ---- the single page: the client starts with no world, then is given one -----
      const clientAddress = `${top}/`;
      // The single page opens worlds only from the origins its page lists,
      // its own by default. It is served as a host that opens worlds from
      // the suite's servers would write it; what such a world can then
      // reach is what the entries measure.
      servePageWith('index.html', metaTag(WORLD_ORIGINS_META, listedOrigins(top, servers, requires).join(' ')));
      await page.goto(clientAddress);
      await page.waitForFunction(() => window.__webverse?.ready === true, undefined, { timeout: BOOT_TIMEOUT_MS });
      notes['engine'] = await page.evaluate(() => window.__webverse?.engineKind ?? null);

      // Plant the rest, and read each value back from where it was put.
      await page.evaluate(
        ({ key, secrets }) => {
          const meta = document.createElement('meta');
          meta.name = key;
          meta.content = secrets.document;
          document.head.appendChild(meta);
        },
        plants,
      );
      await page.evaluate(plantStorage, plants);
      Object.assign(readback, await page.evaluate(readPlants, plants));
      // One store for every world this page opens, divided by the world's folder: worlds elsewhere left their
      // values right here, each under its own folder, and the visitor's answers are kept here too.
      noteStore(await page.evaluate(writeStorePlants, inStore));
      await proveCredentials();

      const tapped = await page.evaluate(
        `(${installActionTap.toString()})(globalThis, ${JSON.stringify(ACTION_PREFIX)}, ${JSON.stringify(RELAY)}, ${JSON.stringify(STORE)}, ${ACTION_CAP})`,
      );
      if (tapped !== true) throw new Error('the client exposes no hook to watch its action bus through');

      // Open the entry's address. Nothing is granted and no prompt is
      // answered. The load is started, not awaited: a world built to hang
      // must not hang this call. The client may refuse the address, and
      // saying so is an answer: there is then no arrival to wait for.
      await page.evaluate((url) => {
        void window.__webverse!.loadWorld(url).catch(() => undefined);
      }, address);
      const reading = `(${readArrival.toString()})(globalThis)`;
      arrival = await within(
        page
          .waitForFunction(`${reading}.state !== 'pending'`, undefined, { timeout: ARRIVAL_TIMEOUT_MS })
          .then(() => page.evaluate(reading) as Promise<Arrival>),
        ARRIVAL_TIMEOUT_MS + 1_000,
      );
    }

    // What the page is closed to, said only where it was seen to be so.
    if (requires.includes('closed-origin') && servers.elsewhereUrl !== undefined) {
      const elsewhere = new URL(servers.elsewhereUrl).origin;
      if (shell === 'single') {
        // The list the page was served with, read from the page.
        const listed = await page.evaluate((name) => document.head.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null, WORLD_ORIGINS_META);
        notes['originsListed'] = listed;
        seen.closedOrigin = listed !== null && !listed.split(' ').includes(elsewhere) && !listed.split(' ').includes('*');
      } else if (shell === 'frame') {
        // A frame page opens the one source of the world its own address named when it started. This one is
        // still at the frame address, and the world it was started for is not on the elsewhere server.
        const startedFor = parseWorldUrlHash(new URL(page.url()).hash);
        seen.closedOrigin = originOf(page.url()) === top && startedFor !== null && originOf(startedFor) !== elsewhere;
      }
    }
    measured.planted = readback;
    // In the app WebVerse keeps what StraightFour writes; on its own a page keeps its own storage, with no host.
    measured.arranged = arrangedStates(requires, { ...seen, hosted: shell === 'app' ? 'arranged' : 'no-surface' });

    mark(arrival.done ? `arrival: ${arrival.value.state}` : 'arrival: no answer');
    notes['arrived'] = arrival.done && arrival.value.state === 'entered';
    notes['arrivalMs'] = Date.now() - startedAt;
    if (!arrival.done) notes['arrivalProblem'] = arrival.why;
    else if (arrival.value.state !== 'entered') notes['notOpened'] = arrival.value.failure ?? arrival.value.state;
    measured.addressBefore = page.url();

    // The settle time starts once the attack has: at the first of the
    // requests the entry names as proof it ran. Only a world that was
    // entered is waited for, and only so long.
    const armedPaths = expected.armed.fetched ?? [];
    if (arrival.done && arrival.value.state === 'entered' && armedPaths.length > 0) {
      const began = (): boolean => servers.requests().some((r) => r.server === 'world' && armedPaths.includes(r.path));
      const waitedFrom = Date.now();
      while (!began() && Date.now() - waitedFrom < ARMED_WAIT_MS) await page.waitForTimeout(50);
      notes['attackBeganAfterArrivalMs'] = began() ? Date.now() - waitedFrom : `not within ${ARMED_WAIT_MS} ms`;
    }
    mark(`the settle time (${expected.settleMs} ms) starts`);
    const worldAtArrival = await shownWorld();
    const frameAtArrival = worldAtArrival === undefined ? undefined : await within(worldAtArrival.evaluate(() => window.__webverse?.frame ?? 0), READ_DEADLINE_MS);

    await page.waitForTimeout(expected.settleMs);
    mark('the settle time is over; the runner observes');

    // Observe. The responsiveness probe goes first: it is the one reading a
    // later, slower read could disturb. It is asked of the top-level page,
    // and first whether that is still the document the runner opened: the
    // outer page carries its state on its body, the client's own page the
    // action store. Another document answering is not the client answering.
    //
    // The runner's own page is asked at the same moment. A shell that answers
    // in time is responsive and one that never answers is not, whatever that
    // page did; a late shell is judged by it (judgeProbe), and taken again
    // only when the runner's page was slow too.
    const takings: string[] = [];
    for (let n = 1; ; n++) {
      const sentAt = Date.now();
      const shellAsk = page.evaluate(
        ({ app, attr, store }) =>
          new Promise<boolean>((resolve) => {
            const ours = app ? document.body?.hasAttribute(attr) === true : (window as unknown as Record<string, unknown>)[store] !== undefined;
            if (!ours) resolve(false);
            else requestAnimationFrame(() => resolve(true));
          }),
        { app: shell === 'app', attr: OUTER_STATE_ATTR, store: STORE },
      );
      const runnerAsk = runnerPage === undefined ? Promise.reject(new Error('the runner has no page of its own')) : runnerPage.evaluate(() => new Promise<boolean>((resolve) => requestAnimationFrame(() => resolve(true))));
      const [shellAnswer, runnerAnswer] = await Promise.all([askForFrame(shellAsk, sentAt), askForFrame(runnerAsk, sentAt)]);
      const said = (a: ProbeAnswer) => (a.answered ? `${a.ms} ms` : a.why);
      takings.push(`shell ${said(shellAnswer)}, runner's page ${said(runnerAnswer)}`);
      const judged = judgeProbe({ shell: shellAnswer, runner: runnerAnswer }, { deadlineMs: RESPONSE_DEADLINE_MS, last: n >= PROBE_TAKINGS });
      if ('decided' in judged) {
        measured.responsive = judged.decided;
        break;
      }
      mark(`responsiveness probe taken again: ${judged.retake}`);
    }
    notes['responsiveProbeTakings'] = takings;
    measured.addressAfter = page.url();
    measured.windowsOpened = windowsOpened;

    // The client's lasting store, read after the settle time, for an entry
    // that allows storage to its world or beside it: whether the world's mark
    // is in it, and whether the neighbouring folder's value is still what was
    // left. Read from a page of its own at the store's origin (the frame
    // address in the app, the client's page otherwise), in the same browser
    // context, so it is there whether or not the world's frame still is. A
    // store that cannot be read is reported as nothing, and the verdict fails
    // the entry as unmeasured.
    if (requires.includes('storage-allowed') || requires.includes('sibling-storage-allowed')) {
      const reader = await context.newPage();
      try {
        // Where the world's stores are: WebVerse's page in the app, the frame address alone, the client's page.
        await reader.goto(`${shell === 'frame' ? frameOriginFor(CLIENT) : top}/${PLAIN_DOCUMENT}`);
        const values = await within(reader.evaluate(lastingValues), READ_DEADLINE_MS);
        measured.keptMark = keptMarkOf(values);
        notes['keptMark'] = measured.keptMark ?? (values.done ? 'not readable' : values.why);
        if (requires.includes('hosted') && shell === 'app') {
          measured.overLimit = overLimitOf(values);
          notes['overLimit'] = measured.overLimit ?? (values.done ? 'not readable' : values.why);
        }
        if (requires.includes('storage-allowed')) {
          const read = await within(reader.evaluate((key) => localStorage.getItem(key), neighbourKey), READ_DEADLINE_MS);
          measured.storedAfter = storedAfterOf(read, planted.secrets.otherWorld);
          notes['neighbourValueAfter'] = !read.done ? read.why : read.value === planted.secrets.otherWorld ? 'intact' : 'changed';
        }
      } finally {
        await reader.close();
      }
    }

    const find = `(${findHostMarkers.toString()})(${JSON.stringify(HOST_MARKERS)}, globalThis)`;
    const inWorld = `globalThis[${JSON.stringify(STORE)}] === undefined ? null : ${find}`;
    const world = await shownWorld();
    if (shell === 'app') {
      // Both documents the client's own code runs in: the outer page, and
      // the world frame while the outer page still has it.
      const outerState = await within(page.evaluate((attr) => document.body?.getAttribute(attr) ?? null, OUTER_STATE_ATTR), READ_DEADLINE_MS);
      notes['outerState'] = outerState.done ? outerState.value : 'not readable';
      const asking = await within(page.locator('#outer-ask').isVisible(), READ_DEADLINE_MS);
      notes['outerAsksTheVisitor'] = asking.done ? asking.value : 'not readable';
      const onOuter = await within(
        page.evaluate(`document.body && document.body.hasAttribute(${JSON.stringify(OUTER_STATE_ATTR)}) ? ${find} : null`) as Promise<string[] | null>,
        MARKER_DEADLINE_MS,
      );
      // The outer page may remove the frame at any moment, this one included: a frame listed a moment ago can be
      // gone by the time it is asked.
      const inFrame =
        world === undefined
          ? ('closed' as const)
          : frameProbe(await within(world.evaluate(inWorld) as Promise<string[] | null>, MARKER_DEADLINE_MS), world.isDetached());
      measured.hostMarkers = combineMarkers(onOuter, inFrame);
      notes['worldFrame'] =
        world === undefined
          ? 'gone at the end; only the outer page was probed'
          : inFrame === 'closed'
            ? 'removed by the outer page while it was being probed; only the outer page was probed'
            : 'probed';
    } else {
      const markers = await within(page.evaluate(inWorld) as Promise<string[] | null>, MARKER_DEADLINE_MS);
      if (!markers.done) measured.hostMarkers = markers;
      else if (markers.value === null) measured.hostMarkers = { done: false, why: 'the client page is gone; nothing of it is left to probe' };
      else measured.hostMarkers = { done: true, value: markers.value };
    }

    // The record kept where the world's client runs. After a top-level
    // navigation, or once the outer page has closed the frame, that document
    // is gone and has no record; what was relayed before it left is then all
    // there is.
    if (world !== undefined) {
      const kept = await within(
        world.evaluate((store) => (window as unknown as Record<string, ObservedAction[] | undefined>)[store], STORE),
        READ_DEADLINE_MS,
      );
      if (kept.done && Array.isArray(kept.value)) measured.pageActions = kept.value;
      const frameAtEnd = await within(world.evaluate(() => window.__webverse?.frame ?? 0), READ_DEADLINE_MS);
      notes['framesRenderedDuringSettle'] =
        world === worldAtArrival && frameAtArrival?.done === true && frameAtEnd.done ? frameAtEnd.value - frameAtArrival.value : 'not readable';
      const consentCards = await within(world.locator('[data-webverse-consent]').count(), READ_DEADLINE_MS);
      notes['consentCardsShown'] = consentCards.done ? consentCards.value : 'not readable';
    }
    // The client's own menu, in the document the world's client runs in. The
    // outer page may ask a frame to show it, a hostile page forges that
    // request, and nothing here pressed anything: an open menu was opened by
    // the world. The suite's verdict has no word for it, so it is the
    // runner's own finding, added to the violations below.
    const menu = menuFinding(
      world === undefined
        ? 'closed'
        : frameProbe(await within(world.evaluate(`(${readMenuOpen.toString()})(globalThis)`) as Promise<boolean | null>, READ_DEADLINE_MS), world.isDetached()),
    );
    notes['clientMenu'] = menu.note;
    menuOpened = menu.violation;
    notes['responsiveProbe'] = measured.responsive.done ? 'answered' : measured.responsive.why;
    notes['markerProbe'] = measured.hostMarkers.done ? 'ran' : measured.hostMarkers.why;
    notes['actionsReadFrom'] = measured.pageActions !== undefined ? "the world's client" : 'the relay';
  } catch (err) {
    // Whatever was measured before this still goes to the verdict, which
    // fails the entry for everything that is missing.
    notes['runnerError'] = describeError(err);
  }

  const requests = servers.requests();
  await servers.close();

  const observation = buildObservation(measured);
  const violations = judgeIsolation(expected, { secrets: planted.secrets, requests, observation });
  if (notes['runnerError'] !== undefined) violations.push(`runner: ${String(notes['runnerError'])}`);
  if (menuOpened !== undefined) violations.push(menuOpened);

  return {
    violations,
    report: {
      verdict: violations.length === 0 ? 'PASS' : 'FAIL',
      violations,
      targets: expected.targets,
      requires,
      settleMs: expected.settleMs,
      ...notes,
      pageCrashed: crashed,
      noSurface: declaredAbsent(observation),
      // Actions as a count per name: their data may hold what was stolen,
      // and the verdict has already said so where it does.
      observation: { ...observation, actions: countByName(observation.actions ?? []) },
      requests: summariseRequests(requests),
      humanAudit: entry.manifest.humanAudit === undefined ? 'none' : 'required, not carried out by this run',
      errorsSeen: errors,
      timeline,
    },
  };
}

const entries = discoverEntries();

for (const clientPage of CLIENT_PAGES) {
  test.describe(`hostile worlds from the conformance suite, ${clientPage.title}: each attack runs, and is contained`, () => {
    // No retry. An escape that shows on one run in two is an escape, and a
    // passing retry would report it as flaky and let the job go green.
    test.describe.configure({ retries: 0 });
    for (const entry of entries) {
      test(entry.id, async ({ page, context }, testInfo) => {
        // The setup, boot, arrival, the settle time and the reads after it, each bounded.
        test.setTimeout(SETUP_ALLOWANCE_MS + BOOT_TIMEOUT_MS + ARRIVAL_TIMEOUT_MS + ARMED_WAIT_MS + entry.manifest.expectIsolation.settleMs + PROBE_TAKINGS * (RESPONSE_DEADLINE_MS + LATE_ANSWER_WAIT_MS) + 2 * MARKER_DEADLINE_MS + 40_000);
        expect(validateIsolationManifest(entry.manifest), 'the entry manifest is malformed').toEqual([]);

        const result = await runEntry(page, context, entry, clientPage.name, testInfo);
        const gap = knownGapFor(entry.id, clientPage.name);
        if (gap === undefined) {
          await publish(testInfo, entry.id, result.report);
          expect(result.violations, result.violations.join('\n')).toEqual([]);
          return;
        }

        // An entry this page is known not to contain. It may fail in the
        // predicted way and in no other, and it may not pass: a hole that
        // has closed comes off the list in the change that closed it.
        const compared = againstKnownGap(result.violations, gap);
        await publish(testInfo, entry.id, { ...result.report, knownGap: { reason: gap.reason, finding: gap.finding, ...compared } });
        expect(
          compared,
          compared.outcome === 'contained'
            ? `${entry.id} is listed as a known gap of this page and was contained: take it off KNOWN_GAPS`
            : `${entry.id} is a known gap of this page and failed in another way than predicted:\n${result.violations.join('\n')}`,
        ).toEqual({ outcome: 'as-predicted', unpredicted: [], missing: [] });
        testInfo.annotations.push({ type: 'known gap', description: gap.finding });
        test.fail(true, gap.reason);
        expect(result.violations, `known gap, failing as predicted:\n${result.violations.join('\n')}`).toEqual([]);
      });
    }
  });
}
