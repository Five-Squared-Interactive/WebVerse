// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The controller a visitor holds, drawn as the controller it is: chosen by the profile the headset reports,
// fetched only in a headset and only the one pair, with the plain shape wherever there is no model. What it
// looks like in the hand is looked at on the flat preview and in the headset.
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { poseInScene } from '../../src/xr/xrPose';
import { CONTROLLER_PROFILES, chooseControllerProfile, controllerModelUrl, createControllerModels, type ControllerModelNode } from '../../src/xr/vrControllerModels';

const src = join(__dirname, '../../src');
const read = (path: string): string => readFileSync(join(src, path), 'utf8');

describe('which model a headset gets', () => {
  it('the first profile it reports that there is a model for, most particular first', () => {
    expect(chooseControllerProfile(['meta-quest-touch-plus', 'oculus-touch-v3', 'oculus-touch', 'generic-trigger-squeeze-thumbstick'])).toBe('meta-quest-touch-plus');
    expect(chooseControllerProfile(['oculus-touch-v3', 'oculus-touch-v2', 'oculus-touch', 'generic-trigger-squeeze-thumbstick'])).toBe('oculus-touch-v3');
    expect(chooseControllerProfile(['meta-quest-touch-pro', 'generic-trigger-squeeze-thumbstick'])).toBe('meta-quest-touch-pro');
    // A controller there is no model of, which says it is like one there is.
    expect(chooseControllerProfile(['some-new-controller', 'oculus-touch-v3', 'generic-trigger-squeeze-thumbstick'])).toBe('oculus-touch-v3');
  });

  it('a controller known only by its general kind gets the general model; one that says nothing known gets none', () => {
    expect(chooseControllerProfile(['pico-4', 'generic-trigger-squeeze-thumbstick'])).toBe('generic-trigger-squeeze-thumbstick');
    expect(chooseControllerProfile(['generic-hand-select'])).toBeNull();
    expect(chooseControllerProfile([])).toBeNull();
    expect(chooseControllerProfile(undefined)).toBeNull();
    expect(chooseControllerProfile(['__proto__', 'constructor'])).toBeNull();
  });

  it('each profile has a left and a right, at an address of this app’s own', () => {
    expect([...CONTROLLER_PROFILES].sort()).toEqual(['generic-trigger-squeeze-thumbstick', 'meta-quest-touch-plus', 'meta-quest-touch-pro', 'oculus-touch-v3']);
    for (const profile of CONTROLLER_PROFILES) {
      for (const hand of ['left', 'right'] as const) {
        const url = controllerModelUrl(profile, hand);
        expect(url, `${profile} ${hand}`).toMatch(new RegExp(`controllers/${profile}/${hand}\\.glb$`));
        expect(url).not.toMatch(/^https?:\/\/(?!localhost)/);
      }
    }
  });
});

describe('the files, as they were fetched', () => {
  // Byte for byte what the Immersive Web input-profiles assets package holds at the commit SOURCE.md names.
  const HELD: Record<string, string> = {
    'LICENSE.md': '0ef0c87e8ffdd0681f332dc3b39f284dee2166d1f853fabc3853884fe81a6f30',
    'generic-trigger-squeeze-thumbstick/left.glb': '22a6f7824467aa2fe52fec8ae5eaa665f4af89ca711810bbed04f3dbe3940a32',
    'generic-trigger-squeeze-thumbstick/profile.json': '5d5eb4897dcf59264f8a0d3b7a5dc86c63eac16eede141f661b22637c41192a1',
    'generic-trigger-squeeze-thumbstick/right.glb': '9f86b08bee52ca869298fd2c0f155697efe81df35c9f6b58c7caf343b185623d',
    'meta-quest-touch-plus/left.glb': '41a35b80221398d37029cbfaa9e39084ccd43e0206be72a5e8460f52e7882cb4',
    'meta-quest-touch-plus/profile.json': '51813881124cfe860cbea8816da374824619046463dccadc159df3119043a328',
    'meta-quest-touch-plus/right.glb': '5126d638fb1d03e05d16d8eec3b31b9588df88eaa8b42cc21b857fac3bd44916',
    'meta-quest-touch-pro/left.glb': '5f64ff585815292bd7e35ac0db67e269cd10dd9f215f8a5f14b29de4c83819f9',
    'meta-quest-touch-pro/profile.json': 'ac9c2307340e301e7196b1b924aceef7cfcd5693de2aa12e66a260935aa86fdf',
    'meta-quest-touch-pro/right.glb': 'de508862ac1460814b9236441982dfe2611ac5b1002d48503186e35a09d38272',
    'oculus-touch-v3/left.glb': '5a3015792dac074b31607e63eeb75743eac479540a36739e5f94b65335a7f88a',
    'oculus-touch-v3/profile.json': 'c8aa11c7aa0c30dd0703c5c2a2de69a2d8189f02f82f1598ffa32a100923ddbf',
    'oculus-touch-v3/right.glb': '18a2e651328b684d3aeeef9f16c083af1eea9c1f98f78f9da94960432c8a021b',
  };
  const dir = join(src, 'xr/controllers');

  it('every file is the one that was fetched, and nothing else is there', () => {
    for (const [file, sha] of Object.entries(HELD)) {
      expect(existsSync(join(dir, file)), file).toBe(true);
      expect(createHash('sha256').update(readFileSync(join(dir, file))).digest('hex'), file).toBe(sha);
    }
    const there = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replaceAll('\\', '/'))
      .sort();
    expect(there).toEqual([...Object.keys(HELD), 'SOURCE.md'].sort());
  });

  it('their licence is beside them, and a note of where and when they came from', () => {
    expect(readFileSync(join(dir, 'LICENSE.md'), 'utf8')).toMatch(/^MIT License\s+Copyright \(c\) 2019 Amazon/);
    const source = readFileSync(join(dir, 'SOURCE.md'), 'utf8');
    expect(source).toContain('https://github.com/immersive-web/webxr-input-profiles');
    expect(source).toContain('f4992299601614adbfefd398dc8e281556bb7444');
    expect(source).toContain('packages/assets');
    expect(source).toMatch(/trademark/i);
    expect(source).toMatch(/unchanged/i);
  });
});

describe('a grip’s whole pose reaches the scene, roll and all', () => {
  it('a pose says how it is turned, in the scene’s handedness, beside where it is and the way it points', () => {
    // No turn at all: the scene's forward, and no rotation (the mirrored identity is the identity).
    const still = poseInScene({ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0, w: 1 })!;
    expect(still.origin).toEqual({ x: 1, y: 2, z: -3 });
    const turn = (q: { x: number; y: number; z: number; w: number }, v: { x: number; y: number; z: number }) => {
      // v turned by q.
      const { x, y, z, w } = q;
      const ix = w * v.x + y * v.z - z * v.y;
      const iy = w * v.y + z * v.x - x * v.z;
      const iz = w * v.z + x * v.y - y * v.x;
      const iw = -x * v.x - y * v.y - z * v.z;
      return { x: ix * w + iw * -x + iy * -z - iz * -y, y: iy * w + iw * -y + iz * -x - ix * -z, z: iz * w + iw * -z + ix * -y - iy * -x };
    };
    expect(turn(still.rotation, { x: 0, y: 1, z: 0 }).y).toBeCloseTo(1, 6);
    // Rolled a quarter turn about the way it points (WebXR: about its own z). Its up, which was the headset's
    // +y, now lies along the headset's x: to one side, level, and the way it points has not changed.
    const s = Math.SQRT1_2;
    const rolled = poseInScene({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: s, w: s })!;
    expect(rolled.direction.z).toBeCloseTo(1, 6);
    const up = turn(rolled.rotation, { x: 0, y: 1, z: 0 });
    expect(Math.abs(up.x)).toBeCloseTo(1, 6);
    expect(up.y).toBeCloseTo(0, 6);
    // The rotation and the direction agree: the scene's forward turned by the rotation is the direction.
    const tipped = poseInScene({ x: 0, y: 0, z: 0 }, { x: 0.3, y: -0.4, z: 0.1, w: 0.86 })!;
    const fwd = turn(tipped.rotation, { x: 0, y: 0, z: 1 });
    const n = Math.hypot(tipped.rotation.x, tipped.rotation.y, tipped.rotation.z, tipped.rotation.w);
    expect(n).toBeCloseTo(1, 6);
    expect(fwd.x).toBeCloseTo(tipped.direction.x, 5);
    expect(fwd.y).toBeCloseTo(tipped.direction.y, 5);
    expect(fwd.z).toBeCloseTo(tipped.direction.z, 5);
  });
});

function fakeNode(): ControllerModelNode & { enabled: boolean; at: number[]; turned: number[]; scale: number[]; disposed: boolean } {
  const node = {
    enabled: true,
    disposed: false,
    at: [0, 0, 0],
    turned: [0, 0, 0, 1],
    scale: [1, 1, 1],
    setEnabled: (on: boolean) => void (node.enabled = on),
    place: (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }) => {
      node.at = [p.x, p.y, p.z];
      node.turned = [q.x, q.y, q.z, q.w];
    },
    dispose: () => void (node.disposed = true),
  };
  return node;
}

const GRIP = { origin: { x: 0.2, y: 1.1, z: 0.4 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
const QUEST3 = ['meta-quest-touch-plus', 'oculus-touch-v3', 'generic-trigger-squeeze-thumbstick'];
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('the models in a session', () => {
  it('nothing is fetched until a hand reports its profile; then that hand’s one file, once', async () => {
    const load = vi.fn(async () => fakeNode());
    const models = createControllerModels({ load });
    expect(load).not.toHaveBeenCalled();
    expect(models.show('left', QUEST3, GRIP)).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(controllerModelUrl('meta-quest-touch-plus', 'left'), 'left');
    // Every frame after asks for nothing more.
    for (let i = 0; i < 5; i++) models.show('left', QUEST3, GRIP);
    await settle();
    for (let i = 0; i < 5; i++) models.show('left', QUEST3, GRIP);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('until its model has arrived the plain shape is drawn; from then on the model, where the hand holds it', async () => {
    const node = fakeNode();
    const models = createControllerModels({ load: async () => node });
    expect(models.show('right', QUEST3, GRIP)).toBe(false);
    await settle();
    expect(models.show('right', QUEST3, { origin: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0.6, z: 0, w: 0.8 } })).toBe(true);
    expect(node.at).toEqual([1, 2, 3]);
    expect(node.turned).toEqual([0, 0.6, 0, 0.8]);
    expect(node.enabled).toBe(true);
  });

  it('a model that cannot be fetched, or a hand with no known profile, or no grip: the plain shape, and no asking again', async () => {
    const load = vi.fn(async () => {
      throw new Error('404');
    });
    const models = createControllerModels({ load });
    models.show('left', QUEST3, GRIP);
    await settle();
    expect(models.show('left', QUEST3, GRIP)).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
    expect(models.show('right', ['generic-hand-select'], GRIP)).toBe(false);
    expect(models.show('right', undefined, GRIP)).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
    // A headset that reports no grip has nowhere to hold the model: the plain shape, at the ray.
    const ok = createControllerModels({ load: async () => fakeNode() });
    ok.show('left', QUEST3, GRIP);
    await settle();
    expect(ok.show('left', QUEST3, undefined)).toBe(false);
  });

  it('a hand that goes away takes its model out of sight; the two hands are apart', async () => {
    const nodes: Array<ReturnType<typeof fakeNode>> = [];
    const models = createControllerModels({
      load: async () => {
        const n = fakeNode();
        nodes.push(n);
        return n;
      },
    });
    models.show('left', QUEST3, GRIP);
    models.show('right', QUEST3, GRIP);
    await settle();
    models.show('left', QUEST3, GRIP);
    models.show('right', QUEST3, GRIP);
    models.hide('left');
    expect(nodes[0]!.enabled).toBe(false);
    expect(nodes[1]!.enabled).toBe(true);
    // A model hidden for want of a grip this frame is out of sight too, so it and the plain shape are never both drawn.
    expect(models.show('right', QUEST3, undefined)).toBe(false);
    expect(nodes[1]!.enabled).toBe(false);
  });

  it('a different controller in the same hand gets its own model, and the old one is let go', async () => {
    const nodes: Array<ReturnType<typeof fakeNode>> = [];
    const load = vi.fn(async () => {
      const n = fakeNode();
      nodes.push(n);
      return n;
    });
    const models = createControllerModels({ load });
    models.show('left', QUEST3, GRIP);
    await settle();
    models.show('left', ['oculus-touch-v3', 'generic-trigger-squeeze-thumbstick'], GRIP);
    expect(load).toHaveBeenLastCalledWith(controllerModelUrl('oculus-touch-v3', 'left'), 'left');
    expect(nodes[0]!.disposed).toBe(true);
    await settle();
    expect(models.show('left', ['oculus-touch-v3', 'generic-trigger-squeeze-thumbstick'], GRIP)).toBe(true);
  });

  it('leaving lets every model go, and one still on its way is let go when it arrives', async () => {
    let arrive: (n: ControllerModelNode) => void = () => undefined;
    const late = fakeNode();
    const early = fakeNode();
    const load = vi.fn((_: string, hand: string) => (hand === 'left' ? Promise.resolve(early) : new Promise<ControllerModelNode>((r) => (arrive = r))));
    const models = createControllerModels({ load });
    models.show('left', QUEST3, GRIP);
    models.show('right', QUEST3, GRIP);
    await settle();
    models.dispose();
    expect(early.disposed).toBe(true);
    arrive(late);
    await settle();
    expect(late.disposed).toBe(true);
    expect(models.show('left', QUEST3, GRIP)).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('nothing of the models is in what every visitor loads', () => {
  it('only the headset’s own code names them, and the model reader is fetched when a model is', () => {
    expect(read('main.ts')).not.toMatch(/vrControllerModels|controllers\//);
    expect(read('boot/selfBootCore.ts')).not.toMatch(/vrControllerModels|controllers\//);
    expect(read('xr/vrPointerAffordance.ts')).not.toMatch(/vrControllerModels|\.glb/);
    const loader = read('xr/vrControllerLoader.ts');
    expect(loader).toMatch(/await import\('\.\.\/engine\/gltfChunk'\)/);
    expect(loader).not.toMatch(/^import .*gltfChunk/m);
    const chunk = read('xr/xrChunk.ts');
    expect(chunk).toContain("from './vrControllerModels'");
    expect(chunk).toMatch(/controllers\.show\(/);
  });
});

describe('the controllers are looked at before they ship', () => {
  it('the flat page shows them read by the headset’s own loader from the headset’s own addresses, in the world already loaded', () => {
    const preview = read('xr/vrControllerPreview.ts');
    expect(preview).toContain("import { loadControllerModel } from './vrControllerLoader';");
    expect(preview).toContain('loadControllerModel(url, hand, scene, stepped)');
    expect(preview).toContain('const url = controllerModelUrl(profile, hand);');
    // It never stops without a word: a throw is written on the page, and where it has got to can be read.
    expect(preview).toMatch(/catch \(err\) \{\s*at\(`stopped while \$\{status\.state\}`/);
    expect(preview).toContain('__webverseVrControllers = status;');
    expect(preview).toContain('const profiles = CONTROLLER_PROFILES.filter((p) => only === null || p === only);');
    // A scene and camera of its own would pull engine code into what every visitor loads: it uses the world's.
    const engineImports = [...preview.matchAll(/^import (?!type)[^;]*from '(@babylonjs[^']*)'/gm)].map((m) => m[1]);
    expect(engineImports).toEqual(['@babylonjs/core/Engines/engineStore']);
    // Reached from the panel's preview page, and fetched only when asked for.
    const panel = read('xr/vrPanelPreview.ts');
    expect(panel).toMatch(/has\('controllers'\)\) \{\s*const \{ showVrControllerPreview \} = await import\('\.\/vrControllerPreview'\)/);
    expect(read('main.ts')).not.toContain('vrControllerPreview');
  });
});

describe('the preview finds the world among the page’s scenes', () => {
  it('the one with a camera and the most in it, whichever was made last', async () => {
    const { pickWorldScene } = await import('../../src/xr/vrControllerPreview');
    const scene = (meshes: number, camera: boolean) => ({ meshes: Array.from({ length: meshes }), activeCamera: camera ? {} : null, cameras: [] }) as never;
    const world = scene(40, true);
    expect(pickWorldScene([{ scenes: [world, scene(0, false)] }])).toBe(world);
    expect(pickWorldScene([{ scenes: [scene(3, true), world, scene(90, false)] }, { scenes: [scene(0, true)] }])).toBe(world);
    expect(pickWorldScene([{ scenes: [scene(0, true), scene(5, false)] }, {}])).toBeNull();
    expect(pickWorldScene([])).toBeNull();
    // A scene whose camera is not marked active still has one to look through.
    const unmarked = { meshes: [1, 2], activeCamera: null, cameras: [{}] } as never;
    expect(pickWorldScene([{ scenes: [unmarked] }])).toBe(unmarked);
  });
});
