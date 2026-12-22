// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A grid a script fills (script interface §2.6): `MeshEntity.CreateGrid`,
 * `SetGridPositions` and `SetGridShade`.
 *
 * A script hands the shell a grid of points, row by row, and the shell
 * draws the surface between them. The script then writes every point's
 * place again, or every point's shade, as often as it likes: ground that
 * follows the view, shaded by the script's own reckoning of the sun. The
 * surface is unlit, its colour times each point's shade.
 *
 * What these hold the host to: the arrays arrive whole and exact; an array
 * of the wrong length, or a place that is not a number, changes nothing; a
 * grid past the bounds is not made; and a grid is never something to stand
 * on. What crosses from the sandbox is the arrays' own bytes.
 */
import '@babylonjs/core/Collisions/collisionCoordinator';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { StandardMaterial } from '../../src/engine/shaderImports';
import { createEntityRegistry } from '../../src/scene/entityRegistry';
import { createScriptEntityApi } from '../../src/scene/scriptEntityApi';
import { createGridSurfaces, GRID_LIMITS } from '../../src/scene/gridSurface';
import { createModelNodes } from '../../src/scene/modelNodes';
import type { FirstPersonController } from '../../src/controller/firstPersonController';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { CreateEntitySpec, Sandbox } from '../../src/sandbox/sandboxTypes';

/** An array's own bytes, as they cross from a script. */
const bytes = (values: ArrayLike<number>): Uint8Array => new Uint8Array(new Float32Array(values).buffer);

/** A flat sheet: `columns` by `rows` points a metre apart, row by row, at height `y`. */
function sheet(columns: number, rows: number, y = 0): Float32Array {
  const out = new Float32Array(columns * rows * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const i = (r * columns + c) * 3;
      out[i] = c;
      out[i + 1] = y;
      out[i + 2] = r;
    }
  }
  return out;
}

function world() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('c', new Vector3(0, 2, -10), scene);
  const reg = createEntityRegistry();
  const api = createScriptEntityApi({
    scene,
    registry: reg,
    camera,
    controller: { feetPosition: () => new Vector3() } as unknown as FirstPersonController,
    worldUrl: 'https://host/world.veml',
  });
  const warnings: string[] = [];
  const grids = createGridSurfaces((id) => api.entityModel!(id), (m) => warnings.push(m));
  /** The entity a grid is drawn under, as the script engine asks the scene for one. */
  const entity = (id: string | null = null) => (): string | null =>
    api.createEntity({ kind: 'container', parentId: null, id } as unknown as CreateEntitySpec);
  /** The grid's own mesh, under its entity's node. */
  const meshOf = (id: string): Mesh => {
    const root = api.entityModel!(id)!.root as TransformNode;
    return root.getChildMeshes(true)[0] as Mesh;
  };
  const positionsOf = (id: string): number[] => Array.from(meshOf(id).getVerticesData(VertexBuffer.PositionKind)!);
  /** Each point's shade as drawn: the red of its colour, which its green and blue equal. */
  const shadesOf = (id: string): number[] => {
    const colors = meshOf(id).getVerticesData(VertexBuffer.ColorKind)!;
    const out: number[] = [];
    for (let i = 0; i < colors.length; i += 4) {
      expect([colors[i + 1], colors[i + 2], colors[i + 3]]).toEqual([colors[i], colors[i], 1]);
      out.push(colors[i]!);
    }
    return out;
  };
  return { scene, reg, api, grids, warnings, entity, meshOf, positionsOf, shadesOf };
}

describe('a grid, made', () => {
  it('is one surface under its entity, with a point for every place given and two triangles for every cell', () => {
    const w = world();
    const id = w.grids.create({ columns: 4, rows: 3 }, bytes(sheet(4, 3)), undefined, w.entity('ground'));
    expect(id).toBe('ground');
    const mesh = w.meshOf('ground');
    expect(mesh.getTotalVertices()).toBe(12);
    expect(mesh.getTotalIndices()).toBe(3 * 2 * 2 * 3);
    expect(w.positionsOf('ground')).toEqual(Array.from(sheet(4, 3)));
    // The box it is looked for in is the box its places lie in.
    const box = mesh.getBoundingInfo().boundingBox;
    expect([box.minimum.x, box.minimum.y, box.minimum.z, box.maximum.x, box.maximum.y, box.maximum.z]).toEqual([0, 0, 0, 3, 0, 2]);
  });

  it('covers each cell with its own four corners, and nothing else', () => {
    const w = world();
    w.grids.create({ columns: 3, rows: 3 }, bytes(sheet(3, 3)), undefined, w.entity('g'));
    const indices = Array.from(w.meshOf('g').getIndices()!);
    expect(indices.length).toBe(2 * 2 * 6);
    for (let cell = 0; cell < 4; cell++) {
      const c = cell % 2;
      const r = Math.floor(cell / 2);
      const corners = [r * 3 + c, r * 3 + c + 1, (r + 1) * 3 + c, (r + 1) * 3 + c + 1];
      const six = indices.slice(cell * 6, cell * 6 + 6);
      expect([...new Set(six)].sort((a, b) => a - b), `cell ${cell}`).toEqual(corners);
      // Two triangles, neither of them flat.
      expect(new Set(six.slice(0, 3)).size).toBe(3);
      expect(new Set(six.slice(3)).size).toBe(3);
    }
  });

  it('is unlit: its colour as given, times each point’s shade, seen from both sides', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2, color: { r: 0.5, g: 0.25, b: 0.125, a: 1 } }, bytes(sheet(2, 2)), bytes([0, 0.25, 0.5, 1]), w.entity('g'));
    const material = w.meshOf('g').material as StandardMaterial;
    expect(material.disableLighting).toBe(true);
    expect([material.emissiveColor.r, material.emissiveColor.g, material.emissiveColor.b]).toEqual([0.5, 0.25, 0.125]);
    expect(material.backFaceCulling).toBe(false);
    expect(w.meshOf('g').useVertexColors).toBe(true);
    expect(w.shadesOf('g')).toEqual([0, 0.25, 0.5, 1]);
  });

  it('is white, and wholly unshaded, where no colour and no shade are given', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    const material = w.meshOf('g').material as StandardMaterial;
    expect([material.emissiveColor.r, material.emissiveColor.g, material.emissiveColor.b]).toEqual([1, 1, 1]);
    expect(w.shadesOf('g')).toEqual([1, 1, 1, 1]);
  });

  it('sits in its entity’s own frame, so moving the entity moves the surface', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    w.api.setPosition('g', { x: 100, y: 0, z: 0 }, false);
    const mesh = w.meshOf('g');
    mesh.computeWorldMatrix(true);
    expect(mesh.getAbsolutePosition().x).toBe(100);
    expect(w.positionsOf('g')).toEqual(Array.from(sheet(2, 2)));
  });
});

describe('a grid’s places and shades, written again', () => {
  it('replaces every place, in the same points', () => {
    const w = world();
    w.grids.create({ columns: 3, rows: 2 }, bytes(sheet(3, 2)), undefined, w.entity('g'));
    const mesh = w.meshOf('g');
    expect(w.grids.setPositions('g', bytes(sheet(3, 2, 7)))).toBe(true);
    expect(w.meshOf('g')).toBe(mesh);
    expect(mesh.getTotalVertices()).toBe(6);
    expect(w.positionsOf('g')).toEqual(Array.from(sheet(3, 2, 7)));
    expect(w.grids.setPositions('g', bytes(sheet(3, 2, -2)))).toBe(true);
    expect(w.positionsOf('g')).toEqual(Array.from(sheet(3, 2, -2)));
  });

  it('keeps what is drawn within the new places, so the surface is not dropped from view when it moves', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    w.grids.setPositions('g', bytes([500, 1, 500, 501, 2, 500, 500, 3, 501, 501, 4, 501]));
    const box = w.meshOf('g').getBoundingInfo().boundingBox;
    expect([box.minimum.x, box.minimum.y, box.minimum.z]).toEqual([500, 1, 500]);
    expect([box.maximum.x, box.maximum.y, box.maximum.z]).toEqual([501, 4, 501]);
  });

  it('replaces every shade, holding each to 0 to 1', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    expect(w.grids.setShade('g', bytes([0.5, -3, 9, NaN]))).toBe(true);
    expect(w.shadesOf('g')).toEqual([0.5, 0, 1, 0]);
    expect(w.grids.setShade('g', bytes([1, 0.75, 0.25, 0]))).toBe(true);
    expect(w.shadesOf('g')).toEqual([1, 0.75, 0.25, 0]);
  });

  it('hands the engine the new numbers each time, so what is drawn is what was written', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    const update = vi.spyOn(w.meshOf('g'), 'updateVerticesData');
    w.grids.setShade('g', bytes([0.5, 0.5, 0.5, 0.5]));
    expect(update.mock.calls.map((c) => c[0])).toEqual(['color']);
    expect(Array.from(update.mock.calls[0]![1] as Float32Array).filter((_, i) => i % 4 === 0)).toEqual([0.5, 0.5, 0.5, 0.5]);
    w.grids.setPositions('g', bytes(sheet(2, 2, 3)));
    expect(update.mock.calls.map((c) => c[0])).toEqual(['color', 'position']);
    expect(Array.from(update.mock.calls[1]![1] as Float32Array)).toEqual(Array.from(sheet(2, 2, 3)));
    // A refused array reaches the engine not at all.
    w.grids.setShade('g', bytes([1, 1, 1]));
    w.grids.setPositions('g', bytes([1, 2, 3]));
    expect(update.mock.calls.length).toBe(2);
  });

  it('refuses places of the wrong length, and changes nothing', () => {
    const w = world();
    w.grids.create({ columns: 3, rows: 2 }, bytes(sheet(3, 2)), undefined, w.entity('g'));
    for (const wrong of [sheet(3, 1), sheet(3, 3), new Float32Array(0), new Float32Array(17), new Float32Array(19)]) {
      expect(w.grids.setPositions('g', bytes(wrong)), `${wrong.length} numbers`).toBe(false);
    }
    expect(w.grids.setPositions('g', new Uint8Array(71))).toBe(false);
    expect(w.grids.setPositions('g', null)).toBe(false);
    expect(w.positionsOf('g')).toEqual(Array.from(sheet(3, 2)));
  });

  it('refuses a place that is not a finite number, and changes nothing', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    for (const bad of [NaN, Infinity, -Infinity]) {
      const places = sheet(2, 2, 5);
      places[7] = bad;
      expect(w.grids.setPositions('g', bytes(places)), String(bad)).toBe(false);
    }
    expect(w.positionsOf('g')).toEqual(Array.from(sheet(2, 2)));
  });

  it('refuses shades of the wrong length, and changes nothing', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), bytes([0.1, 0.2, 0.3, 0.4].map(Math.fround)), w.entity('g'));
    const before = w.shadesOf('g');
    for (const wrong of [new Float32Array(3), new Float32Array(5), new Float32Array(12), new Float32Array(0)]) {
      expect(w.grids.setShade('g', bytes(wrong)), `${wrong.length} numbers`).toBe(false);
    }
    expect(w.grids.setShade('g', null)).toBe(false);
    expect(w.shadesOf('g')).toEqual(before);
  });

  it('says once, for each grid, what was wrong with an array it refused', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    for (let i = 0; i < 5; i++) w.grids.setPositions('g', bytes([1, 2, 3]));
    expect(w.warnings.length).toBe(1);
    expect(w.warnings[0]).toContain('12');
  });

  it('answers false for an entity that is no grid, and for none', () => {
    const w = world();
    w.entity('box')();
    expect(w.grids.setPositions('box', bytes(sheet(2, 2)))).toBe(false);
    expect(w.grids.setShade('box', bytes([1, 1, 1, 1]))).toBe(false);
    expect(w.grids.setPositions('nobody', bytes(sheet(2, 2)))).toBe(false);
  });
});

describe('a grid’s bounds', () => {
  it('takes 2 to the most points a side, and no other count', () => {
    const w = world();
    const most = GRID_LIMITS.side;
    expect(most).toBeGreaterThanOrEqual(1025);
    expect(w.grids.create({ columns: most, rows: 2 }, bytes(sheet(most, 2)), undefined, w.entity('wide'))).toBe('wide');
    expect(w.grids.create({ columns: 2, rows: most }, bytes(sheet(2, most)), undefined, w.entity('deep'))).toBe('deep');
    const made: string[] = [];
    const count = (): string => {
      made.push('x');
      return 'x';
    };
    for (const [columns, rows] of [[1, 2], [2, 1], [0, 0], [most + 1, 2], [2, most + 1], [2.5, 2], [-3, 2], ['3', 2], [NaN, 2], [null, 2]] as const) {
      const n = typeof columns === 'number' && Number.isFinite(columns) && columns > 0 ? Math.floor(columns) * rows : 4;
      expect(w.grids.create({ columns, rows }, bytes(new Float32Array(n * 3)), undefined, count), `${String(columns)} by ${rows}`).toBeNull();
    }
    // Refused before an entity is made for it.
    expect(made).toEqual([]);
    expect(w.warnings.length).toBe(10);
  });

  it('takes a grid of 513 by 513', () => {
    const w = world();
    expect(w.grids.create({ columns: 513, rows: 513 }, bytes(sheet(513, 513)), undefined, w.entity('moon'))).toBe('moon');
    expect(w.meshOf('moon').getTotalVertices()).toBe(263_169);
    expect(w.meshOf('moon').getTotalIndices()).toBe(524_288 * 3);
  });

  it('is not made from places of the wrong length, places that are not numbers, or shades of the wrong length', () => {
    const w = world();
    const never = (): string => {
      throw new Error('an entity was made for a grid that was refused');
    };
    expect(w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 3)), undefined, never)).toBeNull();
    expect(w.grids.create({ columns: 2, rows: 2 }, null, undefined, never)).toBeNull();
    const bad = sheet(2, 2);
    bad[4] = NaN;
    expect(w.grids.create({ columns: 2, rows: 2 }, bytes(bad), undefined, never)).toBeNull();
    expect(w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), bytes([1, 1, 1]), never)).toBeNull();
    expect(w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), null, never)).toBeNull();
    expect(w.grids.create(null, bytes(sheet(2, 2)), undefined, never)).toBeNull();
    expect(w.warnings.length).toBe(6);
  });

  it('holds a world to a total of points across its grids, and gives a deleted grid’s points back', () => {
    const w = world();
    const side = 1024;
    const each = side * side;
    const fit = Math.floor(GRID_LIMITS.worldPoints / each);
    expect(fit).toBeGreaterThanOrEqual(1);
    expect(GRID_LIMITS.worldPoints).toBeGreaterThanOrEqual(3 * 513 * 513);
    const places = bytes(sheet(side, side));
    for (let i = 0; i < fit; i++) expect(w.grids.create({ columns: side, rows: side }, places, undefined, w.entity(`g${i}`))).toBe(`g${i}`);
    const left = GRID_LIMITS.worldPoints - fit * each;
    const over = Math.max(2, Math.floor(left / 2) + 1);
    const never = (): string => {
      throw new Error('an entity was made for a grid past the world’s total');
    };
    expect(w.grids.create({ columns: 2, rows: over }, bytes(sheet(2, over)), undefined, never)).toBeNull();
    expect(w.warnings.at(-1)).toContain(String(GRID_LIMITS.worldPoints));
    expect(w.api.delete('g0')).toBe(true);
    expect(w.grids.create({ columns: 2, rows: over }, bytes(sheet(2, over)), undefined, w.entity('after'))).toBe('after');
  });

  it('holds a world to a number of grids', () => {
    const w = world();
    const places = bytes(sheet(2, 2));
    for (let i = 0; i < GRID_LIMITS.grids; i++) expect(w.grids.create({ columns: 2, rows: 2 }, places, undefined, w.entity(`g${i}`))).toBe(`g${i}`);
    expect(w.grids.create({ columns: 2, rows: 2 }, places, undefined, w.entity('one-more'))).toBeNull();
    expect(w.api.get('one-more')).toBeNull();
  });
});

describe('a grid among the world’s other things', () => {
  it('is never solid, whatever is asked of its entity', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    w.api.setVisibility('g', true);
    const mesh = w.meshOf('g');
    expect(mesh.checkCollisions).toBe(false);
    w.api.entitySetSolid('g', true);
    mesh.checkCollisions = true;
    expect(mesh.checkCollisions).toBe(false);
    expect(w.reg.walkableMeshes()).not.toContain(mesh);
    expect(mesh.isPickable).toBe(false);
  });

  it('is no part of a model: no node name reaches it', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    expect(createModelNodes((id) => w.api.entityModel!(id)).names('g')).toEqual([]);
  });

  it('is shown and hidden with its entity, which starts hidden as every entity a script makes does', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    expect(w.meshOf('g').isEnabled()).toBe(false);
    w.api.setVisibility('g', true);
    expect(w.meshOf('g').isEnabled()).toBe(true);
  });

  it('goes with its entity, its surface and its material with it', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    const mesh = w.meshOf('g');
    const material = mesh.material!;
    const materials = w.scene.materials.length;
    expect(w.api.delete('g')).toBe(true);
    expect(mesh.isDisposed()).toBe(true);
    expect(w.scene.materials).not.toContain(material);
    expect(w.scene.materials.length).toBe(materials - 1);
    expect(w.grids.setPositions('g', bytes(sheet(2, 2)))).toBe(false);
  });

  it('is replaced with its entity when a second grid is made under the same id', () => {
    const w = world();
    w.grids.create({ columns: 2, rows: 2 }, bytes(sheet(2, 2)), undefined, w.entity('g'));
    const first = w.meshOf('g');
    w.grids.create({ columns: 3, rows: 3 }, bytes(sheet(3, 3)), undefined, w.entity('g'));
    expect(first.isDisposed()).toBe(true);
    expect(w.meshOf('g').getTotalVertices()).toBe(9);
    expect(w.grids.setPositions('g', bytes(sheet(3, 3, 4)))).toBe(true);
    expect(w.grids.setPositions('g', bytes(sheet(2, 2, 4)))).toBe(false);
  });
});

describe('from a script', () => {
  let baseModule: QuickJSWASMModule;
  beforeAll(async () => {
    baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
  });
  function scripted(body: (value: (code: string) => unknown, w: ReturnType<typeof world>, sandbox: Sandbox, warnings: string[]) => void): void {
    const w = world();
    const warnings: string[] = [];
    const sandbox: Sandbox = createSandboxFromModule(new TestQuickJSWASMModule(baseModule), { entityApi: w.api, warn: (m) => warnings.push(m) });
    try {
      const failed = sandbox.runScript(
        `function sheet(columns, rows, y) {
           var out = new Float32Array(columns * rows * 3);
           for (var r = 0; r < rows; r++) for (var c = 0; c < columns; c++) {
             var i = (r * columns + c) * 3; out[i] = c; out[i + 1] = y; out[i + 2] = r;
           }
           return out;
         }`,
        's.js',
      );
      expect(failed).toBeNull();
      body(
        (code) => {
          const r = sandbox.evaluate(code);
          expect(r.ok, `${code}: ${JSON.stringify(r)}`).toBe(true);
          return (r as { value: unknown }).value;
        },
        w,
        sandbox,
        warnings,
      );
    } finally {
      sandbox.dispose();
    }
  }

  it('MeshEntity.CreateGrid makes the entity where it is put, hidden, and tells onLoaded on a later tick', () => {
    scripted((value, w, sandbox) => {
      value(`var loaded = null;
             var ground = MeshEntity.CreateGrid(null, { columns: 3, rows: 2, positions: sheet(3, 2, 0), color: new Color(0.5, 0.5, 0.5, 1) },
               new Vector3(1, 2, 3), Quaternion.identity, 'ground', function (e) { loaded = e; });
             0`);
      expect(value('ground instanceof BaseEntity')).toBe(true);
      expect(value('ground.GetPosition(false).y')).toBe(2);
      expect(w.positionsOf('ground')).toEqual(Array.from(sheet(3, 2)));
      expect(value('ground.GetVisibility()')).toBe(false);
      expect(value('loaded')).toBeNull();
      sandbox.tick(16);
      expect(value('loaded === ground')).toBe(true);
      expect(value('ground.SetVisibility(true)')).toBe(true);
      expect(w.meshOf('ground').isEnabled()).toBe(true);
    });
  });

  it('is put under a parent entity when one is given', () => {
    scripted((value, w) => {
      value(`var carrier = ContainerEntity.Create(null, new Vector3(10, 0, 0), Quaternion.identity, null, false, null, 'carrier');
             var g = MeshEntity.CreateGrid(carrier, { columns: 2, rows: 2, positions: sheet(2, 2, 0) }, new Vector3(0, 0, 0), Quaternion.identity, 'g'); 0`);
      expect(w.api.getParent('g')).toBe('carrier');
    });
  });

  it('SetGridPositions and SetGridShade write the arrays’ own numbers, exactly', () => {
    scripted((value, w) => {
      value(`var g = MeshEntity.CreateGrid(null, { columns: 3, rows: 2, positions: sheet(3, 2, 0), shade: new Float32Array([0, 0.25, 0.5, 0.75, 1, 1]) }, new Vector3(0, 0, 0), Quaternion.identity, 'g'); 0`);
      expect(w.shadesOf('g')).toEqual([0, 0.25, 0.5, 0.75, 1, 1]);
      expect(value('g.SetGridPositions(sheet(3, 2, 0.1))')).toBe(true);
      expect(w.positionsOf('g')).toEqual(Array.from(sheet(3, 2, 0.1)));
      expect(value('g.SetGridShade(new Float32Array([1, 0.5, 0.25, 0.125, 0, 1]))')).toBe(true);
      expect(w.shadesOf('g')).toEqual([1, 0.5, 0.25, 0.125, 0, 1]);
    });
  });

  it('takes a view onto part of a larger buffer, and reads only that part', () => {
    scripted((value, w) => {
      value(`var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: sheet(2, 2, 0) }, new Vector3(0, 0, 0), Quaternion.identity, 'g');
             var big = new Float32Array(40); for (var i = 0; i < 40; i++) big[i] = i;
             0`);
      expect(value('g.SetGridPositions(big.subarray(5, 17))')).toBe(true);
      expect(w.positionsOf('g')).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
      expect(value('g.SetGridShade(new Float32Array(big.buffer, 8, 4))')).toBe(true);
      expect(w.shadesOf('g')).toEqual([1, 1, 1, 1]);
      expect(value('g.SetGridShade(new Float32Array([0.5, 0.5, 0.5, 0.5]).subarray(0))')).toBe(true);
      expect(w.shadesOf('g')).toEqual([0.5, 0.5, 0.5, 0.5]);
    });
  });

  it('refuses a wrong length, a list that is no Float32Array, and anything else, with false and nothing changed', () => {
    scripted((value, w, _sandbox, warnings) => {
      value(`var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: sheet(2, 2, 0) }, new Vector3(0, 0, 0), Quaternion.identity, 'g'); 0`);
      for (const wrong of ['sheet(2, 3, 1)', 'sheet(2, 1, 1)', '[1,2,3,4,5,6,7,8,9,10,11,12]', 'new Float64Array(12)', 'new Uint8Array(48)', 'sheet(2, 2, 1).buffer', 'null', 'undefined', '"abc"', '{ length: 12, buffer: 1, byteOffset: 0 }']) {
        expect(value(`g.SetGridPositions(${wrong})`), wrong).toBe(false);
      }
      for (const wrong of ['new Float32Array(3)', 'new Float32Array(12)', '[1, 1, 1, 1]', 'null']) expect(value(`g.SetGridShade(${wrong})`), wrong).toBe(false);
      expect(w.positionsOf('g')).toEqual(Array.from(sheet(2, 2)));
      expect(w.shadesOf('g')).toEqual([1, 1, 1, 1]);
      expect(warnings.filter((m) => m.includes('grid')).length).toBe(1);
    });
  });

  it('CreateGrid answers null, and makes no entity, for a grid past the bounds or with the wrong arrays', () => {
    scripted((value, w, _sandbox, warnings) => {
      for (const grid of [
        '{ columns: 1, rows: 2, positions: sheet(1, 2, 0) }',
        `{ columns: ${GRID_LIMITS.side + 1}, rows: 2, positions: sheet(${GRID_LIMITS.side + 1}, 2, 0) }`,
        '{ columns: 2, rows: 2, positions: sheet(2, 3, 0) }',
        '{ columns: 2, rows: 2, positions: [0,0,0, 1,0,0, 0,0,1, 1,0,1] }',
        '{ columns: 2, rows: 2 }',
        '{ columns: 2, rows: 2, positions: sheet(2, 2, 0), shade: [1, 1, 1, 1] }',
        '{ columns: 2, rows: 2, positions: sheet(2, 2, 0), shade: new Float32Array(5) }',
        'null',
        '7',
      ]) {
        expect(value(`MeshEntity.CreateGrid(null, ${grid}, new Vector3(0, 0, 0), Quaternion.identity, 'bad')`), grid).toBeNull();
      }
      expect(w.api.get('bad')).toBeNull();
      expect(w.api.getAll()).toEqual([]);
      expect(warnings.length).toBe(9);
      expect(warnings.every((m) => m.startsWith('[webverse] grid:'))).toBe(true);
    });
  });

  it('a grid a refused create asked onLoaded for never calls it', () => {
    scripted((value, _w, sandbox) => {
      value(`var called = 0; MeshEntity.CreateGrid(null, { columns: 1, rows: 1, positions: new Float32Array(3) }, null, null, null, function () { called++; }); 0`);
      sandbox.tick(16);
      sandbox.tick(16);
      expect(value('called')).toBe(0);
    });
  });

  it('carries a grid of 513 by 513 across whole, there and again', () => {
    scripted((value, w) => {
      value(`var places = sheet(513, 513, 0);
             var moon = MeshEntity.CreateGrid(null, { columns: 513, rows: 513, positions: places }, new Vector3(0, 0, 0), Quaternion.identity, 'moon'); 0`);
      expect(w.meshOf('moon').getTotalVertices()).toBe(263_169);
      value('for (var i = 1; i < places.length; i += 3) places[i] = (i % 1000) / 8; 0');
      expect(value('moon.SetGridPositions(places)')).toBe(true);
      const drawn = w.meshOf('moon').getVerticesData(VertexBuffer.PositionKind)!;
      expect(drawn.length).toBe(789_507);
      for (const i of [1, 4, 300_001, 789_505]) expect(drawn[i], String(i)).toBe((i % 1000) / 8);
      expect([drawn[789_504], drawn[789_506]]).toEqual([512, 512]);
      value('var shade = new Float32Array(263169); for (var i = 0; i < shade.length; i++) shade[i] = (i % 5) / 4; 0');
      expect(value('moon.SetGridShade(shade)')).toBe(true);
      const colors = w.meshOf('moon').getVerticesData(VertexBuffer.ColorKind)!;
      for (const i of [0, 1, 2, 3, 4, 263_168]) expect(colors[i * 4], String(i)).toBe((i % 5) / 4);
    });
  });

  it('Delete takes the surface with the entity, and the handle then answers false', () => {
    scripted((value, w) => {
      value(`var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: sheet(2, 2, 0) }, new Vector3(0, 0, 0), Quaternion.identity, 'g'); 0`);
      const mesh = w.meshOf('g');
      expect(value('g.Delete()')).toBe(true);
      expect(mesh.isDisposed()).toBe(true);
      expect(value('g.SetGridPositions(sheet(2, 2, 1))')).toBe(false);
      expect(value('g.SetGridShade(new Float32Array(4))')).toBe(false);
    });
  });

  it('on any other entity the two calls answer false', () => {
    scripted((value) => {
      value(`var box = ContainerEntity.Create(null, new Vector3(0, 0, 0), Quaternion.identity, null, false, null, 'box'); 0`);
      expect(value('box.SetGridPositions(sheet(2, 2, 0))')).toBe(false);
      expect(value('box.SetGridShade(new Float32Array(4))')).toBe(false);
    });
  });

  it('leaves no handle of the sandbox’s held when a world’s scripts are done', () => {
    // The leak-tracking module throws from dispose when a handle was left alive.
    scripted((value) => {
      value(`var g = MeshEntity.CreateGrid(null, { columns: 2, rows: 2, positions: sheet(2, 2, 0), shade: new Float32Array(4) }, new Vector3(0, 0, 0), Quaternion.identity, 'g');
             g.SetGridPositions(sheet(2, 2, 1)); g.SetGridShade(new Float32Array(4)); g.SetGridPositions(null); 0`);
    });
  });
});
