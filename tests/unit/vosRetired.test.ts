// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The VOS 1.x broker path is retired: the client speaks WorldSync, in both of
 * its modes, and nothing else.
 *
 * What "retired" means, pinned: no script global for it (`VOSSynchronization`,
 * `VSSTransport`, the per-entity enable/disable broadcast members), no
 * transport module in the source tree, no `mqtt` in the dependencies, and the
 * mirror bridge WorldSync draws visitors with still works — it was the one part
 * of the old layer the new one leaned on.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  TestQuickJSWASMModule,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|mjs|js)$/.test(name)) out.push(p);
  }
  return out;
}

describe('the script surface', () => {
  it('installs no VOS global and no per-entity broadcast members', () => {
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {});
    const typeOf = (expr: string): unknown => {
      const r = sandbox.evaluate(`typeof ${expr}`);
      return r.ok ? r.value : `error: ${r.error.message}`;
    };
    expect(typeOf('VOSSynchronization')).toBe('undefined');
    expect(typeOf('VSSTransport')).toBe('undefined');
    for (const member of ['EnablePositionBroadcast', 'EnableRotationBroadcast', 'DisablePositionBroadcast', 'DisableRotationBroadcast']) {
      expect(typeOf(`BaseEntity.prototype.${member}`)).toBe('undefined');
    }
    // The bus that replaced it is there.
    expect(typeOf('world.actions.on')).toBe('function');
    sandbox.dispose();
  });

  it('exposes no __vos* host bridge into the sandbox', () => {
    const sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), {});
    const r = sandbox.evaluate(`Object.keys(globalThis).filter(function (k) { return /^__vos|Broadcast$/.test(k); })`);
    expect(r.ok ? r.value : r).toEqual([]);
    sandbox.dispose();
  });
});

describe('the source tree and the dependencies', () => {
  it('has no broker transport modules', () => {
    for (const f of ['netHost.ts', 'netSession.ts', 'netChunk.ts', 'netTypes.ts']) {
      expect(existsSync(join(appRoot, 'src', 'net', f)), f).toBe(false);
    }
  });

  it('imports mqtt nowhere under src/, and lists neither mqtt nor aedes', () => {
    const offenders = walk(join(appRoot, 'src')).filter((f) => /from ['"]mqtt['"]|require\(['"]mqtt['"]\)/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain('mqtt');
    expect(Object.keys(pkg.devDependencies ?? {})).not.toContain('aedes');
  });

  it('keeps the mirror bridge WorldSync draws visitors with', () => {
    const bridge = readFileSync(join(appRoot, 'src', 'net', 'mirrorBridge.ts'), 'utf8');
    for (const name of ['NetEntityBridge', 'NetMirrorSpec', 'NetVec3', 'NetQuat', 'NetLog']) {
      expect(bridge).toContain(`export interface ${name}`);
    }
    const session = readFileSync(join(appRoot, 'src', 'net', 'worldsyncSession.ts'), 'utf8');
    expect(session).toContain(`from './mirrorBridge'`);
  });
});
