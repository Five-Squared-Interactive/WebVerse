// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tests: the world-space UI plane builders. Placement math
// (canvastransform -> local unit-rect position/scale), and the material/texture
// wiring for text (DynamicTexture), image (Texture), button (pickable colored
// plane). NullEngine for the scene; jsdom for a document (the DynamicTexture
// 2D context is null headless, so we assert wiring, not glyph pixels —
// "text plane differs from image plane" is proven here by texture CLASS).
import { describe, expect, it, vi } from 'vitest';
import { ANY_ORIGIN, createWorldRules, setWorldAccess } from '../../src/net/worldRequests';
import { log } from '../../src/logging/runtimeLog';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Texture, DynamicTexture } from '../../src/engine/shaderImports';
import {
  createTextPlane,
  createImagePlane,
  createButtonPlane,
  placeUiChild,
} from '../../src/scene/uiEntity';
import type {
  VemlButtonEntity,
  VemlCanvasTransform,
  VemlImageEntity,
  VemlResourceRef,
  VemlTextEntity,
} from '../../src/veml/documentModel';

function makeScene(): { scene: Scene; dispose(): void } {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  return { scene, dispose: () => engine.dispose() };
}

function ct(over: Partial<VemlCanvasTransform>): VemlCanvasTransform {
  return {
    kind: 'canvastransform',
    positionPercent: { x: 0.5, y: 0.5 },
    sizePercent: { x: 1, y: 1 },
    ...over,
  };
}

function textEntity(over: Partial<VemlTextEntity> = {}): VemlTextEntity {
  return { type: 'text', tag: 't', children: [], placementSockets: [], ...over };
}
function imageEntity(over: Partial<VemlImageEntity> = {}): VemlImageEntity {
  return { type: 'image', tag: 'i', children: [], placementSockets: [], ...over };
}
function buttonEntity(over: Partial<VemlButtonEntity> = {}): VemlButtonEntity {
  return { type: 'button', tag: 'b', children: [], placementSockets: [], ...over };
}

describe('placeUiChild — canvas-transform proportional placement (Story 2.6 AC1/C.15)', () => {
  it('size-percent -> local scale; position-percent -> centered local position', () => {
    const w = makeScene();
    const plane = CreatePlane('p', { size: 1 }, w.scene);
    placeUiChild(plane, ct({ positionPercent: { x: 0.5, y: 0.25 }, sizePercent: { x: 0.8, y: 0.2 } }), 0);
    expect(plane.scaling.x).toBeCloseTo(0.8);
    expect(plane.scaling.y).toBeCloseTo(0.2);
    expect(plane.position.x).toBeCloseTo(0); // 0.5 - 0.5
    expect(plane.position.y).toBeCloseTo(0.25); // 0.5 - 0.25
    expect(plane.position.z).toBeCloseTo(-0.001); // childIndex 0
    w.dispose();
  });

  it('align left/top offsets the anchor by half the element size', () => {
    const w = makeScene();
    const plane = CreatePlane('p', { size: 1 }, w.scene);
    placeUiChild(
      plane,
      ct({
        positionPercent: { x: 0.5, y: 0.5 },
        sizePercent: { x: 0.4, y: 0.2 },
        alignHorizontal: 'left',
        alignVertical: 'top',
      }),
      1,
    );
    expect(plane.position.x).toBeCloseTo(0.2); // (0.5-0.5) + 0.4/2
    expect(plane.position.y).toBeCloseTo(-0.1); // (0.5-0.5) - 0.2/2
    expect(plane.position.z).toBeCloseTo(-0.002); // childIndex 1
    w.dispose();
  });

  it('stretch-to-parent fills the rect (scale 1,1 centered), overriding percents', () => {
    const w = makeScene();
    const plane = CreatePlane('p', { size: 1 }, w.scene);
    placeUiChild(
      plane,
      ct({ positionPercent: { x: 0.1, y: 0.9 }, sizePercent: { x: 0.2, y: 0.2 }, stretchToParent: true }),
      0,
    );
    expect(plane.scaling.x).toBeCloseTo(1);
    expect(plane.scaling.y).toBeCloseTo(1);
    expect(plane.position.x).toBeCloseTo(0);
    expect(plane.position.y).toBeCloseTo(0);
    w.dispose();
  });

  it('undefined transform -> default centered fill', () => {
    const w = makeScene();
    const plane = CreatePlane('p', { size: 1 }, w.scene);
    placeUiChild(plane, undefined, 0);
    expect(plane.scaling.x).toBeCloseTo(1);
    expect(plane.scaling.y).toBeCloseTo(1);
    expect(plane.position.x).toBeCloseTo(0);
    expect(plane.position.y).toBeCloseTo(0);
    w.dispose();
  });
});

describe('createTextPlane — DynamicTexture emissive plane (C.16)', () => {
  it('wires a DynamicTexture onto an unlit, double-sided material', () => {
    const w = makeScene();
    const build = createTextPlane(
      textEntity({ text: 'Hello', fontSize: 40, color: '#ff0000ff', textAlignHorizontal: 'left' }),
      w.scene,
    );
    expect(build.texture).toBeInstanceOf(DynamicTexture);
    expect(build.material.emissiveTexture).toBe(build.texture);
    expect(build.material.disableLighting).toBe(true);
    expect(build.material.backFaceCulling).toBe(false);
    expect(build.material.useAlphaFromDiffuseTexture).toBe(true);
    expect(build.mesh.isPickable).toBe(false);
    w.dispose();
  });
});

describe('createImagePlane — Texture from resolved URL (C.17)', () => {
  it('applies a Texture when image-file is present', () => {
    const w = makeScene();
    const imageFile: VemlResourceRef = {
      raw: 'assets/ui-label.png',
      resolved: 'https://worlds.example.com/demo/assets/ui-label.png',
    };
    const build = createImagePlane(imageEntity({ imageFile }), w.scene);
    expect(build.texture).toBeInstanceOf(Texture);
    expect(build.material.emissiveTexture).toBe(build.texture);
    expect(build.material.disableLighting).toBe(true);
    w.dispose();
  });

  it('asks for the picture as the world may ask, and never hands Babylon the address to fetch itself', async () => {
    const w = makeScene();
    const resolved = 'https://evil.example/w/sign.png';
    const calls: Array<{ url: string; credentials: RequestCredentials | undefined }> = [];
    setWorldAccess(
      w.scene,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w/world.veml', (async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        calls.push({ url: String(input), credentials: init?.credentials });
        return new Response('png-bytes', { status: 200 });
      }) as typeof fetch),
    );
    // jsdom has no object URLs of its own.
    const letGo = vi.fn();
    Object.assign(URL, { createObjectURL: () => 'blob:https://client.example/held-1', revokeObjectURL: letGo });

    const build = createImagePlane(imageEntity({ imageFile: { raw: 'sign.png', resolved } }), w.scene);

    expect(build.texture).toBeInstanceOf(Texture);
    expect(build.texture!.url).not.toBe(resolved);
    await vi.waitFor(() => expect(build.texture!.url).toBe('blob:https://client.example/held-1'));
    expect(calls).toEqual([{ url: resolved, credentials: 'omit' }]);
    build.texture!.dispose();
    expect(letGo).toHaveBeenCalledWith('blob:https://client.example/held-1');
    w.dispose();
  });

  it('a picture on the page\'s own origin, named by a world from elsewhere, is not asked for: one line, an empty plane', async () => {
    const w = makeScene();
    const asked: string[] = [];
    setWorldAccess(
      w.scene,
      createWorldRules({ pageOrigin: 'https://client.example', worldOrigins: [ANY_ORIGIN] }).accessFor('https://evil.example/w/world.veml', (async (
        input: RequestInfo | URL,
      ) => {
        asked.push(String(input));
        return new Response('png-bytes', { status: 200 });
      }) as typeof fetch),
    );
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});
    const resolved = 'https://client.example/account/avatar.png';

    const build = createImagePlane(imageEntity({ tag: 'stolen', imageFile: { raw: resolved, resolved } }), w.scene);

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(String(warn.mock.calls[0]![0])).toContain('[webverse]');
    expect(String(warn.mock.calls[0]![0])).toContain(resolved);
    expect(asked).toEqual([]);
    expect(build.texture!.url).toBeFalsy();
    warn.mockRestore();
    w.dispose();
  });

  it('a picture written into the document itself is given to Babylon as it is', () => {
    const w = makeScene();
    const resolved = 'data:image/png;base64,iVBORw0KGgo=';
    const build = createImagePlane(imageEntity({ imageFile: { raw: resolved, resolved } }), w.scene);
    expect(build.texture!.url).toBe(resolved);
    w.dispose();
  });

  it('no image-file -> a plain plane with no texture (never a crash)', () => {
    const w = makeScene();
    const build = createImagePlane(imageEntity(), w.scene);
    expect(build.texture).toBeUndefined();
    expect(build.material.emissiveTexture).toBeFalsy();
    w.dispose();
  });
});

describe('createButtonPlane — pickable colored plane, on-click recorded not executed (C.18)', () => {
  it('is pickable, colored from `color`, and records on-click-event without wiring it', () => {
    const w = makeScene();
    const build = createButtonPlane(
      buttonEntity({ color: '#3c7ad2ff', onClickEvent: 'enterWorld()' }),
      w.scene,
    );
    expect(build.mesh.isPickable).toBe(true);
    expect(build.material.emissiveColor.b).toBeGreaterThan(build.material.emissiveColor.r); // blue-ish
    expect(build.material.disableLighting).toBe(true);
    expect(build.onClickEvent).toBe('enterWorld()'); // recorded, not run here
    expect(build.texture).toBeUndefined();
    w.dispose();
  });
});

describe('a text plane materially DIFFERS from an image plane (AC1 acceptance)', () => {
  it('text carries a DynamicTexture; image carries a Texture', () => {
    const w = makeScene();
    const imageFile: VemlResourceRef = { raw: 'a.png', resolved: 'https://x/a.png' };
    const text = createTextPlane(textEntity({ text: 'A', fontSize: 24 }), w.scene);
    const image = createImagePlane(imageEntity({ imageFile }), w.scene);
    expect(text.texture).toBeInstanceOf(DynamicTexture);
    expect(image.texture).toBeInstanceOf(Texture);
    expect(image.texture).not.toBeInstanceOf(DynamicTexture);
    w.dispose();
  });
});
