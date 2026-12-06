// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * How many cores Blender is told this computer has. The threaded build starts a worker for every core it is
 * told of, and each worker holds its own copy of the glue; on a computer with many cores that adds up to more
 * than one window may hold, and the browser ends the window. So the run is started through a worker that says
 * no more than a few, and every worker Blender then starts says the same.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLENDER_CORES, blenderRunWorker } from '../../src/import/blendCores';
import { CAPPED_RUN_WORKER, CAPPED_THREAD, cappedWorkerFiles } from '../../tooling/blender-core-cap.mjs';

const RUNTIME = 'https://converter.example/files/blender-runtime/';

/** A worker's own scope, enough of it to run one of the two scripts in: what it imported, and what it started. */
function scope(href: string, machineCores: number) {
  const imported: string[] = [];
  const started: Array<{ url: unknown; options: unknown }> = [];
  class RealWorker {
    constructor(url: unknown, options?: unknown) {
      started.push({ url, options });
    }
  }
  const navigator = Object.create({ hardwareConcurrency: machineCores }) as { hardwareConcurrency: number };
  const self = { location: { href }, navigator, Worker: RealWorker as unknown };
  const run = (source: string): void => {
    new Function('self', 'importScripts', 'navigator', source)(self, (url: string) => imported.push(String(url)), navigator);
  };
  return { self, navigator, imported, started, run, RealWorker };
}

describe('the worker a Blender run starts in', () => {
  it('says the cap on a computer with more cores, and then loads the run worker beside it', () => {
    const at = scope(`${RUNTIME}capped-run-worker.js?cores=4`, 12);
    at.run(CAPPED_RUN_WORKER);
    expect(at.navigator.hardwareConcurrency).toBe(4);
    expect(at.imported).toEqual([`${RUNTIME}run-worker.js`]);
  });

  it('never says more than the computer has', () => {
    const at = scope(`${RUNTIME}capped-run-worker.js?cores=4`, 2);
    at.run(CAPPED_RUN_WORKER);
    expect(at.navigator.hardwareConcurrency).toBe(2);
  });

  it("starts each of Blender's thread workers from the script that says the same, with the glue's address and its name kept", () => {
    const at = scope(`${RUNTIME}capped-run-worker.js?cores=4`, 12);
    at.run(CAPPED_RUN_WORKER);
    const Started = at.self.Worker as new (url: unknown, options?: unknown) => object;
    const worker = new Started(`${RUNTIME}mt/blender.js`, { name: 'em-pthread-7' });
    expect(worker).toBeInstanceOf(at.RealWorker);
    expect(at.started).toHaveLength(1);
    const url = new URL(String(at.started[0]!.url));
    expect(url.origin + url.pathname).toBe(`${RUNTIME}capped-thread.js`);
    expect(url.searchParams.get('cores')).toBe('4');
    expect(url.searchParams.get('glue')).toBe(`${RUNTIME}mt/blender.js`);
    expect(at.started[0]!.options).toEqual({ name: 'em-pthread-7' });
  });

  it('leaves a worker started from something that is not an address as it was', () => {
    const at = scope(`${RUNTIME}capped-run-worker.js?cores=4`, 12);
    at.run(CAPPED_RUN_WORKER);
    const blob = { a: 'blob' };
    new (at.self.Worker as new (url: unknown) => object)(blob);
    expect(at.started[0]!.url).toBe(blob);
  });

  it('with no cap in its address, changes nothing and still loads the run worker', () => {
    for (const search of ['', '?cores=', '?cores=0', '?cores=-3', '?cores=many']) {
      const at = scope(`${RUNTIME}capped-run-worker.js${search}`, 12);
      at.run(CAPPED_RUN_WORKER);
      expect(at.navigator.hardwareConcurrency, search).toBe(12);
      expect(at.self.Worker, search).toBe(at.RealWorker);
      expect(at.imported, search).toEqual([`${RUNTIME}run-worker.js`]);
    }
  });
});

describe("the script each of Blender's thread workers starts from", () => {
  const glue = `${RUNTIME}mt/blender.js`;
  const thread = (cores: string, from: string, machineCores = 12) => scope(`${RUNTIME}capped-thread.js?cores=${cores}&glue=${encodeURIComponent(from)}`, machineCores);

  it('says the cap, and then becomes the glue', () => {
    const at = thread('4', glue);
    at.run(CAPPED_THREAD);
    expect(at.navigator.hardwareConcurrency).toBe(4);
    expect(at.imported).toEqual([glue]);
  });

  it('never says more than the computer has', () => {
    const at = thread('4', glue, 2);
    at.run(CAPPED_THREAD);
    expect(at.navigator.hardwareConcurrency).toBe(2);
  });

  it('loads nothing that is not in the folder it is served from', () => {
    for (const elsewhere of ['https://other.example/blender.js', 'https://converter.example/files/blender.js', `${RUNTIME}../evil.js`, 'data:text/javascript,1', 'blob:https://converter.example/1']) {
      const at = thread('4', elsewhere);
      expect(() => at.run(CAPPED_THREAD), elsewhere).toThrow();
      expect(at.imported, elsewhere).toEqual([]);
    }
  });
});

describe('the files as the build installs them', () => {
  it('are the two scripts, each under the licence of the program it loads, and named beside the runtime by the installer', () => {
    const files = cappedWorkerFiles();
    expect(Object.keys(files).sort()).toEqual(['capped-run-worker.js', 'capped-thread.js']);
    for (const text of Object.values(files)) expect(text.split('\n')[0]).toContain('SPDX-License-Identifier: GPL-3.0-or-later');
    expect(files['capped-run-worker.js']).toContain(CAPPED_RUN_WORKER);
    expect(files['capped-thread.js']).toContain(CAPPED_THREAD);
    const installer = readFileSync(new URL('../../tooling/install-blender-runtime.mjs', import.meta.url), 'utf8');
    expect(installer).toContain('cappedWorkerFiles()');
  });
});

describe('the page starting a run', () => {
  it('names the capped worker in the runtime folder, with a cap of four', () => {
    expect(BLENDER_CORES).toBe(4);
    expect(blenderRunWorker(RUNTIME)).toBe(`${RUNTIME}capped-run-worker.js?cores=4`);
  });

  it('hands that worker to the runner', () => {
    const source = readFileSync(new URL('../../src/import/blendImport.ts', import.meta.url), 'utf8');
    expect(source).toContain('workerUrl: blenderRunWorker(runtimeUrl)');
  });
});
