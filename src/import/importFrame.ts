// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The frame that turns a visitor's model into a world, and shows it.
 *
 * Under frames, the page around a world runs no world and converts no
 * model: it is the page a visitor trusts to say where they are, and a model
 * is a stranger's file. Both happen here instead. This page is the client at
 * the frame address, marked in its own markup
 * (`<meta name="webverse-import-frame">`), and it differs from a world frame
 * in what it opens: worlds on its own origin only, which is the rule of any
 * client page that lists no other origin, and the only worlds there are the
 * ones made or handed over here.
 *
 * It listens for two kinds of hand-over (importHandoff.ts), from the page
 * around it and no other window:
 *
 *  - model files, as they came off the visitor's computer. It converts
 *    them with the converter any client page uses, shows the world, and
 *    posts the world's files back, so the page around it can offer to save
 *    or publish them.
 *  - a world already built (Blender's, which is converted elsewhere). It
 *    only shows it.
 *
 * And, for the choices that make a model a place (placeChoices.ts), the
 * same model files again with the converter options chosen, which it
 * converts and hands back as before while keeping the visitor where they
 * stood, and the question of where the visitor is, which it answers. And
 * the question for a picture of the view the visitor has, asked as the
 * place is given an address, which it answers with the picture or with
 * none (pictureAsk.ts).
 *
 * Either way the files go into this origin's own store, the import worker
 * answers for them, and the world is loaded by address as any world is. It
 * tells the page around it that it is ready, that the world opened or that
 * it did not, and, as a world frame does, when the visitor is walking in
 * it. What went wrong is shown here, in this frame's own card; the page
 * around it is told only that something did.
 *
 * The page around it is whoever embeds it and is not trusted with anything:
 * all a stranger's page gains by handing it files is a world shown in a
 * frame, and the files of that world back, which it supplied. Nothing is
 * kept here that a world could want: no sign-in, no publish, no save.
 */
import { frameMessage, type ImportState } from '../frame/frameMessages';
import { reportFileDrags, reportWalking, type WalkingDocument } from '../frame/frameWalking';
import { isImmersiveVrSupported } from '../xr/xrSupport';
import { classifyImport } from './importFiles';
import { importHandoff, readImportHandoff, readImportModels, type HandoffFile, type ImportHandoff, type ModelFile } from './importHandoff';
import { isPictureAsk, pictureAnswer } from './pictureAsk';
import { hasPlace, isPoseAsk, poseAnswer, readPlaceRequest, type PlaceRequest, type Pose } from './placeChoices';
import type { VemlParseResult } from '../veml/parser';

/** The `<meta name>` by which a page says it shows worlds it is handed. */
export const IMPORT_FRAME_META = 'webverse-import-frame';

/** True when the page's own markup says it is the import frame. */
export function isImportFrame(doc: { querySelector(selector: string): unknown }): boolean {
  return doc.querySelector(`meta[name="${IMPORT_FRAME_META}"]`) !== null;
}

/** The slice of `window` the import frame needs. `parent` is the window itself when no page is around it. */
export interface ImportFrameWindow {
  location: { hostname: string };
  parent: unknown;
  addEventListener(type: 'message', listener: (event: { source: unknown; data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { source: unknown; data: unknown }) => void): void;
  /** The page's document, for knowing when the visitor is walking; a test may leave it out. */
  document?: WalkingDocument;
}

export interface ImportFrameDeps {
  loadWorld(url: string): Promise<VemlParseResult>;
  clearWorld(): void;
  /** Where the visitor is in the world on show, and how to put them back there; without it, neither is known. */
  pose?: VisitorPose;
  /** The view the visitor has, as a picture's bytes; null when there is none to take. Without it, none is ever given. */
  picture?: () => Promise<Uint8Array | null>;
}

/** The visitor's place in the world this page shows. */
export interface VisitorPose {
  /** Their feet and the way they face; null when no world is open. */
  read(): Pose | null;
  /** Put them there, facing that way. */
  put(pose: Pose): void;
}

/** The slice of the client's page surface (`window.__webverse`, main.ts) a visitor's pose is read and set through. */
interface PoseSurface {
  ready?: boolean;
  feetPosition: { x: number; y: number; z: number };
  yaw: number;
  pitch: number;
  teleportFeet(x: number, y: number, z: number): void;
  setLook(yawRad: number, pitchRad: number): void;
}

/**
 * The visitor's pose through the surface the client refreshes every frame.
 * It is read rather than handed in so that StraightFour's first paint gains
 * nothing for it. A pose is put two frames after it is asked for, so the
 * surface is the newly opened world's and not the one it replaced.
 */
export function visitorPose(win: { __webverse?: unknown; requestAnimationFrame(fn: () => void): number }): VisitorPose {
  const surface = (): PoseSurface | null => {
    const s = win.__webverse as PoseSurface | undefined;
    return s && s.ready !== false && s.feetPosition && typeof s.teleportFeet === 'function' ? s : null;
  };
  return {
    read: () => {
      const s = surface();
      if (s === null) return null;
      const pose = { x: s.feetPosition.x, y: s.feetPosition.y, z: s.feetPosition.z, yawDeg: (s.yaw * 180) / Math.PI };
      return [pose.x, pose.y, pose.z, pose.yawDeg].every(Number.isFinite) ? pose : null;
    },
    put: (pose) =>
      void win.requestAnimationFrame(() =>
        win.requestAnimationFrame(() => {
          const s = surface();
          if (s === null) return;
          s.teleportFeet(pose.x, pose.y, pose.z);
          s.setLook((pose.yawDeg * Math.PI) / 180, s.pitch);
        }),
      ),
  };
}

/** Puts a world's files where this page can load them by address, and gives the address of its document. */
export type StageFiles = (files: readonly HandoffFile[]) => Promise<string>;

/** A rebuild's options, name and Blender output, as the frame read them (placeChoices.ts). */
export type ConvertRequest = PlaceRequest;

/**
 * Converts model files and shows the world. Calls `handBack` once with the
 * world and whether it opened here; a model that could not be converted
 * resolves without calling it. `request`: the visitor's choices, for a world
 * made again with them.
 */
export type ConvertModels = (models: readonly ModelFile[], handBack: (world: ImportHandoff, shown: boolean) => void, request?: ConvertRequest) => Promise<void>;

/** Staging through the import worker and this origin's cache, forgetting whatever an earlier world left. */
export function stageInBrowser(win: Window): StageFiles {
  return async (files) => {
    const [{ ensureImportServer }, { stageWorldFiles }] = await Promise.all([import('./importServer'), import('./worldInMemory')]);
    const server = await ensureImportServer(win);
    await server.store.clear?.();
    return (await stageWorldFiles(files, server.store, server.scopeUrl)).documentUrl;
  };
}

/**
 * Converting with the client's own converter, which is fetched when a model arrives and shows its own progress.
 * `deps.stage`, where given, keeps the built world (memoryStage.ts under a host); else the import server does.
 */
export function convertInBrowser(doc: Document, deps: ImportFrameDeps & { stage?: (files: ReadonlyArray<{ path: string; bytes: Uint8Array }>) => Promise<string> }): ConvertModels {
  return async (models, handBack, request) => {
    const { runImport } = await import('./importMode');
    await runImport(
      doc,
      models,
      {
        ...deps,
        handBack: (world, shown) => handBack({ title: world.title, files: world.files.map((f) => ({ path: f.path, bytes: f.bytes })) }, shown),
      },
      request,
    );
  };
}

/** The one port a host handed this StraightFour at start (host/portHost.ts). */
export interface ImportHostPort {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  start?(): void;
}

/**
 * Start listening for a model to convert or a world to show. Returns the
 * function that stops it. Under a host (`hostPort`), the visitor's files come
 * on that port and the world goes back on it, never by window message: a
 * frame with no origin has none a window message could be addressed to.
 */
export function mountImportFrame(
  win: ImportFrameWindow,
  deps: ImportFrameDeps,
  stage: StageFiles,
  convert: ConvertModels,
  vrSupported: () => Promise<boolean> = () => isImmersiveVrSupported(),
  hostPort?: ImportHostPort,
): () => void {
  // With no page around it nobody can hand it anything, and it listens to nobody.
  if (win.parent === win) return () => undefined;
  const outer = win.parent as { postMessage(message: unknown, targetOrigin: string): void };
  const post = (message: unknown): void => {
    try {
      outer.postMessage(message, '*');
    } catch {
      // The page around the frame is gone: nothing to tell.
    }
  };
  /** The world's files, back to whoever handed the model: on the host's port, or to the page around it. */
  const handBack = (message: unknown): void => {
    if (hostPort) hostPort.postMessage(message);
    else post(message);
  };
  // Whether this frame offers its own Enter VR button, told as it opens a world, so the page around it can
  // leave the button room at its bar's end.
  let vr = false;
  void vrSupported().then(
    (yes) => void (vr = yes),
    () => undefined,
  );
  const tell = (state: ImportState): void =>
    post(frameMessage(state === 'opened' && vr ? { type: 'import', state, vr: true } : { type: 'import', state }));
  // Walking in one's own file is walking: the page around it steps its bar aside here as in any world, and
  // this page's own Enter VR button by the mark it puts on itself (framedPage.css).
  if (win.document) {
    const marked = win.document as WalkingDocument & { documentElement?: { toggleAttribute(name: string, on: boolean): void } };
    reportWalking(win.document, (on) => {
      marked.documentElement?.toggleAttribute('data-webverse-walking', on);
      post(frameMessage({ type: 'walking', on }));
    });
    // A file dragged over this world: the page around it puts a place to drop it over the frame.
    reportFileDrags(win.document, () => post(frameMessage({ type: 'dragging' })));
  }
  let turn = 0;

  /** Show a world that is already built. */
  const show = async (world: ImportHandoff, mine: number): Promise<void> => {
    try {
      const documentUrl = await stage(world.files);
      if (mine !== turn) return;
      deps.clearWorld();
      const result = await deps.loadWorld(documentUrl);
      if (mine === turn) tell(result.ok ? 'opened' : 'failed');
    } catch {
      if (mine === turn) tell('failed');
    }
  };
  /**
   * Convert model files, show the world, and hand its files back. A rebuild
   * (`request`) keeps the visitor where they stood in the world it replaces.
   */
  const make = async (models: readonly ModelFile[], mine: number, request?: ConvertRequest): Promise<void> => {
    let handed = false;
    // A rebuild that keeps the view leaves the visitor where they are, untouched: nothing was reloaded under them.
    const stood = request && !request.keepView ? (deps.pose?.read() ?? null) : null;
    try {
      // Blender's converter needs a page of its own; nothing here can run it. What Blender already wrote needs no Blender.
      if (classifyImport(models).kind !== 'blend' || request?.blender) {
        await convert(
          models,
          (world, shown) => {
            if (mine !== turn || handed) return;
            handed = true;
            if (shown && stood !== null) deps.pose?.put(stood);
            handBack(importHandoff(world.title, world.files));
            tell(shown ? 'opened' : 'failed');
          },
          request,
        );
      }
    } catch {
      // Told below, like any model that did not become a world.
    }
    if (!handed && mine === turn) tell('failed');
  };

  const take = (data: unknown): void => {
    // Where the visitor is: asked by the page around this one for Start here, and answered at once.
    if (isPoseAsk(data)) {
      handBack(poseAnswer(deps.pose?.read() ?? null));
      return;
    }
    // A picture of the view, asked as the place is handed to a service: answered with one or with none, always.
    if (isPictureAsk(data)) {
      const none = (): void => handBack(pictureAnswer(null));
      if (!deps.picture) none();
      else void deps.picture().then((picture) => handBack(pictureAnswer(picture)), none);
      return;
    }
    const world = readImportHandoff(data);
    const models = world === null ? readImportModels(data) : null;
    if (world === null && models === null) return;
    // Models with the visitor's choices are a rebuild; choices that do not read as a page's are no rebuild at all.
    const request = models !== null && hasPlace(data) ? readPlaceRequest(data) : undefined;
    if (request === null) return;
    // A later file replaces an earlier one still being opened.
    const mine = (turn += 1);
    void (world !== null ? show(world, mine) : make(models!, mine, request));
  };
  let stopped = false;
  if (hostPort) {
    // Everything on the host's port is the host's, by construction (host/portHost.ts).
    hostPort.addEventListener('message', (e) => {
      if (!stopped) take(e.data);
    });
    hostPort.start?.();
    tell('ready');
    return () => void (stopped = true);
  }
  const onMessage = (event: { source: unknown; data: unknown }): void => {
    if (event.source !== outer) return;
    take(event.data);
  };
  win.addEventListener('message', onMessage);
  tell('ready');
  return () => win.removeEventListener('message', onMessage);
}
