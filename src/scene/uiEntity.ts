// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * World-space UI entity builders.
 *
 * Renders the "parsed, minimal render" UI tier as WORLD-SPACE
 * textured planes: `text` via a Babylon DynamicTexture (canvas-2D drawText),
 * `image` via a Texture from the resolved URL, `button` as an interactive
 * (pickable) colored plane, all children of a `canvas` FRAME node placed
 * proportionally by `canvastransform` (position-percent / size-percent / align
 * / stretch-to-parent). Deliberately LIGHTWEIGHT — no @babylonjs/gui /
 * AdvancedDynamicTexture, to keep the bundle small.
 *
 * WORLD-SPACE vs SCREEN-SPACE: VEML markup carries NO signal to tell them
 * apart, so the shell renders every VEML canvas WORLD-SPACE and does not
 * offer a screen-space overlay for VEML canvases.
 *
 * ON-CLICK: the builder does NOT execute a `button`'s `on-click-event`; it
 * records it on the result, and the world session wires it to the script
 * runtime. The plane is pickable (the affordance).
 *
 * NON-WALKABLE: UI planes are signage, not ground. They register WITHOUT
 * `meshes` (so EntityRegistry.walkableMeshes() excludes them) and set no
 * checkCollisions; disposal is owned via rootNode + materials + textures.
 *
 * Materials/textures come from src/engine/shaderImports.ts ONLY (the shader
 * manifest invariant — a direct @babylonjs/core/Materials import fails lint).
 * Under headless jsdom the canvas-2D context is null (no `canvas` package), so
 * every context op is guarded: the texture + material wiring still stands
 * (asserted in the unit tier); real glyph pixels render in the browser (e2e).
 */
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type {
  VemlButtonEntity,
  VemlCanvasTransform,
  VemlImageEntity,
  VemlTextEntity,
} from '../veml/documentModel';
import { StandardMaterial, Texture, DynamicTexture } from '../engine/shaderImports';
import { fetchedUrl, isHeld } from '../net/worldRequests';
import { log } from '../logging/runtimeLog';
import { parseVemlColor } from './primitives';
import { SHELL_INTERFACE_MASK } from './cameras/cameraLayers';
import { estimateTextWidthPx, NAME_LABEL, nameLabelLayout, paintNameLabel, type LabelContext, type NameLabelLayout } from './nameLabel';

/** DynamicTexture backing-canvas resolution for a text plane (modest). */
export const DEFAULT_TEXTURE_PX: Readonly<{ width: number; height: number }> = {
  width: 512,
  height: 256,
};
/** Defensive font size when `font-size` is somehow absent (XSD makes it required). */
export const DEFAULT_FONT_SIZE = 32;
/** Neutral button fill when no `color` is authored. */
export const DEFAULT_BUTTON_COLOR = '#808080';
/**
 * The input-field background fill (a light neutral) for a script
 * `InputEntity`, which the shell DEGRADES to a text-field-shaped text plane
 * (there is no live world-space keyboard-capture widget). Used to tint
 * the field so it reads as an input affordance vs a bare text label.
 */
export const DEFAULT_INPUT_COLOR = '#f0f0f0';
/** Per-child z separation to avoid coplanar z-fighting between UI planes. */
const CHILD_Z_STEP = 0.001;

/** Result of building a UI plane — the caller registers these for disposal. */
export interface UiPlaneBuild {
  mesh: Mesh;
  /** The StandardMaterial owned by the plane. */
  material: StandardMaterial;
  /** The DynamicTexture (text) or Texture (image) owned by the plane, if any. */
  texture?: DynamicTexture | Texture;
  /** Parsed `on-click-event` (button only; the world session wires it). */
  onClickEvent?: string;
}

// ---------------------------------------------------------------------------
// Canvas frame.
// ---------------------------------------------------------------------------

/**
 * The canvas FRAME: an invisible TransformNode (no mesh — a `canvas` has no
 * color/image to draw). Its OWN transform (a scaletransform/sizetransform,
 * applied by the caller) sizes/places the frame in the world; children place
 * within the frame's LOCAL unit rect ([-0.5..0.5] in local XY). Registered as
 * an entity with rootNode = this node (no meshes → not walkable).
 */
export function createCanvasFrame(tag: string, scene: Scene): TransformNode {
  return new TransformNode(`canvas:${tag}`, scene);
}

// ---------------------------------------------------------------------------
// VEML color -> CSS rgba() for the 2D context.
// ---------------------------------------------------------------------------

function vemlColorToCss(value: string | undefined): string {
  const { color, alpha } = parseVemlColor(value);
  const to255 = (c: number): number => Math.round(Math.max(0, Math.min(1, c)) * 255);
  return `rgba(${to255(color.r)},${to255(color.g)},${to255(color.b)},${alpha})`;
}

// ---------------------------------------------------------------------------
// text -> DynamicTexture plane.
// ---------------------------------------------------------------------------

/**
 * Build a `text` entity as a plane whose emissive material shows a
 * DynamicTexture drawn with the authored font-size / color / alignment /
 * bold / italic. Emissive + disableLighting so signage is legible regardless
 * of world lighting; double-sided so it reads from behind.
 */
/**
 * Draw the authored text (font-size / color / alignment / bold /
 * italic) onto a DynamicTexture's backing canvas. EXTRACTED from
 * `createTextPlane` so BOTH the initial build AND the script `TextEntity.SetText`
 * redraw call the SAME function — a single-source guarantee that create-draw and
 * set-draw cannot diverge. Guarded: jsdom's 2D context is null (no `canvas`
 * pkg); the browser draws real glyph pixels (asserted in the e2e tier).
 */
export function drawTextPlane(texture: DynamicTexture, entity: VemlTextEntity): void {
  const { width, height } = DEFAULT_TEXTURE_PX;
  const fontSize = entity.fontSize ?? DEFAULT_FONT_SIZE;
  const fontFamily = entity.font ?? 'sans-serif';
  const font = `${entity.bold ? 'bold ' : ''}${entity.italic ? 'italic ' : ''}${fontSize}px ${fontFamily}`;
  const hAlign = entity.textAlignHorizontal ?? 'center';
  const vAlign = entity.textAlignVertical ?? 'center';

  const ctx = texture.getContext() as CanvasRenderingContext2D | null;
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = vemlColorToCss(entity.color);
    ctx.font = font;
    ctx.textAlign = hAlign;
    ctx.textBaseline = vAlign === 'center' ? 'middle' : vAlign;
    const x = hAlign === 'left' ? 8 : hAlign === 'right' ? width - 8 : width / 2;
    const y = vAlign === 'top' ? 8 : vAlign === 'bottom' ? height - 8 : height / 2;
    // text-wrap is parsed; the minimal tier draws a single line (no reflow).
    ctx.fillText(entity.text ?? '', x, y);
  }
  texture.update(false);
}

export function createTextPlane(entity: VemlTextEntity, scene: Scene): UiPlaneBuild {
  const tag = entity.tag ?? 'text';
  const mesh = CreatePlane(`text:${tag}`, { size: 1 }, scene);
  const { width, height } = DEFAULT_TEXTURE_PX;
  const texture = new DynamicTexture(`text:${tag}:tex`, { width, height }, scene, false);
  texture.hasAlpha = true;

  drawTextPlane(texture, entity);

  const material = new StandardMaterial(`text:${tag}:mat`, scene);
  material.emissiveTexture = texture;
  material.diffuseTexture = texture; // supplies the alpha channel
  material.useAlphaFromDiffuseTexture = true;
  material.disableLighting = true;
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isPickable = false; // signage is not interactive (button is)

  return { mesh, material, texture };
}

/**
 * A person's name label: a texture and a plane sized to the name, the
 * name on a dark pill (nameLabel.ts). The width is measured with a real 2D
 * context where there is one, estimated where there is not (a headless
 * engine; jsdom has no canvas), so the plane never clips the name. The
 * caller parents it, places it at `layout.centerY` and billboards it.
 */
export function createNameLabelPlane(
  id: string,
  text: string,
  scene: Scene,
): UiPlaneBuild & { texture: DynamicTexture; layout: NameLabelLayout } {
  let width = estimateTextWidthPx(text);
  try {
    const probe = globalThis.document?.createElement('canvas').getContext('2d');
    if (probe) {
      probe.font = NAME_LABEL.font;
      width = Math.ceil(probe.measureText(text).width);
    }
  } catch {
    /* no canvas: the estimate stands */
  }
  const layout = nameLabelLayout(width);
  const mesh = CreatePlane(`label:${id}`, { size: 1 }, scene);
  // A name over a head is the shell's, so a world's own camera never draws it.
  mesh.layerMask = SHELL_INTERFACE_MASK;
  mesh.scaling.set(layout.planeW, layout.planeH, 1);
  const texture = new DynamicTexture(`label:${id}:tex`, { width: layout.texW, height: layout.texH }, scene, true);
  texture.hasAlpha = true;
  const ctx = texture.getContext() as unknown as LabelContext | null;
  if (ctx) paintNameLabel(ctx, text, layout);
  texture.update(false);

  const material = new StandardMaterial(`label:${id}:mat`, scene);
  material.emissiveTexture = texture;
  material.diffuseTexture = texture; // supplies the alpha channel
  material.useAlphaFromDiffuseTexture = true;
  material.disableLighting = true;
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.isPickable = false;
  return { mesh, material, texture, layout };
}

// ---------------------------------------------------------------------------
// image -> Texture plane.
// ---------------------------------------------------------------------------

/**
 * Build an `image` entity as a plane textured from `image-file`'s resolved URL
 * No image-file → a plain plane (no texture), never a crash. Emissive +
 * disableLighting, double-sided.
 */
export function createImagePlane(entity: VemlImageEntity, scene: Scene): UiPlaneBuild {
  const tag = entity.tag ?? 'image';
  const mesh = CreatePlane(`image:${tag}`, { size: 1 }, scene);
  const material = new StandardMaterial(`image:${tag}:mat`, scene);
  material.disableLighting = true;
  material.backFaceCulling = false;

  let texture: Texture | undefined;
  if (entity.imageFile !== undefined) {
    const url = entity.imageFile.resolved;
    // Babylon is never given the address to fetch: the browser would ask for
    // it with the page's cookies. The bytes are fetched under the world's
    // rules and the texture, empty until then, is pointed at them.
    const picture = (texture = new Texture(isHeld(url) ? url : null, scene));
    if (!isHeld(url)) {
      fetchedUrl(scene, url).then(
        (address) => {
          // Gone before its picture came: nothing to draw it on.
          if (!picture.getScene()) return URL.revokeObjectURL(address);
          picture.onDisposeObservable.add(() => URL.revokeObjectURL(address));
          picture.updateURL(address);
        },
        (err) => {
          // Drawn without its picture, and not waited for.
          picture.isBlocking = false;
          log.warn(`[webverse] image '${tag}' failed to load ${url}:`, err);
        },
      );
    }
    texture.hasAlpha = true;
    material.emissiveTexture = texture;
    material.diffuseTexture = texture;
    material.useAlphaFromDiffuseTexture = true;
  }
  mesh.material = material;
  mesh.isPickable = false;

  return { mesh, material, texture };
}

// ---------------------------------------------------------------------------
// button -> pickable colored plane.
// ---------------------------------------------------------------------------

/**
 * Build a `button` entity as a colored, PICKABLE plane. `on-click-event` is
 * PARSED and RECORDED on the result but NOT executed here — the world session
 * runs it. No scene pointer observer is wired here (it would also be a
 * disposal liability); pickability is the affordance.
 */
export function createButtonPlane(entity: VemlButtonEntity, scene: Scene): UiPlaneBuild {
  const tag = entity.tag ?? 'button';
  const mesh = CreatePlane(`button:${tag}`, { size: 1 }, scene);
  const material = new StandardMaterial(`button:${tag}:mat`, scene);
  const { color, alpha } = parseVemlColor(entity.color ?? DEFAULT_BUTTON_COLOR);
  material.emissiveColor = color;
  material.disableLighting = true;
  material.backFaceCulling = false;
  if (alpha < 1) material.alpha = alpha;
  mesh.material = material;
  mesh.isPickable = true; // the interactive affordance (the click runs elsewhere)

  return { mesh, material, onClickEvent: entity.onClickEvent };
}

// ---------------------------------------------------------------------------
// canvastransform proportional placement within the parent frame's unit rect.
// ---------------------------------------------------------------------------

/**
 * Place a UI child plane within its parent canvas frame's LOCAL unit rect
 * ([-0.5..0.5] in local XY) from a `canvastransform`:
 *  - size-percent (sx, sy) -> local scale (fraction of the unit rect).
 *  - position-percent (px, py) in [0,1] -> the anchor position in the rect,
 *    with the anchor chosen by align-horizontal/-vertical (default center).
 *  - stretch-to-parent -> fill the rect (scale 1,1 centered), overriding both.
 * A small per-child z step avoids coplanar z-fighting. This is the minimal,
 * proportional form of rect anchoring.
 *
 * `transform` undefined or non-canvas -> default placement (fill, centered):
 * lenient, so a UI element without a canvastransform still shows rather than
 * being skipped.
 */
export function placeUiChild(
  plane: Mesh,
  transform: VemlCanvasTransform | undefined,
  childIndex: number,
): void {
  const z = -CHILD_Z_STEP * (childIndex + 1);
  if (transform === undefined) {
    plane.scaling = new Vector3(1, 1, 1);
    plane.position = new Vector3(0, 0, z);
    return;
  }
  if (transform.stretchToParent === true) {
    plane.scaling = new Vector3(1, 1, 1);
    plane.position = new Vector3(0, 0, z);
    return;
  }
  const sx = transform.sizePercent.x;
  const sy = transform.sizePercent.y;
  plane.scaling = new Vector3(sx, sy, 1);

  // position-percent measured from the rect's top-left in UI convention:
  // x grows right, y grows DOWN. Local rect: x in [-0.5,0.5], y in [0.5,-0.5].
  let cx = transform.positionPercent.x - 0.5;
  let cy = 0.5 - transform.positionPercent.y;
  switch (transform.alignHorizontal) {
    case 'left':
      cx += sx / 2;
      break;
    case 'right':
      cx -= sx / 2;
      break;
    default:
      break; // center (or unset) — position-percent is the element center
  }
  switch (transform.alignVertical) {
    case 'top':
      cy -= sy / 2;
      break;
    case 'bottom':
      cy += sy / 2;
      break;
    default:
      break; // center (or unset)
  }
  plane.position = new Vector3(cx, cy, z);
}
