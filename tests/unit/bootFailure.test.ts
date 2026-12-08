// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A start that fails partway: what failed first is what is reported, the
 * clean-up after it cannot fail in its place, a browser that refuses
 * gamepads to this page does not stop a scene being made, and a start that
 * failed on WebGPU is tried once in WebGL2.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runTeardown } from '../../src/boot/teardown';
import { guardGamepads } from '../../src/engine/gamepadGuard';

const main = readFileSync(join(__dirname, '../../src/main.ts'), 'utf8');

describe('the clean-up after a start that failed', () => {
  it('runs every step, last made first, though one of them throws, and never throws itself', () => {
    const ran: string[] = [];
    const warn = vi.fn();
    const steps = [
      () => void ran.push('surface'),
      () => void ran.push('watch'),
      () => {
        ran.push('engine');
        throw new TypeError("can't access property \"dispose\", this._sceneUbo is undefined");
      },
      () => void ran.push('scene'),
    ];
    expect(() => runTeardown(steps, warn)).not.toThrow();
    expect(ran).toEqual(['scene', 'engine', 'watch', 'surface']);
    expect(steps).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![1])).toContain('_sceneUbo');
  });

  it('so the error that reaches the visitor and the console is the first one', () => {
    const first = new Error('what really went wrong');
    const start = (): void => {
      const steps = [
        () => {
          throw new Error('the clean-up went wrong too');
        },
      ];
      try {
        throw first;
      } catch (err) {
        runTeardown(steps, () => undefined);
        throw err;
      }
    };
    expect(start).toThrow(first);
  });

  it('the app cleans up that way, and keeps its feedback surface to say what failed on', () => {
    expect(main).toMatch(/cleanup = \(\) => runTeardown\(teardown, \(what, err\) => log\.warn\(what, err\)\);/);
    // The surface is what shows the failure: it is not put away by the clean-up that precedes showing it.
    expect(main).not.toMatch(/teardown\.push\(\(\) => \{\s*surface\.dispose\(\);/);
    expect(main).toMatch(/surfaceRef\?\.showFatal\(err\)/);
  });
});

describe('a browser that refuses this page its gamepads', () => {
  it('is asked once, and from then on answers that there are none: the engine asks as each scene is made', () => {
    const nav = {
      getGamepads: (): unknown[] => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    };
    expect(guardGamepads(nav)).toBe(true);
    expect(nav.getGamepads()).toEqual([]);
    expect(nav.getGamepads()).toEqual([]);
  });

  it('a browser that answers is left exactly as it is', () => {
    const pads = [null, null];
    const getGamepads = (): unknown[] => pads;
    const nav = { getGamepads };
    expect(guardGamepads(nav)).toBe(false);
    expect(nav.getGamepads).toBe(getGamepads);
    const none: { getGamepads?: () => unknown[] } = {};
    expect(guardGamepads(none)).toBe(false);
    expect('getGamepads' in none).toBe(false);
  });

  it('the app asks before its engine and its first scene are made', () => {
    const guard = main.indexOf('guardGamepads(navigator)');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(main.indexOf('await createEngine(canvas'));
    expect(guard).toBeLessThan(main.indexOf('createTestScene(engine)'));
  });
});

describe('a start that failed on WebGPU', () => {
  it('is tried again, once, in WebGL2, through the one way the app loads again', () => {
    expect(main).toMatch(/const olderEngine = [^;]*\.get\('engine'\) === 'webgl2';/);
    expect(main).toMatch(/webgl2: vrAgain \|\| olderEngine,/);
    // Only from WebGPU, so a start that fails in WebGL2 too is reported and not tried for ever.
    expect(main).toMatch(/if \(kind === 'webgpu' && loadAgain\(\{ webgl2: true \}\)\) \{/);
  });
});
