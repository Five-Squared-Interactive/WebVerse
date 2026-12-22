// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A `.blend` in import mode: Blender itself converts it, here, in the tab.
 *
 * A `.blend` holds a recipe only Blender evaluates, so the converter for it
 * is Blender, compiled to WebAssembly and served beside the app
 * (`blender-runtime/`, put there by a build that asked for it). Its threaded
 * build needs a cross-origin isolated page, and an isolated page cannot open
 * worlds from hosts that do not allow embedding, so the isolation lasts
 * exactly as long as the conversion: the file is stashed, the page reloads
 * itself at the address the import server isolates, Blender boots in a
 * worker (a one-time download the browser keeps), runs the same export
 * script the command line runs, the result is staged, and the page reloads
 * itself back to its ordinary self, where the world opens like any import.
 *
 * The runtime is a separate program, loaded from its own files by address
 * and spoken to by messages; nothing of it is bundled here.
 */
import { buildWorld, type BuiltWorld } from '@fivesqd/ingest/browser';
import exportScript from '@fivesqd/ingest/blend_export.py?raw';
import { blenderRunWorker } from './blendCores';
import { blenderFailure } from './blendFailure';
import { blenderNotices } from './blendNotices';
import { blenderOutputs, BLENDER_OUT_GLB, BLENDER_OUT_REPORT } from './blendOutputs';
import { progressOf, stageReporter, type BlendStage } from './blendStages';
import type { ImportFile } from './importFiles';
import { ensureImportServer } from './importServer';
import { newWorldRoom, presentStaged, showStage, stageBuilt, type ImportDeps, type StageAction } from './importMode';
import { summarizeImport } from './importSummary';
import { handBackUrl, isolatedUrl } from './isolation';
import { stashBlenderOutput, stashOpenedWorld, stashPendingImport, takeOpenedWorld, takePendingImport } from './pendingImport';

/** The runtime loader's surface, as its files export it. */
interface BootProgress {
  phase: 'download' | 'compile' | 'start' | 'ready';
  fraction: number;
  loaded: number;
  total: number;
  detail: string;
}
interface BlenderRunner {
  run(job: { code: string; blendFile?: string; files: Record<string, Uint8Array>; onLine?: (line: string) => void }): Promise<{ output: string; files: Record<string, Uint8Array> }>;
}
interface RuntimeLoader {
  createBlenderRunner(options: { runtimeUrl: string; threads?: boolean | 'auto'; workerUrl?: string; onProgress?: (p: BootProgress) => void }): BlenderRunner;
}

export const RUNTIME_DIR = 'blender-runtime/';
const LOADER = `${RUNTIME_DIR}loader/browser/index.js`;
/** Bake size and samples for an import: smaller than the command line's defaults, for time. */
const BAKE_RESOLUTION = 512;
const BAKE_SAMPLES = 2;

const NOT_ENABLED =
  'The converter for Blender files is not enabled on this WebVerse. ' +
  "Convert the .blend with Blender's add-on (Save and Publish) or with veml-ingest on a computer with Blender.";

/** The window's isolation flag, read where the DOM library does not type it. */
const isIsolated = (win: Window): boolean => Boolean((win as Window & { crossOriginIsolated?: boolean }).crossOriginIsolated);

const close = (doc: Document) => ({ label: 'Close', run: () => showStage(doc, 'closed') });

/** Said where a framed page is handed a Blender file: the page around it opens the converter, in a window of its own. */
export const UNDER_HOST = 'A Blender file is opened from the page around this one, which converts it in a window of its own.';
/** Whether `win` is a frame with no rights, which is how a host runs this page. */
export const underHost = (win: { origin?: string }): boolean => win.origin === 'null';

/** Is the runtime served beside the app? A build ships it only when asked. */
async function runtimeAvailable(doc: Document): Promise<boolean> {
  try {
    // A GET of the small manifest, not a HEAD: a plain static server may not answer HEAD cleanly.
    const res = await fetch(new URL(`${RUNTIME_DIR}manifest.json`, doc.baseURI).href, { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

/** Entry from the import stage: convert here if the page is isolated, otherwise reload isolated with the file kept. */
export async function importBlend(doc: Document, model: ImportFile, sidecars: ReadonlyMap<string, Uint8Array>, deps: ImportDeps): Promise<void> {
  const win = doc.defaultView!;
  // A page with no rights is a frame under a host. Converting here would load the page again, twice, and a frame
  // that loads itself again is let go by its host: the file is refused in words instead.
  if (underHost(win)) {
    showStage(doc, 'failed', `Cannot open ${model.name} here`, [UNDER_HOST], [close(doc)]);
    return;
  }
  if (!(await runtimeAvailable(doc))) {
    showStage(doc, 'failed', `Cannot open ${model.name} here`, [NOT_ENABLED], [close(doc)]);
    return;
  }
  if (isIsolated(win)) {
    await convertBlend(doc, model, sidecars, deps, null);
    return;
  }
  showStage(doc, 'converting', `Opening ${model.name}`, ['The converter runs here, in your browser. The page reloads once to make room for it, and once more when it is done; nothing is uploaded.']);
  try {
    const server = await ensureImportServer(win);
    await stashPendingImport(server.store, server.scopeUrl, model, sidecars);
  } catch (err) {
    showStage(doc, 'failed', `Could not open ${model.name}`, [err instanceof Error ? err.message : String(err)], [close(doc)]);
    return;
  }
  win.location.replace(isolatedUrl(win.location.href));
}

/** Entry on boot of an isolated page: the kept file, if any, is converted now. */
export async function resumePendingImport(doc: Document, deps: ImportDeps): Promise<void> {
  const win = doc.defaultView!;
  const server = await ensureImportServer(win);
  const pending = await takePendingImport(server.store, server.scopeUrl);
  if (!pending) return;
  if (!isIsolated(win)) {
    showStage(doc, 'failed', `Could not open ${pending.model.name}`, ['The page could not be isolated for the converter in this browser. ' + NOT_ENABLED], [close(doc)]);
    return;
  }
  await convertBlend(doc, pending.model, pending.sidecars, deps, null).catch(() => false);
}

/**
 * Converts in a window opened only for that (blendWindow.ts), which must
 * already be isolated, and leaves the world staged in this origin's store.
 * True once it is staged. A failure stays on the card, with `leave` as the
 * one thing to press: there is no page behind the card to go back to.
 * `watch` is told each stage; `hear` each line Blender says; `found` what
 * a visitor should know about the file that did convert (blendNotices.ts).
 */
export async function convertInWindow(
  doc: Document,
  model: ImportFile,
  sidecars: ReadonlyMap<string, Uint8Array>,
  deps: ImportDeps,
  leave: StageAction,
  watch?: BlendWatch,
  hear?: (line: string) => void,
  found?: (lines: string[]) => void,
): Promise<boolean> {
  if (!(await runtimeAvailable(doc))) {
    watch?.({ stage: 'failed', why: 'Blender is not served beside this page' });
    showStage(doc, 'failed', `Cannot open ${model.name} here`, [NOT_ENABLED], [leave]);
    return false;
  }
  if (!isIsolated(doc.defaultView!)) {
    watch?.({ stage: 'failed', why: 'the window is not isolated' });
    showStage(doc, 'failed', `Could not open ${model.name}`, ['The window could not be isolated for the converter in this browser. ' + NOT_ENABLED], [leave]);
    return false;
  }
  return convertBlend(doc, model, sidecars, deps, leave, watch, hear, found).catch((err: unknown) => {
    watch?.({ stage: 'failed', why: err instanceof Error ? err.message : String(err) });
    return false;
  });
}

/**
 * Told each stage of a conversion as it is reached, beside what the card
 * shows: loading Blender (with how much, once that is known), starting it,
 * converting, or that it failed and why in a line.
 */
export type BlendWatch = (at: { stage: 'loading' | 'starting' | 'converting' | 'converted' | 'staging'; percent?: number } | { stage: 'failed'; why: string }) => void;

/** Entry on boot of the ordinary page the isolated one handed back to: the converted world, if any, opens now. */
export async function resumeOpenedWorld(doc: Document, deps: ImportDeps): Promise<void> {
  const win = doc.defaultView!;
  const server = await ensureImportServer(win);
  const opened = await takeOpenedWorld(server.store, server.scopeUrl);
  if (!opened) return;
  await presentStaged(doc, { ...opened, bytesOf: (url) => server.store.get(url) }, deps);
}

/**
 * Converts and stages the world; true once it is staged. On a failure the
 * card says why and stays. `leave`: null on the client's own page, which
 * reloads itself plain and opens the world; in a window opened only to
 * convert, the one action its cards offer, and the world is left staged.
 */
async function convertBlend(
  doc: Document,
  model: ImportFile,
  sidecars: ReadonlyMap<string, Uint8Array>,
  deps: ImportDeps,
  leave: StageAction | null,
  watch?: BlendWatch,
  hear?: (line: string) => void,
  found?: (lines: string[]) => void,
): Promise<boolean> {
  const win = doc.defaultView!;
  const done = leave ?? close(doc);
  const title = model.name.replace(/\.blend$/i, '');
  const say = (lines: string[]): void => showStage(doc, 'converting', `Opening ${model.name}`, lines);
  // Whoever is watching always sees which of the three steps this is, and is told when nothing has moved for a
  // while (blendStages.ts). The first load of Blender is the long one, and looked stuck with no number on it.
  const shown = stageReporter(say, {
    now: () => Date.now(),
    every: (ms, run) => {
      const timer = win.setInterval(run, ms);
      return () => win.clearInterval(timer);
    },
  });
  // Each stage goes to the card and to whoever is watching the work from outside it.
  const report = {
    set(stage: BlendStage): void {
      shown.set(stage);
      if (stage.step === 'loading') watch?.({ stage: 'loading', ...(stage.loaded !== undefined && stage.total ? { percent: Math.round((100 * stage.loaded) / stage.total) } : {}) });
      else watch?.({ stage: stage.step === 'converting' ? 'converting' : 'starting' });
    },
    stop: (): void => shown.stop(),
  };
  // How long each part of the work took, said once each in the console: on a slow machine, which part is slow.
  const startedAt = Date.now();
  const marked = new Set<string>();
  const mark = (what: string): void => {
    if (marked.has(what) || marked.size >= 40) return;
    marked.add(what);
    console.info(`[webverse] blend: ${what} at ${Date.now() - startedAt} ms`);
  };
  /**
   * The work is over without a world: say why, and stop counting. `why`: the detail for the account, where the
   * card says less; `details`: what Blender said, folded away on the card.
   */
  const failed = (heading: string, lines: string[], why = lines.join(' '), details: readonly string[] = []): false => {
    report.stop();
    watch?.({ stage: 'failed', why: `${heading}: ${why}` });
    showStage(doc, 'failed', heading, lines, [done], undefined, details);
    return false;
  };
  report.set({ step: 'loading' });
  let runner: BlenderRunner;
  try {
    const loader = (await import(/* @vite-ignore */ new URL(LOADER, doc.baseURI).href)) as RuntimeLoader;
    mark(`loader loaded (isolated: ${isIsolated(win)}, ${win.navigator.hardwareConcurrency} cores)`);
    const runtimeUrl = new URL(RUNTIME_DIR, doc.baseURI).href;
    runner = loader.createBlenderRunner({
      runtimeUrl,
      threads: true,
      // Started in the worker that tells Blender of a few cores at most: one worker per core is more than a window holds.
      workerUrl: blenderRunWorker(runtimeUrl),
      onProgress: (p) => {
        mark(p.phase === 'download' ? (p.loaded >= p.total && p.total > 0 ? 'download done' : 'download started') : `${p.phase}: ${p.detail}`);
        if (p.phase === 'download') report.set({ step: 'loading', loaded: p.loaded, total: p.total });
        else if (p.phase === 'compile') report.set({ step: 'preparing' });
        else report.set({ step: 'starting' });
      },
    });
  } catch (err) {
    return failed(`Could not open ${model.name}`, [`The converter could not be loaded: ${err instanceof Error ? err.message : String(err)}`]);
  }

  const files: Record<string, Uint8Array> = { '/in/scene.blend': model.bytes, '/in/blend_export.py': new TextEncoder().encode(exportScript) };
  for (const [name, bytes] of sidecars) files[`/in/${name}`] = bytes;
  const code = [
    'import sys',
    `sys.argv = ['blender', '--', '/in/scene.blend', '${BLENDER_OUT_GLB}', '${BLENDER_OUT_REPORT}', '${BAKE_RESOLUTION}', '${BAKE_SAMPLES}', '', 'JPEG']`,
    'exec(compile(open("/in/blend_export.py").read(), "/in/blend_export.py", "exec"))',
  ].join('\n');
  const tail: string[] = [];
  let doing: string | undefined;
  let heard = 0;
  let result: { output: string; files: Record<string, Uint8Array> };
  try {
    // The file is not named to the runner, which would have Blender open it on its own terms before the script
    // runs: the script opens it, once, with the file's own Python switched off.
    result = await runner.run({
      code,
      files,
      onLine: (line) => {
        mark('first line from Blender');
        // The script's own milestones, the first time each kind is seen.
        const kind = /bak/i.test(line) ? 'bake' : /export/i.test(line) ? 'export' : /realiz/i.test(line) ? 'realize' : null;
        if (kind) mark(`first ${kind} line: ${line.trim().slice(0, 80)}`);
        // Every line, as it came, to whoever keeps an account of the work; the card shows fewer.
        hear?.(line);
        // Blender's own progress lines, not Python's warnings about the script.
        if (!/\S/.test(line) || /Warning|warning:|^\s|Traceback/.test(line)) return;
        // Where the export script says it is, once it has said so, in place of Blender's own lines.
        const at = progressOf(line);
        if (at !== null) doing = at;
        else {
          tail.push(line.replace(/^\d\d:\d\d:\d\d \| /, '').trim());
          if (tail.length > 6) tail.shift();
        }
        heard += 1;
        report.set({ step: 'converting', file: model.name, tail: [...tail], ...(doing !== undefined ? { doing } : {}), heard });
      },
    });
  } catch (err) {
    const e = err as Error & { output?: string };
    const { lines, why, details } = blenderFailure(e.message, e.output);
    return failed(`The converter could not convert ${model.name}`, lines, why, details);
  }
  report.stop();
  mark('Blender done');
  // Blender is done; what follows is this page's own work, and a window that stops now says so by this stage.
  watch?.({ stage: 'converted' });

  let built: BuiltWorld;
  let notices: string[];
  try {
    const converted = blenderOutputs(result.files);
    notices = blenderNotices(converted.report);
    built = await buildWorld({ name: model.name, bytes: model.bytes, files: sidecars, converted }, { toolVersion: 'webverse', title, forceMaterialDefaults: true, ...(await newWorldRoom()) });
  } catch (err) {
    return failed(`Could not open ${model.name}`, [err instanceof Error ? err.message : String(err), ...result.output.split('\n').slice(-4)]);
  }

  // Staged here, opened there: the ordinary page takes over with the world,
  // and the isolation ends with the conversion.
  try {
    mark('world built');
    watch?.({ stage: 'staging' });
    const { staged, files: stagedFiles } = await stageBuilt(doc, built);
    const server = await ensureImportServer(win);
    // What Blender wrote goes with the world, so the page it goes to can build it again with other choices and no Blender.
    const blender = await stashBlenderOutput(server.store, server.scopeUrl, result.files);
    await stashOpenedWorld(server.store, server.scopeUrl, { documentUrl: staged.documentUrl, title: built.title, modelName: model.name, lines: [...summarizeImport(built), ...notices], files: stagedFiles, blender });
  } catch (err) {
    return failed(`Could not open ${model.name}`, [err instanceof Error ? err.message : String(err)]);
  }
  found?.(notices);
  // The window that opened this one shows the world; this one says it is ready (blendWindow.ts).
  if (leave !== null) return true;
  say(['Converted. Opening the world.']);
  win.location.replace(handBackUrl(win.location.href));
  return true;
}
