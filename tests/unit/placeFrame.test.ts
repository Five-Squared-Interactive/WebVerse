// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The frame that shows a world made from a file, asked to make it again with
 * the visitor's choices: it converts with exactly those options, keeps the
 * visitor where they stood, says where that is when asked, and builds a
 * Blender world again from Blender's own output without Blender.
 */
import { describe, expect, it } from 'vitest';
import { importModels, readImportHandoff } from '../../src/import/importHandoff';
import { mountImportFrame, type ConvertRequest, type VisitorPose } from '../../src/import/importFrame';
import { askPose, placeRequest, readPoseAnswer, type Pose } from '../../src/import/placeChoices';
import type { VemlParseResult } from '../../src/veml/parser';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const FILES = [
  { path: 'index.veml', bytes: bytes('<veml/>') },
  { path: 'assets/model.ab12.glb', bytes: bytes('glTF') },
];
const MODELS = [{ name: 'loft.glb', bytes: bytes('glTF') }];
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

function hostedFrame(o: { at?: Pose | null } = {}) {
  const portListeners: Array<(e: { data: unknown }) => void> = [];
  const onPort: unknown[] = [];
  const port = {
    postMessage: (m: unknown) => void onPort.push(m),
    addEventListener: (_: 'message', fn: (e: { data: unknown }) => void) => void portListeners.push(fn),
  };
  const requests: Array<{ models: string[]; request: ConvertRequest | undefined }> = [];
  const events: string[] = [];
  let at: Pose | null = o.at === undefined ? { x: 1, y: 0, z: 2, yawDeg: 45 } : o.at;
  const pose: VisitorPose = {
    read: () => at,
    put: (p) => {
      events.push(`put ${JSON.stringify(p)}`);
      at = p;
    },
  };
  const win = {
    location: { hostname: 'import.frames.example' },
    parent: { postMessage: () => undefined } as unknown,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  mountImportFrame(
    win,
    {
      loadWorld: async () => ({ ok: true }) as VemlParseResult,
      clearWorld: () => void events.push('cleared'),
      pose,
    },
    async () => 'https://import.frames.example/__import/ab12/index.veml',
    async (models, handBack, request) => {
      requests.push({ models: models.map((m) => m.name), request });
      // The world is opened, which takes the visitor to its start, then handed back.
      events.push('opened');
      at = { x: 0, y: 0, z: 10, yawDeg: 180 };
      handBack({ title: request?.title ?? 'Loft', files: FILES }, true);
    },
    async () => false,
    port,
  );
  const deliver = (data: unknown): void => portListeners.forEach((fn) => fn({ data }));
  return { requests, events, onPort, deliver, at: () => at };
}

describe('a rebuild with the visitor’s choices', () => {
  it('converts the same files with exactly the options asked for, under the name given', async () => {
    const f = hostedFrame();
    f.deliver(placeRequest(MODELS, { lighting: 'outdoor', proceduralSky: true, ground: true }, 'My Loft'));
    await settle();
    expect(f.requests).toEqual([{ models: ['loft.glb'], request: { options: { lighting: 'outdoor', proceduralSky: true, ground: true }, title: 'My Loft' } }]);
    expect(f.onPort.map((m) => readImportHandoff(m)?.title).filter(Boolean)).toEqual(['My Loft']);
  });

  it('a first hand-over of the files is not a rebuild, and asks for no options', async () => {
    const f = hostedFrame();
    f.deliver(importModels(MODELS));
    await settle();
    expect(f.requests).toEqual([{ models: ['loft.glb'], request: undefined }]);
    expect(f.events.filter((e) => e.startsWith('put'))).toEqual([]);
  });

  it('keeps the visitor where they stood, facing their way, once the rebuilt world is open', async () => {
    const f = hostedFrame({ at: { x: 3, y: 1, z: -2, yawDeg: 30 } });
    f.deliver(placeRequest(MODELS, { ground: true }, 'Loft'));
    await settle();
    expect(f.events).toEqual(['opened', `put ${JSON.stringify({ x: 3, y: 1, z: -2, yawDeg: 30 })}`]);
    expect(f.at()).toEqual({ x: 3, y: 1, z: -2, yawDeg: 30 });
  });

  it('a visitor who was nowhere yet is left at the world’s start', async () => {
    const f = hostedFrame({ at: null });
    f.deliver(placeRequest(MODELS, { ground: true }, 'Loft'));
    await settle();
    expect(f.events).toEqual(['opened']);
  });

  it('Start here keeps the view: the converter is asked to keep it, and the visitor is not moved after', async () => {
    const f = hostedFrame({ at: { x: 3, y: 1, z: -2, yawDeg: 30 } });
    f.deliver(placeRequest(MODELS, { entry: { position: { x: 3, y: 1, z: -2 }, yawDeg: 30 } }, 'Loft', undefined, true));
    await settle();
    expect(f.requests[0]?.request?.keepView).toBe(true);
    expect(f.events.filter((e) => e.startsWith('put'))).toEqual([]);
    expect(f.onPort.map((m) => readImportHandoff(m)?.title).filter(Boolean)).toEqual(['Loft']);
  });

  it('a .blend is built again from Blender’s output, which the frame is handed, and never refused for want of Blender', async () => {
    const f = hostedFrame();
    const blender = [
      { path: '/out/scene.glb', bytes: bytes('glTF') },
      { path: '/out/report.json', bytes: bytes('{}') },
    ];
    f.deliver(placeRequest([{ name: 'room.blend', bytes: new Uint8Array(0) }], { ground: true }, 'Room', blender));
    await settle();
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.models).toEqual(['room.blend']);
    expect(Object.keys(f.requests[0]!.request?.blender ?? {})).toEqual(['/out/scene.glb', '/out/report.json']);
  });
});

describe('where the visitor is, asked by the page around the frame', () => {
  it('answers on the port with their feet and the way they face', async () => {
    const f = hostedFrame({ at: { x: 1.25, y: 0.5, z: -3, yawDeg: 270 } });
    f.deliver(askPose());
    await settle();
    expect(f.onPort.map((m) => readPoseAnswer(m)).filter((p) => p !== undefined)).toEqual([{ x: 1.25, y: 0.5, z: -3, yawDeg: 270 }]);
  });

  it('answers none when the visitor is in no world yet', async () => {
    const f = hostedFrame({ at: null });
    f.deliver(askPose());
    await settle();
    expect(f.onPort.map((m) => readPoseAnswer(m)).filter((p) => p !== undefined)).toEqual([null]);
  });
});
