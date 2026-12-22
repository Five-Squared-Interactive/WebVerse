// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The page around a world frame: the world fills the window, and a bar and
 * a few panels float over it.
 *
 * The page holds the visitor's place (its own address names the world, as
 * `#world-url=`), frames the client on the host for that world's source,
 * and acts on what the frame reports. With no world named it opens the
 * lobby its host page names, which is a world in a frame like any other.
 * It never loads a world's files, and it converts no model: both are a
 * frame's work.
 *
 * The bar is this page's own and no world can draw on it. It shows where
 * the visitor is as a browser's own bar does, by the address in its one
 * field, and that comes from what this page did, not from what the frame
 * says: the address this page opened, which a frame may move only to
 * another world on its own source (`trueAddress`). The title, the one thing
 * a world supplies, is in the tab's title and nowhere in the bar, as text,
 * cut short, and not at all when it reads as an address or as one of this
 * page's own words (`shownTitle`).
 * A world can also ask to take the visitor elsewhere: a door the visitor
 * used moves them at once, anything else shows the place and waits for
 * their click (`decideOpen`). And it can say the visitor is walking, at
 * which the bar steps out of the way until they stop or ask for it.
 *
 * This page holds no sign-in of any kind. It sends a frame something in
 * exactly one case: the visitor's own file, or the world Blender made of
 * it, is posted to the frame kept for such files (outerImport.ts). What
 * that frame sends back is a world as files, read as a stranger's
 * (importHandoff.ts), which this page offers to save, or to hand to the
 * service its host page names: the visitor is sent there, in this tab,
 * with the world in a form, signs in and posts on the service's own page,
 * and comes back with the world's address (handoff.ts, outerPolicy.ts).
 *
 * It registers no service worker, and the only windows it opens are
 * Blender's two, on the host kept for files and never on its own origin
 * (blendHandback.ts). It hands the first the visitor's Blender file and
 * takes a world from the second, read by the same reader.
 *
 * A frame that posts faster than its limit is removed, which is the only
 * way to stop the browser handing its messages over.
 *
 * The page builds its own markup inside `<body>`, so a host page needs only
 * its `<meta>` lines, the stylesheet and the script. Every word it shows is
 * in outerStrings.ts, and nothing it catches is shown as it was thrown.
 */
import { parseWorldUrlHash, formatWorldUrlHash } from '../navigation/worldUrlHash';
import { blendWindowUrl } from '../import/blendHandback';
import { classifyImport, IMPORT_MODEL_EXTS, type ImportFile } from '../import/importFiles';
import { importHandoff, importModels, readImportHandoff, readImportSignal, type ImportHandoff } from '../import/importHandoff';
import {
  askAddress,
  buildHandover,
  clearPending,
  newState,
  notePending,
  readPending,
  readReturn,
  withoutReturn,
  type Handover,
  type HandoverWorld,
  type PendingHandoff,
  type TabNotes,
} from './handoff';
import {
  FRAME_ALLOW,
  FRAME_PAGE,
  frameAllowFor,
  landsInSameSpace,
  frameWith,
  qualityWord,
  type FrameWord,
  frameOriginOf,
  FRAME_SANDBOX,
  HOSTED_ORIGIN,
  WRAPPED_WORD,
  readBlenderAddress,
  FRESH_PER_MINUTE,
  WORLD_FRAME_SANDBOX,
  FRAMES_DOMAIN_META,
  SHOWN_TITLE_LENGTH,
  barAddress,
  createFrameChannel,
  decideOpen,
  linkedWorld,
  placeLink,
  placeWorld,
  readBarInput,
  framesFitPage,
  readFramesDomain,
  shownTitle,
  showsLookCue,
  placeOnWorld,
  trueAddress,
  type FrameChannel,
  type WorldPlace,
} from './outerCore';
import { LOBBY_META, WORLDS_LIST_ID, matchWorlds, readLobby, readSampleWorlds, type SampleWorld } from './lobby';
import { keepYourWorlds, mergeWorlds, readFeed, readRecentWorlds, readYourWorlds, rememberVisit, worldsFeedAddress } from './worldsPanel';
import { bindStraightFour, makeSecret, type BoundStraightFour, type HostedStart, type StraightFourWindow } from '../host/hostPort';
import { HANDSHAKE_PARAM } from '../host/portHost';
import { fetchStartDocument, folderOf, inFolder, type HandedDocument } from '../host/startDocument';
import { withWorldPass } from '../net/worldPass';
import { editFlowText, hostSignInAddress } from '../net/editPass';
import { createHostAreas, HOST_KEY_PREFIX } from './hostAreas';
import type { PlaceSection } from './placeSection';
import type { Addons } from './serviceAddons';
import { IMPORT_PAGE, importPlace, mayOpenWindow, type ImportPlace } from './outerImport';
import { mayAddServices, mayHandTo, namedByPolicy, readHandoffServices, readPagePolicy, type HandoffService } from './outerPolicy';
import { MAX_ADDED, readPastedService, readStoredServices, storedServices, type AddedService } from './addedServices';
import { narrowFormAction } from './narrowPolicy';
import { ADDED_NOTE_KEY, browserStorage, createOuterStore, EDIT_FLOW_KEY, hostStorage, tabNotes, type Look, type OuterStorage } from './outerStore';
import { STRINGS } from './outerStrings';
import { named as worldNamed, type XmlTools } from './worldTitle';
import { isSignedIn, signInAddress, signInHref, signOut, type OwnWorld } from './visitorSignIn';
import { countAddress, countSwitch, createVisitCounter, deferredCounter, deviceOf, linkTag, referrerHost, sendCount, type IsPublic, type VisitCounter } from './visitCount';
import { VISITOR_NAME_KEY } from '../net/visitorIdentity';

export interface OuterPage {
  /** Open the world at `input`, as typing it in the bar does. */
  open(input: string): void;
  dispose(): void;
}

/** One of Blender's windows, as this page holds it: something to post to, to know a message's sender by, and to close. */
export interface BlendWindow {
  /** Whether `source`, the sender of a message, is this window. */
  is(source: unknown): boolean;
  post(message: unknown, targetOrigin: string): void;
  close(): void;
}

/** What converting a Blender file needs of the browser: windows on the host kept for files (blendHandback.ts). */
export interface BlendDeps {
  /** Whether Blender is served by this build at all. */
  available(): Promise<boolean>;
  /** Opens a window at `url`, which is never on this page's own origin; null when the browser refused. */
  openWindow(url: string): BlendWindow | null;
}

/**
 * What handing a world to a service needs of the browser (handoff.ts): the
 * tab's own notes, somewhere to keep the world while the tab is away, and
 * the form that takes the tab there.
 */
export interface HandoffDeps {
  /** The tab's notes, where it writes that it left; null where the browser keeps none, and then no world is handed over. */
  notes: TabNotes | null;
  /** Fills the bytes it is given with random ones (`crypto.getRandomValues`). */
  random(into: Uint8Array): Uint8Array;
  /** Keeps the world in the page origin's cache; true when all of it was kept. */
  keep(world: HandoverWorld): Promise<boolean>;
  /** The kept world, taken once and removed. */
  take(): Promise<HandoverWorld | null>;
  /** Forgets whatever is kept. A visitor's own files do not outlive the visit that kept them. */
  forget(): Promise<void>;
  /** Takes the tab to `address` by a plain navigation, with no form and no file. The tab leaves here. */
  go(address: string): void;
  /** Submits the form. The tab leaves here. */
  submit(handover: Handover): void;
  /** How long Get a link waits for the frame's picture of the place before going without one, in ms. Default four seconds. */
  pictureWaitMs?: number;
}

export interface OuterPageOptions {
  /**
   * A world pass taken from the page's address before the page started, or kept by the tab (net/worldPass.ts): the
   * world it is for, the pass, and when it came. Sent only with that world's own files and room ticket, by this page
   * and its frame, and renewed while the world is open (net/passKeeping.ts).
   */
  worldPass?: { worldUrl: string; pass: string; at?: number; renew?: string | undefined };
  /** Takes the tab to `address` in place of this page: to a world's host for a pass. Default: `location.replace`. */
  leave?: (address: string) => void;
  /** An edit pass the world's host gave for the world it names (net/editPass.ts): handed to its frame alone. */
  editPass?: { worldUrl: string; pass: string };
  /** The world's host said the visitor may not edit the world they asked to: the page says so. */
  editRefused?: boolean;
  /** The visitor's own worlds, from the sign-in just made (visitorSignIn.ts): kept among the tab's notes. */
  yourWorlds?: readonly OwnWorld[];
  /** Whether the browser saw the visitor act just now; undefined where it cannot say. Default: `navigator.userActivation`. */
  activation?: () => boolean | undefined;
  /** The clock the message limit runs on, in ms. */
  now?: () => number;
  blend?: BlendDeps;
  handoff?: HandoffDeps;
  /** Whether the visitor's main pointer is a finger. Default: what the browser says. */
  touch?: boolean;
  /** Where the look, the first card and the last place are kept between visits; null for nowhere. Default: the browser's. */
  storage?: OuterStorage | null;
  /** Whether a StraightFour is made ahead, for the next change of folder. Default: true. */
  spare?: boolean;
  /** Whether old saved values at StraightFour's address are moved here at each start. Default: true. */
  migrate?: boolean;
  /** On touch, how long after the last stick is let go the bar comes back, in ms. */
  touchRestMs?: number;
  /** In full screen, how long the bar stays once the pointer, a tap or the keyboard brought it back and left it, in ms. */
  revealMs?: number;
  /** Loads the page again, at the address it has. Default: the browser's. */
  reload?: () => void;
  /** Counts the worlds opened (visitCount.ts). Default: one that counts only when the page's markup names where counts go. */
  count?: VisitCounter;
}

/** The page's state, on `<body data-outer-state>`: no world, a frame at some step of a load, a world from a file, or a frame closed for flooding. */
export const OUTER_STATE_ATTR = 'data-outer-state';
/** How long the frame for a file has to say it is ready, in ms. */
const IMPORT_FRAME_WAIT_MS = 20_000;
/** How long a world's frame may say nothing at all before the visitor is told it did not start. */
const WORLD_FRAME_START_MS = 20_000;
/** A service Get a link may use: one the page was built with, or one the visitor added. */
type Choice = HandoffService & { added: boolean };

/**
 * `entered`: the place is there to walk in. `walked`: the visitor has clicked into this frame at least once.
 * `worldPointer`: the place entered has taken the pointer, so there is no looking around to click for.
 */
type Shown =
  | { kind: 'world'; place: WorldPlace; opened: string; entered: boolean; walked: boolean; worldPointer?: boolean; frame: HTMLIFrameElement; channel: FrameChannel; bound: BoundStraightFour; folder: string }
  | {
      kind: 'file';
      entered: boolean;
      walked: boolean;
      place: ImportPlace;
      /** The file's own name, as the visitor's computer has it. */
      name: string;
      /** What the frame is sent once it is ready: the model files, or a world already built. */
      handoff: Record<string, unknown>;
      /** The world, once there is one: Blender's from the start, a model's when the frame hands it back. */
      world: ImportHandoff | null;
      frame: HTMLIFrameElement;
      channel: FrameChannel;
      /** The StraightFour in the frame, WebVerse its host: the visitor's files go to it on the port. */
      bound: BoundStraightFour;
      /** How the frame said the file went, once it has. */
      said?: 'opened' | 'failed';
    };

type PanelName = 'lobby' | 'open' | 'menu';

/** The bar's pictures: each a stroked path on a 24 by 24 grid. */
const ICONS = {
  back: 'M19 12 H5 M11 6 L5 12 L11 18',
  forward: 'M5 12 H19 M13 6 L19 12 L13 18',
  style: 'M12 3 A9 9 0 1 0 12 21 A9 9 0 1 0 12 3 Z M12 3 V21',
  service: 'M12 15 V4 M8 8 L12 4 L16 8 M5 14 V20 H19 V14',
  move: 'M12 3 V21 M3 12 H21 M9 6 L12 3 L15 6 M9 18 L12 21 L15 18 M6 9 L3 12 L6 15 M18 9 L21 12 L18 15',
  about: 'M12 3 A9 9 0 1 0 12 21 A9 9 0 1 0 12 3 Z M12 11 V16 M12 8 V8.01',
  forget: 'M4 7 H20 M9 7 V4 H15 V7 M6 7 L7 20 H17 L18 7',
  link: 'M10 14 A4 4 0 0 1 10 8.3 L13 5.3 A4 4 0 0 1 18.7 11 L17 12.7 M14 10 A4 4 0 0 1 14 15.7 L11 18.7 A4 4 0 0 1 5.3 13 L7 11.3',
  reload: 'M20 12 A8 8 0 1 1 17.66 6.34 M20 4 V9 H15',
  fullScreen: 'M4 9 V4 H9 M15 4 H20 V9 M20 15 V20 H15 M9 20 H4 V15',
  leaveFullScreen: 'M9 4 V9 H4 M15 4 V9 H20 M20 15 H15 V20 M4 15 H9 V20',
  home: 'M4 11 L12 4 L20 11 M6 10 V20 H18 V10',
  go: 'M5 12 H19 M13 6 L19 12 L13 18',
  computer: 'M4 5 H20 V16 H4Z M9 20 H15 M12 13 V8 M9.5 10.5 L12 8 L14.5 10.5',
  worlds: 'M4 4 H10 V10 H4Z M14 4 H20 V10 H14Z M4 14 H10 V20 H4Z M14 14 H20 V20 H14Z',
  menu: 'M4 7 H20 M4 12 H20 M4 17 H20',
  close: 'M6 6 L18 18 M18 6 L6 18',
  person: 'M12 12 A4 4 0 1 0 12 4 A4 4 0 1 0 12 12 M4.5 20 A7.5 6 0 0 1 19.5 20',
  // The sliders the client's own round button shows.
  settings: 'M4 7 H13 M17 7 H20 M4 12 H7 M11 12 H20 M4 17 H15 M19 17 H20 M13 7 A2 2 0 1 0 17 7 A2 2 0 1 0 13 7 M7 12 A2 2 0 1 0 11 12 A2 2 0 1 0 7 12 M15 17 A2 2 0 1 0 19 17 A2 2 0 1 0 15 17',
} as const;
const SVG = 'http://www.w3.org/2000/svg';

export function mountOuterPage(win: Window, doc: Document, options: OuterPageOptions = {}): OuterPage {
  const activation =
    options.activation ?? (() => (win.navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive);
  const now = options.now ?? (() => performance.now());
  const touchRestMs = options.touchRestMs ?? 2500;
  const revealMs = options.revealMs ?? 3000;
  // Which worlds are opened, from where and on what, and whether the visitor stays: counted only when the page's
  // markup names where counts go, and only after a world is in (visitCount.ts).
  const tag = linkTag(win.location.href);
  // A browser its owner switched off with count=off is not counted until count=on, and one that sends Global Privacy
  // Control or Do Not Track is not counted at all (visitCount.ts).
  const notCounted = countSwitch(win.location.href, browserStorage(win), win.navigator);
  const countsTo = notCounted ? null : countAddress(doc);
  const makeCounter = (isPublic: IsPublic): VisitCounter =>
    createVisitCounter({
      endpoint: countsTo,
      isPublic,
      device: deviceOf({
        userAgent: win.navigator?.userAgent ?? '',
        coarse: win.matchMedia?.('(pointer: coarse)').matches ?? false,
        shortSide: Math.min(win.screen?.width ?? 0, win.screen?.height ?? 0),
      }),
      ...(tag !== undefined ? { from: tag } : {}),
      referrer: referrerHost(doc.referrer ?? '', isPublic),
      send: sendCount((input, init) => win.fetch(input, init)),
      setTimeout: (fn, ms) => win.setTimeout(fn, ms),
      clearTimeout: (handle) => win.clearTimeout(handle as number),
      hidden: () => doc.visibilityState === 'hidden',
    });
  // The rules a host is judged by carry the list of top-level domains: loaded once a world is in, never before it,
  // and never on a page that counts nothing.
  const counter =
    options.count ??
    (countsTo === null ? makeCounter(() => false) : deferredCounter(() => import('./publicHost').then((m) => makeCounter(m.isPublicHost))));
  const onVisibility = (): void => {
    if (doc.visibilityState === 'hidden') counter.hidden();
  };
  // How looking works, and some of the page's words, depend on what the visitor holds: a mouse or their thumbs.
  // A device can switch, a tablet folded to a laptop or a mouse plugged in, and the words follow it (applyTouch).
  const coarse = options.touch === undefined ? win.matchMedia?.('(pointer: coarse)') : undefined;
  let touch = options.touch ?? coarse?.matches ?? false;
  // A file comes from a computer or from a phone. The panel for it says the same on both.
  const wordsFor = (thumbs: boolean) =>
    thumbs
      ? { from: STRINGS.fromPhone, file: STRINGS.fileOnPhone, onlyYou: STRINGS.onlyYouPhone }
      : { from: STRINGS.fromComputer, file: STRINGS.fileOnComputer, onlyYou: STRINGS.onlyYou };
  let words = wordsFor(touch);
  // The hand-over's chunk, which also carries the menu's late parts (menuParts.ts).
  const handoffChunk = () => import('./handoffChunk');
  const passChunk = () => import('../net/passKeeping');
  /** Stops holding the open world's pass (net/passKeeping.ts): when its frame closes, and on Forget. */
  let stopHolding = (): void => {};
  const hand: HandoffDeps = options.handoff ?? {
    notes: tabNotes(win),
    random: (into) => {
      win.crypto.getRandomValues(into as Uint8Array<ArrayBuffer>);
      return into;
    },
    keep: (world) => handoffChunk().then((mod) => mod.keepForService(win, world)),
    take: () => handoffChunk().then((mod) => mod.takeFromService(win)),
    forget: () => handoffChunk().then((mod) => mod.forgetKept(win)),
    go: (address) => win.location.assign(address),
    submit: (handover) => void handoffChunk().then((mod) => mod.submitHandover(win as unknown as { document: Document; File: typeof File; DataTransfer: typeof DataTransfer }, handover)),
  };
  // The services this page was built with: the ones its host page names, and only those this page could send a
  // form to, and only if it can note that it left. With none, the card for a visitor's file offers the folder alone.
  const built: readonly HandoffService[] = hand.notes === null ? [] : readHandoffServices(doc);
  // The words the page says for itself, and the names and sites of the services it was built with. A world that
  // takes one of them for its title gets no title in the tab or on the card for coming back.
  const ownWords = [
    ...(Object.values(STRINGS) as unknown[]).filter((word): word is string => typeof word === 'string'),
    STRINGS.tabTitle(''),
    ...built.flatMap((each) => [each.name, each.host]),
  ];
  // Where a form may go from this page, by every policy it has, read each time: the page narrows its own.
  const pagePolicy = () => readPagePolicy(doc);
  // Whether a visitor may add a service of their own at all: the markup has to let a form go to any https
  // site, and the page has to have narrowed that itself (outerPolicy.ts). A page that hands worlds nowhere has
  // nothing to add to.
  const canAdd = built.length > 0 && mayAddServices(pagePolicy().policies, pagePolicy().referrer);
  /** Whether a form could ever go to `origin` from this page: what its markup alone allows, which loading again cannot widen. */
  const couldReach = (origin: string): boolean => mayHandTo(origin, pagePolicy().policies[0], pagePolicy().referrer);
  /**
   * Whether a service the visitor added is offered now. Every policy of the
   * page has to let a form reach it, and one of them has to name its origin
   * itself, which only the page's own narrowing does: the markup names
   * schemes, and the services it was built with.
   */
  const offered = (origin: string): boolean => canAdd && mayHandTo(origin, pagePolicy().policies, pagePolicy().referrer) && namedByPolicy(origin, pagePolicy().policies);
  const loadAgain = options.reload ?? (() => win.location.reload());
  const blend: BlendDeps = options.blend ?? {
    available: () => import('./blendChunk').then((mod) => mod.blenderHere(win)),
    // The one place this page opens a window, and never on its own origin.
    openWindow: (url) => {
      if (!mayOpenWindow(url, win.location.origin)) return null;
      const opened = win.open(url, '_blank', 'popup,width=560,height=460');
      if (opened === null) return null;
      return { is: (source) => source === opened, post: (message, to) => opened.postMessage(message, to), close: () => opened.close() };
    },
  };
  const store = createOuterStore(options.storage === undefined ? browserStorage(win) : options.storage);
  // What WebVerse keeps for StraightFour, its host: lasting in the page's own storage, the tab's in the tab's.
  // Worlds' saved values let go to make room for others: the visitor is told once a visit.
  let toldDropped = false;
  const keptForHost = hostStorage(win);
  const lastingForHost = options.storage === undefined ? keptForHost.lasting : null;
  const hostAreas = createHostAreas(lastingForHost, keptForHost.tab, {
    dropped: () => {
      if (toldDropped) return;
      toldDropped = true;
      say(STRINGS.worldValuesDropped);
    },
  });
  // The services the visitor added, read back as a stranger's: each checked again, and offered only if this
  // page's policies let a form reach it and name it, and it was not built with it already.
  const readAdded = (): AddedService[] => readStoredServices(store.added()).filter((each) => offered(each.origin) && !built.some((own) => own.address === each.address));
  let added: AddedService[] = readAdded();
  // The tab's note that the page is loading again because a service was just added. It is read once, and
  // believed only of a service that is in fact among those offered now: then the page says its site.
  const justAdded = ((): string | null => {
    let address: string | null = null;
    try {
      address = hand.notes?.getItem(ADDED_NOTE_KEY) ?? null;
      hand.notes?.removeItem(ADDED_NOTE_KEY);
    } catch {
      return null;
    }
    return added.find((each) => each.address === address)?.host ?? null;
  })();
  /** Every service Get a link may use: the page's own first, then the visitor's. */
  const services = (): Choice[] => [...built.map((each) => ({ ...each, added: false })), ...added.map((each) => ({ ...each, added: true }))];
  // The one Get a link uses: the visitor's choice among them when they have made one, else the first. What is
  // remembered is an origin, and it only ever picks one of the services the page has.
  const chosenOrigin = store.service([...new Set(services().map((each) => each.origin))]);
  let service: Choice | null = services().find((each) => each.origin === chosenOrigin) ?? services()[0] ?? null;
  // A frames domain that does not fit where the page is (this machine's names on a real site, or the site's
  // own host) is no frames domain: the page fails closed, opening nothing, and says it is not set up here.
  const written = readFramesDomain(doc);
  const notHere = written !== null && !framesFitPage(written, win.location.hostname);
  const frames = notHere ? null : written;
  const page = () => ({ protocol: win.location.protocol, port: win.location.port, href: win.location.href });
  const lobby = frames === null ? null : readLobby(doc.querySelector(`meta[name="${LOBBY_META}"]`)?.getAttribute('content'), page(), frames);
  const samples = frames === null ? [] : readSampleWorlds(doc.getElementById(WORLDS_LIST_ID)?.textContent, page(), frames);
  // The worlds a feed the deployment names offers ahead of the page's own (worldsPanel.ts), read the first time the
  // panel opens, so nothing is asked for on the way into a world.
  const feedAt = frames === null ? null : worldsFeedAddress(doc, page());
  let feedWorlds: SampleWorld[] = [];
  let feedAsked = false;
  const worldsOffered = (): SampleWorld[] => mergeWorlds(feedWorlds, samples);
  // The services the build names (serviceFile.ts). What they add is fetched once a world is in, or the menu or the
  // Worlds panel is opened (`start`), and is told from then on which world is open.
  const servicesAt = doc.querySelector('meta[name="webverse-services"]')?.getAttribute('content');
  let addons: Promise<Addons> | undefined;
  const svc = (start?: boolean): void => {
    if (servicesAt && (start || addons))
      void (addons ??= import('./serviceAddons').then((m) => m.mountAddons(win, frames, hostAreas, signInAt, () => listedWords, drawWorlds, onListClick, oldFeed))).then((a) =>
        a.show(current?.kind === 'world' ? current.opened : null),
      );
  };
  // The worlds visited in this browser, kept in its storage only.
  const visits = options.storage === undefined ? browserStorage(win) : options.storage;

  // --- markup ---------------------------------------------------------------

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, id: string, parent: Element, text = ''): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (id !== '') node.id = id;
    if (text !== '') node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  const icon = (path: string): SVGSVGElement => {
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'outer-icon');
    const stroke = doc.createElementNS(SVG, 'path');
    stroke.setAttribute('d', path);
    svg.appendChild(stroke);
    return svg;
  };
  /** A button with words, and a picture before them when `path` is given. */
  const button = (id: string, parent: Element, text: string, path?: string): HTMLButtonElement => {
    const node = el('button', id, parent);
    node.type = 'button';
    if (path) node.appendChild(icon(path));
    if (text !== '') el('span', '', node, text);
    return node;
  };
  /** A button that is only a picture: its name is for whoever cannot see it, and for the pointer resting on it. */
  const iconButton = (id: string, parent: Element, name: string, path: string): HTMLButtonElement => {
    const node = button(id, parent, '', path);
    node.classList.add('outer-icon-button');
    node.setAttribute('aria-label', name);
    node.title = name;
    return node;
  };
  const panelOf = (id: string, heading: string): HTMLElement => {
    const node = el('section', id, root);
    node.className = 'outer-glass outer-panel';
    node.hidden = true;
    if (heading !== '') {
      el('h2', `${id}-heading`, node, heading);
      node.setAttribute('aria-labelledby', `${id}-heading`);
    }
    return node;
  };

  const root = el('div', 'outer', doc.body);
  const stage = el('main', 'outer-stage', root);
  // What is opening, until the place has something of its own to show. The page's own words, and no control.
  const loading = el('p', 'outer-loading', root);
  loading.setAttribute('role', 'status');
  loading.hidden = true;
  // Said over the world, in the middle, to a visitor who has not clicked it yet. It takes no click itself.
  const cue = el('p', 'outer-cue', root, STRINGS.clickToLook);
  cue.className = 'outer-glass';
  cue.setAttribute('role', 'status');
  cue.hidden = true;
  // Behind an open panel: a click meant for the world closes the panel, where the world would have kept it.
  const shade = el('div', 'outer-shade', root);
  shade.hidden = true;
  // Over the world while a file is dragged over the page, to drop it on (outer.css).
  const dropLayer = el('p', 'outer-drop-layer', root, STRINGS.dropItHere);
  dropLayer.hidden = true;

  const welcome = panelOf('outer-welcome', STRINGS.welcomeHeading);
  const welcomeLine = el('p', 'outer-welcome-line', welcome, STRINGS.welcomeLine);
  // The client takes the pointer on a click, and gives sticks to a thumb.
  const welcomeKeys = el('p', '', welcome, touch ? STRINGS.welcomeTouch : STRINGS.welcomeKeys);
  const start = button('outer-start', welcome, STRINGS.startWalking);
  start.className = 'outer-primary';

  // Someone who was somewhere last time: the lobby, with a way back.
  const comeBack = panelOf('outer-return', STRINGS.welcomeBack);
  const comeBackLine = el('p', 'outer-return-line', comeBack);
  const comeBackActions = el('div', 'outer-return-actions', comeBack);
  const comeBackGo = button('outer-return-go', comeBackActions, ' ');
  comeBackGo.className = 'outer-primary';
  const comeBackStay = button('outer-return-stay', comeBackActions, STRINGS.stayInLobby);
  comeBackStay.className = 'outer-quiet';

  const about = panelOf('outer-about', STRINGS.about);
  el('p', '', about, STRINGS.aboutLine);
  el('p', '', about, STRINGS.version);
  const aboutClose = button('outer-about-close', about, STRINGS.closePanel);
  aboutClose.className = 'outer-quiet';

  const lobbyPanel = panelOf('outer-lobby', STRINGS.lobbyHeading);
  const list = el('ul', 'outer-lobby-list', lobbyPanel);
  const lobbyLine = el('p', 'outer-lobby-line', lobbyPanel);
  // The visitor's own places, from their sign-in (worldsPanel.ts), kept for the tab in the page's own storage.
  const ownHeading = el('h3', 'outer-own-heading', lobbyPanel, STRINGS.yourPlaces);
  const ownList = el('ul', 'outer-own-list', lobbyPanel);
  ownList.className = 'outer-lobby-list';
  const tabKeeping = tabNotes(win);
  if (options.yourWorlds) keepYourWorlds(tabKeeping, options.yourWorlds);
  const recentHeading = el('h3', 'outer-recent-heading', lobbyPanel, STRINGS.recentlyVisited);
  const recentList = el('ul', 'outer-recent-list', lobbyPanel);
  recentList.className = 'outer-lobby-list';

  // The same words with a mouse and on a phone: the dashed area holds the line, "Drop a File Here or Select", and
  // Select opens the file picker and is the panel's one button.
  const openPanelEl = panelOf('outer-open', STRINGS.openHeading);
  const dropArea = el('div', 'outer-drop', openPanelEl);
  const openLine = el('p', 'outer-open-line', dropArea, STRINGS.openLine);
  const select = button('outer-open-select', openLine, STRINGS.select);
  select.className = 'outer-linklike';
  el('p', 'outer-open-stays', openPanelEl, STRINGS.openStays);
  el('p', 'outer-open-kinds', openPanelEl, STRINGS.openKinds);
  const fileInput = el('input', 'outer-file-input', openPanelEl);
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.tabIndex = -1;
  fileInput.accept = [...IMPORT_MODEL_EXTS, '.blend', '.png', '.jpg', '.jpeg', '.webp'].join(',');
  fileInput.setAttribute('aria-label', STRINGS.fileLabel);

  const menuPanel = panelOf('outer-menu-panel', '');
  menuPanel.setAttribute('aria-label', STRINGS.menu);
  // Sign in, to wear your own name and avatar in worlds, when the build names a sign-in (visitorSignIn.ts). First in
  // the menu, so a short window shows it without scrolling; once signed in, the name it shows the visitor by.
  const signInAt = signInAddress(doc);
  // The one host an edit pass is ever asked of: the one this page signs in at (net/editPass.ts).
  const editIssuer = signInAt === null ? null : new URL(signInAt).origin;
  if (signInAt !== null) {
    const account = el('div', 'outer-account', menuPanel);
    const signedInName = (): string => (hostAreas.snapshot(true, 'visitor')[VISITOR_NAME_KEY] ?? '').trim();
    const who = el('p', 'outer-signed-in-as', account, isSignedIn(hostAreas) && signedInName() ? STRINGS.signedInAs(signedInName()) : '');
    who.hidden = who.textContent === '';
    const signing = button('outer-sign-in', account, isSignedIn(hostAreas) ? STRINGS.signOut : STRINGS.signIn, ICONS.person);
    signing.className = 'outer-row';
    signing.addEventListener('click', () => {
      if (!isSignedIn(hostAreas)) return win.location.assign(signInHref(signInAt, win.location.href));
      signOut(hostAreas);
      svc();
      signing.querySelector('span')!.textContent = STRINGS.signIn;
      who.textContent = '';
      who.hidden = true;
    });
  }
  const lookRow = el('div', 'outer-look', menuPanel);
  lookRow.className = 'outer-row';
  // Every row of the menu has its picture before its words, in the bar's own style.
  lookRow.appendChild(icon(ICONS.style));
  el('span', '', lookRow, STRINGS.look);
  const lookChoice = el('div', 'outer-look-choice', lookRow);
  lookChoice.setAttribute('role', 'group');
  lookChoice.setAttribute('aria-label', STRINGS.look);
  const themes = {
    light: button('outer-theme-light', lookChoice, STRINGS.lookLight),
    dark: button('outer-theme-dark', lookChoice, STRINGS.lookDark),
    auto: button('outer-theme-auto', lookChoice, STRINGS.lookAuto),
  };
  themes.auto.title = STRINGS.lookAutoTitle;
  // The client's own settings, which a frame this page wraps shows from here instead of its own round button.
  const menuSettings = button('outer-menu-settings', menuPanel, STRINGS.settings, ICONS.settings);
  menuSettings.hidden = true;
  const copyPlace = button('outer-copy-place', menuPanel, STRINGS.copyPlace, ICONS.link);
  // Forward, Reload and Full screen are the bar's; on a phone the bar has no room for them, and they are here
  // instead (outer.css shows these three only there).
  const menuForward = button('outer-menu-forward', menuPanel, STRINGS.forward, ICONS.forward);
  const menuReload = button('outer-menu-reload', menuPanel, STRINGS.reload, ICONS.reload);
  const menuFullScreen = button('outer-menu-fullscreen', menuPanel, STRINGS.fullScreen, ICONS.fullScreen);
  // Opening your own model is offered at every width; on a window too narrow for the bar, Worlds too (outer.css).
  const menuFile = button('outer-menu-file', menuPanel, words.from, ICONS.computer);
  const menuWorlds = button('outer-menu-worlds', menuPanel, STRINGS.worlds, ICONS.worlds);
  // Where Get a link puts a place: every service the page has, each by its name over its site. One is a line.
  // Several are a choice, and the visitor's is remembered. Under them, where the page's policy allows it, the
  // field by which a visitor adds a service of their own, by its site.
  const servicesBox = el('div', 'outer-services', menuPanel);
  servicesBox.hidden = built.length === 0;
  servicesBox.setAttribute('role', 'group');
  servicesBox.setAttribute('aria-labelledby', 'outer-services-heading');
  const servicesHeading = el('p', 'outer-services-heading', servicesBox);
  servicesHeading.append(icon(ICONS.service), STRINGS.linkPutsOn);
  const serviceList = el('div', 'outer-service-list', servicesBox);
  const serviceForm = el('form', 'outer-service-form', servicesBox);
  serviceForm.hidden = !canAdd;
  const serviceAddress = el('input', 'outer-service-address', serviceForm);
  serviceAddress.type = 'text';
  serviceAddress.autocomplete = 'off';
  serviceAddress.spellcheck = false;
  serviceAddress.placeholder = STRINGS.serviceAddress;
  serviceAddress.setAttribute('aria-label', STRINGS.serviceAddress);
  const serviceAdd = el('button', 'outer-service-add', serviceForm, STRINGS.addService);
  serviceAdd.type = 'submit';
  serviceAdd.className = 'outer-quiet';
  const serviceNote = el('p', 'outer-service-note', servicesBox);
  serviceNote.setAttribute('role', 'status');
  serviceNote.hidden = true;
  const how = button('outer-how', menuPanel, STRINGS.howToMove, ICONS.move);
  const aboutOpen = button('outer-about-open', menuPanel, STRINGS.about, ICONS.about);
  const forget = button('outer-forget', menuPanel, STRINGS.forget, ICONS.forget);
  for (const row of [menuFile, menuSettings, copyPlace, how, aboutOpen, forget]) row.className = 'outer-row';
  for (const row of [menuForward, menuReload, menuFullScreen]) row.className = 'outer-row outer-phone-only';
  menuWorlds.className = 'outer-row outer-narrow-only';

  const card = panelOf('outer-card', ' ');
  const cardHeading = doc.getElementById('outer-card-heading') as HTMLElement;
  const cardLine = el('p', 'outer-card-line', card, words.onlyYou);
  const cardNote = el('p', 'outer-card-note', card);
  cardNote.setAttribute('role', 'status');
  cardNote.hidden = true;
  // Where the "Make it a place" section goes, above getting a link and the folder (placeSection.ts).
  const makeBox = el('div', 'outer-make-box', card);
  // Getting a link, in the order a visitor needs it: the question, what the button does, the name the world
  // goes under, who may come in, and only then the button.
  const share = el('div', 'outer-card-share', card);
  el('p', '', share, STRINGS.wantOthers);
  const does = el('p', 'outer-card-does', share);
  const nameLabel = el('label', 'outer-name-label', share);
  el('span', '', nameLabel, STRINGS.nameLabel);
  const nameField = el('input', 'outer-name', nameLabel);
  nameField.type = 'text';
  nameField.autocomplete = 'off';
  nameField.maxLength = SHOWN_TITLE_LENGTH;
  nameField.setAttribute('aria-describedby', 'outer-name-line');
  // The name starts as the file's own, from the visitor's computer. It is theirs to see and change before it is
  // sent, and the line under it says who will see it.
  el('p', 'outer-name-line', share, STRINGS.nameLine);
  const onlyLabel = el('label', 'outer-only-label', share);
  const only = el('input', 'outer-only', onlyLabel);
  only.type = 'checkbox';
  only.setAttribute('aria-describedby', 'outer-only-line');
  el('span', '', onlyLabel, STRINGS.onlyPeopleIAllow);
  const onlyLine = el('p', 'outer-only-line', share);
  const publish = button('outer-publish', share, STRINGS.getLink);
  publish.className = 'outer-primary';
  // The service's terms, where it comes with them: after the button, so the line never moves the button down.
  const termsLine = el('p', 'outer-terms-line', share);
  termsLine.hidden = true;
  // Asked every time, before a place goes to a service the visitor added: the page was not built with it.
  const confirm = el('div', 'outer-confirm', share);
  confirm.hidden = true;
  const confirmLine = el('p', 'outer-confirm-line', confirm);
  const confirmActions = el('div', 'outer-confirm-actions', confirm);
  const confirmSend = button('outer-confirm-send', confirmActions, STRINGS.sendPlace);
  confirmSend.className = 'outer-primary';
  const confirmCancel = button('outer-confirm-cancel', confirmActions, STRINGS.cancel);
  confirmCancel.className = 'outer-quiet';
  const linkRow = el('div', 'outer-card-link', card);
  linkRow.hidden = true;
  const linkField = el('div', 'outer-link-field', linkRow);
  const link = el('input', 'outer-link', linkField);
  link.type = 'text';
  link.readOnly = true;
  link.setAttribute('aria-label', STRINGS.linkLabel);
  const copy = button('outer-copy', linkField, STRINGS.copyLink);
  copy.className = 'outer-quiet';
  const whoCanCome = el('p', 'outer-card-who', linkRow);
  // A world only some people may see is not put in a frame here; its own page is, by the visitor's click, in a new tab.
  const ownPage = el('a', 'outer-card-own-page', linkRow, STRINGS.ownPage);
  ownPage.target = '_blank';
  ownPage.rel = 'noopener noreferrer';
  ownPage.hidden = true;
  // The page's own links are followed by a click, not dragged off it.
  ownPage.draggable = false;
  // Where a posted world is changed or taken down: its own page on the service, when the service named one.
  const manage = el('a', 'outer-card-manage', linkRow, STRINGS.manage);
  manage.target = '_blank';
  manage.rel = 'noopener noreferrer';
  manage.hidden = true;
  manage.draggable = false;
  // The other way out: the folder, on a host of the visitor's own. Choosing it replaces what the card says with
  // its three steps, which are a sequence and are numbered, and one way back to getting a link.
  const own = el('div', 'outer-card-own', card);
  const ownToggle = button('outer-own-toggle', own, STRINGS.ownInstead);
  ownToggle.className = 'outer-linklike';
  const ownSteps = el('ol', 'outer-own-steps', own);
  ownSteps.hidden = true;
  const save = button('outer-save', el('li', '', ownSteps), STRINGS.saveFolder);
  save.className = 'outer-quiet';
  el('p', '', save.parentElement!, STRINGS.ownStep1);
  el('p', '', el('li', '', ownSteps), STRINGS.ownStep2);
  const ownLast = el('li', '', ownSteps);
  el('p', '', ownLast, STRINGS.ownStep3);
  const ownForm = el('form', 'outer-own-form', ownLast);
  const ownAddress = el('input', 'outer-own-address', ownForm);
  ownAddress.type = 'text';
  ownAddress.placeholder = 'https://';
  ownAddress.autocomplete = 'off';
  ownAddress.spellcheck = false;
  ownAddress.setAttribute('aria-label', STRINGS.ownAddressLabel);
  const ownOpen = el('button', 'outer-own-open', ownForm, STRINGS.ownOpen);
  ownOpen.type = 'submit';
  ownOpen.className = 'outer-quiet';
  const ownBack = button('outer-own-back', own, ' ');
  ownBack.className = 'outer-linklike';
  ownBack.hidden = true;
  // Closed from its corner, which takes no row of the card's height.
  const cardClose = iconButton('outer-card-close', card, STRINGS.closePanel, ICONS.close);

  const ask = el('div', 'outer-ask', root);
  ask.className = 'outer-glass outer-message';
  ask.setAttribute('role', 'alertdialog');
  ask.setAttribute('aria-labelledby', 'outer-ask-where');
  ask.hidden = true;
  const askWhere = el('p', 'outer-ask-where', ask);
  const askGo = button('outer-ask-go', ask, STRINGS.askGo);
  askGo.className = 'outer-primary';
  const askStay = button('outer-ask-stay', ask, STRINGS.askStay);
  askStay.className = 'outer-quiet';

  const notice = el('p', 'outer-notice', root);
  notice.className = 'outer-glass outer-message';
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  const noticeText = el('span', 'outer-notice-text', notice);
  const noticeLink = el('a', 'outer-notice-link', notice);
  noticeLink.target = '_blank';
  noticeLink.rel = 'noopener noreferrer';
  noticeLink.hidden = true;
  noticeLink.draggable = false;
  // Up to two things the page offers to do about what it says, and always a way to put the message away.
  const noticeAct = el('button', 'outer-notice-act', notice);
  noticeAct.type = 'button';
  noticeAct.className = 'outer-primary';
  noticeAct.hidden = true;
  const noticeAct2 = el('button', 'outer-notice-act-2', notice);
  noticeAct2.type = 'button';
  noticeAct2.className = 'outer-quiet';
  noticeAct2.hidden = true;
  const noticeClose = iconButton('outer-notice-close', notice, STRINGS.closePanel, ICONS.close);

  const bar = el('header', 'outer-bar', root);
  bar.className = 'outer-glass';
  // Back, Forward and Reload together at the left, as in a browser's bar, and Lobby after them.
  const back = iconButton('outer-back', bar, STRINGS.back, ICONS.back);
  const forward = iconButton('outer-forward', bar, STRINGS.forward, ICONS.forward);
  const reload = iconButton('outer-reload', bar, STRINGS.reload, ICONS.reload);
  const home = iconButton('outer-home', bar, STRINGS.home, ICONS.home);
  // Where the visitor is, as a browser's own bar says it: the address the page itself opened, in the one field
  // that is also where an address is typed. Nothing a place says about itself is shown here.
  const placeBox = el('div', 'outer-place', bar);
  const form = el('form', 'outer-form', placeBox);
  form.setAttribute('role', 'search');
  const address = el('input', 'outer-address', form);
  address.type = 'text';
  address.name = 'address';
  address.autocomplete = 'off';
  address.spellcheck = false;
  address.placeholder = STRINGS.addressPlaceholder;
  address.setAttribute('aria-label', STRINGS.addressLabel);
  const go = iconButton('outer-go', form, STRINGS.go, ICONS.go);
  go.type = 'submit';
  // While the visitor's own file, or a world they have just posted, is open: the way back to its card.
  // A picture before its words: on a narrow window it keeps only the picture, and its words are its name.
  const cardChip = button('outer-card-chip', bar, ' ', ICONS.link);
  cardChip.className = 'outer-primary';
  cardChip.hidden = true;
  const fileButton = button('outer-file', bar, words.from, ICONS.computer);
  const worldsButton = button('outer-worlds', bar, STRINGS.worlds, ICONS.worlds);
  // Full screen is the whole of this page, bar and world together, and never a frame's. A browser with no way to
  // do it gets no button for it.
  const fullScreen = iconButton('outer-fullscreen', bar, STRINGS.fullScreen, ICONS.fullScreen);
  const canFullScreen =
    typeof (doc.documentElement as Element & { requestFullscreen?: unknown }).requestFullscreen === 'function' &&
    (doc as Document & { fullscreenEnabled?: boolean }).fullscreenEnabled !== false;
  fullScreen.hidden = !canFullScreen;
  menuFullScreen.hidden = !canFullScreen;
  const menuButton = iconButton('outer-menu', bar, STRINGS.menu, ICONS.menu);
  for (const [node, panelId] of [
    [fileButton, 'outer-open'],
    [worldsButton, 'outer-lobby'],
    [menuButton, 'outer-menu-panel'],
  ] as const) {
    node.classList.add('outer-chip');
    node.setAttribute('aria-controls', panelId);
    node.setAttribute('aria-expanded', 'false');
  }
  // On a narrow window the two worded buttons keep only their pictures, so their names move to where a picture's are.
  fileButton.setAttribute('aria-label', words.from);
  fileButton.title = words.from;
  worldsButton.setAttribute('aria-label', STRINGS.worlds);
  worldsButton.title = STRINGS.worlds;

  // What the bar leaves behind while the visitor walks. It names the key that does the same, where there is one.
  const tuckWords = touch ? STRINGS.menu : STRINGS.showBarKey;
  const tuck = button('outer-tuck', root, tuckWords, ICONS.menu);
  tuck.className = 'outer-glass';
  tuck.setAttribute('aria-label', STRINGS.showBar(tuckWords));
  tuck.title = STRINGS.showBar(tuckWords);
  tuck.hidden = true;
  // The bar is first for the keyboard, before the world and everything over it; where it sits is the stylesheet's.
  root.insertBefore(bar, root.firstChild);
  root.insertBefore(tuck, bar.nextSibling);
  // In full screen, a thin strip along the bar's edge of the screen: the pointer cannot be seen over the world,
  // which is a frame, so reaching this strip, or a tap on it, is how the bar is asked back.
  const edge = el('div', 'outer-edge', root);
  edge.setAttribute('aria-hidden', 'true');
  edge.hidden = true;

  // --- state ----------------------------------------------------------------

  let current: Shown | null = null;
  let asked: WorldPlace | null = null;
  let importWait: number | undefined;
  /** Waiting for a world's frame to say anything: one that never does never ran, and is said, not spun on for ever. */
  let startWait: number | undefined;
  /** The world frames that have spoken. */
  const heard = new WeakSet<HTMLIFrameElement>();
  /** The frame the page last said had not started, while that is still what the page says. */
  let saidNotStarted: HTMLIFrameElement | undefined;
  let openPanel: PanelName | null = null;
  let returnTo: WorldPlace | null = null;
  let noticeRuns: Array<() => void> = [];
  /**
   * A Blender file on its way: the window converting it, which is handed
   * the file when it asks and not twice, and the window last opened to
   * bring the world back, which is heard once. Both are on `origin`, the
   * host kept for files, and nothing is heard from them at any other.
   */
  let blending: {
    name: string;
    origin: string;
    takeUrl: string;
    /** The files as the visitor chose them, to convert again if this try comes to nothing. */
    chosen: readonly File[];
    files: Promise<ImportFile[]>;
    converter: BlendWindow | null;
    handed: boolean;
    taker: BlendWindow | null;
  } | null = null;
  /**
   * The whole address of the place on show, which the bar's field holds
   * while the visitor is in it: the world's, or this page's own in the lobby
   * and with nothing open. Empty for a visitor's file, which has none.
   */
  let shownAddress = '';
  /** What the field says at rest when it is not an address: a visitor's file, by its name. */
  let shownFile = '';
  /** The place's own name, as it may be shown: in the tab's title and the card for coming back, never in the bar. */
  let placeTitle = '';
  let copiedTimer: number | undefined;
  let restTimer: number | undefined;
  /** A web page a door led to, to be said once the page is back in the place the visitor came from. */
  let webPageAfterBack: string | null = null;
  /** Whether the page is full screen, and whether the bar was asked back for a moment, the pointer being on it. */
  let full = false;
  let revealed = false;
  let pointerOnBar = false;
  /** Whether focus is the keyboard's: a Tab since the last press of a pointer. Focus left by a click is not. */
  let keyboardFocus = false;
  let revealTimer: number | undefined;
  let cardFor: 'file' | 'posted' | null = null;
  /** The file's own name, for the card of a visitor's file. */
  let cardName = '';
  /** The card's "Make it a place" section for the file on show, once its chunk is in. */
  let placeCard: PlaceSection | null = null;

  const panels: Record<PanelName, { panel: HTMLElement; button: HTMLButtonElement }> = {
    lobby: { panel: lobbyPanel, button: worldsButton },
    open: { panel: openPanelEl, button: fileButton },
    menu: { panel: menuPanel, button: menuButton },
  };

  const setState = (state: string): void => doc.body.setAttribute(OUTER_STATE_ATTR, state);

  /**
   * The one line the page says. `link`: a place the visitor may go by their
   * own click, in a new tab. `acts`: up to two things the page does on their
   * click, the first of them the one it expects. Every message can be closed.
   */
  const say = (text: string, link?: { href: string; label: string }, ...acts: Array<{ label: string; run: () => void }>): void => {
    noticeText.textContent = text;
    notice.hidden = text === '';
    noticeLink.hidden = link === undefined;
    noticeLink.textContent = link?.label ?? '';
    if (link) noticeLink.href = link.href;
    else noticeLink.removeAttribute('href');
    noticeRuns = acts.map((act) => act.run);
    for (const [at, node] of [noticeAct, noticeAct2].entries()) {
      node.hidden = acts[at] === undefined;
      node.textContent = acts[at]?.label ?? '';
    }
  };

  /**
   * A door led to a web page, not a place: say so by the host of `url`, with
   * a link to that very address, which the visitor opens in a new tab with
   * their own click. Nothing opens it for them.
   */
  const sayWebPage = (url: string): void => {
    let at: URL;
    try {
      at = new URL(url);
    } catch {
      return;
    }
    say(STRINGS.webPage(at.host), at.protocol === 'https:' || at.protocol === 'http:' ? { href: at.href, label: STRINGS.openInNewTab } : undefined);
  };

  /**
   * The bar is put away in one case only: the frame says the visitor is
   * walking, which it says only once they have pressed in the world. A
   * world could draw a bar of its own where this one was, so the button
   * that brings this one back is always left in its place: in a world
   * that moves its own view the pointer stays free while the bar is away.
   */
  const showBar = (shown: boolean): void => {
    bar.hidden = !shown;
    // In full screen nothing is left behind: the bar's edge of the screen brings it back (refreshAway).
    tuck.hidden = shown || full;
    refreshAway();
  };
  /**
   * In full screen the bar is out of sight, but never out of the tab order:
   * it is moved off the screen, not hidden. It is back while the visitor
   * has asked for it (the pointer at its edge, a tap there) and for a moment
   * after, while the pointer or the keyboard is on it, and while anything
   * that needs an answer is open: a panel, a question.
   */
  const refreshAway = (): void => {
    const keep = !full || revealed || pointerOnBar || openPanel !== null || asked !== null || (keyboardFocus && bar.contains(doc.activeElement));
    root.toggleAttribute('data-bar-away', !keep);
    edge.hidden = !full;
  };
  /** The bar back for a moment, which starts again each time this is asked. */
  const reveal = (): void => {
    revealed = true;
    if (revealTimer !== undefined) win.clearTimeout(revealTimer);
    revealTimer = win.setTimeout(() => {
      revealed = false;
      revealTimer = undefined;
      refreshAway();
    }, revealMs);
    refreshAway();
  };
  /** Says to click the world when that is what the visitor has yet to do, and nothing of the page's is in the way. */
  const refreshCue = (): void => {
    cue.hidden = !showsLookCue({
      entered: current?.entered ?? false,
      walked: current?.walked ?? false,
      touch,
      busy: openPanel !== null || asked !== null || !welcome.hidden || !comeBack.hidden || !about.hidden,
      worldPointer: current?.kind === 'world' && current.worldPointer === true,
    });
  };
  /** The visitor's pointer changed, between a mouse and a thumb: the words that depend on it, and the cue, follow. */
  const applyTouch = (thumbs: boolean): void => {
    if (thumbs === touch) return;
    const was = words;
    touch = thumbs;
    words = wordsFor(thumbs);
    welcomeKeys.textContent = thumbs ? STRINGS.welcomeTouch : STRINGS.welcomeKeys;
    for (const node of [fileButton, menuFile]) (node.lastElementChild as HTMLElement).textContent = words.from;
    fileButton.setAttribute('aria-label', words.from);
    fileButton.title = words.from;
    const tuckWords = thumbs ? STRINGS.menu : STRINGS.showBarKey;
    (tuck.lastElementChild as HTMLElement).textContent = tuckWords;
    tuck.setAttribute('aria-label', STRINGS.showBar(tuckWords));
    tuck.title = STRINGS.showBar(tuckWords);
    if (cardLine.textContent === was.onlyYou) cardLine.textContent = words.onlyYou;
    refreshCue();
  };
  coarse?.addEventListener?.('change', () => applyTouch(coarse.matches));
  /** Open one panel, or none. A panel is over the world, and the bar is there while one is open. */
  const setPanel = (name: PanelName | null): void => {
    if (name === 'menu') {
      void handoffChunk().then((m) => m.drawPolicyLinks(doc));
      svc(true);
    }
    openPanel = name;
    for (const [key, { panel, button: opener }] of Object.entries(panels)) {
      panel.hidden = key !== name;
      opener.setAttribute('aria-expanded', String(key === name));
    }
    // While the file panel is open a file dropped over the world is this page's to take, not the frame's.
    root.toggleAttribute('data-catching', name === 'open');
    // With a world behind it, a panel closes on a click outside it. With none, the panel is the page.
    shade.hidden = name === null || current === null;
    // A file in this tab has no link to copy: it is nowhere but here.
    copyPlace.hidden = current?.kind !== 'world';
    menuSettings.hidden = current === null;
    if (name !== null) {
      showBar(true);
      // A panel and the card would lie over each other: the card steps out, and its button in the bar brings it back.
      hideCard();
    }
    refreshAway();
    refreshCue();
  };
  const stopAsking = (): void => {
    asked = null;
    ask.hidden = true;
    askWhere.textContent = '';
    refreshAway();
    refreshCue();
  };

  /** Fill the panel with `worlds`; `words` is what the visitor typed to get them, if they typed. */
  let listedWords = '';
  const listWorlds = (worlds: readonly SampleWorld[], words = ''): void => {
    listedWords = words;
    drawWorlds(list, worlds);
    // The visitor's own places, then recently visited, under the list, while nothing is being looked for.
    const own = words === '' ? readYourWorlds(tabKeeping) : [];
    drawWorlds(ownList, own.map((o) => o.world));
    // A restricted place opens by its own link, which brings it back here with a pass for it.
    own.forEach((o, i) => {
      const pick = ownList.children[i]?.querySelector<HTMLButtonElement>('button[data-world-url]');
      if (pick && o.link !== null) pick.dataset.worldLink = o.link;
    });
    ownHeading.hidden = ownList.hidden = own.length === 0;
    const recent = words === '' ? readRecentWorlds(visits) : [];
    drawWorlds(recentList, recent);
    recentHeading.hidden = recentList.hidden = recent.length === 0;
    lobbyLine.textContent = worlds.length > 0 ? STRINGS.lobbyLine : words !== '' ? STRINGS.noMatch(words) : STRINGS.noWorlds;
    // A service's own feed takes the place of the one the build names; with no service named, that one is read now.
    if (!servicesAt) oldFeed();
    svc(true);
  };
  /** Reads the feed the build names, once. */
  const oldFeed = (): void => {
    if (feedAt === null || feedAsked) return;
    feedAsked = true;
    void win
      .fetch(feedAt, { credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then((res) => (res.ok ? res.text() : ''))
      .then((text) => {
        feedWorlds = frames === null ? [] : readFeed(text, page(), frames);
        if (feedWorlds.length > 0) listWorlds(matchWorlds(worldsOffered(), listedWords), listedWords);
      })
      .catch(() => undefined);
  };
  const drawWorlds = (into: HTMLElement, worlds: readonly SampleWorld[]): void => {
    into.textContent = '';
    for (const world of worlds) {
      const item = doc.createElement('li');
      const pick = doc.createElement('button');
      pick.type = 'button';
      pick.dataset.worldUrl = world.url;
      // No picture of its own, or one that does not load: a plain tile with its first letter, so the cards line up.
      const tile = doc.createElement('span');
      tile.className = 'outer-world-tile';
      tile.setAttribute('aria-hidden', 'true');
      tile.textContent = world.title.slice(0, 1).toUpperCase();
      if (world.picture !== null) {
        const picture = doc.createElement('img');
        picture.alt = '';
        picture.loading = 'lazy';
        picture.referrerPolicy = 'no-referrer';
        picture.draggable = false;
        picture.addEventListener('error', () => picture.replaceWith(tile), { once: true });
        picture.src = world.picture;
        pick.appendChild(picture);
      } else pick.appendChild(tile);
      const name = doc.createElement('span');
      name.className = 'outer-world-title';
      name.textContent = world.title;
      const site = doc.createElement('span');
      site.className = 'outer-world-host';
      site.textContent = world.host;
      pick.append(name, site);
      item.appendChild(pick);
      into.appendChild(item);
    }
  };

  /**
   * The bar's button back to the card is there while there is a card to go
   * back to and it is out of the way: with the card open it would be the
   * same button twice.
   */
  const refreshChip = (): void => {
    const offered = cardFor !== null && Boolean(card.hidden);
    cardChip.hidden = !offered;
    root.toggleAttribute('data-chip', offered);
  };
  /** Out of the way, not gone: the button in the bar brings it back as it was. */
  const hideCard = (): void => {
    card.hidden = true;
    refreshChip();
  };
  const openCard = (): void => {
    card.hidden = false;
    refreshChip();
  };
  /** What the card is for, and so what the bar's button to it says; null when there is nothing for a card to say. */
  const setCardFor = (what: 'file' | 'posted' | null): void => {
    cardFor = what;
    makeBox.hidden = what !== 'file';
    const label = what === 'posted' ? STRINGS.yourLink : service === null ? STRINGS.yourFile : STRINGS.getLink;
    (cardChip.lastElementChild ?? cardChip).textContent = label;
    cardChip.setAttribute('aria-label', label);
    cardChip.title = label;
    refreshChip();
  };
  /**
   * The tab is named for the place: its own name when it may be shown, else
   * the page's own word for where the visitor is (the lobby, the site).
   */
  const nameTab = (): void => {
    const fallback = current?.kind === 'world' ? (isLobby(current.place.url) ? STRINGS.home : new URL(current.place.source).host) : '';
    doc.title = STRINGS.tabTitle(placeTitle !== '' ? placeTitle : fallback);
  };
  const setTitle = (text: string): void => {
    placeTitle = text;
    nameTab();
  };
  /** This page's own address, as the browser's bar shows it with no place named: the lobby, or nothing open. */
  const pageAddress = (): string => win.location.origin + win.location.pathname;
  /** What the bar's field says when the visitor is not in it. */
  const atRest = (): string => (shownFile !== '' ? shownFile : barAddress(shownAddress));
  /**
   * Put where the visitor is in the field. Never while they are in it: what
   * they are typing is theirs until they send it, leave, or press Esc.
   */
  const refreshAddress = (): void => {
    if (doc.activeElement !== address) address.value = atRest();
  };
  /** The place on show is `url`, or this page's own address when that is the lobby. */
  const placeIs = (url: string): void => {
    shownAddress = isLobby(url) ? pageAddress() : url;
    shownFile = '';
    refreshAddress();
  };
  /** How many steps this page has taken that Back would undo. Kept in the entry itself, so it is right after a reload. */
  const steps = (): number => {
    const kept = win.history.state as { step?: unknown } | null;
    return typeof kept?.step === 'number' && kept.step > 0 ? kept.step : 0;
  };
  /** The furthest step this page took in the line it is on, also kept in the entry: what Forward can go on to. */
  const furthestKept = (): number => {
    const kept = win.history.state as { top?: unknown } | null;
    return typeof kept?.top === 'number' && kept.top > 0 ? kept.top : 0;
  };
  let furthest = Math.max(steps(), furthestKept());
  /**
   * Back undoes this page's own steps and nothing else: with none taken it
   * would leave the page, so it is off. Forward goes on to a step Back left,
   * and is off with none ahead. Both are read again whenever the browser
   * moves, so its own buttons and the page's agree.
   */
  const refreshBack = (): void => {
    const at = steps();
    furthest = Math.max(furthest, furthestKept(), at);
    back.disabled = at === 0;
    forward.disabled = at >= furthest;
    menuForward.disabled = forward.disabled;
    // The entry remembers how far ahead the line goes, for after this page is loaded again.
    if (furthestKept() !== furthest) win.history.replaceState({ ...(win.history.state as object), step: at, top: furthest }, '');
  };
  /**
   * A file a world hands up to save, since its frame can save nothing (fileHandUp.ts, fetched with the first). It
   * is heard on the port of a world's frame and nowhere else, and only while that frame is the one on show, asked
   * once the code is there: a world closed while it was on its way gets no card. That code trusts none of it.
   */
  let handUps: Promise<import('./fileHandUp').HandUps> | undefined;
  const hearFiles = (frame: HTMLIFrameElement, bound: BoundStraightFour, started: Promise<HandedDocument>): void =>
    bound.onMessage((data) => {
      const type = (data as { type?: unknown } | null)?.type;
      // A world asks to have its visitor signed in for its own store (ownerSignIn.ts, fetched with the first ask). It
      // is given the document this page fetched for that world, and no word of a press: the visitor answers the page.
      if (type === 'sign-in') void import('./ownerSignIn').then((h) => h.heard(frame, data, () => (current?.kind === 'world' && current.frame === frame ? started : null), bound, win, say));
      if (type !== 'file') return;
      void (handUps ??= import('./fileHandUp').then((m) => m.createHandUps(doc, { now }))).then((h) =>
        h.heard(frame, data, () => (current?.kind === 'world' && current.frame === frame ? new URL(current.place.source).host : null), bound),
      );
    });
  /** The world on show is closed or replaced: a card for its file goes with it. */
  const dropHandUp = (): void => void handUps?.then((h) => h.drop());
  const closeFrame = (): void => {
    dropHandUp();
    if (importWait !== undefined) win.clearTimeout(importWait);
    importWait = undefined;
    if (startWait !== undefined) win.clearTimeout(startWait);
    startWait = undefined;
    stopHolding();
    current?.bound.close();
    current?.frame.remove();
    current = null;
    svc();
    root.removeAttribute('data-vr');
    setTitle('');
    loading.hidden = true;
    hideCard();
    setCardFor(null);
    stopAsking();
    showBar(true);
  };
  /** `opening`: what the page says until the frame has something of its own to show. */
  const makeFrame = (src: string, opening: string, sandbox: string = FRAME_SANDBOX, allow: string = FRAME_ALLOW): HTMLIFrameElement => {
    loading.textContent = opening;
    loading.hidden = false;
    stage.removeAttribute('data-blank');
    const frame = doc.createElement('iframe');
    frame.id = 'outer-frame';
    frame.setAttribute('sandbox', sandbox);
    frame.setAttribute('allow', allow);
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.title = STRINGS.frameTitle;
    // The address before the frame is in the page: its first load then adds no step to the page's history.
    frame.src = src;
    stage.appendChild(frame);
    return frame;
  };
  /** Name the world `url` in the page's own address, or no world when null. */
  const writeAddress = (url: string | null, how: 'push' | 'replace'): void => {
    const hash = url === null ? '' : formatWorldUrlHash(url);
    // The page's address is its path and the place: it keeps no query of anyone's.
    if (win.location.hash === hash && win.location.search === '') return;
    const next = win.location.pathname + hash;
    if (how === 'push') {
      // A new step ends the line: whatever Back had left ahead of it is gone, as the browser forgets it too.
      furthest = steps() + 1;
      win.history.pushState({ step: furthest, top: furthest }, '', next);
    }
    else win.history.replaceState(win.history.state, '', next);
    refreshBack();
  };

  /**
   * Be the host of the StraightFour in `frame` (host/hostPort.ts): answer its `ready` with `secret` with the start
   * and one port, keep what it writes, give it only `folder()`'s saved values, and let it go, telling the visitor,
   * if its document is replaced.
   */
  const hostFrame = (
    frame: HTMLIFrameElement,
    secret: string,
    start: HostedStart | undefined,
    folder: () => string,
  ): BoundStraightFour => {
    const bound = bindStraightFour({
      secret,
      frameWindow: () => frame.contentWindow as StraightFourWindow | null,
      listen: (handler) => {
        const on = (e: MessageEvent): void => handler({ source: e.source, data: e.data, ports: e.ports });
        win.addEventListener('message', on);
        return () => win.removeEventListener('message', on);
      },
      channel: () => new MessageChannel(),
      ...(start ? { start } : {}),
      snapshot: (lasting, area) => hostAreas.snapshot(lasting, area, folder()),
      write: (lasting, area, key, value) => hostAreas.write(lasting, area, key, value),
      // Not the document WebVerse started: it is let go, and the visitor told, as a frame that misbehaves is.
      onBreach: () => {
        // A spare that misbehaves before it is used is simply let go; the next is made when a world is entered.
        if (spare?.frame === frame) return dropSpare();
        if (current?.frame !== frame) return;
        closeFrame();
        setState('closed');
        say(STRINGS.flooded, undefined, { label: STRINGS.backToLobby, run: () => goHome(true) });
      },
    });
    frame.addEventListener('load', () => bound.loaded());
    return bound;
  };
  /**
   * One StraightFour made ahead, hidden, at the one StraightFour address and naming no world: the next change of
   * folder takes it and gives it its world on its port, rather than waiting for a fresh one to start.
   */
  let spare: { frame: HTMLIFrameElement; bound: BoundStraightFour } | null = null;
  /**
   * The visitor asked for VR in a place drawn with WebGPU, where VR does not present, or a StraightFour could not
   * start on WebGPU: from then on every StraightFour of this visit is made in WebGL2, by this word in its address,
   * so a door does not ask for the press twice again, nor fail first again.
   */
  let frameWord: FrameWord | null = null;
  /** A tier named in this page's own address is handed to every StraightFour it makes, so a tier is measured here as on its own. */
  const tierWord = qualityWord(win.location.search);
  const framed = (frameUrl: string): string => {
    const withTier = tierWord !== null ? frameWith(frameUrl, tierWord) : frameUrl;
    return frameWord !== null ? frameWith(withTier, frameWord) : withTier;
  };
  /**
   * A phone, a tablet, or a device the browser says has 4 GB or less keeps no spare: a spare is a second whole
   * StraightFour, started and idle, and such a device has not the memory to hold one for a door it may never use.
   */
  const smallDevice = (): boolean => {
    const gb = (win.navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    return touch || (typeof gb === 'number' && gb <= 4);
  };
  /**
   * The StraightFour in front asks to be made again: its picture stopped, its controls changed, or the visitor
   * pressed its Enter VR where VR does not present. This page makes it, since a StraightFour that loaded itself
   * again would be a document this page did not start. For VR, only from a place the visitor is in, and once:
   * the one made for it is in that engine already. For WebGL2 after a failed start, once too. True when the
   * place in front is to be made again.
   */
  const startAgain = (how: { vr?: true; webgl2?: true }): boolean => {
    if (current === null) return false;
    if (how.vr) {
      if (!current.entered || frameWord === 'vr=again') return false;
      frameWord = 'vr=again';
    } else if (how.webgl2) {
      if (frameWord !== null) return false;
      frameWord = 'engine=webgl2';
    } else return true;
    dropSpare();
    return true;
  };
  const makeSpare = (): void => {
    if (options.spare === false || spare !== null || frames === null || smallDevice()) return;
    const secret = makeSecret((n) => win.crypto.getRandomValues(new Uint8Array(n)));
    const frame = doc.createElement('iframe');
    frame.setAttribute('data-spare', '');
    frame.setAttribute('sandbox', WORLD_FRAME_SANDBOX);
    frame.setAttribute('allow', FRAME_ALLOW);
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.display = 'none';
    frame.src = `${framed(`${frameOriginOf(page(), frames)}${frames.path}${FRAME_PAGE}${WRAPPED_WORD}`)}#${HANDSHAKE_PARAM}=${secret}`;
    stage.appendChild(frame);
    // Its folder is the world's it is given: until then nothing is asked of it.
    const bound = hostFrame(frame, secret, undefined, () => (current?.kind === 'world' && current.frame === frame ? current.folder : ''));
    spare = { frame, bound };
  };
  const dropSpare = (): void => {
    spare?.bound.close();
    spare?.frame.remove();
    spare = null;
  };
  /** The spare, shown as the frame: what `makeFrame` would have made, already started. */
  const takeSpare = (opening: string): { frame: HTMLIFrameElement; bound: BoundStraightFour } | null => {
    const taken = spare;
    if (taken === null) return null;
    spare = null;
    loading.textContent = opening;
    loading.hidden = false;
    stage.removeAttribute('data-blank');
    const { frame } = taken;
    frame.removeAttribute('data-spare');
    frame.removeAttribute('aria-hidden');
    frame.removeAttribute('tabindex');
    frame.style.display = '';
    frame.id = 'outer-frame';
    frame.title = STRINGS.frameTitle;
    return taken;
  };
  /** A file's world in hand and word from its frame of how it went: the card, and whether the visitor is in it. */
  const presentFile = (file: Extract<Shown, { kind: 'file' }>): void => {
    file.entered = file.said === 'opened';
    showCard(file.name, file.said === 'opened' ? '' : STRINGS.notShownHere);
    refreshCue();
  };
  /** When each fresh StraightFour of the last minute was made: at most FRESH_PER_MINUTE of them. */
  const freshAt: number[] = [];
  /**
   * Whether a fresh StraightFour may be made now, a world's or a file's, counting it if so. Past FRESH_PER_MINUTE in
   * a minute, none is until the minute is up, and the visitor is told why.
   */
  const mayMakeFresh = (): boolean => {
    const at = now();
    while (freshAt.length > 0 && at - freshAt[0]! >= 60_000) freshAt.shift();
    if (freshAt.length >= FRESH_PER_MINUTE) {
      say(STRINGS.tooManyPlaces);
      return false;
    }
    freshAt.push(at);
    return true;
  };
  /**
   * Replace whatever is framed with the frame for `place`. `home`: it is the lobby, which the page's address does
   * not name. Past FRESH_PER_MINUTE fresh StraightFours in a minute, nothing is replaced until the minute is up.
   */
  const show = (place: WorldPlace, record: 'push' | 'replace' | 'home' | false): void => {
    if (!mayMakeFresh()) return;
    closeFrame();
    say('');
    // Back from a door that led to a web page: the place they came from again, and the message about the page.
    if (webPageAfterBack !== null) {
      sayWebPage(webPageAfterBack);
      webPageAfterBack = null;
    }
    const host = new URL(place.source).host;
    // StraightFour with no rights, WebVerse its host: a fresh secret in its address, which its window shows back
    // with `ready` to be handed the one port everything else travels on (host/hostPort.ts).
    const opening = lobby !== null && place.url === lobby.url ? STRINGS.openingLobby : STRINGS.opening(host);
    // A world opened from its host's link with a pass: the pass goes with its own files alone, here and in its frame.
    const pass = options.worldPass && options.worldPass.worldUrl === place.url ? options.worldPass.pass : undefined;
    const editPass = options.editPass && options.editPass.worldUrl === place.url ? options.editPass.pass : undefined;
    // Whether this page can ask the world's host for an edit pass: a world at a world address on its sign-in host.
    const edits = hostSignInAddress(place.url, editIssuer) ? { edits: true as const } : {};
    const pageFetch: typeof fetch = (u, i) => win.fetch(u, i);
    // A document that came, after a redirect, from another address space than the one this frame's grant is
    // worked out for is never handed over: the frame made for it is let go, and the place is not opened.
    let crossed = false;
    const startDocument = fetchStartDocument(pass ? withWorldPass(pageFetch, folderOf(place.url), pass) : pageFetch, place.url).then(
      (d): HandedDocument => {
        if ('failed' in d || landsInSameSpace(place.url, d.finalUrl)) return d;
        crossed = true;
        return { url: d.url, failed: true };
      },
    );
    // The start document, fetched once, here, as the frame is made: StraightFour does not fetch it itself. A world's
    // saved values: only those of the folder this StraightFour is bound to. The spare, made ahead, if there is one.
    // A world on this machine or the visitor's network gets a frame of its own with leave to reach that space; the
    // spare was made with the usual permissions, and the browser reads them only when it makes a frame's document.
    const allow = frameAllowFor(place.url);
    const taken = allow === FRAME_ALLOW ? takeSpare(opening) : null;
    let frame: HTMLIFrameElement;
    let bound: BoundStraightFour;
    if (taken !== null) {
      ({ frame, bound } = taken);
      bound.assign({ world: place.url, document: startDocument, ...(pass ? { pass } : {}), ...(editPass ? { editPass } : {}), ...edits });
    } else {
      const secret = makeSecret((n) => win.crypto.getRandomValues(new Uint8Array(n)));
      const made = makeFrame(`${framed(place.frameUrl)}&${HANDSHAKE_PARAM}=${secret}`, opening, WORLD_FRAME_SANDBOX, allow);
      frame = made;
      bound = hostFrame(made, secret, { world: place.url, document: startDocument, ...(pass ? { pass } : {}), ...(editPass ? { editPass } : {}), ...edits }, () =>
        current?.kind === 'world' && current.frame === made ? current.folder : folderOf(place.url),
      );
    }
    // The folder the world is bound to: its address's, then its document's once the host has it (after any redirect).
    void startDocument.then((d) => {
      if (current?.kind !== 'world' || current.frame !== frame) return;
      if (crossed) {
        closeFrame();
        setState('closed');
        say(STRINGS.cannotOpen);
        return;
      }
      if (!('failed' in d)) current.folder = folderOf(d.finalUrl);
    });
    current = { kind: 'world', place, opened: place.url, entered: false, walked: false, frame, channel: createFrameChannel(frame.contentWindow, HOSTED_ORIGIN), bound, folder: folderOf(place.url) };
    svc();
    hearFiles(frame, bound, startDocument);
    // The pass is held while its world is open: renewed before it runs out, each renewed one to this frame alone.
    if (pass)
      void passChunk().then((m) => {
        if (current?.kind !== 'world' || current.frame !== frame) return;
        stopHolding = m.holdPass({
          notes: tabKeeping,
          worldUrl: place.url,
          folder: folderOf(place.url),
          pass,
          at: options.worldPass?.at ?? Date.now(),
          renew: options.worldPass?.renew,
          renewal: (p, r) => m.renewWorldPass(pageFetch, folderOf(place.url), p, r),
          push: (p, r) => (current?.kind === 'world' && current.frame === frame ? ((options.worldPass = { worldUrl: place.url, pass: p, at: Date.now(), renew: r }), bound.post({ type: 'pass', pass: p }) || null) : false),
          now: Date.now,
          setTimer: (run, ms) => win.setTimeout(run, ms),
          clearTimer: (id) => win.clearTimeout(id),
        });
      });
    // From the moment the page opens it: the address is the page's own knowledge, not anything the place says.
    placeIs(place.url);
    nameTab();
    setState('loading');
    setPanel(null);
    if (startWait !== undefined) win.clearTimeout(startWait);
    startWait = win.setTimeout(() => {
      startWait = undefined;
      if (current?.kind === 'world' && current.frame === frame && !heard.has(frame)) {
        say(STRINGS.didNotStart, undefined, { label: STRINGS.reload, run: () => win.location.reload() });
        saidNotStarted = frame;
      }
    }, WORLD_FRAME_START_MS);
    if (record === 'home') writeAddress(null, 'push');
    else if (record) writeAddress(place.url, record);
  };

  /** No world at all: the panel of worlds is the page. */
  const showNothing = (): void => {
    closeFrame();
    shownAddress = pageAddress();
    shownFile = '';
    refreshAddress();
    nameTab();
    say('');
    setState('empty');
    listWorlds(worldsOffered());
    setPanel('lobby');
  };
  /** The two cards a visitor may land under go once they have gone anywhere; the first of them is not shown again. */
  const putCardsAway = (): void => {
    if (!welcome.hidden) store.setWelcomed();
    welcome.hidden = true;
    comeBack.hidden = true;
    about.hidden = true;
    returnTo = null;
    refreshCue();
  };
  /** The card that says how to move, as on a first visit; its line about the lobby only when that is where they are. */
  const showHowToMove = (): void => {
    setPanel(null);
    comeBack.hidden = true;
    about.hidden = true;
    welcomeLine.hidden = !(current?.kind === 'world' && isLobby(current.place.url));
    welcome.hidden = false;
    refreshCue();
  };
  const showAbout = (): void => {
    setPanel(null);
    putCardsAway();
    about.hidden = false;
    refreshCue();
  };
  /**
   * Forget what this page remembers: everything WebVerse keeps in this
   * browser, in either store (the look, the first-visit card, the last place,
   * where Get a link goes and any service added, the worlds visited, the
   * visitor's sign-in, everything kept for StraightFour and the worlds, the
   * tab's notes), and any world kept for a hand-over. Only the choice not to
   * be counted stays (menuParts.ts, `forgetEverything`). The page goes
   * back, at once, to what a first visit has, and says what it cleared.
   */
  const forgetAll = (): void => {
    setPanel(null);
    store.forgetAll();
    stopHolding();
    // The sweep, which says it forgot once it has.
    void handoffChunk().then((m) => {
      m.forgetEverything(doc, STRINGS, say, lastingForHost, keptForHost.tab);
      svc();
    });
    void hand.forget().catch(() => undefined);
    comeBack.hidden = true;
    returnTo = null;
    added = [];
    service = services()[0] ?? null;
    sayService();
    setTheme('auto');
    refreshCue();
  };
  /**
   * Whether `url` is the lobby: home is never somewhere to be taken back to. The same document is the same
   * place whichever spot inside it an address names, so what follows `#` is not compared.
   */
  const isLobby = (url: string): boolean => lobby !== null && url.split('#')[0] === lobby.url.split('#')[0];
  /** The lobby, or the panel when the page names no lobby. `record`: whether this is a step the visitor took. */
  const goHome = (record: boolean): void => {
    // Going to the lobby by choice leaves nowhere to be taken back to.
    if (record) store.forgetLast();
    if (lobby !== null) show(lobby, record ? 'home' : false);
    else {
      showNothing();
      if (record) writeAddress(null, 'push');
    }
  };

  /** What the page says when it has no frames domain it may use; on a site set up wrong, with the way to the client's own page. */
  const sayNoFrames = (): void => {
    if (notHere) say(STRINGS.notSetUpHere, { href: new URL('./', win.location.href).href, label: STRINGS.openOwnPage });
    else say(STRINGS.noFramesDomain);
  };
  const open = (input: string, record: 'push' | 'replace' | false): void => {
    if (frames === null) {
      sayNoFrames();
      return;
    }
    const place = placeWorld(input, page(), frames);
    if ('refused' in place) {
      say(STRINGS.cannotOpen);
      return;
    }
    putCardsAway();
    show(place, record);
  };

  /** Open the frame kept for a visitor's file, and hand it `handoff` once it is ready. */
  const showFile = (name: string, handoff: Record<string, unknown>, world: ImportHandoff | null): void => {
    if (frames === null) {
      sayNoFrames();
      return;
    }
    if (!mayMakeFresh()) return;
    closeFrame();
    say('');
    putCardsAway();
    // The section's choices go on with the same file in a fresh StraightFour, and with nothing else.
    if (placeCard !== null && !placeCard.owns(handoff)) {
      placeCard.dispose();
      placeCard = null;
    }
    const place = importPlace(page(), frames);
    // A file's frame is StraightFour with no rights too, WebVerse its host: the visitor's files go to it on the port.
    const secret = makeSecret((n) => win.crypto.getRandomValues(new Uint8Array(n)));
    const frame = makeFrame(`${framed(place.frameUrl)}#${HANDSHAKE_PARAM}=${secret}`, STRINGS.opening(name.slice(0, SHOWN_TITLE_LENGTH)), WORLD_FRAME_SANDBOX);
    // No world to name and no folder: a world made from a file keeps nothing between visits.
    const bound = hostFrame(frame, secret, { world: '' }, () => folderOf(place.frameUrl));
    bound.onMessage((data) => {
      if (current?.kind !== 'file' || current.frame !== frame) return;
      // The picture asked for as the place is handed over (`getLink`): heard by whoever asked, and by nothing else.
      if (pictureHeard?.(data)) return;
      // Once there is a world, only the card's section is heard: a world rebuilt with the visitor's choices
      // replaces it, and the visitor's place is the section's own.
      if (current.world !== null) {
        current.world = placeCard?.heard(data) ?? current.world;
        return;
      }
      // The world this frame made, coming back as files: taken once, and only if it reads as a world.
      current.world = readImportHandoff(data);
      // The frame already said how it went: the card shows now.
      if (current.world !== null && current.said !== undefined) presentFile(current);
    });
    current = {
      kind: 'file',
      entered: false,
      walked: false,
      place,
      name,
      handoff: handoff,
      world,
      frame,
      channel: createFrameChannel(frame.contentWindow, HOSTED_ORIGIN),
      bound,
    };
    // A file has no address. The field names it in plain words that cannot be taken for one, and is empty the
    // moment the visitor goes to type in it. The name is the visitor's own: shown as it is, cut to one short line.
    shownAddress = '';
    shownFile = words.file(name.slice(0, SHOWN_TITLE_LENGTH));
    refreshAddress();
    setTitle(name.slice(0, SHOWN_TITLE_LENGTH));
    setState('import');
    setPanel(null);
    importWait = win.setTimeout(() => {
      if (current?.frame === frame) say(STRINGS.importNoFrame);
    }, IMPORT_FRAME_WAIT_MS);
  };

  const cardSays = (note: string): void => {
    cardNote.textContent = note;
    cardNote.hidden = note === '';
  };
  /**
   * The two things the card for a visitor's file can say. Getting a link:
   * what the file is, and the way to post it. Their own site: the three
   * steps, in place of all of that, with one way back. A page that names no
   * service has only the steps, under what the file is.
   */
  const showOwn = (shown: boolean): void => {
    const noService = service === null;
    cardHeading.textContent = shown && !noService ? STRINGS.ownHeading : STRINGS.youAreIn(cardName);
    cardLine.hidden = shown && !noService;
    share.hidden = shown || noService;
    ownToggle.hidden = shown || noService;
    ownSteps.hidden = !shown;
    ownBack.hidden = !shown || noService;
  };
  /** Every line of the card and the menu that names the service Get a link uses says the one now chosen. */
  const sayService = (): void => {
    const all = services();
    serviceList.textContent = '';
    for (const each of all) {
      const line = el('div', '', serviceList);
      line.className = 'outer-service-line';
      // With one service there is no choice to make, and it is a line. With several each is a choice.
      const row: HTMLElement = all.length > 1 ? button('', line, '') : el('div', '', line);
      row.className = 'outer-service';
      row.dataset.serviceOrigin = each.origin;
      el('span', '', row, each.name).className = 'outer-service-name';
      // The site is the page's own knowledge, worked out from the address, and is always under a name a
      // service gave itself. One called by its site alone does not say it twice.
      const site = el('span', '', row, each.host);
      site.className = 'outer-service-site';
      site.hidden = each.name === each.host;
      if (all.length > 1) {
        row.setAttribute('aria-pressed', String(each.address === service?.address));
        row.addEventListener('click', () => chooseService(each));
      }
      // Only what the visitor added can be taken away: the page's own services are the page's.
      if (each.added) {
        const remove = button('', line, STRINGS.removeService);
        remove.className = 'outer-linklike';
        remove.dataset.removeOrigin = each.origin;
        remove.setAttribute('aria-label', STRINGS.removeNamed(each.name));
        remove.addEventListener('click', () => removeService(each));
      }
    }
    // A question about one service is not left standing over another.
    confirm.hidden = true;
    publish.hidden = false;
    if (service === null) return;
    // What a service costs, who can find a place on it and whether it can keep one to a few people are the
    // service's to promise. The page says them only in the words its host gave for that service; with none, it
    // says where the place is sent, and offers no tick.
    does.textContent = service.says ?? STRINGS.getLinkDoes(service.host);
    onlyLabel.hidden = service.tick === undefined;
    onlyLine.hidden = service.tick === undefined;
    onlyLine.textContent = service.tick ?? '';
    (ownBack.lastElementChild ?? ownBack).textContent = STRINGS.ownBack(service.host);
    sayTerms(service);
  };
  /** A link to a page of the service's own, in a new tab that is given no hold on this one. */
  const outLink = (parent: Element, text: string, address: string): void => {
    const link = el('a', '', parent, text);
    link.href = address;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  };
  /**
   * The line under Get a link for the service it uses now. Only a service
   * the page was built with can come with terms, and only its own are said
   * of it; for any other the line is empty and put away.
   */
  const sayTerms = (of: Choice): void => {
    termsLine.replaceChildren();
    termsLine.hidden = of.terms === undefined;
    if (of.terms === undefined) {
      publish.removeAttribute('aria-describedby');
      return;
    }
    termsLine.append(STRINGS.agreeBefore);
    outLink(termsLine, STRINGS.termsOf(of.name), of.terms);
    termsLine.append('.');
    if (of.privacy !== undefined) {
      termsLine.append(STRINGS.privacyBefore);
      outLink(termsLine, STRINGS.privacyPolicy, of.privacy);
      termsLine.append('.');
    }
    publish.setAttribute('aria-describedby', termsLine.id);
  };
  const serviceSays = (line: string): void => {
    serviceNote.textContent = line;
    serviceNote.hidden = line === '';
  };
  /** The visitor chose where Get a link puts a place. It is remembered by its origin, which is all that is kept. */
  const chooseService = (chosen: Choice): void => {
    service = chosen;
    store.setService(chosen.origin);
    sayService();
  };
  /**
   * Take away a service the visitor added. It goes from what is kept, and
   * the page narrows its policy once more, to what is left: a policy can
   * always be made narrower, so this needs no loading again, and from here
   * on the browser lets no form go to that site from this page.
   */
  const removeService = (gone: Choice): void => {
    store.setAdded(storedServices(readStoredServices(store.added()).filter((each) => each.address !== gone.address)));
    narrowFormAction(doc, store.added());
    added = readAdded();
    // If it was the one in use, Get a link goes back to the page's first.
    if (service?.address === gone.address) {
      const first = services()[0] ?? null;
      service = first;
      if (first !== null) store.setService(first.origin);
    }
    serviceSays('');
    sayService();
  };
  /**
   * Add a service by the address it gives for this, pasted whole. The page
   * asks no site for anything: it reads the address as it reads a built-in
   * service's (addedServices.ts), keeps it, and loads again, because the
   * policy it has now names the services it started with and a policy
   * cannot be widened. A place made from the visitor's own file is kept
   * across the load as it is across a hand-over, and is there after it.
   * Adding is not choosing: Get a link goes where it went. Why nothing was
   * added is said in one plain line.
   */
  const onAddService = (event: Event): void => {
    event.preventDefault();
    const notes = hand.notes;
    if (!canAdd || serviceAdd.disabled || notes === null) return;
    const pasted = readPastedService(serviceAddress.value);
    if (pasted === null || !couldReach(pasted.origin)) {
      serviceSays(STRINGS.pasteAddress);
      return;
    }
    const keptNow = readStoredServices(store.added());
    if ([...services(), ...keptNow].some((each) => each.address === pasted.address)) {
      serviceSays(STRINGS.alreadyHere);
      return;
    }
    if (keptNow.length >= MAX_ADDED) {
      serviceSays(STRINGS.addedFull);
      return;
    }
    serviceSays('');
    serviceAdd.disabled = true;
    const mine = current?.kind === 'file' && current.world !== null ? { name: current.name, world: current.world } : null;
    void (async () => {
      if (mine !== null && !(await hand.keep(mine.world).catch(() => false))) {
        serviceSays(STRINGS.addWouldLose);
        return;
      }
      store.setAdded(storedServices([...keptNow, pasted]));
      if (!readStoredServices(store.added()).some((each) => each.address === pasted.address)) {
        if (mine !== null) void hand.forget().catch(() => undefined);
        serviceSays(STRINGS.notKept);
        return;
      }
      // The tab's own notes: that a place of the visitor's is kept to be shown again, and what was just added.
      if (mine !== null) notePending(notes, { state: newState(hand.random), name: mine.name });
      try {
        notes.setItem(ADDED_NOTE_KEY, pasted.address);
      } catch {
        // The page loads again all the same, and says nothing of what it added.
      }
      serviceAddress.value = '';
      loadAgain();
    })().finally(() => {
      serviceAdd.disabled = false;
    });
  };
  /** The card for the world of the visitor's file: what it is, the link where the page names a service, and the folder. */
  const showCard = (name: string, note = ''): void => {
    cardName = name;
    cardLine.textContent = words.onlyYou;
    cardSays(note);
    linkRow.hidden = true;
    link.value = '';
    // A new world is for anyone until the visitor says otherwise, each time, and goes under its file's own name
    // until they give it another.
    only.checked = false;
    nameField.value = name.replace(/\.[^.]+$/, '').slice(0, SHOWN_TITLE_LENGTH);
    publish.disabled = false;
    sayService();
    own.hidden = false;
    // With nowhere to post it, the folder is the one way out, and its steps are open from the start.
    showOwn(service === null);
    setCardFor('file');
    openCard();
    mountPlace();
  };
  /**
   * The card's "Make it a place" section for the file on show, fetched the first time it is needed. A world that
   * cannot be made again here (one brought back from a service, with only its folder) has none.
   */
  const mountPlace = (): void => {
    const file = current?.kind === 'file' ? current : null;
    if (file === null || placeCard !== null) return;
    void import('./placeSection').then((mod) => {
      if (current !== file || placeCard !== null) return;
      const source = mod.placeSourceOf(file.handoff, file.world, file.name);
      if (source === null) return;
      placeCard = mod.mountPlaceSection(
        makeBox,
        doc,
        {
          touch,
          source,
          name: () => nameField.value.replace(/\s+/g, ' ').trim() || cardName.replace(/\.[^.]+$/, ''),
          send: (message) => {
            if (current?.kind !== 'file') return;
            // What a fresh StraightFour for this file is handed: the world as the visitor last chose it.
            if ('models' in message) current.handoff = message;
            current.bound.post(message);
          },
        },
        file.handoff,
      );
    }, () => undefined);
  };
  /**
   * The card for a world that has just been given an address by a service:
   * its name as this tab noted it, its link, and who can come in. `host` is
   * worked out from the world's address, never said by the service.
   *
   * The link is one a person can open in a browser: the world's own page on
   * the service when the service named one, and otherwise this page with the
   * world to open in its address. Never the world's document itself, which a
   * browser shows as text.
   */
  const showPosted = (name: string, world: string, page: string | undefined, restricted: boolean, host: string): void => {
    const address = page ?? placeLink(win.location.href, world);
    cardHeading.textContent = STRINGS.hasLink(name);
    cardLine.textContent = STRINGS.sendIt;
    cardLine.hidden = false;
    cardSays('');
    share.hidden = true;
    own.hidden = true;
    link.value = address;
    whoCanCome.textContent = restricted ? STRINGS.onlyAllowedCanCome(host) : STRINGS.postedOn(host);
    // A world only some people may see is opened on its own page, when it has one.
    ownPage.hidden = !restricted || page === undefined;
    if (restricted && page !== undefined) ownPage.href = page;
    else ownPage.removeAttribute('href');
    // Its own page on the service is also where it is changed or taken down. The page here only links there.
    manage.hidden = page === undefined;
    if (page !== undefined) manage.href = page;
    else manage.removeAttribute('href');
    linkRow.hidden = false;
    setCardFor('posted');
    openCard();
  };

  // --- a file from the visitor's computer -------------------------------------

  const read = (chosen: readonly File[]): Promise<ImportFile[]> =>
    Promise.all(chosen.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));

  /**
   * A Blender file. Blender needs a page the browser has isolated, which a
   * page with frames in it cannot be, and runs code this page's policy
   * forbids, so it runs in a window of its own on the host kept for files
   * (blendHandback.ts). The window is asked for at once, while the browser
   * still counts the visitor's press, and is handed the file when it says
   * it is waiting for it. Once it is isolated this page can neither reach
   * it nor hear from it, so the window says on its own card when it is
   * ready, and the visitor's next press here brings the world over.
   */
  const openBlend = (chosen: readonly File[]): void => {
    if (frames === null) {
      sayNoFrames();
      return;
    }
    // Blender's windows are pages with rights: they open only at the address the page names for them, never at
    // StraightFour's, which serves frames with none. With none named, Blender is not offered.
    const blenderAt = readBlenderAddress(doc, win.location.origin, frames.host);
    if (blenderAt === null) {
      say(STRINGS.blendNotHere);
      return;
    }
    const place = { frameOrigin: new URL(blenderAt).origin, frameUrl: `${blenderAt}${IMPORT_PAGE}${WRAPPED_WORD}` };
    const name = chosen.find((f) => /\.blend$/i.test(f.name))?.name ?? '';
    // A file chosen before this one is done with: its window is handed nothing more, and Open it is for this one.
    blending?.converter?.close();
    const mine: NonNullable<typeof blending> = {
      name,
      origin: place.frameOrigin,
      takeUrl: blendWindowUrl(place.frameUrl, 'take'),
      chosen,
      files: read(chosen),
      converter: null,
      handed: false,
      taker: null,
    };
    blending = mine;
    mine.files.catch(() => undefined);
    const launch = (): boolean => {
      if (blending !== mine) return false;
      mine.converter = blend.openWindow(blendWindowUrl(place.frameUrl, 'convert'));
      if (mine.converter === null) return false;
      say(STRINGS.blendConverting(name), undefined, { label: STRINGS.blendTake, run: takeBlend });
      return true;
    };
    // A window asked for with no press the browser has just seen is refused, and the browser then tells the
    // visitor it blocked a pop-up, which reads as the page having done something wrong. So where the browser says
    // it saw none (a file dropped, or chosen a while ago), no window is asked for: the page says what to press.
    const early = activation() === false ? false : launch();
    const notHere = (): void => {
      if (blending !== mine) return;
      mine.converter?.close();
      blending = null;
      say(STRINGS.blendNotHere);
    };
    void blend.available().then((here) => {
      if (!here) notHere();
      // The browser opens a window only on a press it has just seen, and choosing the file may have been a
      // while ago. The page says what to press; that press is one the browser counts.
      else if (!early && blending === mine) say(STRINGS.blendBlocked(name), undefined, { label: STRINGS.blendOpen, run: () => void launch() });
    }, notHere);
  };

  /** Open it: a second window on the host kept for files, which gives the world back if it is there. */
  const takeBlend = (): void => {
    if (blending === null) return;
    // A window the browser would not open leaves the notice as it is, to be pressed again.
    blending.taker = blend.openWindow(blending.takeUrl) ?? blending.taker;
  };
  /**
   * A message from one of Blender's windows: true when it came from one,
   * whatever it said. Each is known by being the very window this page
   * opened, at the origin of the host kept for files; a message from any
   * other window, or from that window at another origin, is not one.
   */
  const onBlendMessage = (event: MessageEvent): boolean => {
    const mine = blending;
    if (mine === null || event.origin !== mine.origin) return false;
    if (mine.converter?.is(event.source)) {
      // It is handed the file once, when it says it is waiting, and addressed to its own origin.
      if (!mine.handed && readImportSignal(event.data) === 'waiting') {
        mine.handed = true;
        const to = mine.converter;
        void mine.files.then(
          (files) => {
            if (blending === mine) to.post(importModels(files), mine.origin);
          },
          () => {
            if (blending === mine) say(STRINGS.notAModel);
          },
        );
      }
      return true;
    }
    if (!mine.taker?.is(event.source)) return false;
    // The window opened to bring the world back is heard once.
    mine.taker = null;
    // In place of the world it may say one word for why there is none. The words are the page's own to turn into
    // a sentence: nothing of the window's text is shown here.
    const word = readImportSignal(event.data);
    if (word === 'converting' || word === 'waiting') {
      say(STRINGS.blendNotReady, undefined, { label: STRINGS.blendTake, run: takeBlend });
      return true;
    }
    if (word !== null) {
      // It failed, its window has gone quiet, or nothing is kept there: this conversion is over. The same files
      // can be converted again on a press, which is one the browser counts for opening the window.
      blending = null;
      say(word === 'failed' ? STRINGS.blendFailed : word === 'stopped' ? STRINGS.blendClosed : STRINGS.blendLost, undefined, {
        label: STRINGS.blendAgain,
        run: () => openBlend(mine.chosen),
      });
      return true;
    }
    // Read as a stranger's, by the reader that reads a world a frame hands back.
    const world = readImportHandoff(event.data);
    blending = null;
    if (world === null) say(STRINGS.blendLost);
    else showFile(mine.name, importHandoff(world.title, world.files), world);
    return true;
  };

  const openFiles = (chosen: readonly File[]): void => {
    if (chosen.length === 0) return;
    setPanel(null);
    // A world kept for the file before this one is not kept on.
    void hand.forget().catch(() => undefined);
    if (chosen.some((f) => /\.blend$/i.test(f.name))) {
      openBlend(chosen);
      return;
    }
    // A Blender file still on its way is not waited for once another file is chosen.
    blending = null;
    void read(chosen).then(
      (files) => {
        const picked = classifyImport(files);
        if (picked.kind !== 'model') say(STRINGS.notAModel);
        else showFile(picked.model.name, importModels(files), null);
      },
      () => say(STRINGS.notAModel),
    );
  };

  // --- what a frame says -------------------------------------------------------

  /**
   * The frame says the visitor took the pointer into the world, or gave it
   * back. Taking it is the one thing that puts the page's own things away:
   * its cards, its panels, its cue and its bar. A question the page is
   * asking keeps the bar, since it is never asked out of sight.
   */
  const onWalking = (on: boolean): void => {
    if (current === null) return;
    if (restTimer !== undefined) win.clearTimeout(restTimer);
    restTimer = undefined;
    if (!on) {
      // With a mouse, letting the pointer go is stopping. A thumb lifts off its stick and comes down again all
      // the time while walking, so there the bar waits a moment before it comes back.
      if (touch) restTimer = win.setTimeout(() => showBar(true), touchRestMs);
      else showBar(true);
      return;
    }
    current.walked = true;
    putCardsAway();
    hideCard();
    setPanel(null);
    showBar(asked !== null);
  };

  const onMessage = (event: MessageEvent): void => {
    if (onBlendMessage(event)) return;
    if (current === null || frames === null) return;
    // Anything at all from the frame's own window, its handshake included, says its code is running.
    if (event.source !== null && event.source === current.frame.contentWindow) {
      heard.add(current.frame);
      // Said not to have started and speaking now: it was only slow, so that word is taken back, if it still stands.
      if (saidNotStarted === current.frame) {
        saidNotStarted = undefined;
        if (noticeText.textContent === STRINGS.didNotStart) say('');
      }
    }
    const message = current.channel.receive(event, now());
    if (message === 'flood') {
      closeFrame();
      setState('closed');
      say(STRINGS.flooded, undefined, { label: STRINGS.backToLobby, run: () => goHome(true) });
      return;
    }
    // A file is dragged over the frame, where this page cannot see it: the layer to drop it on comes up over it.
    if (message !== null && message.type === 'dragging') {
      dropLayer.hidden = false;
      return;
    }
    if (current.kind === 'file') {
      // The world this frame makes comes back on the port (hostFrame), never by window message.
      if (message === null) return;
      // The frame for a file says how the file went and whether the visitor is walking in it. Nothing else a
      // world frame says is heard from it: it has no address and no title of its own to report.
      if (message.type === 'walking') onWalking(message.on);
      if (message.type === 'vr') counter.vr();
      // The same file, handed to a fresh StraightFour.
      if (message.type === 'again' && startAgain(message)) return showFile(current.name, current.handoff, current.world);
      if (message.type !== 'import') return;
      if (importWait !== undefined) win.clearTimeout(importWait);
      importWait = undefined;
      loading.hidden = true;
      // As for any place: the frame offers its own Enter VR button, and the bar leaves it room.
      if (message.state === 'opened') root.toggleAttribute('data-vr', message.vr === true);
      if (message.state === 'opened') counter.entered('local');
      else counter.loading();
      // The visitor's files go on the port, to the StraightFour WebVerse started there and no other document.
      if (message.state === 'ready') current.bound.post(current.handoff);
      else {
        // A world made again with the visitor's choices is the same file: the card stays as it is.
        if (placeCard?.settled(message.state)) return;
        // The world comes back on the port and this word by window message: whichever is second shows the card.
        current.said = message.state;
        if (current.world !== null) presentFile(current);
        else if (message.state === 'failed') say(STRINGS.importFailed);
      }
      return;
    }
    if (message === null) return;
    if (message.type === 'again') {
      if (startAgain(message)) show(current.place, false);
      return;
    }
    if (message.type === 'bar') {
      // The bar as StraightFour draws it in a headset, where this one cannot be seen: a press there is a press
      // on the same button here, and only from a place the visitor is in.
      if (current.kind !== 'world' || !current.entered) return;
      if (message.action === 'home') goHome(true);
      else if (message.action === 'back') back.click();
      else if (message.action === 'forward') forward.click();
      else reload.click();
      return;
    }
    if (message.type === 'status') {
      const url = trueAddress(message.url, current.place.source);
      if (url === null) return;
      // The frame is loading a world, or is in another than it was: a card for the last one's file goes.
      if (message.state === 'loading' || url !== current.place.url) dropHandUp();
      // A place entered outside the folder this StraightFour is bound to (a redirect led there) is a change of
      // folder: never shown in the bar from what the frame says, but opened afresh, the host fetching its document
      // itself. A load that failed or is under way elsewhere is reported as it is.
      if (current.kind === 'world' && message.state === 'entered' && !inFolder(url, current.folder)) {
        const elsewhere = placeWorld(url, page(), frames, true);
        if (!('refused' in elsewhere)) show(elsewhere, 'replace');
        return;
      }
      setState(message.state);
      if (message.state !== 'entered') counter.loading();
      // The frame has its own word on how the load is going from here.
      loading.hidden = true;
      if (message.state === 'entered') {
        // The world in front is in: the next StraightFour is made now, so a change of folder need not wait for one.
        if (current.kind === 'world') makeSpare();
        // The first world a frame enters is the one this page opened, perhaps under its true address. A later
        // one is a step the visitor took inside the frame, and Back should undo it.
        const step = current.entered && url !== current.place.url ? 'push' : 'replace';
        current.entered = true;
        if (current.kind === 'world') current.worldPointer = message.pointer === 'world';
        current.place = { ...current.place, url };
        counter.entered(url);
        svc(true);
        // The frame offers its own Enter VR button: the bar leaves room at its end for it.
        root.toggleAttribute('data-vr', message.vr === true);
        // Only an address on the source the page opened gets here (trueAddress), so the site in the field is still
        // the page's own knowledge.
        placeIs(url);
        nameTab();
        // Where the visitor is now is where they may be taken back to next time: its address, and its name as shown.
        if (!isLobby(url)) store.setLast(url, placeTitle);
        // The lobby is home: the page's own address goes on naming no world while the visitor is in it.
        if (lobby === null || url !== lobby.url || win.location.hash !== '') writeAddress(url, step);
        refreshCue();
      } else if (message.state === 'failed' && message.reason === 'web-page') {
        // A door to a web page, not a place. The visitor stays in the place they were in: still in this frame
        // when the door was on its own source, or taken back to it when the page opened a frame for the door.
        if (current.entered) {
          setState('entered');
          sayWebPage(url);
        } else if (steps() > 0) {
          webPageAfterBack = url;
          win.history.back();
        } else sayWebPage(url);
      } else if (message.state === 'failed') {
        // The frame's own card for this is not shown inside this page (framedPage.css): the page says it once,
        // in its own words, with the ways on. From the lobby there is nowhere to go back to.
        const backToLobby = isLobby(url) ? [] : [{ label: STRINGS.backToLobby, run: () => goHome(true) }];
        // A frame that never had a place in it would show the client's empty scene, which reads as a broken
        // place: it is put out of sight, and the page's own plain ground is behind the message. A frame the
        // visitor is already somewhere in (a door that led nowhere) stays as it is.
        if (!current.entered) stage.setAttribute('data-blank', '');
        if (message.reason === 'refused') {
          // The link is to the address this page opened, which the visitor chose; never to one the frame names. On
          // the host this page signs in at, it is Sign in instead: that world's own page there, asked to sign the
          // visitor in, opened as the link always is (a new tab), so the page still opens no window of its own.
          const there = hostSignInAddress(current.opened, editIssuer);
          const opened = current.opened;
          const host = new URL(current.place.source).host;
          const tell = (): void => say(STRINGS.refused(host), { href: there ?? opened, label: there ? STRINGS.signIn : STRINGS.ownPage }, ...backToLobby);
          // There, the page first goes to the world's host for a pass, once (net/passKeeping.ts): while the visitor is
          // signed in there, the host sends the tab straight back with one, with no click.
          if (there) void passChunk().then((m) => (m.mayHandOff(tabKeeping, opened, Date.now()) ? (options.leave ?? ((a: string) => win.location.replace(a)))(there) : tell()), tell);
          else tell();
        } else {
          // Why it did not open is not the visitor's to fix, and is not said: a host that is down and one that
          // does not let other pages read it look the same from here.
          say(STRINGS.didNotOpen, undefined, { label: STRINGS.tryAgain, run: () => open(url, false) }, ...backToLobby);
        }
      }
    } else if (message.type === 'title') {
      // The page's own lobby may be called what the page calls it; no other world may.
      setTitle(shownTitle(message.title, isLobby(current.place.url) ? [] : [...ownWords, ...added.flatMap((each) => [each.name, each.host])]));
      if (current.entered && !isLobby(current.place.url)) {
        store.setLast(current.place.url, placeTitle);
        rememberVisit(visits, { title: placeTitle || new URL(current.place.source).host, url: current.place.url, host: new URL(current.place.source).host, picture: null }, Date.now());
      }
    } else if (message.type === 'walking') onWalking(message.on);
    else if (message.type === 'vr') counter.vr();
    else if (message.type === 'edit') {
      // The visitor pressed "sign in to edit" in the world. Only on a press the browser saw just now; and only for a
      // world the page itself loaded from the host it signs in at, so a world anywhere else can never send the tab
      // away, whatever it asks. The tab keeps the flow (its verifier, that host, that world) for the way back.
      if (activation() === false) return;
      const asked = current;
      const world = current.place.url;
      // Loaded only now: asking for a pass is not part of the page's first paint.
      void import('../net/editPassStart').then((m) => m.startEditFlow(world, editIssuer, win.location.href, Date.now(), win.crypto)).then(
        (started) => {
          // Still the world that asked: a frame swapped meanwhile gets nothing.
          if (started === null || current !== asked) return say(STRINGS.cannotEditHere);
          tabKeeping?.setItem(EDIT_FLOW_KEY, editFlowText(started.flow));
          win.location.assign(started.address);
        },
        () => say(STRINGS.cannotEditHere),
      );
    } else if (message.type === 'place') {
      // Where the visitor is inside the world they entered. The page keeps the address it holds for the world and
      // changes only what follows its `#`, and moving on is not a step Back undoes. The lobby stays unnamed.
      if (!current.entered || isLobby(current.place.url)) return;
      const url = placeOnWorld(current.place.url, message.fragment);
      current.place = { ...current.place, url };
      placeIs(url);
      store.setLast(url, placeTitle);
      writeAddress(url, 'replace');
    } else if (message.type === 'open') {
      const decision = decideOpen(message, { page: page(), frames, activation: activation(), asking: asked !== null });
      if (decision.kind === 'go') show(decision.place, 'push');
      else if (decision.kind === 'ask') {
        asked = decision.place;
        // The site once, in bold, which is what the visitor decides on; the rest of the address after it, quieter.
        const to = new URL(decision.place.url);
        const rest = to.pathname === '/' && to.search === '' ? '' : `${to.pathname}${to.search}`;
        askWhere.textContent = STRINGS.askWhereLead;
        el('strong', '', askWhere, to.host);
        el('span', 'outer-ask-path', askWhere, rest);
        ask.hidden = false;
        // A question is never asked out of sight, and the keyboard is put on the answer that changes nothing.
        showBar(true);
        refreshCue();
        askStay.focus();
      }
    }
  };

  // --- what the visitor does ---------------------------------------------------

  const onSubmit = (event: Event): void => {
    event.preventDefault();
    const typed = readBarInput(address.value);
    if (typed.kind === 'address') {
      open(typed.address, 'push');
      // Once they have gone, the field gives the keyboard up and says where they are now.
      address.blur();
      refreshAddress();
    } else {
      listWorlds(matchWorlds(worldsOffered(), typed.words), typed.words);
      setPanel('lobby');
    }
  };
  const onAskGo = (): void => {
    if (asked !== null) show(asked, 'push');
  };
  /** The page's address names the world: follow it when it changes under the page. */
  const onHashChange = (): void => {
    const target = parseWorldUrlHash(win.location.hash);
    if (target === null) goHome(false);
    else if (current?.kind !== 'world' || target !== current.place.url) open(target, false);
  };
  const onReload = (): void => {
    if (current?.kind === 'world') {
      // A world just posted keeps its card through being loaded again: the link is still the visitor's to copy.
      const posted = cardFor === 'posted';
      open(current.place.url, false);
      if (posted) setCardFor('posted');
    } else if (current?.kind === 'file') {
      // The same file again in a fresh frame. A world already made is shown as it is, not made twice.
      const { name, handoff, world } = current;
      showFile(name, world === null ? handoff : importHandoff(world.title, world.files), world);
    }
  };
  /** Close the open panel because the visitor asked, and give the keyboard back to the button that opened it. */
  const closePanel = (): void => {
    if (openPanel === null) return;
    const opener = panels[openPanel].button;
    setPanel(null);
    opener.focus();
  };
  const toggle = (name: PanelName): void => {
    // With no world open the panel of worlds is all there is, and stays.
    if (openPanel === name && !(name === 'lobby' && current === null)) closePanel();
    else {
      if (name === 'lobby') listWorlds(worldsOffered());
      setPanel(name);
      // The keyboard goes into the panel: its first control, or the panel itself when it has none.
      const { panel } = panels[name];
      const first = panel.querySelector<HTMLElement>('button:not([disabled]):not([hidden]), a[href]');
      if (first !== null) first.focus();
      else {
        panel.tabIndex = -1;
        panel.focus();
      }
    }
  };
  const onListClick = (event: Event): void => {
    const chosen = (event.target as Element | null)?.closest<HTMLElement>('button[data-world-url]');
    // One of the visitor's own restricted places: its link, which opens it here with a pass for it.
    if (chosen?.dataset.worldLink) win.location.assign(chosen.dataset.worldLink);
    else if (chosen?.dataset.worldUrl) open(chosen.dataset.worldUrl, 'push');
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    dropLayer.hidden = true;
    showBar(true);
    if (current !== null) closePanel();
  };
  /** In the field the whole address is there, scheme and all, selected to copy or to type over. A file's words are not. */
  const onAddressFocus = (): void => {
    address.value = shownAddress;
    address.select();
  };
  /** Leaving the field without sending puts where the visitor is back: something typed and not sent is not where they are. */
  const onAddressBlur = (): void => {
    address.value = atRest();
  };
  const onAddressKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') address.blur();
  };
  /** Pressing Go leaves the keyboard in the field, so what was typed is still there to send. */
  const keepTyping = (event: Event): void => event.preventDefault();
  /**
   * The client's own settings, shown in the frame: the one thing this page ever asks a world's frame, as a fixed
   * request with nothing in it. A world's frame has no origin to name, so it is sent to that frame's window
   * whatever its origin; it carries nothing, and a document the page did not start there is let go on its load.
   * A file's frame is sent it at its own origin. The keyboard goes into the frame, where they are.
   */
  const onSettings = (): void => {
    if (current === null) return;
    setPanel(null);
    current.frame.contentWindow?.postMessage({ type: 'webverse-show-menu' }, '*');
    current.frame.focus();
  };
  /**
   * Copy a link to where the visitor is: this page with the place in its
   * address, which opens the place for whoever follows it. A browser that
   * will not copy is not passed over in silence: the link is shown.
   */
  const onCopyPlace = (): void => {
    if (current?.kind !== 'world') return;
    const link = placeLink(win.location.href, isLobby(current.place.url) ? null : current.place.url);
    const label = copyPlace.lastElementChild ?? copyPlace;
    const failed = (): void => {
      setPanel(null);
      say(STRINGS.copyFailed(link));
    };
    const copying = win.navigator.clipboard?.writeText(link);
    if (copying === undefined) return failed();
    void copying.then(() => {
      label.textContent = STRINGS.copied;
      if (copiedTimer !== undefined) win.clearTimeout(copiedTimer);
      copiedTimer = win.setTimeout(() => {
        label.textContent = STRINGS.copyPlace;
      }, 2000);
    }, failed);
  };
  const onFileChosen = (): void => {
    const chosen = [...(fileInput.files ?? [])];
    fileInput.value = '';
    openFiles(chosen);
  };
  // A file dropped on the page: the browser would otherwise leave the page to show it.
  const onDragOver = (event: DragEvent): void => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  };
  const onDrop = (event: DragEvent): void => {
    const layered = !dropLayer.hidden;
    dropLayer.hidden = true;
    // Only files are taken; a dropped link or text is never read. Over the layer nothing is left to the browser.
    const dropped = [...(event.dataTransfer?.files ?? [])];
    if (dropped.length === 0) {
      if (layered) event.preventDefault();
      return;
    }
    event.preventDefault();
    openFiles(dropped);
  };
  /** Whether a drag carries files, by its types alone: nothing in it is read before the drop. */
  const carriesFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  /** A file dragged over the page: the layer over the world to drop it on, since the world's frame would take it. */
  const onDragEnter = (event: DragEvent): void => {
    if (carriesFiles(event)) dropLayer.hidden = false;
  };
  /** The drag left the window: the layer goes. */
  const onDragLeave = (event: DragEvent): void => {
    if (event.relatedTarget === null) dropLayer.hidden = true;
  };
  const setTheme = (theme: Look): void => {
    if (theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    for (const [key, node] of Object.entries(themes)) node.setAttribute('aria-pressed', String(key === theme));
  };
  const chooseTheme = (theme: Look): void => {
    setTheme(theme);
    store.setLook(theme);
  };
  /**
   * Getting a link for a world the visitor made: the one place this page
   * reaches for a way to post it. Everything the Get a link button does
   * goes through here, so how a world is posted can change without the card
   * changing.
   *
   * No file reaches a service before the visitor has signed in there
   * (handoff.ts). So this sends no form. The world is kept in this origin's
   * cache, the tab notes that it is leaving, under what name and that it is
   * asking, and the tab goes to the service by a plain navigation that
   * carries where to come back to and the tab's state. Kept and noted
   * first, because once the tab leaves this page is gone. The form is sent
   * when the tab comes back ready (`sendReady`). It resolves when the tab
   * has been sent on its way, and rejects when the world could not be
   * handed over at all.
   *
   * `agreedTo`: the address of the service the visitor has just said to
   * send this place to, or null when they were not asked. A service they
   * added is handed nothing unless it is the one they just agreed to.
   */
  /** Hears the frame's answer to the question for a picture, while one is being waited for. */
  let pictureHeard: ((data: unknown) => boolean) | null = null;
  const getLink = async (world: ImportHandoff, ask: { restricted: boolean; name: string; agreedTo: string | null }): Promise<void> => {
    if (service === null || hand.notes === null) throw new Error('no service');
    if (service.added && ask.agreedTo !== service.address) throw new Error('not agreed');
    // The page's own check of what the browser enforces, made at the moment of sending: every policy the page
    // has now lets a form go there, and a service the visitor added is one the page's narrowing names.
    const { policies, referrer } = pagePolicy();
    if (!mayHandTo(service.origin, policies, referrer) || (service.added && !offered(service.origin))) throw new Error('not allowed');
    const state = newState(hand.random);
    const name = ask.name.slice(0, SHOWN_TITLE_LENGTH);
    // The name the visitor gave is the place's own from here on: it is written into the world's document, which
    // is what any page that opens it shows. A document that cannot be read goes on under the title it had.
    const titled = worldNamed(world, name, win as unknown as XmlTools);
    // Built now only to find out whether it could be: a world that is not one is refused before the tab leaves.
    const handover = buildHandover({ target: service, pageHref: win.location.href, world: titled, name, restricted: ask.restricted, state });
    const asking = askAddress(service, win.location.href, state);
    if ('refused' in handover || asking === null) throw new Error('refused');
    // A picture of the place as the visitor sees it, from the frame showing it: what its card and its link will
    // show (publishPicture.ts). Taken now, since the form is built on a page that shows nothing; never of a place
    // only some people may see; and a frame that gives none in time does not hold the place back.
    const file = current?.kind === 'file' && !ask.restricted ? current : null;
    const picture = file && (await handoffChunk().then((m) => m.takePicture((message) => file.bound.post(message), win, hand.pictureWaitMs, (heard) => void (pictureHeard = heard))).catch(() => null));
    // The form is built from what is kept, after the tab comes back. A world that cannot be kept cannot be sent.
    if (!(await hand.keep(picture ? { ...titled, picture } : titled).catch(() => false))) throw new Error('not kept');
    notePending(hand.notes, { state, name, service: service.origin, step: 'asking', restricted: ask.restricted });
    hand.go(asking);
  };
  /**
   * Get a link was pressed. A service the page was built with is handed the
   * place at once. One the visitor added is asked about first, every time:
   * the page says which site the place will go to, and sends nothing until
   * they say so. The answer is for this one place and is kept nowhere, so
   * nothing the page keeps can answer for the visitor.
   */
  const onPublishPressed = (): void => {
    if (current?.kind !== 'file' || current.world === null || service === null) return;
    if (service.added) {
      confirmLine.textContent = STRINGS.confirmAdded(service.host);
      confirm.hidden = false;
      publish.hidden = true;
      confirmSend.focus();
      return;
    }
    onPublish(null);
  };
  const onConfirmSend = (): void => {
    // Only while the question is on show, and only for the service it named.
    if (service === null || !service.added || confirm.hidden) return;
    confirm.hidden = true;
    publish.hidden = false;
    onPublish(service.address);
  };
  const onConfirmCancel = (): void => {
    confirm.hidden = true;
    publish.hidden = false;
    publish.focus();
  };
  /** Hand the place over. `agreedTo`: the service the visitor just agreed to send it to, null when no question was asked. */
  const onPublish = (agreedTo: string | null): void => {
    if (current?.kind !== 'file' || current.world === null || service === null) return;
    cardSays(STRINGS.leavingFor(service.host));
    publish.disabled = true;
    // The name the visitor gave it, or the file's own without its ending when they gave none.
    const name = nameField.value.replace(/\s+/g, ' ').trim() || current.name.replace(/\.[^.]+$/, '');
    // The tick counts only for a service that offers it: one left on from another service is not sent on.
    getLink(current.world, { restricted: service.tick !== undefined && only.checked, name, agreedTo }).catch(() => {
      cardSays(STRINGS.handoffFailed);
      publish.disabled = false;
    });
  };
  /**
   * The tab is back from the service ready: the visitor is signed in there,
   * and the service gave a ticket for this one hand-over. The form goes
   * now, with no press: the visitor pressed Get a link before the tab left,
   * and was asked then if the service is one they added. The place is taken
   * from where it was kept and kept again, since the tab leaves again.
   *
   * `ticket` is held here, in this call, until the form is submitted. It is
   * never noted, kept, shown or logged.
   */
  const sendReady = (pending: PendingHandoff, target: Choice, ticket: string): void => {
    const notes = hand.notes;
    goHome(false);
    say(STRINGS.sending(pending.name, target.host));
    void (async () => {
      const world = await hand.take().catch(() => null);
      if (world === null || notes === null) {
        say(STRINGS.handoffLost);
        return;
      }
      // The tick counts only for a service that offers it, whatever the note says.
      const restricted = pending.restricted === true && target.tick !== undefined;
      // The picture taken as the visitor left becomes a file of the place here, and only for a place anyone may open.
      const shot = restricted ? null : await handoffChunk().then((m) => m.pictured(world, world.picture, win as unknown as XmlTools)).catch(() => null);
      const handover = buildHandover({ target, pageHref: win.location.href, world: shot ?? world, name: pending.name, restricted, state: pending.state, ticket, picture: shot !== null });
      const { policies, referrer } = pagePolicy();
      const kept = !('refused' in handover) && mayHandTo(target.origin, policies, referrer) && (await hand.keep(world).catch(() => false));
      if ('refused' in handover || !kept) {
        // Nothing was sent. The place is shown again as it was; the next press starts from the first step.
        showFile(pending.name, importHandoff(world.title, world.files), { title: world.title, files: world.files.map((f) => ({ path: f.path, bytes: f.bytes })) });
        say(STRINGS.handoffFailed);
        return;
      }
      notePending(notes, { state: pending.state, name: pending.name, service: target.origin, step: 'sent' });
      hand.submit(handover);
    })();
  };
  /**
   * The tab is back from a service, or never left. `pending` is its own
   * note of having left; without one, nothing in the page's address is
   * believed. Returns true when it has opened something, so the ordinary
   * start does not.
   */
  const comeBackFromService = (): boolean => {
    // A return is taken out of the page's address before anything else, believed or not: it may hold a ticket,
    // and any site can send a visitor here with one. It is read once from what was there: a reload, or a link
    // copied from the bar, does not carry it.
    const arrived = win.location.hash;
    const rest = withoutReturn(arrived);
    if (rest !== arrived) win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search + rest);
    if (hand.notes === null || frames === null) return false;
    const pending = readPending(hand.notes);
    if (pending === null) return false;
    // A return is believed only of the service this tab left for: a posted world, and its page, have to be on
    // that site. A note that does not say where the tab was going vouches for nothing.
    const left = pending.service;
    const back = left === undefined ? null : readReturn(arrived, pending.state, (address) => !('refused' in placeWorld(address, page(), frames, true)), left);
    clearPending(hand.notes);
    if (back?.kind === 'ready' && pending.step === 'asking') {
      // Signed in at the service, which is ready for the place. It goes to the service the tab left for, if
      // the page still has it, and only while the tab was asking: once the form has gone, a second return like
      // this one sends nothing.
      const target = services().find((each) => each.origin === left);
      if (target !== undefined) {
        sendReady(pending, target, back.ticket);
        return true;
      }
    }
    if (back?.kind === 'posted') {
      // The world has an address now: what was kept is dropped.
      void hand.take().catch(() => null);
      const restricted = back.visibility === 'restricted';
      // A world only some people may see does not open in a frame; the visitor is offered its own page.
      if (restricted) goHome(false);
      else open(back.world, 'replace');
      showPosted(pending.name, back.world, back.page, restricted, new URL(back.world).host);
      return true;
    }
    // Not posted, refused, or the visitor pressed Back on the service's page: the world is as they left it.
    goHome(false);
    void hand.take().then(
      (world) => {
        if (world === null) say(STRINGS.handoffLost);
        else {
          showFile(pending.name, importHandoff(world.title, world.files), { title: world.title, files: world.files.map((f) => ({ path: f.path, bytes: f.bytes })) });
          // The site named is the one the tab left for, which may not be the one chosen now.
          if (back?.kind === 'refused') say(STRINGS.handoffRefused(left === undefined ? '' : new URL(left).host));
          // The page loaded again because a service was added, with this place kept across it.
          else if (justAdded !== null) say(STRINGS.addedService(justAdded));
        }
      },
      () => say(STRINGS.handoffLost),
    );
    return true;
  };
  /**
   * The browser brought this page back whole, world and all, without
   * loading it (the visitor pressed Back on the service's page). Nothing
   * needs restoring: the page only forgets that it left.
   */
  const onPageShow = (event: Event): void => {
    if (!(event as PageTransitionEvent).persisted || hand.notes === null || readPending(hand.notes) === null) return;
    clearPending(hand.notes);
    void hand.take().catch(() => null);
    cardSays('');
    publish.disabled = false;
  };
  /** The address of a folder the visitor put on a host of their own: its world document is the one inside it. */
  const onOwnOpen = (event: Event): void => {
    event.preventDefault();
    const typed = readBarInput(ownAddress.value);
    if (typed.kind !== 'address') return;
    const named = /\.(veml|html?)([?#].*)?$/i.test(typed.address);
    open(named ? typed.address : `${typed.address.replace(/\/+$/, '')}/index.veml`, 'push');
  };
  const onSave = (): void => {
    const world = current?.kind === 'file' ? current.world : null;
    if (world === null) return;
    void import('../import/saveWorld')
      .then((mod) => mod.saveFolder(doc, world))
      .then(
        (how) => cardSays(how === 'folder' ? STRINGS.savedFolder : STRINGS.savedZip),
        (problem: unknown) => {
          // Closing the folder picker is the visitor changing their mind, not a failure.
          if (!(problem instanceof Error && problem.name === 'AbortError')) cardSays(STRINGS.saveFailed);
        },
      );
  };
  /** Copy link: the button itself says it worked. When the browser will not copy, the link is selected and the card says so. */
  const onCopy = (): void => {
    link.select();
    const label = copy.lastElementChild ?? copy;
    const failed = (): void => {
      if (copiedTimer !== undefined) win.clearTimeout(copiedTimer);
      label.textContent = STRINGS.copyLink;
      cardSays(STRINGS.copyFailedCard);
    };
    const copying = win.navigator.clipboard?.writeText(link.value);
    if (copying === undefined) return failed();
    void copying.then(() => {
      cardSays('');
      label.textContent = STRINGS.copied;
      if (copiedTimer !== undefined) win.clearTimeout(copiedTimer);
      copiedTimer = win.setTimeout(() => {
        label.textContent = STRINGS.copyLink;
      }, 2000);
    }, failed);
  };
  /** Asked from the visitor's own click, as the browser requires. A refused request changes nothing to see. */
  const onFullScreen = (): void => {
    if (doc.fullscreenElement) void doc.exitFullscreen?.()?.catch(() => undefined);
    else void doc.documentElement.requestFullscreen?.()?.catch(() => undefined);
  };
  /** Focus that came by the keyboard keeps the bar in full screen; focus a click left behind does not. */
  const onTabbing = (event: KeyboardEvent): void => {
    if (event.key === 'Tab') keyboardFocus = true;
  };
  const onPressing = (): void => {
    keyboardFocus = false;
  };
  /** In step with the browser, however full screen was left (Esc, or the browser's own way): the button says which way it goes. */
  const onFullScreenChange = (): void => {
    const on = Boolean(doc.fullscreenElement);
    // In full screen the bar goes out of the way; leaving it, however that was done, brings the bar back.
    full = on;
    revealed = false;
    if (revealTimer !== undefined) win.clearTimeout(revealTimer);
    revealTimer = undefined;
    // The press that asked for full screen left the pointer on the bar and, often, its button focused: neither
    // is the visitor asking for the bar. The pointer counts again once it comes back to the bar or its edge.
    pointerOnBar = false;
    if (on && !keyboardFocus && bar.contains(doc.activeElement)) (doc.activeElement as HTMLElement).blur();
    tuck.hidden = full || !bar.hidden;
    refreshAway();
    const name = on ? STRINGS.leaveFullScreen : STRINGS.fullScreen;
    fullScreen.setAttribute('aria-label', name);
    fullScreen.title = name;
    fullScreen.querySelector('path')?.setAttribute('d', on ? ICONS.leaveFullScreen : ICONS.fullScreen);
    (menuFullScreen.lastElementChild ?? menuFullScreen).textContent = name;
  };
  /**
   * Start walking: the card goes and the keys go to the world. The visitor
   * is not walking yet: the world takes the pointer only on a click inside
   * it, so the page says to click, and its bar stays until they have.
   */
  const onStart = (): void => {
    putCardsAway();
    if (current === null) return;
    setPanel(null);
    current.frame.focus();
  };
  /** The visitor is back on this page (a click on something of its own, or the keyboard): its bar is there for them. */
  const onFocusBack = (): void => showBar(true);

  win.addEventListener('message', onMessage);
  win.addEventListener('hashchange', onHashChange);
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('focus', onFocusBack);
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('dragover', onDragOver);
  doc.addEventListener('drop', onDrop);
  doc.addEventListener('dragenter', onDragEnter);
  dropLayer.addEventListener('dragleave', onDragLeave);
  form.addEventListener('submit', onSubmit);
  askGo.addEventListener('click', onAskGo);
  askStay.addEventListener('click', stopAsking);
  home.addEventListener('click', () => goHome(true));
  back.addEventListener('click', () => {
    if (steps() > 0) win.history.back();
  });
  // Forward rides the browser's own history, which the page's steps are entries of: its buttons and these agree.
  const onForward = (): void => {
    if (steps() < furthest) win.history.forward();
  };
  forward.addEventListener('click', onForward);
  menuForward.addEventListener('click', onForward);
  menuReload.addEventListener('click', onReload);
  menuFullScreen.addEventListener('click', onFullScreen);
  doc.addEventListener('fullscreenchange', onFullScreenChange);
  // In full screen: the strip along the bar's edge asks it back; the pointer or the keyboard on it keeps it.
  edge.addEventListener('pointerenter', reveal);
  edge.addEventListener('pointerdown', reveal);
  bar.addEventListener('pointerenter', () => {
    pointerOnBar = true;
    refreshAway();
  });
  bar.addEventListener('pointerleave', () => {
    // A bar going away is not the pointer leaving it: that brings nothing back.
    if (!pointerOnBar) return;
    pointerOnBar = false;
    reveal();
  });
  bar.addEventListener('focusin', () => refreshAway());
  bar.addEventListener('focusout', () => (keyboardFocus ? reveal() : refreshAway()));
  doc.addEventListener('keydown', onTabbing);
  doc.addEventListener('pointerdown', onPressing, true);
  win.addEventListener('popstate', refreshBack);
  address.addEventListener('focus', onAddressFocus);
  address.addEventListener('blur', onAddressBlur);
  address.addEventListener('keydown', onAddressKey);
  // A browser moves the keyboard on the mouse's press, and not every one lets the pointer's press stop that.
  go.addEventListener('pointerdown', keepTyping);
  go.addEventListener('mousedown', keepTyping);
  copyPlace.addEventListener('click', onCopyPlace);
  menuSettings.addEventListener('click', onSettings);
  reload.addEventListener('click', onReload);
  fullScreen.addEventListener('click', onFullScreen);
  worldsButton.addEventListener('click', () => toggle('lobby'));
  fileButton.addEventListener('click', () => toggle('open'));
  menuWorlds.addEventListener('click', () => toggle('lobby'));
  menuFile.addEventListener('click', () => toggle('open'));
  menuButton.addEventListener('click', () => toggle('menu'));
  tuck.addEventListener('click', () => {
    if (restTimer !== undefined) win.clearTimeout(restTimer);
    restTimer = undefined;
    showBar(true);
  });
  list.addEventListener('click', onListClick);
  recentList.addEventListener('click', onListClick);
  select.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', onFileChosen);
  start.addEventListener('click', onStart);
  shade.addEventListener('click', closePanel);
  how.addEventListener('click', showHowToMove);
  aboutOpen.addEventListener('click', showAbout);
  forget.addEventListener('click', forgetAll);
  aboutClose.addEventListener('click', putCardsAway);
  themes.light.addEventListener('click', () => chooseTheme('light'));
  themes.dark.addEventListener('click', () => chooseTheme('dark'));
  themes.auto.addEventListener('click', () => chooseTheme('auto'));
  comeBackGo.addEventListener('click', () => {
    const place = returnTo;
    if (place !== null) open(place.url, 'push');
  });
  comeBackStay.addEventListener('click', () => {
    // They chose the lobby: the place they were is not offered again.
    store.forgetLast();
    putCardsAway();
  });
  publish.addEventListener('click', onPublishPressed);
  save.addEventListener('click', onSave);
  ownToggle.addEventListener('click', () => showOwn(true));
  ownBack.addEventListener('click', () => showOwn(false));
  cardChip.addEventListener('click', () => {
    setPanel(null);
    putCardsAway();
    openCard();
  });
  ownForm.addEventListener('submit', onOwnOpen);
  copy.addEventListener('click', onCopy);
  cardClose.addEventListener('click', hideCard);
  noticeAct.addEventListener('click', () => noticeRuns[0]?.());
  noticeAct2.addEventListener('click', () => noticeRuns[1]?.());
  noticeClose.addEventListener('click', () => say(''));
  win.addEventListener('pageshow', onPageShow);

  serviceForm.addEventListener('submit', onAddService);
  confirmSend.addEventListener('click', onConfirmSend);
  confirmCancel.addEventListener('click', onConfirmCancel);
  sayService();
  setTheme(store.look());
  setState('empty');
  refreshBack();
  nameTab();
  // Back from asking a world's host to edit a world, and told no.
  if (options.editRefused) say(STRINGS.notYourWorld);
  if (frames === null) {
    sayNoFrames();
    // The visitor is told the page is not set up. What is missing is for whoever set it up, and is said to them.
    console.warn(
      notHere
        ? `[webverse] this page's frames domain cannot serve it here: set one of the site's own (WEBVERSE_STRAIGHTFOUR_DOMAIN), not this machine's or the page's own host`
        : `[webverse] this page names no frames domain: add <meta name="${FRAMES_DOMAIN_META}" content="..."> to it`,
    );
  }
  else if (!comeBackFromService()) {
    const first = linkedWorld(win.location.search, win.location.hash);
    // The one word the page takes from its query is a world to open. Every other is dropped unread: no link can
    // turn anything on in this page by what it puts there.
    if (win.location.search !== '') win.history.replaceState(win.history.state, '', win.location.pathname + win.location.hash);
    // No hand-over of this tab's is noted, so whatever was kept for one is nobody's to come back to.
    void hand.forget().catch(() => undefined);
    // A world named in the query is written into the fragment, where the page keeps the visitor's place.
    if (first !== null) open(first, parseWorldUrlHash(win.location.hash) === null ? 'replace' : false);
    if (first === null) {
      goHome(false);
      // Someone who arrived with no link to follow and was somewhere last time is offered the way back. Anyone
      // else is told, until they have once started walking, that this is a place to walk in.
      let last = lobby === null ? null : store.last(page(), frames);
      // A place kept from a visit made before it became this page's lobby is the lobby: the visitor is in it now.
      if (last !== null && isLobby(last.place.url)) {
        store.forgetLast();
        last = null;
      }
      if (last !== null) {
        returnTo = last.place;
        // The name is the world's and the site is the page's: the button says both, so the name cannot stand alone.
        comeBackLine.textContent = STRINGS.lastTime(last.title, last.host);
        (comeBackGo.lastElementChild ?? comeBackGo).textContent = STRINGS.backTo(last.title, last.host);
        comeBack.hidden = false;
      } else if (lobby !== null && !store.welcomed()) welcome.hidden = false;
    } else if (doc.getElementById('outer-frame') === null) {
      listWorlds(worldsOffered());
      setPanel('lobby');
    }
  }
  if (justAdded !== null && frames !== null) say(STRINGS.addedService(justAdded));

  // What visitors saved at StraightFour's address before it ran with no rights, moved here at each start
  // (oldValuesHost.ts, fetched as the page starts, off its first paint). This page runs only outside any frame
  // (outerMain.ts checks first).
  if (options.migrate !== false && frames !== null && lastingForHost !== null) {
    const kept = lastingForHost;
    void import('./oldValuesHost').then((m) => m.migrateOldValues({
      win,
      doc,
      frameBase: `${frameOriginOf(page(), frames)}${frames.path}`,
      areas: hostAreas,
      read: (area, key) => kept.getItem(`${HOST_KEY_PREFIX}${area}:${key}`),
      nonce: () => makeSecret((n) => win.crypto.getRandomValues(new Uint8Array(n))),
    }));
  }

  return {
    open: (input) => open(input, 'push'),
    dispose() {
      dropSpare();
      win.removeEventListener('message', onMessage);
      win.removeEventListener('hashchange', onHashChange);
      doc.removeEventListener('visibilitychange', onVisibility);
      win.removeEventListener('focus', onFocusBack);
      win.removeEventListener('pageshow', onPageShow);
      win.removeEventListener('popstate', refreshBack);
      if (copiedTimer !== undefined) win.clearTimeout(copiedTimer);
      if (restTimer !== undefined) win.clearTimeout(restTimer);
      if (revealTimer !== undefined) win.clearTimeout(revealTimer);
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('fullscreenchange', onFullScreenChange);
      doc.removeEventListener('keydown', onTabbing);
      doc.removeEventListener('pointerdown', onPressing, true);
      doc.removeEventListener('dragover', onDragOver);
      doc.removeEventListener('drop', onDrop);
      doc.removeEventListener('dragenter', onDragEnter);
      blending = null;
      closeFrame();
      root.remove();
    },
  };
}
