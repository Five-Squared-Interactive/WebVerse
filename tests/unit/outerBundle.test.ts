// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The check that keeps the outer page's policy and its bundle together.
 *
 * The page's policy runs its own scripts only and no code made from text.
 * A unit test cannot see a policy fail, since the test's page has none; a
 * dependency that builds functions from strings passes every test and then
 * stops in a browser. So the built files are read instead: every script the
 * outer page can load on its own origin, searched for the things the policy
 * forbids. The search itself is tested here; the build runs it on `dist/`,
 * and so does the last test when `dist/` is there.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findForbidden, firstPaintProblems, firstPaintScripts, outerScripts, OUTER_FIRST_PAINT_GZIP_BYTES, OUTER_WORKERS, ROOT_ZONE_MARKER } from '../../tooling/check-outer-bundle.mjs';
import { entryNarrowsFirst, policyProblems, withHandoffService } from '../../tooling/outer-page.mjs';

const narrowsFirst = entryNarrowsFirst as (source: string) => boolean;
const withService = withHandoffService as (html: string, address: string | undefined) => string;
const problems = policyProblems as (html: string) => string[];

type Read = (path: string) => string | undefined;
const scripts = outerScripts as (read: Read, page?: string, extra?: string[]) => string[];
const forbidden = findForbidden as (text: string) => string[];

describe('findForbidden: what the outer page may not carry', () => {
  it('finds a function made from text, however it is written', () => {
    expect(forbidden('var f=Function("return 1")')).toEqual(['Function(']);
    expect(forbidden('x=new Function(a,b)')).toEqual(['Function(']);
    expect(forbidden('return Function (`P`,a)')).toEqual(['Function(']);
    expect(forbidden('q=(0,eval)("1")')).toEqual(['eval)(']);
    expect(forbidden('eval(code)')).toEqual(['eval(']);
  });

  it('finds compiled code, which the policy does not allow either', () => {
    expect(forbidden('await WebAssembly.instantiate(b)')).toEqual(['WebAssembly.']);
  });

  it('is not fooled by names that only end the same way', () => {
    expect(forbidden('isFunction(x);a.eval(y);myFunction(z);typeof Function;x instanceof Function')).toEqual([]);
    expect(forbidden('const retrieval = medieval(1)')).toEqual([]);
  });

  // A worker registered on the page's own origin answers for every request made there from then on, whatever
  // page makes it. The page around the frames registers none, for any reason.
  it('finds a service worker being registered, or even asked after', () => {
    expect(forbidden('navigator.serviceWorker.register(u)')).toEqual(['serviceWorker']);
    expect(forbidden('const s=n.serviceWorker;await s.ready')).toEqual(['serviceWorker']);
    expect(forbidden('n["serviceWorker"]')).toEqual(['serviceWorker']);
    expect(forbidden('const serviceWorkers = 0')).toEqual([]);
  });

  it('and the build names no worker that the page registers', () => {
    expect(OUTER_WORKERS).toEqual([]);
  });
});

describe('outerScripts: every script the page can load', () => {
  const files: Record<string, string> = {
    'app.html': '<script type="module" src="./outer-assets/app-1.js"></script><link rel="stylesheet" href="./outer-assets/app-1.css">',
    'outer-assets/app-1.js': 'import{a}from"./core-2.js";const p=()=>import("./lazy-3.js");new Worker(new URL("../assets/worker-4.js",import.meta.url))',
    'outer-assets/core-2.js': 'export const a=1',
    'outer-assets/lazy-3.js': 'import("./deep-5.js")',
    'outer-assets/deep-5.js': 'export{}',
    'assets/worker-4.js': 'self.onmessage=()=>{}',
    'assets/engine-9.js': 'never loaded by the page',
    'import-sw.js': 'self.addEventListener("fetch",()=>{})',
  };
  const read: Read = (path) => files[path];

  it('follows what the page names, what those import now or later, and the workers they start', () => {
    expect(scripts(read, 'app.html', ['import-sw.js']).sort()).toEqual(
      ['assets/worker-4.js', 'import-sw.js', 'outer-assets/app-1.js', 'outer-assets/core-2.js', 'outer-assets/deep-5.js', 'outer-assets/lazy-3.js'].sort(),
    );
  });

  it('leaves out what the page never names', () => {
    expect(scripts(read, 'app.html')).not.toContain('assets/engine-9.js');
  });
});

describe("one setting names the service a world is handed to, and the page's policy follows it", () => {
  const app = readFileSync(join(__dirname, '../../app.html'), 'utf8');
  const SERVICE = 'https://publish.example/handoff';

  it('with no service the page is as the repository has it, and has nothing wrong with it', () => {
    expect(withService(app, undefined)).toBe(app);
    expect(withService(app, '')).toBe(app);
    expect(problems(app)).toEqual([]);
  });

  // A page that hands worlds over lets a visitor add a service of their own, which the page was not built
  // with, and a page cannot widen its policy from script. So in the markup a form may go to any https site, as
  // well as to the services named; the page narrows that itself when it starts. It asks nobody but itself for
  // anything, and nothing else of the policy moves.
  it('with one, the page names it, lets a form go to it and to any https site, asks nobody but itself for anything, and says only its own origin as it leaves', () => {
    const html = withService(app, SERVICE);
    expect(html).toContain(`<meta name="webverse-handoff" content="${SERVICE}" />`);
    expect(html).toContain('; form-action https: https://publish.example;');
    expect(html).toContain("; connect-src 'self' https: http://localhost:* http://127.0.0.1:*;");
    // No markup is ever made from text: what the page runs is its own scripts only.
    expect(html).toContain("require-trusted-types-for 'script'");
    expect(problems(app.replace("; require-trusted-types-for 'script'", ''))).toHaveLength(1);
    expect(html).not.toContain("form-action 'none'");
    expect(html).toContain('<meta name="referrer" content="strict-origin" />');
    expect(problems(html)).toEqual([]);
    // Those three lines are all that moved.
    const undone = html
      .replace(`\n    <meta name="webverse-handoff" content="${SERVICE}" />`, '')
      .replace('form-action https: https://publish.example;', "form-action 'none';")
      .replace('content="strict-origin"', 'content="no-referrer"');
    expect(undone).toBe(app);
  });

  it('a build for this machine, whose service is on it, lets a form go to this machine in the clear as well, and still asks nobody else for anything', () => {
    const html = withService(app, 'http://127.0.0.1:8787/handoff');
    expect(html).toContain('; form-action https: http://127.0.0.1:8787 http://127.0.0.1:* http://localhost:*;');
    expect(html).toContain("; connect-src 'self' https: http://localhost:* http://127.0.0.1:*;");
    expect(problems(html)).toEqual([]);
    // A deployment's page never does.
    expect(withService(app, SERVICE)).not.toMatch(/form-action[^;]*http:\/\/(127\.0\.0\.1|localhost):\*/);
  });

  it('nothing else of the policy may have widened: scripts, workers, styles and fonts are the page\'s own, and the rest is none', () => {
    const html = withService(app, SERVICE);
    for (const [was, now] of [
      ["script-src 'self'", "script-src 'self' 'unsafe-eval'"],
      ["script-src 'self'", "script-src 'self' https:"],
      ["default-src 'none'", "default-src 'self'"],
      ["worker-src 'self'", 'worker-src *'],
      ["style-src 'self'", "style-src 'self' 'unsafe-inline'"],
      ["base-uri 'none'", "base-uri 'self'"],
      ["connect-src 'self' https: http://localhost:* http://127.0.0.1:*", 'connect-src *'],
      ["connect-src 'self' https: http://localhost:* http://127.0.0.1:*", "connect-src 'self' https: http:"],
      ["connect-src 'self' https: http://localhost:* http://127.0.0.1:*", "connect-src 'self' https: http://localhost:* http://127.0.0.1:* http://evil.example"],
    ] as const) {
      expect(html).toContain(was);
      expect(problems(html.replace(was, now)), now).not.toEqual([]);
      expect(problems(app.replace(was, now)), now).not.toEqual([]);
    }
  });

  it("refuses an address that is not a service's, sooner than build a page that hands worlds to it", () => {
    for (const bad of ['http://publish.example/handoff', 'javascript:alert(1)', 'https://user:pw@publish.example/x', 'not an address', 'https://publish.example/handoff#x']) {
      expect(() => withService(app, bad), bad).toThrow();
    }
    expect(() => withService(app, 'http://127.0.0.1:8787/handoff')).not.toThrow();
  });

  describe('several services', () => {
    const TWO = 'Harbor=https://publish.example/handoff; Other Place=https://other.example/in';

    it('each is named with the name the deployment gives it, in order, and a form may go to each of their origins and nowhere else', () => {
      const html = withService(app, TWO);
      const first = html.indexOf('<meta name="webverse-handoff" content="https://publish.example/handoff" data-name="Harbor" />');
      const second = html.indexOf('<meta name="webverse-handoff" content="https://other.example/in" data-name="Other Place" />');
      expect(first).toBeGreaterThan(0);
      expect(second).toBeGreaterThan(first);
      expect(html).toContain('; form-action https: https://publish.example https://other.example;');
      expect(html).toContain('<meta name="referrer" content="strict-origin" />');
      expect(problems(html)).toEqual([]);
    });

    it('two services on one site are one place a form may go', () => {
      const html = withService(app, 'A=https://publish.example/a; B=https://publish.example/b');
      expect(html).toContain('; form-action https: https://publish.example;');
      expect(problems(html)).toEqual([]);
    });

    it('a service with no name given is named by nothing but its address, and a named one beside it is fine', () => {
      const html = withService(app, `${SERVICE}; Other=https://other.example/in`);
      expect(html).toContain(`<meta name="webverse-handoff" content="${SERVICE}" />`);
      expect(html).toContain('data-name="Other"');
      expect(problems(html)).toEqual([]);
    });

    // What a service offers (its price, who can find a place there, whether it can keep one to a few people)
    // is that service's to promise. The page has no such words; a deployment gives them with the service.
    it('a service may come with the deployment\'s own line for what Get a link does there, and its own line for the tick', () => {
      const html = withService(app, `Harbor=${SERVICE}|Get a link puts it on Harbor, free, where anyone can find it.|Tick it and only people you name on Harbor can come in.; Other=https://other.example/in`);
      expect(html).toContain(
        `<meta name="webverse-handoff" content="${SERVICE}" data-name="Harbor" data-says="Get a link puts it on Harbor, free, where anyone can find it." data-tick="Tick it and only people you name on Harbor can come in." />`,
      );
      expect(html).toContain('<meta name="webverse-handoff" content="https://other.example/in" data-name="Other" />');
      expect(problems(html)).toEqual([]);
    });

    it('a line for the tick alone, or for what it does alone, is fine; one that could not stand in the page as text is refused', () => {
      expect(withService(app, `${SERVICE}||Only people you name.`)).toContain(`content="${SERVICE}" data-tick="Only people you name." />`);
      expect(withService(app, `${SERVICE}|Puts it there.`)).toContain(`content="${SERVICE}" data-says="Puts it there." />`);
      for (const bad of [`${SERVICE}|He said "free"`, `${SERVICE}|<b>free</b>`, `${SERVICE}|${'x'.repeat(201)}`, `${SERVICE}|a|b|c`]) {
        expect(() => withService(app, bad), bad).toThrow();
      }
    });

    // A service's terms are the service's. The page shows them only where the deployment gives their address.
    it('a service may come with the address of its terms, and of its privacy policy, said by name after its lines', () => {
      const TERMS = 'https://harbor.example/terms.html';
      const PRIVACY = 'https://harbor.example/privacy.html';
      const html = withService(app, `Harbor=${SERVICE}|Puts it on Harbor.|Only people you name.|terms=${TERMS}|privacy=${PRIVACY}; Other=https://other.example/in`);
      expect(html).toContain(
        `<meta name="webverse-handoff" content="${SERVICE}" data-name="Harbor" data-says="Puts it on Harbor." data-tick="Only people you name." data-terms="${TERMS}" data-privacy="${PRIVACY}" />`,
      );
      expect(html).toContain('<meta name="webverse-handoff" content="https://other.example/in" data-name="Other" />');
      expect(problems(html)).toEqual([]);
      // With no lines of its own, and in either order.
      expect(withService(app, `${SERVICE}|terms=${TERMS}`)).toContain(`content="${SERVICE}" data-terms="${TERMS}" />`);
      expect(withService(app, `${SERVICE}|privacy=${PRIVACY}|terms=${TERMS}`)).toContain(`content="${SERVICE}" data-terms="${TERMS}" data-privacy="${PRIVACY}" />`);
    });

    it('refuses terms that are not an https address, terms given twice, and a privacy policy with no terms beside it', () => {
      for (const bad of [
        `${SERVICE}|terms=http://harbor.example/terms`,
        `${SERVICE}|terms=javascript:alert(1)`,
        `${SERVICE}|terms=https://user:pw@harbor.example/terms`,
        `${SERVICE}|terms=https://harbor.example/a b`,
        `${SERVICE}|terms=https://harbor.example/a|terms=https://harbor.example/b`,
        `${SERVICE}|terms=https://harbor.example/a|privacy=http://harbor.example/p`,
        `${SERVICE}|privacy=https://harbor.example/p`,
      ]) {
        expect(() => withService(app, bad), bad).toThrow();
      }
    });

    it('refuses a name that could not be written into the page as text, the same address twice, and any bad address among them', () => {
      for (const bad of ['Wo"rld=https://publish.example/a', 'A<b>=https://publish.example/a', `A=${SERVICE}; B=${SERVICE}`, `A=${SERVICE}; B=http://other.example/x`, `${'n'.repeat(41)}=${SERVICE}`]) {
        expect(() => withService(app, bad), bad).toThrow();
      }
    });

    it('finds a page whose policy is not exactly what its services call for', () => {
      const html = withService(app, TWO);
      const both = '; form-action https: https://publish.example https://other.example;';
      expect(problems(html.replace(both, '; form-action https: https://publish.example;'))).toHaveLength(1);
      expect(problems(html.replace(both, '; form-action https: http: https://publish.example https://other.example;'))).toHaveLength(1);
      expect(problems(html.replace(' data-name="Other Place"', '').replace('https://other.example/in', 'http://other.example/in'))).not.toEqual([]);
    });
  });

  it('finds a page whose service and policy have drifted apart', () => {
    const html = withService(app, SERVICE);
    const form = 'form-action https: https://publish.example;';
    expect(problems(html.replace(form, "form-action 'none';"))).toHaveLength(1);
    expect(problems(html.replace(form, 'form-action https://publish.example;'))).toHaveLength(1);
    expect(problems(html.replace(form, 'form-action *;'))).toHaveLength(1);
    expect(problems(html.replace('content="strict-origin"', 'content="no-referrer"'))).toHaveLength(1);
    expect(problems(app.replace("; form-action 'none';", '; form-action https:;'))).toHaveLength(1);
    // As StraightFour's host the page fetches a world's start document from any https site, or this machine in the
    // clear (only https once published), and nothing else, with a service or without: narrower would stop it,
    // wider would let in more.
    const CONNECT = "connect-src 'self' https: http://localhost:* http://127.0.0.1:*;";
    expect(problems(app.replace(CONNECT, "connect-src 'self';"))).toHaveLength(1);
    expect(problems(html.replace(CONNECT, "connect-src 'self' https:;"))).toEqual([]);
    expect(problems(html.replace(CONNECT, "connect-src 'self' https: http:;"))).toHaveLength(1);
    expect(problems(app.replace(CONNECT, 'connect-src *;'))).toHaveLength(1);
  });

  it('the build fails when the entry module does not narrow the policy first', () => {
    const entry = readFileSync(join(__dirname, '../../src/outer/outerMain.ts'), 'utf8');
    expect(narrowsFirst(entry)).toBe(true);
    expect(narrowsFirst(entry.replace(/^narrowFormAction\(.*$/m, ''))).toBe(false);
    const check = readFileSync(join(__dirname, '../../tooling/check-outer-bundle.mjs'), 'utf8');
    expect(check).toMatch(/entryNarrowsFirst\(/);
    expect(check).toMatch(/outerMain\.ts/);
  });
});

describe('the built outer page', () => {
  const dist = join(__dirname, '../../dist');
  const built = existsSync(join(dist, 'app.html'));

  it.skipIf(!built)('names a service and allows its form together, or neither', () => {
    expect(problems(readFileSync(join(dist, 'app.html'), 'utf8'))).toEqual([]);
  });

  // One file signs a visitor in, for a world whose store names its own pass issuer (src/outer/ownerSignIn.ts). It
  // is fetched when a world's frame asks and is no part of what the page starts with; nothing else redeems a code.
  it.skipIf(!built)('carries no sign-in but in the one file a frame’s ask fetches: nothing else it can load redeems a code or sends a pass', () => {
    const read: Read = (path) => (existsSync(join(dist, path)) ? readFileSync(join(dist, path), 'utf8') : undefined);
    const SIGNS_IN = /^outer-assets\/ownerSignIn-[\w-]+\.js$/;
    const all = scripts(read, 'app.html', OUTER_WORKERS);
    expect(all.filter((path) => SIGNS_IN.test(path))).toHaveLength(1);
    expect(firstPaintScripts(read, 'app.html').filter((path: string) => SIGNS_IN.test(path))).toEqual([]);
    const held = all.filter((path) => !SIGNS_IN.test(path));
    // What asks a world's host for an edit pass is a file of its own, and is read like the rest.
    expect(held.filter((path) => /^outer-assets\/editPassStart-[\w-]+\.js$/.test(path))).toHaveLength(1);
    for (const path of held) {
      expect(read(path), path).not.toMatch(/code_verifier|access_token|Bearer |authorization_endpoint/);
    }
  });

  it.skipIf(!built)('carries nothing its policy forbids, in any script it can load', () => {
    const read: Read = (path) => (existsSync(join(dist, path)) ? readFileSync(join(dist, path), 'utf8') : undefined);
    const found = scripts(read, 'app.html', OUTER_WORKERS).flatMap((path) => forbidden(read(path) ?? '').map((what) => `${path}: ${what}`));
    expect(found).toEqual([]);
  });
});

describe('firstPaintScripts and firstPaintProblems: what the outer page downloads before any world', () => {
  const firstPaint = firstPaintScripts as (read: Read, page?: string) => string[];
  const paintProblems = firstPaintProblems as (read: Read, page?: string) => string[];
  const files: Record<string, string> = {
    'app.html':
      '<script type="module" src="./outer-assets/app-1.js"></script><link rel="modulepreload" href="./outer-assets/shared-6.js">',
    'outer-assets/app-1.js': 'import{a}from"./core-2.js";import"./side-7.js";const p=()=>import("./lazy-3.js");export{p}from"./re-8.js"',
    'outer-assets/core-2.js': 'export const a=1',
    'outer-assets/side-7.js': 'console.log(1)',
    'outer-assets/re-8.js': 'export const p=2',
    'outer-assets/shared-6.js': 'export{}',
    'outer-assets/lazy-3.js': `const z=new Set("${ROOT_ZONE_MARKER} abbvie abc".split(" "))`,
  };
  const read: Read = (path) => files[path];

  it('follows what the page names and what those import statically, not what they import later', () => {
    expect(firstPaint(read).sort()).toEqual(
      ['outer-assets/app-1.js', 'outer-assets/core-2.js', 'outer-assets/re-8.js', 'outer-assets/shared-6.js', 'outer-assets/side-7.js'].sort(),
    );
  });

  it('finds nothing wrong when the list of domains is in a script loaded later, and the scripts are small', () => {
    expect(paintProblems(read)).toEqual([]);
  });

  it('names a first-paint script that carries the list of domains', () => {
    const withList: Read = (path) => (path === 'outer-assets/core-2.js' ? `export const a=new Set("${ROOT_ZONE_MARKER} x".split(" "))` : files[path]);
    const found = paintProblems(withList);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/core-2\.js/);
  });

  it('names a first paint larger than the limit, compressed', () => {
    // Random letters compress only to about five bits each, so twice the limit in letters is well over it.
    let seed = 1;
    const noise = Array.from({ length: OUTER_FIRST_PAINT_GZIP_BYTES * 2 }, () => {
      // xorshift32: 32-bit integer steps, exact in JavaScript numbers.
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return String.fromCharCode(97 + ((seed >>> 0) % 26));
    }).join('');
    const big: Read = (path) => (path === 'outer-assets/side-7.js' ? `console.log("${noise}")` : files[path]);
    const found = paintProblems(big);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/compressed/);
  });

  it('the limit is set, and below what the page weighed with the list of domains in it', () => {
    expect(OUTER_FIRST_PAINT_GZIP_BYTES).toBeGreaterThan(0);
    expect(OUTER_FIRST_PAINT_GZIP_BYTES).toBeLessThan(35_730);
  });
});

describe('the list of domains a count is judged by is not on the outer page’s first paint', () => {
  /** Every source file `entry` reaches by a static import, as paths under src/. */
  const staticGraph = (entry: string): string[] => {
    const src = join(__dirname, '../../src');
    const seen = new Set<string>();
    const walk = (rel: string): void => {
      if (seen.has(rel)) return;
      const path = join(src, rel);
      if (!existsSync(path)) return;
      seen.add(rel);
      const text = readFileSync(path, 'utf8');
      // Static imports and re-exports; a type-only import brings no code, and import() is a later download.
      for (const m of text.matchAll(/^(?:import|export)(?!\s+type\b)[^;'"]*?(?:from\s*)?['"](\.{1,2}\/[^'"]+)['"]/gm)) {
        const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        const parts = [...(dir ? dir.split('/') : []), ...m[1]!.split('/')];
        const out: string[] = [];
        for (const p of parts) {
          if (p === '..') out.pop();
          else if (p !== '.') out.push(p);
        }
        const base = out.join('/');
        walk(base.endsWith('.ts') ? base : `${base}.ts`);
      }
    };
    walk(entry);
    return [...seen];
  };

  it('the outer page reaches visitCount statically, and publicHost only by a later import', () => {
    const graph = staticGraph('outer/outerMain.ts');
    expect(graph).toContain('outer/outerPage.ts');
    expect(graph).toContain('outer/visitCount.ts');
    expect(graph).not.toContain('outer/publicHost.ts');
    expect(readFileSync(join(__dirname, '../../src/outer/outerPage.ts'), 'utf8')).toMatch(/import\(\s*['"]\.\/publicHost['"]\s*\)/);
  });

  it('publicHost carries the marker the build check looks for', () => {
    expect(readFileSync(join(__dirname, '../../src/outer/publicHost.ts'), 'utf8')).toContain(ROOT_ZONE_MARKER);
  });
});
