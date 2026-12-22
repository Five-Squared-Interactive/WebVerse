// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * 4.0 worlds execute scripts (the §8.3 sandboxed tier).
 *
 * Covered here:
 *  1  parse40 maps `<script src>` refs into metadata.scripts (resolved,
 *     declaration order) with NO scripts-deferred diagnostic
 *  2  `input-binding` yields the new action-bus-deferred diagnostic
 *  3  a 4.0-loaded world executes its scripts through the sandbox
 *  4  parity: the same scripts via a 3.1 and a 4.0 document run identically
 *  5  §4.4/§8.3 integrity: valid sha256 loads; mismatch/empty = that
 *     script's load failure (recorded; world stays alive; never executed)
 *  6  a cross-origin src WITHOUT integrity is never fetched (warned+skipped)
 *
 * Two clients on a 4.0 world are covered by the e2e networking spec's 4.0
 * variant.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import {
  createFirstPersonController,
  EYE_HEIGHT_M,
} from '../../src/controller/firstPersonController';
import { createWorldSession, type ActiveView } from '../../src/scene/worldSession';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import type { Sandbox, SandboxModule, SandboxOptions } from '../../src/sandbox/sandboxTypes';
import { parseWorld40Xml } from '../../src/veml/parse40';

const sha256 = (text: string): string =>
  `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`;

// ---------------------------------------------------------------- fixtures --

const world40 = (metadataExtra: string): string => `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata>
    <title>Scripted 4.0</title>
    ${metadataExtra}
  </metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="floor" shape="plane">
      <transform><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="20" y="1" z="20"/></transform>
    </primitive>
  </environment>
</veml>`;

const WORLD_40_TWO_SCRIPTS = world40(
  `<script src="scripts/one.js"/>\n    <script src="scripts/two.js"/>`,
);

const WORLD_31_TWO_SCRIPTS = `<veml xmlns="http://www.fivesqd.com/schemas/veml/3.1">
  <metadata>
    <title>Scripted 3.1</title>
    <script>scripts/one.js</script>
    <script>scripts/two.js</script>
  </metadata>
  <environment>
    <entity xsi:type="planemesh" tag="floor">
      <transform xsi:type="scaletransform"><scale x="20" y="1" z="20"></scale></transform>
    </entity>
  </environment>
</veml>`;

// ------------------------------------------------------------- scaffolding --

function makeInput(): LocomotionInputSource {
  return {
    moveAxes: () => ({ forward: 0, strafe: 0 }),
    consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }),
  };
}

function makeNoWorld(scene: Scene): ActiveView {
  const camera = new FreeCamera('noWorldCam', new Vector3(0, EYE_HEIGHT_M, 0), scene);
  const controller = createFirstPersonController(scene, camera, makeInput(), Vector3.Zero(), () => []);
  return { scene, camera, controller };
}

function makeFakeSandboxModule() {
  const state = { ranLabels: [] as string[], ranSources: [] as string[] };
  const module: SandboxModule = {
    createSandbox: async (_options?: SandboxOptions): Promise<Sandbox> => ({
      runScript: (source, label) => {
        state.ranLabels.push(label);
        state.ranSources.push(source);
        return null;
      },
      evaluate: () => ({ ok: true, value: null }),
      dispatch: () => null,
      expose: () => {},
      deferResume: () => {},
      tick: () => {},
      dispose: () => {},
    }),
  };
  return { state, loader: async () => module };
}

/** Global-fetch stub serving a routes map; records every fetched URL. */
function routedFetch(routes: Record<string, string>) {
  const fetched: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    fetched.push(url);
    for (const [suffix, body] of Object.entries(routes)) {
      if (url.endsWith(suffix)) return new Response(body, { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { impl, fetched };
}

function makeSession(
  sandboxLoader: () => Promise<SandboxModule>,
  extra: { scriptLoadTimeoutMs?: number; scriptEngineStartMs?: number } = {},
) {
  const engine = new NullEngine();
  const noScene = new Scene(engine);
  const session = createWorldSession({
    engine,
    input: makeInput(),
    noWorld: makeNoWorld(noScene),
    sandboxLoader,
    ...extra,
  });
  return session;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ------------------------------------------------------------------- tests --

describe('parse40 maps scripts (#120 tests 1–2)', () => {
  it('two script srcs land in metadata.scripts, resolved, in order, with no deferred diagnostic', () => {
    const result = parseWorld40Xml(WORLD_40_TWO_SCRIPTS, 'http://worlds.example/w/index.veml');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const scripts = result.document.metadata.scripts;
    expect(scripts.map((s) => s.raw)).toEqual(['scripts/one.js', 'scripts/two.js']);
    expect(scripts.map((s) => s.resolved)).toEqual([
      'http://worlds.example/w/scripts/one.js',
      'http://worlds.example/w/scripts/two.js',
    ]);
    expect(result.report.warnings.map((w) => w.name)).not.toContain('veml:4.0-port:scripts-deferred');
  });

  it('integrity attribute rides the mapped ref', () => {
    const doc = world40(`<script src="s.js" integrity="${sha256('x')}"/>`);
    const result = parseWorld40Xml(doc, 'http://worlds.example/w/index.veml');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.metadata.scripts[0]?.integrity).toBe(sha256('x'));
  });

  it('input-binding lands in metadata.inputBindings, verbatim, with no deferred diagnostic', () => {
    const doc = world40(
      `<script src="s.js"/>\n    <input-binding input="use" action="game.use"/>\n    <input-binding input="interact" action="game.poke"/>`,
    );
    const result = parseWorld40Xml(doc, 'http://worlds.example/w/index.veml');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const names = result.report.warnings.map((w) => w.name);
    expect(names).not.toContain('veml:4.0-port:action-bus-deferred');
    expect(names).not.toContain('veml:4.0-port:scripts-deferred');
    expect(result.document.metadata.inputBindings).toEqual([
      { input: 'use', action: 'game.use' },
      { input: 'interact', action: 'game.poke' },
    ]);
    expect(result.document.metadata.scripts).toHaveLength(1);
  });

  it('a 4.0 on-load is an ACTION name (onLoadAction), never a 3.x handler (onLoadEvent)', () => {
    const doc = `<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0" version="4.0">
  <metadata><title>t</title></metadata>
  <environment>
    <entry-point id="default"><position x="0" y="0" z="4"/><rotation x="0" y="0" z="0" w="1"/></entry-point>
    <primitive tag="crate" id="c1" shape="cube" on-load="game.ready">
      <transform><position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/><scale x="1" y="1" z="1"/></transform>
    </primitive>
  </environment>
</veml>`;
    const result = parseWorld40Xml(doc, 'http://worlds.example/w/index.veml');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const crate = result.document.environment.entities[0]!;
    expect(crate.onLoadAction).toBe('game.ready');
    expect(crate.onLoadEvent).toBeUndefined();
  });
});

describe('a 4.0 world executes scripts (#120 tests 3–4)', () => {
  it('scripts run through the sandbox in declaration order with the resolved labels', async () => {
    const { impl } = routedFetch({
      'index.veml': WORLD_40_TWO_SCRIPTS,
      'one.js': 'Logging.Log("one");',
      'two.js': 'Logging.Log("two");',
    });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranLabels).toEqual([
      'http://worlds.example/w/scripts/one.js',
      'http://worlds.example/w/scripts/two.js',
    ]);
    const report = session.state().scriptReport;
    expect(report.scriptCount).toBe(2);
    expect(report.errors).toEqual([]);
    session.dispose();
  });

  it('parity: the same scripts via the 3.1 document run identically', async () => {
    const routes = {
      'one.js': 'Logging.Log("one");',
      'two.js': 'Logging.Log("two");',
    };
    const run = async (worldBody: string, url: string) => {
      const { impl } = routedFetch({ ...routes, 'index.veml': worldBody });
      vi.stubGlobal('fetch', impl);
      const fake = makeFakeSandboxModule();
      const session = makeSession(fake.loader);
      await session.loadWorld(url);
      const out = { labels: [...fake.state.ranLabels], sources: [...fake.state.ranSources] };
      session.dispose();
      vi.unstubAllGlobals();
      return out;
    };
    const a = await run(WORLD_31_TWO_SCRIPTS, 'http://worlds.example/w/index.veml');
    const b = await run(WORLD_40_TWO_SCRIPTS, 'http://worlds.example/w/index.veml');
    expect(b.labels).toEqual(a.labels);
    expect(b.sources).toEqual(a.sources);
  });
});

describe('integrity + cross-origin (#120 tests 5–6)', () => {
  it('a correct sha256 integrity loads and runs', async () => {
    const body = 'Logging.Log("trusted");';
    const doc = world40(`<script src="scripts/one.js" integrity="${sha256(body)}"/>`);
    const { impl } = routedFetch({ 'index.veml': doc, 'one.js': body });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([body]);
    expect(session.state().scriptReport.errors).toEqual([]);
    session.dispose();
  });

  it('an integrity MISMATCH is a load failure: recorded, never executed, world alive', async () => {
    const doc = world40(`<script src="scripts/one.js" integrity="${sha256('something else')}"/>`);
    const { impl } = routedFetch({ 'index.veml': doc, 'one.js': 'Logging.Log("evil");' });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([]);
    const report = session.state().scriptReport;
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]!.message).toMatch(/integrity/i);
    expect(session.state().loaded).toBe(true);
    session.dispose();
  });

  it('an EMPTY integrity value is a load failure (§4.4)', async () => {
    const doc = world40(`<script src="scripts/one.js" integrity=""/>`);
    const { impl } = routedFetch({ 'index.veml': doc, 'one.js': 'Logging.Log("x");' });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([]);
    expect(session.state().scriptReport.errors).toHaveLength(1);
    session.dispose();
  });

  it('a cross-origin src WITHOUT integrity is never fetched — warned and skipped', async () => {
    const doc = world40(`<script src="http://evil.example/s.js"/>`);
    const { impl, fetched } = routedFetch({ 'index.veml': doc, 's.js': 'Logging.Log("evil");' });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fetched.filter((u) => u.includes('evil.example'))).toEqual([]);
    expect(fake.state.ranSources).toEqual([]);
    const report = session.state().scriptReport;
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]!.message).toMatch(/cross-origin/i);
    expect(session.state().loaded).toBe(true);
    session.dispose();
  });

  it('a cross-origin src WITH correct integrity loads', async () => {
    const body = 'Logging.Log("cdn");';
    const doc = world40(`<script src="http://cdn.example/lib.js" integrity="${sha256(body)}"/>`);
    const { impl } = routedFetch({ 'index.veml': doc, 'lib.js': body });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([body]);
    session.dispose();
  });
});

// Post-review audit follow-up: §8.3's load-timeout MUST, SRI's list form
// (§4.4 defers to subresource-integrity, whose value is a whitespace-
// separated token list — any well-formed matching token passes), the
// non-sha256 algorithms, and the embedded-XML HTML path.
describe('load timeout + SRI forms (#120 audit follow-up)', () => {
  it('a HANGING script fetch is timeout-bounded (§8.3 MUST): recorded as failed, world loads', async () => {
    const doc = world40(`<script src="scripts/hang.js"/>`);
    const impl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('hang.js')) return new Promise<Response>(() => {}); // never settles
      return new Response(doc, { status: 200 });
    }) as unknown as typeof fetch;
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader, { scriptLoadTimeoutMs: 100 });
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([]);
    const report = session.state().scriptReport;
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]!.message).toMatch(/timed out/i);
    expect(session.state().loaded).toBe(true);
    session.dispose();
  }, 5_000);

  it('SRI list: any well-formed MATCHING token passes (wrong sha512 + right sha256)', async () => {
    const body = 'Logging.Log("list");';
    const wrong512 = `sha512-${createHash('sha512').update('other', 'utf8').digest('base64')}`;
    const doc = world40(`<script src="scripts/one.js" integrity="${wrong512} ${sha256(body)}"/>`);
    const { impl } = routedFetch({ 'index.veml': doc, 'one.js': body });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([body]);
    expect(session.state().scriptReport.errors).toEqual([]);
    session.dispose();
  });

  it('SRI list with NO matching digest is a mismatch (never executed)', async () => {
    const doc = world40(
      `<script src="scripts/one.js" integrity="${sha256('a')} ${sha256('b')}"/>`,
    );
    const { impl } = routedFetch({ 'index.veml': doc, 'one.js': 'Logging.Log("x");' });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([]);
    expect(session.state().scriptReport.errors).toHaveLength(1);
    session.dispose();
  });

  it('sha512 verifies', async () => {
    const body = 'Logging.Log("512");';
    const h = `sha512-${createHash('sha512').update(body, 'utf8').digest('base64')}`;
    const doc = world40(`<script src="scripts/one.js" integrity="${h}"/>`);
    const { impl } = routedFetch({ 'index.veml': doc, 'one.js': body });
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(fake.state.ranSources).toEqual([body]);
    session.dispose();
  });

  it('isCrossOrigin FAILS CLOSED: an unparseable world URL treats the script as cross-origin', async () => {
    const { isCrossOrigin } = await import('../../src/scene/scriptLoadPolicy');
    // Parseable, different origins → true; same origin → false.
    expect(isCrossOrigin('http://evil.example/s.js', 'http://worlds.example/w/index.veml')).toBe(true);
    expect(isCrossOrigin('http://worlds.example/w/s.js', 'http://worlds.example/w/index.veml')).toBe(false);
    // A relative-looking string is a legitimate RELATIVE url — same origin.
    expect(isCrossOrigin('scripts/one.js', 'http://worlds.example/w/index.veml')).toBe(false);
    // UNPARSEABLE inputs (URL constructor throws, e.g. a hostless absolute):
    // a security guard defaults CLOSED (require integrity), never open.
    expect(isCrossOrigin('http://evil.example/s.js', 'http://')).toBe(true);
    expect(isCrossOrigin('http://', 'http://worlds.example/w/index.veml')).toBe(true);
  });

  it('the load timeout ABORTS the underlying fetch (no zombie socket)', async () => {
    const doc = world40(`<script src="scripts/hang.js"/>`);
    let hangSignal: AbortSignal | undefined;
    const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('hang.js')) {
        hangSignal = init?.signal ?? undefined;
        return new Promise<Response>(() => {}); // never settles
      }
      return new Response(doc, { status: 200 });
    }) as unknown as typeof fetch;
    vi.stubGlobal('fetch', impl);
    const fake = makeFakeSandboxModule();
    const session = makeSession(fake.loader, { scriptLoadTimeoutMs: 100 });
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(session.state().scriptReport.errors[0]?.message).toMatch(/timed out/i);
    // The fetch was HANDED an abort signal, and the timeout fired it.
    expect(hangSignal).toBeDefined();
    expect(hangSignal!.aborted).toBe(true);
    session.dispose();
  }, 5_000);

  it('the PRIMARY HTML form (§3.3 mechanical prefixing) carries scripts through parse40 (pin)', async () => {
    const html = `<!doctype html><html><head><title>x</title></head><body>
      <veml-world version="4.0">
        <veml-metadata>
          <veml-title>Scripted HTML</veml-title>
          <veml-script src="scripts/one.js"></veml-script>
          <veml-script src="scripts/two.js"></veml-script>
        </veml-metadata>
        <veml-environment>
          <veml-primitive tag="floor" shape="cube">
            <veml-transform>
              <veml-position x="0" y="0" z="0"></veml-position>
              <veml-rotation x="0" y="0" z="0" w="1"></veml-rotation>
              <veml-scale x="20" y="1" z="20"></veml-scale>
            </veml-transform>
          </veml-primitive>
        </veml-environment>
      </veml-world>
    </body></html>`;
    const { parseVemlHtml } = await import('../../src/veml/htmlDialect');
    const result = parseVemlHtml(html, 'http://worlds.example/w/index.html');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.metadata.scripts.map((s) => s.raw)).toEqual([
      'scripts/one.js',
      'scripts/two.js',
    ]);
    expect(result.document.metadata.scripts[0]?.resolved).toBe(
      'http://worlds.example/w/scripts/one.js',
    );
  });
});

describe('a script engine that cannot start leaves the world walkable with its scripts off', () => {
  const routes = { 'index.veml': WORLD_40_TWO_SCRIPTS, 'one.js': 'Logging.Log("one");', 'two.js': 'Logging.Log("two");' };

  it('when starting the engine fails (a page policy refusing its WebAssembly), the world still loads and says why', async () => {
    vi.stubGlobal('fetch', routedFetch(routes).impl);
    const module: SandboxModule = {
      createSandbox: async () => {
        throw new Error('Aborted(CompileError: WebAssembly.instantiate(): Refused to compile or instantiate WebAssembly module)');
      },
    };
    const session = makeSession(async () => module);
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(session.state().loaded).toBe(true);
    const report = session.state().scriptReport;
    expect(report.errors.map((e) => e.message).join(' ')).toMatch(/script engine did not start.*Refused to compile/);
    session.dispose();
  });

  it('when starting the engine never settles, the world loads once the wait is over', async () => {
    vi.stubGlobal('fetch', routedFetch(routes).impl);
    const module: SandboxModule = { createSandbox: () => new Promise<Sandbox>(() => {}) };
    const session = makeSession(async () => module, { scriptEngineStartMs: 50 });
    await session.loadWorld('http://worlds.example/w/index.veml');
    expect(session.state().loaded).toBe(true);
    expect(session.state().scriptReport.errors.map((e) => e.message).join(' ')).toMatch(/script engine did not start.*50 ms/);
    session.dispose();
  });
});
