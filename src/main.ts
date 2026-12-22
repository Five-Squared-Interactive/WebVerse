// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Page entry — a THIN consumer of the engine/scene/input/controller modules,
 * so the runtime stays embeddable without this page.
 *
 * World URLs are carried in the app hash (`#world-url=<encoded>`, see
 * src/navigation/worldUrlHash.ts) — never a path route: the build must keep
 * working on any plain static file server with no SPA fallback.
 */
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Ray } from '@babylonjs/core/Culling/ray.core';
import { createEngine } from './engine/bootstrap';
import { watchGraphics } from './engine/graphicsWatch';
import { installTextureBudget, memoryProfile } from './engine/textureBudget';
import { knownOwnCard } from './settings/quality';
import { createTestScene } from './scene/testScene';
import { createDesktopInput, type LocomotionInputSource } from './input/desktopInput';
import { detectTouchPrimary } from './input/deviceDetection';
import { createGamepadReader } from './input/gamepad';
import { createSettingsController, TOUCH_DEVICE_DEFAULTS, type PartialShellSettings } from './settings/shellSettings';
import { mountSettingsMenu } from './settings/settingsMenu';
import { followChatHints } from './messages/peopleMessages';
import { createFirstPersonController } from './controller/firstPersonController';
import { lastParseResult } from './veml/loadWorld';
import { createWorldSession, type WorldSession } from './scene/worldSession';
import { isAnotherOrigin, pageWorldRules } from './net/worldRequests';
import { armDomGestureListeners } from './scene/audioGesture';
import { initLogLevel, log } from './logging/runtimeLog';
import { drawingGate, renderTimed, watchDrawingSize } from './scene/drawingSize';
import { browserHost, hostStore, memoryHost, useHost, type HostArea } from './host/straightFourHost';
import { buildModeOf, startModeOf, storageRefusedIn } from './host/straightFourStart';
import { onPassRenewed, secretOf, startHosted } from './host/portHost';
import { picturesWithPass } from './scene/placements/passPictures';
import { focusWhenActive } from './input/focusWhenActive';
import { createLoadAgain, type LoadAgain } from './host/loadAgain';
import { runTeardown } from './boot/teardown';
import { guardGamepads } from './engine/gamepadGuard';
import { folderOf, type HandedDocument } from './host/startDocument';
import { roomTicketWithPass, withWorldPass } from './net/worldPass';
import { withVouchingPass } from './net/editPass';
import { hostPassFlowFor, type EditStart } from './scene/placements/hostPassFlow';
import { createMemoryStage } from './import/memoryStage';
import { coverBlendWindow, startsWithoutEngine } from './import/blendHandback';
import type { ImportHostPort } from './import/importFrame';
import type { HostSavePort } from './files/hostSave';
import { createFeedbackSurface, type FeedbackSurface } from './feedback/feedbackSurface';
import { createControlsHint } from './feedback/controlsHint';
import { capabilityMessages, createMessageStream, shellMessageForLifecycle } from './messages/messageStream';
import { createMessagesPanel, type MessagesPanel } from './messages/messagesPanel';
import type { WorldLoadProgressEvent } from './scene/loadProgress';
import type { StyleOffer } from './scene/placements/placementsView';
import {
  createHashNavigationController,
  type NavigationController,
} from './navigation/navigationController';
import { parseWorldUrlHash, withWorldFragment } from './navigation/worldUrlHash';
import { readHomeWorld } from './navigation/homeWorld';
import { isWebPageFailure } from './veml/webPage';
import { qualityProfile, readDeviceFacts, smallDevice, standaloneHeadset, temporalOf, tierFromAddress } from './settings/quality';
import { isImmersiveVrSupported } from './xr/xrSupport';
import { createAdaptiveQuality, logJudgements, type AutoReport } from './settings/adaptiveQuality';
import { readReservedParam } from './navigation/reservedParams';
import { parseGpuProfileFlag } from './debug/gpuProfileFlag';
import { parseSpawnVector } from './scene/spawnResolve';
import {
  createPortalInteraction,
  type PortalInteraction,
} from './interaction/portalInteraction';
import {
  createScriptInputDispatcher,
  type ScriptInputDispatcher,
} from './input/scriptInputDispatcher';
import { mountVrEntry } from './xr/vrEntry';
import { createVrMessagesHud } from './messages/vrMessagesHud';
// The IN-WORLD VR pointer affordance. Imported here in the MAIN bundle
// (reusing the existing shaderImports StandardMaterial/DynamicTexture) so it
// folds in WITHOUT reshaping first-paint shader chunking — a dynamic-chunk
// StandardMaterial consumer perturbs the Rolldown split by ~7 KB. It is
// created lazily via the seam below only when Enter VR is pressed. The
// pointer LOGIC stays code-split.
import { createVrPointerAffordance } from './xr/vrPointerAffordance';
import type { Scene } from '@babylonjs/core/scene';

/**
 * What the render loop needs from EITHER input source (desktop or touch —
 * one per session, chosen by detectTouchPrimary). Typed to the
 * minimal shared shape rather than importing the code-split touch module's
 * types into the static graph.
 */
type BootInput = LocomotionInputSource & {
  isPointerLocked(): boolean;
  /** Raw held-key state for `Input.GetKeyValue` (touch → always false). */
  isKeyDown(key: string): boolean;
  /** Forgets the keys a world's script asked about, as the world closes (desktop only). */
  forgetKeys?(): void;
  /** Let go of a pointer lock the input took (desktop only). */
  releasePointer?(): void;
  dispose(): void;
};

declare global {
  interface Window {
    __webverse?: {
      engineKind: string;
      ready: boolean;
      // Monotonic rendered-frame counter: proves a runaway script does not
      // stall the render loop (the loop keeps advancing).
      frame: number;
      meshCount: number;
      /** Name labels drawn over other visitors: the browser test's proof that a label can draw at all. */
      labelCount: number;
      pointerLocked: boolean;
      // Which input source this session chose (detection rule in
      // src/input/deviceDetection.ts) — the e2e's detection assert.
      inputMode: 'touch' | 'desktop';
      cameraPosition: { x: number; y: number; z: number };
      yaw: number;
      pitch: number;
      // Grounding observability + the teleport seam (e2e drives the ±8192
      // wrap through this instead of a minutes-long terminal fall).
      feetPosition: { x: number; y: number; z: number };
      everGrounded: boolean;
      /** Whether the feet stood on something this frame (the controller's own grace included). */
      grounded?: boolean;
      /** The names of the meshes the visitor can stand on now, read when asked. */
      walkableNames?: () => string[];
      holding: boolean;
      /** The name the others see for this visitor: the page's, else the browser's. Self-boot only. */
      visitorName?: string;
      teleportFeet: (x: number, y: number, z: number) => void;
      /** Fidelity-harness pose surface (tooling/fidelity) — pitched poses
       * cannot be expressed by a VEML entry-point. */
      setLook: (yawRad: number, pitchRad: number) => void;
      /** What Auto has judged on this page: the tier in force, whether it is held, and each step taken or noted. */
      autoQuality?: () => AutoReport;
      // The embedder settings seam: merges into the SAME
      // session-scoped, never-persisted layer `createWorldSession({settings})`
      // seeds, applied live. Fans out to the live input bindings (rebinding a
      // key takes effect on the next keypress) and to the session's
      // locomotion settings (autoJumpOnHold / the §5.1 fly-toggle override).
      applySettings: (settings: PartialShellSettings) => void;
      // Fetch + parse + build a world. Routes through the NavigationController
      // with force (reload) semantics, so hook-driven loads update the app
      // hash — the browser address bar honestly names the loaded world even
      // for e2e/embedder-driven loads.
      loadWorld: (url: string) => Promise<unknown>;
      // Teardown, routed through the controller (the hash is the single
      // source of navigation truth — an unloaded session must not keep
      // advertising a world).
      unloadWorld: () => void;
      // Drop the worldsync transport from THIS side, without a bye —
      // what a Wi-Fi blip does — so an e2e can watch the session heal.
      // False when there is no live transport to drop.
      dropSync: () => boolean;
      // Forget what the visitor allowed or blocked for a site (§9; the
      // active world's by default), so the next load asks again.
      forgetConsent: (origin?: string) => void;
      // The currently focused portal (crosshair-raycast under lock /
      // cursor-pick unlocked) — null when none. The e2e's focus + label read.
      portalFocus: () => { tag: string; label: string; href: string } | null;
      // Activate the focused portal (navigate via the NavigationController) —
      // the e2e's deterministic activation path (real click/tap also works).
      activatePortal: () => void;
      // Dispatch a click on entity `id` (fires a script/VEML button's
      // on-click via the script input dispatcher) — the e2e's deterministic
      // button-click path for a world-space UI plane (a real crosshair click
      // also works).
      dispatchEntityClick: (id: string) => void;
      // Monotonic per-page lifecycle event log (kind + url only) — the e2e's
      // double-fire assertion surface (count 'load-started').
      lifecycleLog: Array<{ kind: string; url?: string; at?: number }>;
      // Set by a test to watch the action bus: called for every fire, as it
      // is fired, with its data. Unset in ordinary use.
      onAction?: (name: string, data: unknown, source: string) => void;
      // Active-scene mesh diagnostics (e2e asserts the PhotoDome meshes are
      // isPickable=false in a real browser — no pixel reads). The absolute
      // position lets the e2e see an animation move, no pixels.
      activeMeshInfo: () => Array<{ name: string; isPickable: boolean; position: { x: number; y: number; z: number } }>;
      // Active-scene light diagnostics (e2e asserts the default lighting
      // profile's injected lights are present for a no-lights world and
      // ABSENT for a lights-declaring world — no pixel reads).
      sceneLightInfo: () => Array<{ name: string; type: string }>;
      // The fog profile's volumes, placed and drawn last frame; a cap to hold in place of the tier's, for a
      // measurement (null gives the tier's back); and the time `frames` frames take drawn back to back with the
      // graphics card waited on, not held to the display's rate, named for the renderer that drew them.
      // The page with the bar offers these; a published world's page need not.
      fogVolumeCounts?: () => { placed: number; drawn: number };
      setFogVolumeCap?: (cap: number | null) => void;
      timeFrames?: (frames: number) => Promise<{ msPerFrame: number; renderer: string }>;
      // Active-scene material diagnostics (e2e asserts the golden world's PBR
      // materials are present + a PBRMaterial is lit by the world environment
      // in a real browser — no pixel reads).
      sceneMaterialInfo: () => Array<{ name: string; type: string }>;
      // How much the active scene holds, so a test sees content let go and come back.
      sceneResourceCounts?: () => { meshes: number; materials: number; textures: number; geometries: number };
      // Moves the clock that decides how long content has been left behind, so a test need not wait it out.
      advanceClock?: (seconds: number) => void;
      // Each of the world's sounds: playing, and the volume it is heard at.
      soundLevels?: () => Array<{ name: string; playing: boolean; volume: number }>;
      // Active-scene reflection-probe diagnostics (e2e polls this
      // to know WHEN the room probe has attached, before checking whether its
      // capture actually changed the reflected pixels — no pixel reads here).
      sceneReflectionProbeInfo: () => Array<{ name: string }>;
      worldState: {
        loaded: boolean;
        url: string | null;
        registryCount: number;
        entities: Array<{
          id: string;
          tag: string;
          type: string;
          status: 'loaded' | 'errored';
          assetUrl?: string;
          errorMessage?: string;
        }>;
        progressLog: Array<{ kind: string; url: string; [key: string]: unknown }>;
        /** The last failed load, or null; what tells "failed" from "loaded, empty". */
        lastFailure: { url: string; kind: string; message: string } | null;
        /** The declared worldsync session, or null (e2e asserts attachment + mirrors). */
        sync: {
          address: string;
          session: string;
          attached: boolean;
          member: number | null;
          roster: number[];
          mirrors: string[];
          peers: Array<{ member: number; mirror: string; position: { x: number; y: number; z: number } }>;
          lastDeny: string | null;
          /** The pending reconnect (attempt number, ms until it), or null. */
          reconnect: { attempt: number; inMs: number } | null;
          /** How many times this session has been welcomed back after a drop. */
          reconnected: number;
          /** The shared things drawn from another visitor's writes, and how far behind them each is drawn (ms). */
          shared?: Array<{ id: string; behindMs: number }>;
        } | null;
        // Autoplay gesture-gate + declared audio observability.
        audioGestured: boolean;
        audio: Array<{
          tag: string;
          autoPlay: boolean;
          playing: boolean;
          pending: boolean;
          spatial: boolean;
          position: { x: number; y: number; z: number };
        }>;
        // Capability degradation report (degraded + unknown types).
        capabilities: {
          gaps: Array<{
            feature: string;
            kind: string;
            count: number;
            tags: string[];
            reason: string;
          }>;
          degradedCount: number;
          unknownCount: number;
        };
        // Resolved entry pose (the spawn resolution chain + auto-frame) + the
        // live contentInView frustum check (off-origin worlds never open blank).
        spawn: {
          source: 'spawn' | 'tag' | 'spawn-param' | 'origin' | 'auto-frame';
          feet: { x: number; y: number; z: number };
          yawRad: number;
          contentCenter: { x: number; y: number; z: number } | null;
          contentRadius: number | null;
          contentInView: boolean;
        };
        // Applied world-owned environment (background). `kind` = which path
        // ran; `clearColor` = scene clear color RGBA (matches the parsed
        // color); `hasEnvironmentTexture` = IBL present; `panorama` = the
        // code-split PhotoDome path ran (the both-directions chunk check).
        // `sky` carries the 'lite-procedural-sky' sun-binding +
        // material-readiness observability (no pixel reads).
        background: {
          kind: 'color' | 'panorama' | 'neutral' | 'lite-procedural-sky';
          clearColor: { r: number; g: number; b: number; a: number };
          hasEnvironmentTexture: boolean;
          panorama: boolean;
          sky?: {
            sunEntityTag?: string;
            sunBound: boolean;
            sunDirection: { x: number; y: number; z: number };
            ready: boolean;
            dayNightCycleEnabled: boolean;
          };
          // Exponential fog state + whether the default lighting
          // profile was injected (color/neutral + zero declared lights).
          fog: {
            enabled: boolean;
            mode: 'none' | 'exp';
            color: { r: number; g: number; b: number };
            density: number;
          };
          defaultLightingProfileApplied: boolean;
        };
        // The QuickJS sandbox script report. `chunkLoaded` = the code-split
        // QuickJS-WASM chunk was fetched (true ONLY for a world with <script>
        // — the e2e both-directions check); `errors` = script fetch/throw/
        // deadline-interrupt captured without killing the world; `testLog` =
        // the World-API `Logging.*` output (the observation surface).
        scriptReport: {
          chunkLoaded: boolean;
          scriptCount: number;
          errors: Array<{ source: string; message: string; stack?: string; interrupted?: boolean }>;
          testLog: string[];
        };
        // `include` composition (§6.2): settled once every included document
        // has landed or been omitted; entries say which and why.
        includes: {
          settled: boolean;
          entries: Array<{
            url: string;
            entityId: string;
            depth: number;
            status: 'composed' | 'omitted' | 'deferred';
            reason?: string;
            message?: string;
          }>;
        };
        // `prototype` definitions fetched by href (§6.4): settled once every
        // instantiated one has expanded or been omitted; one entry per name.
        prototypes: {
          settled: boolean;
          entries: Array<{
            name: string;
            url: string;
            status: 'composed' | 'omitted';
            reason?: string;
            message?: string;
            instances: number;
          }>;
        };
        // Each `lod` (§4.10): the level showing for the camera's distance and
        // the levels built so far.
        lods: Array<{ entityId: string; active: number; built: number[] }>;
        // Capabilities and consent (§9): the world's origin and one entry per
        // declared name with the visitor's decision, or why none was asked.
        consent: {
          origin: string | null;
          entries: Array<{ capability: string; recognized: boolean; decision: string }>;
        };
        // What waits behind declared bounds (§4.8): a glb, an include or a lod,
        // and whether the visitor has seen it yet.
        deferred: Array<{ entityId: string; tag: string; kind: 'asset' | 'include' | 'lod'; status: 'waiting' | 'loading' | 'loaded' | 'released' }>;
        // The document's manifest (§6.3): where it came from, whether it was
        // needed and read, and the names that stayed unresolved.
        manifest: { url: string | null; status: 'unused' | 'resolved' | 'failed' | 'undeclared'; unresolved: string[] };
        // Shadows: the map size in use, one entry per light that got a
        // generator (its kind and how many meshes cast into it), and the
        // lights that asked and were declined, with why.
        shadows: {
          mapSize: number;
          generators: Array<{ tag: string; kind: 'cascaded' | 'directional' | 'spot'; casters: number }>;
          declined: Array<{ tag: string; reason: string }>;
        };
        // Water: bodies and blockers, surfaces drawn and with which material,
        // whether the eye is under a surface, whether the visitor swims now.
        water: {
          bodies: number;
          blockers: number;
          surfaces: number;
          material: 'pending' | 'shader' | 'flat';
          underwater: boolean;
          swimming: boolean;
        };
        // Physics: whether the engine was asked for, loaded or failed, and the body counts.
        physics: { engine: 'none' | 'loading' | 'ready' | 'failed'; dynamic: number; static: number; animated: number };
      };
      lastParse?: {
        url: string;
        ok: boolean;
        declaredVersion: '3.0' | '3.1' | '4.0' | 'none' | null;
        title: string | null;
        entityCount: number;
        errorCount: number;
        warningCount: number;
        errors: string[];
        warnings: { kind: string; name: string; path: string }[];
      };
    };
  }
}

/**
 * The parse-outcome snapshot the e2e polls. Plain JSON derived
 * from the last loadWorld result; undefined until a world has been loaded.
 * entityCount counts TOP-LEVEL environment entities (children are nested
 * inside them in the document model).
 */
function parseSnapshot(): NonNullable<Window['__webverse']>['lastParse'] {
  const result = lastParseResult();
  if (!result) return undefined;
  return {
    url: result.report.url,
    ok: result.ok,
    declaredVersion: result.report.declaredVersion,
    title: result.ok ? (result.document.metadata.title ?? null) : null,
    entityCount: result.ok ? result.document.environment.entities.length : 0,
    errorCount: result.report.errors.length,
    warningCount: result.report.warnings.length,
    errors: result.report.errors.map((e) => e.message),
    warnings: result.report.warnings.map((w) => ({
      kind: w.kind,
      name: w.name,
      path: w.path,
    })),
  };
}

/**
 * How StraightFour starts on this page, decided before it is given a host or
 * keeps anything (straightFourStart.ts): hosted when a host put its secret in
 * the address, and then only with no rights; on its own where the build
 * allows it; otherwise not at all.
 */
/** Every fresh start the app asks for: its own to make on its own, its host's under one (host/loadAgain.ts). */
let loadAgain: LoadAgain = () => false;
const startMode = startModeOf({
  build: buildModeOf(import.meta.env.VITE_STRAIGHTFOUR_BUILD),
  secret: secretOf(window.location.hash),
  // The document's origin as the browser holds it: "null" in a frame with no rights, whose address keeps its host.
  origin: self.origin,
  storageRefused: () => storageRefusedIn(window),
});
loadAgain = createLoadAgain(window, startMode.mode === 'hosted');

/**
 * Hosted: wait for the host's start message on the one port, take the host it
 * gives, and open the world it names, with the secret gone from the address.
 * On its own: the browser's own storage is the host, as before.
 */
/** The world's start document, as the host handed it over with the start; the session reads it instead of fetching. */
let handedDocument: HandedDocument | undefined;
/** How far a test has moved the session's clock ahead (`advanceClock`). */
let clockAheadMs = 0;
/** Under a host, the folder this StraightFour's world is bound to; undefined on its own. */
let boundFolder: string | undefined;
/** Under a host, the world's pass when its host gave one: sent with that folder's files and its room ticket alone. */
let worldPass: string | undefined;
/** Under a host, an edit pass for the world's store when its host gave one: placement writes go with it alone. */
let editPass: string | undefined;
/** Under a host, what it said at start about editing: its edit pass, and whether it can ask this world's host for one. */
let editStart: EditStart = {};

/** The network fetch for a hosted world in `folder`, carrying the passes its host gave, each only where it belongs. */
function hostedFetch(folder: string): typeof fetch {
  let f: typeof fetch = (u, i) => fetch(u, i);
  if (worldPass) f = withWorldPass(f, folder, () => worldPass!);
  if (editPass) f = withVouchingPass(f, new URL(folder).origin, editPass);
  return f;
}
/** Under a host, the one port it handed over at start: a file's frame takes the visitor's files on it. */
let hostedPort: ImportHostPort | undefined;
/**
 * Under a host, a file's frame keeps the world it makes in memory (memoryStage.ts): with no origin it has no
 * service worker. The session fetches through it.
 */
const memory = startMode.mode === 'hosted' && document.querySelector('meta[name="webverse-import-frame"]') ? createMemoryStage(window.location.href) : undefined;

/**
 * A frame page or file page: StraightFour at its own address. With no host there, what it saves is kept in memory
 * for the page's life only, so no world writes the old store that WebVerse's migration empties
 * (outer/oldValuesHost.ts). The client's single page, which also runs elsewhere, keeps the browser's storage.
 */
const atStraightFour = document.querySelector('meta[name="webverse-frame"], meta[name="webverse-import-frame"]') !== null;

async function takeHost(): Promise<void> {
  if (startMode.mode === 'standalone') {
    useHost(atStraightFour ? memoryHost() : browserHost(window));
    return;
  }
  if (startMode.mode === 'refused') throw new Error(startMode.why);
  const { host, start, port } = await startHosted({
    secret: secretOf(window.location.hash)!,
    parent: window.parent,
    listen: (handler) => {
      const on = (e: MessageEvent) => handler({ source: e.source, data: e.data, ports: e.ports });
      window.addEventListener('message', on);
      return () => window.removeEventListener('message', on);
    },
  });
  useHost(host);
  hostedPort = port as ImportHostPort;
  handedDocument = start.document;
  // A file's frame is started with no world: the visitor's files come on the port. Its address loses the secret.
  if (start.world === '') {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
    return;
  }
  // The folder the world is bound to: its document's, after any redirect, as the host fetched it.
  boundFolder = folderOf(start.document && !('failed' in start.document) ? start.document.finalUrl : start.world);
  worldPass = start.pass;
  // The host renews the world's pass while the world is open: whichever it gave last is the one sent.
  if (worldPass) onPassRenewed(port, (p) => {
    worldPass = p;
  });
  editPass = start.editPass;
  editStart = start;
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#world-url=${encodeURIComponent(start.world)}`);
}

/** An area of what StraightFour keeps, from its host, read when asked. */
const kept = (area: HostArea) => hostStore(area);

// HMR lifecycle state for THIS module instance (each HMR cycle gets fresh ones).
let disposed = false;
let cleanup: (() => void) | undefined;
// The feedback surface outlives a failed boot (the boot .catch converts it to
// the fatal error card), so it rides module state, not a local.
let surfaceRef: FeedbackSurface | undefined;

/** The debug-level per-asset load trace. */
function logProgressDebug(event: WorldLoadProgressEvent): void {
  switch (event.kind) {
    case 'asset-started':
      log.debug(`[webverse] load: asset started ${event.url}`);
      break;
    case 'asset-progress':
      log.debug(
        `[webverse] load: asset progress ${event.url} ${event.loadedBytes}/${event.totalBytes ?? '?'}`,
      );
      break;
    case 'asset-completed':
      log.debug(`[webverse] load: asset completed ${event.url}`);
      break;
    case 'asset-failed':
      log.debug(`[webverse] load: asset failed ${event.url} — ${event.message}`);
      break;
  }
}

/**
 * `performance.memory.usedJSHeapSize` is Chromium-only and non-standard —
 * read it through a structural guard and report null ("n/a" in the HUD)
 * everywhere else. Never throws: the HUD sample must not take boot down.
 */
function readHeapUsedBytes(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize?: number } })
    .memory;
  const used = memory?.usedJSHeapSize;
  return typeof used === 'number' && Number.isFinite(used) ? used : null;
}

/** A cap on fog volumes held in place of the tier's, by a measurement (window.__webverse.setFogVolumeCap). */
let fogVolumeCapHeld: number | null = null;

async function boot(): Promise<void> {
  // The reserved app/loader-URL params (unbranded; see
  // src/navigation/reservedParams.ts) — read from the app url's SEARCH
  // and/or HASH (the shareable nav unit, `#world-url=...&spawn=...`). The
  // world's OWN query rides INSIDE the encoded `world-url` value and never
  // collides with these (the placement boundary, conformance F.11).
  const { search, hash } = window.location;
  // The `log` reserved param flips the runtime logger verbose.
  // FIRST so every later boot line respects it.
  initLogLevel(readReservedParam('log', search, hash));
  // The `spawn` reserved param, read from the app/loader URL — pre-parsed
  // here and passed to the session as a constant (step 3 of the spawn
  // resolution chain). A `spawn` inside a `world-url` value is the WORLD's
  // own param and is NOT read here.
  const spawnOverride = parseSpawnVector(readReservedParam('spawn', search, hash)) ?? undefined;

  // The feedback surface adopts the inline splash BEFORE anything that can
  // throw (even the canvas lookup — a boot fatal must convert the splash to
  // the error card, never leave an eternal spinner) and before engine init
  // (a slow WebGPU probe still shows the splash, not a blank page). A reload
  // on a failed WORLD load retries the same URL through the
  // NavigationController with force semantics (the hash already names the
  // failed URL, so the retry is consistent with the address bar); a
  // boot-fatal reloads the page itself.
  let sessionRef: WorldSession | undefined;
  let controllerRef: NavigationController | undefined;
  // The shell settings controller: bindings-default < persisted
  // user settings (browser localStorage, re-read fresh on EVERY boot — a
  // fresh instance per boot is what makes "survives a session teardown/
  // recreate" true) < embedder overrides (__webverse.applySettings). Created
  // before the desktop input so its `getBindings` getter is live from the
  // FIRST keystroke.
  const settingsController = createSettingsController({
    localStorage: kept('settings'),
    // On a phone, chat starts at the top, clear of the sticks.
    ...(detectTouchPrimary(window) ? { deviceDefaults: TOUCH_DEVICE_DEFAULTS } : {}),
  });
  const surface = createFeedbackSurface(document, {
    onReload: (failedUrl) => {
      if (failedUrl !== null && controllerRef) {
        void controllerRef.navigate(failedUrl, { force: true }).catch(() => {
          // A repeat failure already re-surfaced via the load-failed
          // lifecycle event (and logged at error level); a build-fatal
          // rethrow must not escape as an unhandled rejection.
        });
      } else {
        loadAgain();
      }
    },
  });
  surfaceRef = surface;
  // Monotonic per-page lifecycle log (the e2e's double-fire
  // assertion surface — counting 'load-started' entries proves one
  // navigation = one transition). Kind + url only; never reset.
  const lifecycleLog: Array<{ kind: string; url?: string; at?: number }> = [];

  const canvas = document.getElementById('renderCanvas') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('[webverse] #renderCanvas not found');
  }
  // Keyboard focus belongs to the canvas from the start (window listeners
  // lose to DevTools focus; load-bearing for pointer-lock/WASD); in a frame, from the visitor's first press.
  focusWhenActive(canvas, window);

  // `limits=low` is the simulated constrained device — bootstrap substitutes
  // sub-floor limits so the clamp path runs on both engine paths. (Contrast
  // `test-grounding`, a plain test param: fixtures are test scaffolding; the
  // HUD and this override are permanent reserved features.) The GPU profile
  // (`?gpu-profile`, a developer diagnostic) has the WebGPU device ask for
  // timestamps, and a tier it names holds for this visit without being saved.
  const gpuProfileFlag = parseGpuProfileFlag(window.location.search);
  if (gpuProfileFlag?.tier) settingsController.applySettings({ graphics: { quality: gpuProfileFlag.tier } });
  // A tier named in the address (`?quality=low`) holds for this visit and is never saved: for measuring a tier
  // without the profiler, which costs memory of its own.
  // The bar as a headset shows it, laid flat on the page to be looked at (xr/vrPanelPreview.ts): loaded only for this.
  if (new URLSearchParams(search).get('vr-panel') === 'preview') void import('./xr/vrPanelPreview').then((m) => m.showVrPanelPreview(document));
  const askedTier = tierFromAddress(search);
  if (askedTier) settingsController.applySettings({ graphics: { quality: askedTier } });
  // A page that says in its markup that it is a world frame opens only the
  // source its host is named for and asks the page around it for any other
  // (src/frame/frameChunk.ts). A frame page whose frame code does not load
  // does not start at all.
  const frame = document.querySelector('meta[name="webverse-frame"]') ? (await import('./frame/frameChunk')).startWorldFrame(window, undefined, boundFolder, () => sessionRef?.hints().worldHasPointer() === true) : undefined;
  // A page loaded again to enter VR (src/xr/vrReload.ts) starts in WebGL2, where VR presents. The word only
  // chooses that engine, and is taken off the address so a load by hand is WebGPU again.
  const vrAgain = new URLSearchParams(search).get('vr') === 'again';
  // A page loaded again because its start failed on WebGPU (host/loadAgain.ts): WebGL2, by a word that only chooses it.
  const olderEngine = new URLSearchParams(search).get('engine') === 'webgl2';
  // A browser that refuses a framed page its gamepads would stop every scene being made (engine/gamepadGuard.ts).
  if (guardGamepads(navigator)) log.warn('[webverse] this browser refuses the page its gamepads: none are read');
  // The first press of Enter VR on WebGPU. On its own the page loads itself again, in WebGL2. Under a host it asks
  // the host to make it again so: a page that loaded itself would be let go as a document the host did not start.
  const vrPress: () => void =
    startMode.mode === 'hosted'
      ? () => void import('./xr/vrReload').then((m) => m.askHostForVr(document, () => loadAgain({ vr: true })))
      : () => void import('./xr/vrReload').then((m) => m.reloadForVr(window));
  const { engine, kind, caps, extraDisplayLimits } = await createEngine(canvas, {
    forceLowLimits: readReservedParam('limits', search, hash) === 'low',
    gpuTiming: gpuProfileFlag !== null,
    webgl2: vrAgain || olderEngine,
  });
  // When the graphics card stops drawing, the visitor is told and offered a reload; never a black, frozen tab.
  const graphicsWatch = watchGraphics({
    engine,
    doc: document,
    now: () => performance.now(),
    visible: () => document.visibilityState !== 'hidden',
    reload: (low) => {
      if (low) settingsController.saveUserSettings({ graphics: { quality: 'low' } });
      loadAgain();
    },
  });
  // Grounding fixtures are OPT-IN via a plain test query param
  // (NOT a reserved param — the reserved set is world-url/spawn/log/debug/
  // limits) and CODE-SPLIT: real users never fetch the fixture
  // chunk, so it costs the main bundle nothing.
  let fixtures: typeof import('./scene/groundingFixtures') | undefined;
  if (new URLSearchParams(window.location.search).get('test-grounding') === '1') {
    try {
      fixtures = await import('./scene/groundingFixtures');
    } catch (err) {
      // The engine exists but the LIFO teardown is not registered yet — a
      // rejected chunk import (404/network) must not leak the engine and
      // its WebGL context (a partial boot is always released).
      engine.dispose();
      throw err;
    }
  }
  // Touch-primary detection decides which input chunk this session uses
  // (rule documented in src/input/deviceDetection.ts). The touch module is
  // CODE-SPLIT — desktop sessions never fetch it. Same engine-leak guard as
  // the fixtures import above: teardown is not registered yet.
  const touchPrimary = detectTouchPrimary(window);
  // The controls hint, the same one the self-boot loader shows.
  const controlsHint = createControlsHint(document, {
    settings: () => settingsController.get(),
    storage: kept('settings'),
    touch: touchPrimary,
  });
  let touchModule: typeof import('./input/touchInput') | undefined;
  if (touchPrimary) {
    try {
      touchModule = await import('./input/touchInput');
    } catch (err) {
      engine.dispose();
      throw err;
    }
  }
  if (disposed) {
    // HMR disposed this module instance while createEngine (or the fixture
    // or touch-input import) was in flight — don't start a second render
    // loop on the replacing instance's canvas.
    engine.dispose();
    return;
  }
  // Teardown is REGISTERED AS RESOURCES ARE ACQUIRED (LIFO), so a throw
  // halfway through boot still releases everything already created — a
  // single end-of-boot `cleanup` assignment would leak the engine and input
  // listeners when a later constructor throws.
  const teardown: Array<() => void> = [];
  // A step that fails does not stop the rest, nor stand in for what failed first (boot/teardown.ts). The feedback
  // surface is not among them: it is what shows a failed start.
  cleanup = () => runTeardown(teardown, (what, err) => log.warn(what, err));
  teardown.push(() => graphicsWatch.dispose());
  teardown.push(() => engine.dispose());

  try {
    const testScene = fixtures
      ? fixtures.createGroundingFixtureScene(engine)
      : createTestScene(engine);
    const { scene, camera, spawnFeet, walkables } = testScene;
    teardown.push(() => testScene.dispose()); // fixture floor timer

    // The WebGPU→WebGL2 fallback may have replaced the canvas element — input
    // must bind to the canvas the engine actually renders on. (The touch
    // overlays attach to document.body for the same reason: they must survive
    // a canvas replacement.)
    const liveCanvas = (engine.getRenderingCanvas() ?? canvas) as HTMLCanvasElement;
    // The script `inputevent` dispatcher taps the desktop keydown/
    // keyup (observe-only, no second keydown). The forwarder lets `desktopInput`
    // (created first) reach the dispatcher (created after the session). Touch has
    // no keyboard, so its key intake is never fed.
    let inputDispatcherRef: ScriptInputDispatcher | undefined;
    const input: BootInput = touchModule
      ? touchModule.createTouchInput<HTMLDivElement>(document, {
          // The buttons the world asks for, and flight on touch (what F does).
          buttons: () => sessionRef?.hints().touchButtons() ?? ['jump', 'fly'],
          flyAllowed: () =>
            sessionRef?.flyAllowed({ forceFlyToggle: settingsController.get().locomotion.forceFlyToggle }) ?? false,
          flying: () => sessionRef?.isFlying() ?? false,
          onFlyToggle: () => {
            sessionRef?.attemptFlyToggle({ forceFlyToggle: settingsController.get().locomotion.forceFlyToggle });
          },
        })
      : createDesktopInput(
          liveCanvas,
          document,
          (kind, key, code) => {
            // §5.1 fly toggle (noclip inspection): the bound key flips the
            // ACTIVE view's controller — no gravity, no collision, jump up /
            // descend down. Gated by the loaded world's <navigation modes>
            // — attemptFlyToggle carries the user override.
            if (kind === 'down' && settingsController.get().bindings.flyToggle.includes(code)) {
              sessionRef?.attemptFlyToggle({
                forceFlyToggle: settingsController.get().locomotion.forceFlyToggle,
              });
            }
            inputDispatcherRef?.onKey(kind, key, code);
          },
          // Live bindings: a rebind via applySettings takes
          // effect on the very next keystroke (no input re-creation).
          () => settingsController.get().bindings,
          // The tab-close path: `pagehide` fires on the Window, and the
          // input releases the pointer lock it took. Without this a closed
          // tab can leave Chrome cursorless in every other tab.
          window,
          // Who has the pointer: the world's `controls.pointer` hint, read live.
          () => (sessionRef?.hints().worldHasPointer() ? 'world' : 'shell'),
        );
    teardown.push(() => input.dispose());
    // Gamepads for world scripts, read only when a script asks; nothing listens for pads until then.
    const gamepads = createGamepadReader(navigator, window);
    teardown.push(() => gamepads.dispose());
    // A device that switches between touch and a mouse later is offered a reload for the controls it now needs.
    // Loaded after the start, so the watch costs first paint nothing; a failed load leaves the controls as they are.
    void import('./input/touchSwitch').then((m) => m.offerReloadOnSwitch(document, window, touchPrimary, () => void loadAgain())).catch(() => undefined);
    const controller = createFirstPersonController(
      scene,
      camera,
      input,
      spawnFeet,
      walkables,
    );
    teardown.push(() => controller.dispose());

    // WebXR entry. The Enter-VR button is an app-lifetime shell control
    // (support-gated, Babylon-free); the immersive-vr session is held here and
    // (re)created per Enter press against the LIVE active scene. The
    // code-split WebXR chunk loads ONLY on the first Enter press — a
    // desktop/mobile session that never enters VR fetches nothing extra. The
    // button is a SIBLING of the feedback surface (feedbackSurface untouched).
    // The wiring lives in src/xr/vrEntry.ts, shared with the published-world
    // boot. Its callbacks read `session` and `navigation` lazily: both exist
    // by the time any button can be pressed.
    const vr = mountVrEntry({
      doc: document,
      engineKind: kind,
      session: {
        state: () => session.state(),
        active: () => session.active(),
        worldControlFlags: () => session.worldControlFlags(),
        portals: () => session.portals(),
        walkableMeshes: () => session.walkableMeshes(),
        pickEntityAlongRay: (ray) => session.pickEntityAlongRay(ray as Ray),
        dispatchEntityClick: (id) => session.dispatchEntityClick(id),
        pressDoesSomething: (id) => session.pressDoesSomething(id),
      },
      feet: () => {
        const f = session.active().controller.feetPosition();
        return { x: f.x, y: f.y, z: f.z };
      },
      teleportFeet: (x, y, z) => session.active().controller.teleportFeet(new Vector3(x, y, z)),
      stepFeet: (dx, dz, dt, stick) => {
        const c = session.active().controller;
        const f = c.moveFeetWithCollisions(dx, dz, dt, stick);
        return { x: f.x, y: f.y, z: f.z, turnRad: c.carriedTurnRad() };
      },
      navigate: (href) => void navigation.navigate(href).catch(() => {}),
      // Forward-ref: the dispatcher is created after this, before any press.
      onXrInput: (frame) => inputDispatcherRef?.onXrInput(frame),
      createPointerAffordance: (scene) => createVrPointerAffordance(scene as Scene),
      // The bar, for a visitor in a headset, who cannot see the page's own. Under a host the page around this one
      // acts on a press, as on its own buttons; on its own this page's history does, and there is no home base.
      bar: {
        home: frame !== undefined,
        title: () => placeNow.title || 'This place',
        address: () => placeNow.address.replace(/^https?:\/\//, ''),
        act: (action) => {
          if (frame) return frame.onBar(action);
          if (action === 'back') window.history.back();
          else if (action === 'forward') window.history.forward();
          else if (action === 'reload') loadAgain();
        },
      },
      // The messages in the headset: the panel's lines (read lazily; the panel comes later).
      messagesHud: { lines: () => messagesPanel?.shownLines() ?? [], create: (scene) => createVrMessagesHud(scene as Scene) },
      onPresenting: () => frame?.onVr(),
      // On WebGPU the press brings this page back in WebGL2 (src/xr/vrReload.ts), loaded only then.
      reloadForVr: vrPress,
      log,
    });
    teardown.push(() => vr.dispose());
    if (vrAgain) void import('./xr/vrReload').then((m) => m.armed(window));

    // The world session owns loadWorld/unloadWorld and the world-scene
    // lifecycle; the test scene is its no-world state (and NEVER enters any
    // EntityRegistry). Pushed AFTER the test-scene controller so LIFO
    // disposes any active world first.
    // Messages: the stream (what the shell/world/people said) and the
    // panel that draws it. Chrome on the DEFAULT page only, like the feedback
    // surface: an embedder driving createWorldSession gets onMessage and no UI.
    const messageStream = createMessageStream({ settings: () => settingsController.get().messages });
    let messagesPanel: MessagesPanel | undefined;

    // The quality tier: the visitor's, or Auto's, which starts from what the device says and follows how it copes.
    const device = readDeviceFacts(window, (engine as { getGlInfo?: () => { renderer?: string } }).getGlInfo?.()?.renderer);
    // A standalone headset, which the browser reports late: Auto is held to medium and textures to less from then.
    let headset = false;
    /** The place the visitor is in, by its name and its address. */
    let placeNow = { title: '', address: '' };
    const adaptive = createAdaptiveQuality({
      chosen: () => settingsController.get().graphics.quality,
      device,
      cap: () => (headset ? 'medium' : undefined),
      // Kept where StraightFour keeps the visitor's settings: its host's, never the browser's own directly.
      store: ((s) => s && { get: (k: string) => s.getItem(k), set: (k: string, v: string) => s.setItem(k, v), remove: (k: string) => s.removeItem(k) })(kept('settings')),
      // Under automation Auto holds its starting tier, so a test not about Auto never depends on the speed of the
      // machine running it; a test of Auto asks it to follow (window.__webverseAutoQualityFollows).
      hold: navigator.webdriver === true && (window as { __webverseAutoQualityFollows?: boolean }).__webverseAutoQualityFollows !== true,
      ...(navigator.webdriver === true ? { judged: logJudgements((line) => console.info(line)) } : {}),
    });
    const quality = () => qualityProfile(adaptive.tier());
    // What a world may hold on the graphics card: the tier's ceiling and budget, no more than medium's on a device
    // not known to have its own card, less on a small one, and less again on a standalone headset.
    const cardProfile = () => memoryProfile(adaptive.tier(), knownOwnCard(device.renderer), headset, smallDevice(device));
    // What the page draws at, where a person measuring it can read it: one line in the console whenever it changes,
    // and a mark on the page.
    let saidQuality = '';
    const sayQuality = (): void => {
      const q = quality();
      const m = cardProfile();
      const now = `${q.tier}, render scale ${q.renderScale}, textures up to ${m.ceiling || 'any'} px, ${Math.round(m.budgetBytes / 1048576)} MB on the card${headset ? ', a standalone headset' : ''}`;
      if (now === saidQuality) return;
      saidQuality = now;
      document.documentElement.setAttribute('data-webverse-quality', `${q.tier} ${q.renderScale}`);
      console.info(`[webverse] quality: ${now}`);
    };
    const applyRenderScale = () => {
      engine.setHardwareScalingLevel(1 / quality().renderScale);
      sayQuality();
    };
    applyRenderScale();
    void isImmersiveVrSupported().then(
      (yes) => {
        headset = standaloneHeadset({ ...device, vr: yes });
        if (headset) applyRenderScale();
      },
      () => undefined,
    );
    const textureBudget = installTextureBudget(engine, cardProfile);
    // The styles the current world's items come in and the visitor's choice among them, for the menu's Style row.
    let worldStyles: StyleOffer | undefined;

    const session = createWorldSession({
      textureBudget,
      engine,
      input,
      now: () => performance.now() + clockAheadMs,
      soundSettings: () => settingsController.get().sound,
      ...(handedDocument ? { handedDocument } : {}),
      // A file's frame under a host fetches its world from memory, the rest from the network.
      ...(memory ? { fetchImpl: memory.fetch((u, i) => fetch(u, i)) } : {}),
      // Which worlds this page opens: its own origin's, or the list in its markup; a frame, its one source's. Under a
      // host the page's origin is "null", so a file's frame opens its own address's origin, where its world is kept.
      ...(frame?.rules ?? pageWorldRules(startMode.mode === 'hosted' ? { origin: new URL(window.location.href).origin } : window.location, document)),
      // A world its host gave passes for: a world pass goes with that world's own files and its room ticket alone; an
      // edit pass, with the host's vouching file (placement writes carry it themselves).
      ...(!memory && boundFolder && (worldPass || editPass) ? { fetchImpl: hostedFetch(boundFolder) } : {}),
      ...(!memory && worldPass && boundFolder ? { roomTicket: () => roomTicketWithPass((u, i) => fetch(u, i), boundFolder!, worldPass!) } : {}),
      // Under the WebVerse app the frame signs nobody in: it writes with the edit pass its host gave, and "sign in to
      // edit" asks the page around it, which asks the world's host (net/editPass.ts).
      ...(!memory && frame && startMode.mode === 'hosted'
        ? {
            placementsSeams: {
              passFlow: () => hostPassFlowFor(editStart, () => frame.onEdit()),
              // A store that names a pass issuer of its own: the page is asked on the port, once the store refuses a request.
              ...(hostedPort ? { ownerPort: hostedPort } : {}),
              // An image element cannot carry the world pass: the palette's pictures in the world's folder are fetched with it.
              ...(worldPass && boundFolder ? { pictureOf: picturesWithPass(hostedFetch(boundFolder), boundFolder) } : {}),
            },
          }
        : {}),
      lookSpeed: () => settingsController.get().locomotion.lookSpeed, // set from the visitor's menu
      iceServers: () => settingsController.get().network.iceServers,
      // The visitor's shadows, no sharper than the tier allows.
      shadowMapSize: () => Math.min(settingsController.get().graphics.shadowMapSize, quality().shadowMapSize),
      shadowCasters: () => quality().shadowCasters,
      shadowDetail: () => quality().shadowDetail,
      ambientOcclusion: () => quality().effects.ambientOcclusion,
      assetQuality: () => quality().tier,
      touch: () => touchPrimary,
      planetQuality: () => ({ ...quality().planet, temporal: temporalOf(settingsController.get().graphics.temporal, quality().temporal), motionBlur: () => settingsController.get().graphics.motionBlur === 'on', focus: () => settingsController.get().graphics.focus ?? 'auto', terrainStyle: () => settingsController.get().graphics.terrainStyle ?? 'auto', relief: () => settingsController.get().graphics.relief ?? 'auto', things: () => settingsController.get().graphics.things ?? 'auto' }),
      fogVolumeCap: () => fogVolumeCapHeld ?? quality().fogVolumes,
      onPlacementStyles: (offer) => {
        worldStyles = offer;
      },
      // On a planet the address follows the visitor: a reload or a shared link arrives where they are.
      // Replacing the entry fires no hashchange, so the world is not loaded again.
      onPlanetPlace: (fragment) => {
        if (typeof window === 'undefined') return;
        const next = withWorldFragment(window.location.hash, fragment);
        if (next !== window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + next);
        // In a frame, the page around it shows the address: it is told the place as well.
        frame?.onPlace(fragment);
      },
      noWorld: { scene, camera, controller },
      engineKind: kind,
      // The app/loader-URL `spawn` override (step 3 of the spawn resolution
      // chain), a session constant read once at boot above.
      spawnOverride,
      // §9: the surface asks the visitor; answers are remembered per site.
      consent: { request: (req) => surface.requestConsent(req) },
      consentStore: kept('consent'),
      // A test's watcher, when one is set. A watcher that throws must not
      // stop the action it was told about.
      onAction: (name, data, source) => {
        try {
          window.__webverse?.onAction?.(name, data, source);
        } catch {
          /* the watcher's problem */
        }
      },
      // The people + world channels flow through here to the stream.
      onMessage: (channel, kind, fields) => {
        messageStream.post(channel, kind, fields);
        messagesPanel?.refresh();
      },
      // The surface REACTS to session events (it never wraps the load path —
      // __webverse.loadWorld-driven e2e flows are untouched); the same
      // fan-out feeds the debug-level load trace.
      onProgress: (event) => {
        surface.onProgress(event);
        logProgressDebug(event);
      },
      onLifecycle: (event) => {
        // The place's name and address, as the bar drawn in a headset shows them.
        if (event.kind === 'world-entered') placeNow = { title: event.title ?? '', address: event.url };
        lifecycleLog.push(
          'url' in event
            ? { kind: event.kind, url: event.url, at: performance.now() }
            : { kind: event.kind, at: performance.now() },
        );
        // A door to a web page, on the client's own page: the world it came from stays (a failed load never
        // left it), the loading line goes, and a card of its own offers the page in a new tab. In a frame the
        // page around it says so, told by the frame below.
        if (event.kind === 'load-failed' && !frame && isWebPageFailure(event.errors)) {
          surface.onLifecycle({ kind: 'unloaded' });
          void import('./feedback/webPageCard').then((m) =>
            m.showWebPageCard(document, event.url, () => {
              if (sessionRef?.state().loaded) history.back();
            }),
          );
        } else {
          // The card for a web page does not stay over the next world that opens.
          if (event.kind === 'world-entered') document.getElementById('webverse-web-page')?.remove();
          surface.onLifecycle(event);
        }
        frame?.onLifecycle(event, lastParseResult()?.report.url ?? null);
        // The shell channel: what the shell itself has to say.
        const shellMsg = shellMessageForLifecycle(event);
        if (shellMsg) messageStream.post('shell', shellMsg.kind, shellMsg.fields);
        messagesPanel?.refresh();
        // Auto watches how the device copes from a moment after a world is entered.
        if (event.kind === 'world-entered') adaptive.arrived(performance.now());
        if (event.kind === 'world-entered' && sessionRef) {
          // Soft degradation: non-blocking toast off the capability report.
          surface.notifyCapabilities(sessionRef.state().capabilities);
          controlsHint.onWorldEntered();
          // The same gaps, as shell-channel lines (the `capability` template).
          for (const m of capabilityMessages(sessionRef.state().capabilities)) messageStream.post('shell', m.kind, m.fields);
          messagesPanel?.refresh();
          // A real world is loaded — the button becomes an entry
          // target (still gated on `available`, unchanged across the swap).
          vr.worldLoaded(true);
        }
        // Exit VR on navigation: a new load (incl. a portal swap —
        // swapTeardown does NOT emit `unloaded`, so `load-started` is the hook)
        // or an unload tears down the current scene → exit + dispose any active
        // XR session and disable the button until the next world enters.
        if (event.kind === 'load-started' || event.kind === 'unloaded') {
          vr.worldLoaded(false);
        }
      },
      // The browser `localStorage` backend for world scripts'
      // `LocalStorage.*` (persistent, kept per world folder). The sandbox reaches it ONLY
      // through the host bridge (deny-by-default), namespaced under `webverse:ls:`.
      localStorage: kept('world-values'),
      // The World.LoadWorld/LoadWebPage seam: a SCRIPT navigation
      // routes through the SAME NavigationController the portals use (script nav
      // == portal nav == hash nav). controllerRef is set below, before any
      // world script runs; the closure defers to it.
      navigate: (url: string) => {
        // A script is not the visitor. A world frame asks the page around it
        // before a script takes the visitor to another source. A page of its
        // own has nobody to ask, so a script there opens only worlds of its
        // own document's origin.
        if (!frame && isAnotherOrigin(url, lastParseResult()?.report.url, window.location.href)) {
          log.warn(`[webverse] ${url} not opened: a script asked, not the visitor`);
          return;
        }
        void controllerRef?.navigate(url, { unasked: true }).catch(() => {});
      },
      // The Input polling source (GetMoveValue/GetLookValue/GetKeyValue/
      // IsVR). Closures read LIVE state each poll: move from the
      // (non-destructive) move axes, look from the ACTIVE controller's
      // last-applied per-tick delta (the controller owns the destructive
      // consume), key from the raw held-key set, IsVR from the WebXR
      // presenting state. sessionRef is set below (the provider is only
      // CALLED during ticks).
      scriptInput: {
        getMoveValue: () => {
          const axes = input.moveAxes();
          return { x: axes.strafe, y: axes.forward };
        },
        getLookValue: () => sessionRef?.active().controller.lastLookDelta() ?? { x: 0, y: 0 },
        isKeyDown: (key: string) => input.isKeyDown(key),
        forgetKeys: () => input.forgetKeys?.(),
        isVR: () => vr.isPresenting(),
        getGamepad: (index: number) => gamepads.read(index),
      },
      // The VR-presenting state for the camera/rig follow loop's
      // VR-vs-camera-attach precedence (a camera-attach is suspended while the
      // WebXRCamera owns the view; entity-followers still run).
      isPresenting: () => vr.isPresenting(),
      // Under WebVerse a world's frame has no rights: a file to save goes to WebVerse, which asks the visitor. A file's
      // frame runs no world's script and hands nothing up.
      ...(hostedPort && !memory ? { fileHost: hostedPort as unknown as HostSavePort } : {}),
      headPose: () => vr.headPose(), // what the others see of a VR visitor
      // The DOM that hosts an `html` entity's embedded page (§4.6).
      htmlHost: { document },
    });
    sessionRef = session;
    teardown.push(() => session.dispose());
    // A world that takes the pointer while the shell holds it gets it at once (client-hints `controls.pointer`).
    teardown.push(
      session.hints().subscribe((name) => {
        if (name === 'controls.pointer' && session.hints().worldHasPointer()) input.releasePointer?.();
      }),
    );

    // The panel is live now that the session can answer send/members.
    messagesPanel = createMessagesPanel(document, {
      stream: messageStream,
      settings: () => settingsController.get().messages,
      members: () => session.messagesMembers(),
      // Chat off in this world (hints:chat): nothing is sent.
      send: (text) => (session.hints().flag('chat.enabled') ? session.chat(text) : false),
    });
    const panel = messagesPanel;
    teardown.push(() => panel.dispose());
    // The same chat and menu a published world mounts, following the world's hints.
    teardown.push(followChatHints(document, panel, { touch: touchPrimary, hints: session.hints() }));
    const menu = mountSettingsMenu(document, {
      controller: settingsController,
      nameStore: kept('visitor'),
      // A new tier follows at once where it can (the render scale, the shadows); the rest at the next world.
      onChanged: () => {
        panel.applySettings();
        adaptive.settingsChanged();
        applyRenderScale();
        session.qualityChanged();
      },
      hints: session.hints(),
      onForgetConsent: () => session.forgetConsent(),
      autoQuality: adaptive.autoStart(),
      styles: () => worldStyles,
    });
    teardown.push(() => menu.dispose());
    // Each frame drawn: Auto steps the tier when the device cannot keep up, or can do more, and the open world follows.
    const qualityWatch = engine.onBeginFrameObservable.add(() => {
      const step = adaptive.frame(engine.getDeltaTime(), performance.now(), document.visibilityState === 'visible');
      if (!step) return;
      // Inside the frame: nothing here may throw, or no frame after it is drawn.
      try {
        applyRenderScale();
        session.qualityChanged();
        // The line that tells the visitor is fetched when Auto first steps, which on most devices is never.
        const tier = adaptive.tier();
        void import('./settings/qualityNote').then((m) => m.showQualityNote(document, tier, step)).catch(() => undefined);
      } catch (err) {
        console.warn('[webverse] quality: a step could not be applied in full', err);
      }
    });
    teardown.push(() => engine.onBeginFrameObservable.remove(qualityWatch));
    // Wrapped by the page with the bar: embedded, and that page put its word in this page's address. Its Menu has
    // the way into these settings, so the round button is not shown (framedPage.css), and its request to show
    // them is heard. Anywhere else the button shows, and nothing is listened for.
    if (window.parent !== window && new URLSearchParams(window.location.search).get('bar') === '1') {
      document.documentElement.setAttribute('data-webverse-wrapped', '');
      void import('./frame/frameMenu').then((m) => m.listenForShowMenu(window, document, menu)).catch(() => undefined);
    }

    // The NavigationController seam — hash + History API backing.
    // ALL navigation (the __webverse hook, boot-from-hash, hashchange/Back/
    // Forward, the error card's Reload, and portals) converges on
    // it; it drives the session's loadWorld/unloadWorld only, and the surface
    // reacts via the lifecycle events above with nothing extra to wire.
    // The page's home world, when its deployment's build named one (src/navigation/homeWorld.ts): an address
    // naming no world means it, opened without writing the address, and Back from a door returns to it.
    const home = readHomeWorld(document, window.location.href);
    const ownNavigation = createHashNavigationController(window, session, home === null ? {} : { home });
    const navigation = frame?.guard(ownNavigation) ?? ownNavigation;
    controllerRef = navigation;
    teardown.push(() => navigation.dispose());

    // Declarative portals — a VEML 3.1 `link` on an entity becomes an
    // interactive hyperlink. The interaction is PAGE-LEVEL (like navigation): it
    // re-targets the live active world each frame (getActive/getPortals), picks
    // the focused portal (crosshair-raycast when pointer-locked, cursor-pick when
    // unlocked, tap on touch), shows the affordance, and on activation calls the
    // SAME `navigation.navigate` seam (history + Back for free). Disposed BEFORE
    // navigation (LIFO) — it restores any active highlight on teardown.
    const portal = createPortalInteraction({
      getActive: () => session.active(),
      getPortals: () => session.portals(),
      navigation,
      input,
      doc: document,
      canvas: liveCanvas,
    });
    teardown.push(() => portal.dispose());

    // The script input dispatcher — HOST-PUMPED input → `<inputevent>`
    // handlers. Like the portal interaction, it is PAGE-LEVEL and re-targets the
    // live active world each drain (worldToken/worldInputEvents). It taps the
    // controller's keydown/keyup (via `inputDispatcherRef` above) and attaches
    // its own observe-only pointer listeners; the drain runs each frame BEFORE
    // session.tickScripts (in startRenderLoop). Entity-hit reuses the portal
    // raycast (session.pickScriptEntityAt) — the hit crosses as an id
    // (handle-as-id).
    const inputDispatcher = createScriptInputDispatcher({
      getWorldInputEvents: () => session.worldInputEvents(),
      getWorldToken: () => session.worldToken(),
      dispatch: (expr) => session.dispatchScriptEvent(expr),
      isPointerLocked: () => input.isPointerLocked(),
      pickEntityAt: (x, y, locked) => session.pickScriptEntityAt(x, y, locked),
      dispatchEntityClick: (id) => session.dispatchEntityClick(id),
      // The 4.0 core inputs → the active world's input bindings → the bus.
      onCoreInput: (input, data, meta) => session.coreInput(input, data, meta),
      onPress: (free) => session.notePress(free),
      // §8.2's zoom and drag are queued only for a world that binds them.
      isInputBound: (name) => session.isInputBound(name),
      worldHasPointer: () => session.hints().worldHasPointer(),
      canvas: liveCanvas,
    });
    inputDispatcherRef = inputDispatcher;
    teardown.push(() => inputDispatcher.dispose());

    // The WebAudio autoplay policy blocks sound until a genuine user gesture.
    // Arm the session's gate on the first pointer/key/touch anywhere in the
    // window; autoplay audio waits for it and then starts. LIFO-torn-down
    // with the rest of boot.
    const disarmGesture = armDomGestureListeners(session.audioGate(), window);
    teardown.push(() => disarmGesture());

    // The engine is told its size when the window or the canvas's own box changes.
    teardown.push(watchDrawingSize(engine, engine.getRenderingCanvas() ?? canvas, window));

    startRenderLoop(
      engine,
      session,
      navigation,
      portal,
      inputDispatcher,
      lifecycleLog,
      input,
      kind,
      touchPrimary ? 'touch' : 'desktop',
      // While an immersive-vr session is presenting, the
      // WebXRCamera owns the view (Babylon swaps scene.activeCamera) — suspend
      // the desktop first-person tick (it must not fight the headset / grab
      // pointer lock) and run the VR locomotion tick (turn + joystick + XR-input
      // routing) IN ITS PLACE. The getter defers to the live session controller.
      () => vr,
      // The settings controller __webverse.applySettings fans out to.
      settingsController,
      // The Messages panel the render loop refreshes and applySettings updates.
      messagesPanel,
      // What Auto has judged, for __webverse.autoQuality.
      () => adaptive.report(),
    );

    // Boot-from-hash — opening the app WITH #world-url= auto-loads that
    // world (a shareable link works in a fresh tab). The load's own
    // lifecycle then owns the surface (load-started → loading), so
    // bootCompleted() — which would flash splash → hidden → loading — is only
    // called on the no-target path. syncFromHash IS the hashchange reconcile,
    // so a boot load and a Back/Forward load are the same code path; a load
    // failure reports via the load-failed event (no caller to reject to).
    if (parseWorldUrlHash(window.location.hash) !== null || home !== null) {
      void navigation.syncFromHash().catch(() => {});
    } else {
      // Boot is complete and the render loop is live — dismiss
      // the inline splash.
      surface.bootCompleted();
    }

    // --- import mode (CODE-SPLIT) --------------------------------------
    // A model file dropped on the page or chosen from the menu opens as a
    // world, converted here in the tab. The doors in are small and come
    // after boot; the converter itself is fetched only when a file arrives.
    // Not in a world frame: a file's world would be the frame host's own, which a frame never opens.
    void (frame ? Promise.resolve(undefined) : import('./import/importEntry'))
      .then((mod) => {
        if (disposed || !mod) return;
        teardown.push(
          mod.mountImportEntry(
            document,
            {
              loadWorld: (url) => session.loadWorld(url),
              clearWorld: () => navigation.clear(),
              scene: () => session.active().scene,
            },
            memory && hostedPort ? { stage: memory, port: hostedPort } : undefined,
          ),
        );
      })
      .catch((err) => {
        log.warn('[webverse] import mode failed to load:', err);
      });

    // --- debug HUD (CODE-SPLIT dev tooling) ----------------------------
    // Toggled by the `debug=1` reserved param or the Backquote hotkey; a
    // session that never toggles never fetches the chunk. Touch-primary
    // sessions have no keyboard — the reserved param is their only toggle
    // (deliberate; the HUD is dev tooling).
    let hud: { dispose(): void } | undefined;
    let hudWanted = false;
    const getSample = (): import('./debug/debugHud').HudSample => ({
      fps: engine.getFps(),
      heapUsedBytes: readHeapUsedBytes(),
      engineKind: kind,
      caps,
      extraDisplayLimits,
      // Feed the live capability report from session state (dynamic
      // per world load) into the HUD's capability line. DATA is main-bundle
      // session state; the DISPLAY is the code-split HUD chunk.
      capabilities: session.state().capabilities,
    });
    const hideHud = (): void => {
      hudWanted = false;
      hud?.dispose();
      hud = undefined;
    };
    const showHud = async (): Promise<void> => {
      hudWanted = true;
      if (hud) return;
      let mod: typeof import('./debug/debugHud');
      try {
        mod = await import('./debug/debugHud');
      } catch (err) {
        // DELIBERATE asymmetry with the fixtures/touch imports above: those
        // are boot-critical (teardown not yet registered → dispose the
        // engine and rethrow). The HUD is optional dev tooling and boot is
        // already complete — a rejected chunk must not take the app down.
        hudWanted = false;
        log.warn('[webverse] debug HUD failed to load:', err);
        return;
      }
      // Re-check intent after the await: HMR dispose or a fast second
      // Backquote press while the chunk was in flight must not orphan an
      // interval-holding HUD instance.
      if (disposed || !hudWanted || hud) return;
      try {
        hud = mod.createDebugHud<HTMLDivElement>(document, getSample);
      } catch (err) {
        // Same optional-tooling posture as the import guard above: showHud
        // is fire-and-forget (`void showHud()`), so a construction throw
        // must neither become an unhandled rejection nor leave hudWanted
        // stuck true.
        hudWanted = false;
        log.warn('[webverse] debug HUD failed to load:', err);
      }
    };
    teardown.push(() => hideHud());
    const onHudKey = (ev: KeyboardEvent): void => {
      // Bare bound key only — Ctrl/Alt/Meta chords belong to the browser/OS.
      if (
        !settingsController.get().bindings.debugHud.includes(ev.code) ||
        ev.ctrlKey ||
        ev.altKey ||
        ev.metaKey
      )
        return;
      if (hud !== undefined || hudWanted) hideHud();
      else void showHud();
    };
    // Bound to the LIVE canvas (window listeners lose to DevTools focus;
    // the canvas holds focus under pointer lock).
    liveCanvas.addEventListener('keydown', onHudKey);
    teardown.push(() => liveCanvas.removeEventListener('keydown', onHudKey));
    // The Messages keys: open the line, toggle the panel. Bare bound
    // key only (chords are the browser's), and NOT while the line is already
    // open — there the input owns the keyboard and Enter/Escape are its own.
    const onMessagesKey = (ev: KeyboardEvent): void => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey || panel.inputOpen()) return;
      const bindings = settingsController.get().bindings;
      if (bindings.chat.includes(ev.code)) {
        if (!session.hints().flag('chat.enabled')) return; // chat off in this world
        ev.preventDefault();
        panel.openInput();
      } else if (bindings.messagesToggle.includes(ev.code)) {
        ev.preventDefault();
        panel.toggle();
      } else if (bindings.mute.includes(ev.code)) {
        // The visitor's own: silences every world's sounds until they press it again.
        ev.preventDefault();
        settingsController.saveUserSettings({ sound: { muted: !settingsController.get().sound.muted } });
      }
    };
    liveCanvas.addEventListener('keydown', onMessagesKey);
    teardown.push(() => liveCanvas.removeEventListener('keydown', onMessagesKey));
    if (readReservedParam('debug', search, hash) === '1') {
      void showHud();
    }

    // --- GPU profile (CODE-SPLIT developer diagnostic, `?gpu-profile`) ---
    // Optional like the HUD: a chunk that fails to load is logged, never fatal.
    if (gpuProfileFlag) {
      let profile: { dispose(): void } | undefined;
      teardown.push(() => profile?.dispose());
      void import('./debug/gpuProfile').then(
        (m) => {
          if (disposed) return;
          profile = m.startGpuProfile({
            engine,
            kind,
            hints: () => session.hints(),
            scene: () => session.active().scene,
            worldEntered: () => lifecycleLog.some((e) => e.kind === 'world-entered'),
            tier: () => quality().tier,
            renderScale: () => quality().renderScale,
          });
        },
        (err) => log.warn('[webverse] GPU profile failed to load:', err),
      );
    }
  } catch (err) {
    // Release the partial boot, then let the loud boot .catch report it.
    cleanup();
    cleanup = undefined;
    // A start that failed on WebGPU is tried once in WebGL2, where the same world may well start. What failed is
    // said here, since the page that could show it is about to go.
    if (kind === 'webgpu' && loadAgain({ webgl2: true })) {
      log.error('[webverse] boot failed on WebGPU, trying WebGL2:', err);
      return;
    }
    throw err;
  }
}

function startRenderLoop(
  engine: Awaited<ReturnType<typeof createEngine>>['engine'],
  session: WorldSession,
  navigation: NavigationController,
  portal: PortalInteraction,
  inputDispatcher: ScriptInputDispatcher,
  lifecycleLog: Array<{ kind: string; url?: string; at?: number }>,
  input: BootInput,
  kind: string,
  inputMode: 'touch' | 'desktop',
  getXrController: () => { isPresenting(): boolean; tick(dtMs: number): unknown } | undefined,
  settingsController: ReturnType<typeof createSettingsController>,
  messagesPanel: MessagesPanel | undefined,
  autoQuality: () => AutoReport,
): void {
  // Monotonic frame counter (the runaway-script "loop still ticks" proof);
  // closed over by the render loop below.
  let frameCount = 0;
  // No frame is drawn while the canvas is too small for every pass to have a pixel.
  const draw = drawingGate(engine, (line) => log.warn(line));
  engine.runRenderLoop(() => {
    // Render whichever scene is active — the world scene when a world is
    // loaded, else the no-world test scene.
    const { scene, camera, controller } = session.active();
    // While presenting in VR the WebXRCamera owns the view — run
    // the VR locomotion tick (turn + joystick translation through the SAME
    // grounding/collision as desktop + XR-input routing) and SUSPEND the desktop
    // first-person tick (it must not fight the headset or grab pointer lock). The
    // render loop keeps running (frame still advances) either way.
    const xr = getXrController();
    if (xr?.isPresenting()) {
      xr.tick(engine.getDeltaTime());
    } else {
      controller.tick(engine.getDeltaTime() / 1000);
      // Feed the DESKTOP continuous move/look into the SAME script input
      // dispatcher (move from the non-destructive axes, look from what the
      // controller JUST applied this tick). ONLY in the desktop branch: a
      // VR-presenting frame sources move/look from onXrInput instead — a
      // session is one or the other, never both (coexist-not-conflict).
      const axes = input.moveAxes();
      inputDispatcher.pumpDesktopMotion(
        { x: axes.strafe, y: axes.forward },
        controller.lastLookDelta(),
      );
    }
    // DRAIN the host-pumped input queue into the active world's
    // sandbox BEFORE tickScripts, so any deferResume/timer effects a handler
    // schedules process on the SAME tick. No-op when nothing is queued.
    inputDispatcher.drain();
    // Drive host-driven sandbox time each frame: the active world's deferred
    // callbacks + setInterval/setTimeout timers fire here. No-op for a
    // scriptless world. Deadline-guarded internally, so even a runaway timer
    // callback cannot stall this loop. Whether this frame is drawn is settled here, so a world's frame callbacks run
    // only on frames that are (a canvas too small to draw is not drawn).
    const drawsFrame = !!xr?.isPresenting() || draw();
    session.tickScripts(engine.getDeltaTime(), drawsFrame);
    // The KINEMATIC character motion integrator (Jump arc + SURFACE-
    // mode gravity): AFTER tickScripts (a script Move/Jump this tick is reflected),
    // BEFORE updateFollowers (so the camera/rig follows the post-gravity position).
    session.updateCharacters(engine.getDeltaTime());
    // Water: the waves move, the bed is re-read, the eye's tint follows.
    session.updateWater(engine.getDeltaTime());
    // Physics: the visitor's capsule follows the feet; the engine steps in the render.
    session.updatePhysics(engine.getDeltaTime());
    // The sync session's tick: our pose out at its cadence, the others'
    // mirrors walked toward their targets. AFTER tickScripts + updateCharacters,
    // so this frame's pose is what goes out. No-op for a world with no session.
    session.updateSync(engine.getDeltaTime());
    // Scripts and shared things have moved their floors: the rider follows the one stood on, so they are drawn on it.
    // Not while presenting in VR: there the headset holds the view, and the VR step carries the feet.
    if (!xr?.isPresenting()) controller.followFloor(engine.getDeltaTime() / 1000);
    // Each lod shows the level for the camera's distance (§4.10); a level is
    // built the first time it is needed. No-op for a world with no lod.
    session.updateLod();
    // A planet world's floating origin, zoom and terrain tiles; no-op otherwise.
    session.updatePlanet(engine.getDeltaTime());
    // What waits behind declared bounds (§4.8) loads once the camera sees it.
    session.updateDeferred();
    // The Messages panel reflects who is here and ages out faded lines;
    // a cheap replaceChildren, only while the panel is shown.
    messagesPanel?.refresh();
    // The CAMERA & RIG FOLLOWER loop (the third-person camera chain):
    // AFTER tickScripts + the controller/xr tick (so followers reflect this
    // frame's script-driven entity poses + the current camera/rig), BEFORE render.
    session.updateFollowers();
    // The html surfaces follow their quads with this frame's camera; while
    // the pointer is locked the canvas keeps the pointer (mouse-look over a panel).
    session.updateHtmlSurfaces(input.isPointerLocked());
    // In a headset the picture is the headset's, whatever size the canvas is.
    if (drawsFrame) renderTimed(scene);
    // A monotonic frame counter: the e2e's "the render loop keeps
    // advancing" proof for the runaway-script isolation test.
    frameCount += 1;
    // Re-pick the focused portal from the live active world AFTER the
    // render (fresh camera world matrix). No-op when no world / no portals.
    portal.update();
    // Test hook: e2e polls this instead of asserting on pixels (headless
    // WebGL screenshots flake to black). Refreshed
    // every frame so locomotion state is observable. worldState is the
    // session's STABLE snapshot object (mutated on lifecycle changes, not
    // rebuilt per frame).
    const feet = controller.feetPosition();
    window.__webverse = {
      engineKind: kind,
      ready: true,
      // Advances every rendered frame; the e2e proves a hung world
      // script does NOT freeze the loop by watching this climb.
      frame: frameCount,
      meshCount: scene.meshes.length,
      labelCount: scene.meshes.filter((m) => m.name.startsWith('label:')).length,
      pointerLocked: input.isPointerLocked(),
      inputMode,
      cameraPosition: {
        x: camera.position.x,
        y: camera.position.y,
        z: camera.position.z,
      },
      yaw: controller.yaw,
      pitch: controller.pitch,
      feetPosition: { x: feet.x, y: feet.y, z: feet.z },
      everGrounded: controller.hasEverGrounded(),
      grounded: controller.isGrounded(),
      walkableNames: () => session.walkableMeshes().map((m) => m.name),
      holding: controller.isHolding(),
      teleportFeet: (x: number, y: number, z: number) =>
        controller.teleportFeet(new Vector3(x, y, z)),
      autoQuality,
      // Fidelity-harness pose surface (tooling/fidelity/shot.cjs): the
      // committed pose specs include PITCH, which no VEML entry-point can
      // express — without this, the harness would pin poses its own tooling
      // could not reproduce. Same test-surface tier as teleportFeet; drives
      // the controller through its own seam.
      setLook: (yawRad: number, pitchRad: number) =>
        controller.setOrientation(yawRad, pitchRad),
      // Fan the ONE embedder call out to both settings owners:
      // the standalone bindings controller (desktopInput reads it live) and
      // the session (locomotion.forceFlyToggle / autoJumpOnHold).
      applySettings: (partial: PartialShellSettings): void => {
        settingsController.applySettings(partial);
        session.applySettings(partial);
        messagesPanel?.applySettings();
      },
      // Hook-driven loads route through the NavigationController with FORCE
      // (the hook always performs the load, even for the current URL) so the
      // hash reflects them; unload clears the hash the same way.
      loadWorld: (url: string) => navigation.navigate(url, { force: true }),
      unloadWorld: () => navigation.clear(),
      // The reconnect seam — a drop from our side, no bye.
      dropSync: () => session.dropSync(),
      forgetConsent: (origin?: string) => session.forgetConsent(origin ?? window.location.origin),
      // Portal focus + deterministic activation (e2e surface).
      portalFocus: () => portal.focusedPortal(),
      activatePortal: () => portal.activateFocused(),
      dispatchEntityClick: (id: string) => session.dispatchEntityClick(id),
      lifecycleLog,
      activeMeshInfo: () =>
        session.active().scene.meshes.map((m) => {
          const p = m.getAbsolutePosition();
          return { name: m.name, isPickable: m.isPickable, position: { x: p.x, y: p.y, z: p.z } };
        }),
      sceneLightInfo: () =>
        session.active().scene.lights.map((l) => ({ name: l.name, type: l.getClassName() })),
      fogVolumeCounts: () => session.fogVolumeCounts(),
      setFogVolumeCap: (cap) => {
        fogVolumeCapHeld = cap;
      },
      // Loaded on the first call: a measurement costs first paint nothing.
      timeFrames: (frames) => import('./debug/timeFrames').then((m) => m.timeFrames(engine, session.active().scene, frames)),
      sceneMaterialInfo: () =>
        session.active().scene.materials.map((m) => ({ name: m.name, type: m.getClassName() })),
      sceneResourceCounts: () => {
        const scene = session.active().scene;
        return { meshes: scene.meshes.length, materials: scene.materials.length, textures: scene.textures.length, geometries: scene.geometries.length };
      },
      soundLevels: () => (session.active() as { sounds?: { report(): Array<{ name: string; playing: boolean; volume: number }> } }).sounds?.report() ?? [],
      advanceClock: (seconds: number) => {
        clockAheadMs += seconds * 1000;
      },
      sceneReflectionProbeInfo: () =>
        (session.active().scene.reflectionProbes ?? []).map((p) => ({ name: p.name })),
      worldState: session.state(),
      lastParse: parseSnapshot(),
      // This object is rebuilt every frame. A watcher a test set on the
      // previous one is carried over, or it would last a single frame.
      onAction: window.__webverse?.onAction,
    };
  });
}

// One of Blender's windows shows how the conversion is going and nothing else: covered before anything starts.
coverBlendWindow(document, window);
if (startsWithoutEngine(document, window, buildModeOf(import.meta.env.VITE_STRAIGHTFOUR_BUILD) === 'hosted')) {
  // Blender's take window hands a converted world back and closes: no host, no engine, no scene. In a build that
  // requires a host, its converting window starts the same way: it opens no world either.
  // Nothing boots to take the inline splash down, so it goes now: a window the browser will not close shows its words.
  document.getElementById('webverse-feedback')?.remove();
  const none = (): never => {
    throw new Error("[webverse] Blender's windows open no world");
  };
  void import('./import/blendWindow')
    .then((mod) => mod.mountBlendWindow(document, { loadWorld: async () => none(), clearWorld: none }))
    .catch((err: unknown) => log.error('[webverse] the take window failed to load:', err));
} else takeHost().then(boot).catch((err: unknown) => {
  // Fail loudly: without this, a boot failure is a silent unhandled rejection
  // and a permanently blank page with no diagnostic. The splash converts to
  // the fatal error card — full detail to the console.
  log.error('[webverse] boot failed:', err);
  surfaceRef?.showFatal(err);
});

// HMR guard: HMR does not replace a running singleton —
// dispose the engine, input listeners, and controller (and the closures over
// them) and re-run this module instead of serving stale methods.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposed = true;
    cleanup?.();
    cleanup = undefined;
    surfaceRef?.dispose();
    surfaceRef = undefined;
    window.__webverse = undefined;
  });
  import.meta.hot.accept();
}
