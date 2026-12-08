// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world may hold on the graphics card.
 *
 * Textures are kept in a model's file compressed and decoded on the card at
 * full size: a 2048-pixel texture is about 21 MB there, whatever it weighs in
 * the file. A world of large textures can ask for more than the device has,
 * and then the card stops drawing it. So each quality tier has a texture
 * ceiling, the largest side any texture is drawn at, and a budget for the whole
 * world; a device not known to have its own graphics card (an integrated one
 * shares the computer's memory, and a browser does not say how much a tab may
 * have) gets no more than the medium tier's, whatever it draws at.
 *
 * The ceiling is applied as each texture is decoded: the decoder is asked for
 * the smaller size directly, so the full-size picture never reaches the card.
 * The budget is planned per model before its textures decode
 * (textureBudgetPlan.ts, fetched with the first model): its largest textures,
 * whether inside the model or linked beside it, are halved first until the
 * world fits, and the console names the model.
 */
import type { QualityTier } from '../settings/quality';

const MB = 1024 * 1024;

export interface MemoryProfile {
  /** The largest side a texture is drawn at, in pixels; 0 for the device's own largest. */
  ceiling: number;
  /** What the world's textures and geometry may take on the card together. */
  budgetBytes: number;
}

const TIERS: Record<QualityTier, MemoryProfile> = {
  low: { ceiling: 1024, budgetBytes: 256 * MB },
  medium: { ceiling: 2048, budgetBytes: 1024 * MB },
  high: { ceiling: 0, budgetBytes: 2048 * MB },
  ultra: { ceiling: 0, budgetBytes: 2048 * MB },
};

/** The most a small device may hold on its card, whatever it draws at: a phone's tab is ended long before a gigabyte. */
const SMALL_BUDGET_BYTES = 512 * MB;
/** The largest side of a texture on a standalone headset: its two eye buffers take what a phone's screen does several times over. */
const HEADSET_CEILING = 1024;

/** What a w×h picture takes on the card unpacked: four bytes a pixel, and a third more for its smaller copies. */
export const onCardBytes = (w: number, h: number): number => Math.round((w * h * 4 * 4) / 3);

/**
 * The tier's profile. A device not known to have its own graphics card gets no more than medium's: its card's
 * memory may be the computer's own, and this page cannot always tell (WebGPU names a card only by an architecture,
 * so a strong card of its own can look no different). Of those, a small device (settings/quality.ts) gets half a
 * gigabyte at most, and a standalone headset, which is one, a lower ceiling still.
 */
export function memoryProfile(tier: QualityTier, ownCard: boolean, headset = false, small = headset): MemoryProfile {
  const p = TIERS[tier];
  if (ownCard) return { ...p };
  const m = TIERS.medium;
  const ceiling = p.ceiling === 0 ? m.ceiling : Math.min(p.ceiling, m.ceiling);
  return {
    ceiling: headset ? Math.min(ceiling, HEADSET_CEILING) : ceiling,
    budgetBytes: Math.min(p.budgetBytes, small || headset ? SMALL_BUDGET_BYTES : m.budgetBytes),
  };
}

interface Decodes {
  createImageBitmap(image: ImageBitmapSource, options?: ImageBitmapOptions): Promise<ImageBitmap>;
  getCaps(): { maxTextureSize: number };
}

/** An image's size from its first bytes (PNG, JPEG, WebP), or undefined when it cannot be read there. */
export function imageHeaderSize(b: Uint8Array): { w: number; h: number } | undefined {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50) return { w: dv.getUint32(16), h: dv.getUint32(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const m = b[i + 1]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: dv.getUint16(i + 7), h: dv.getUint16(i + 5) };
      i += 2 + dv.getUint16(i + 2);
    }
    return undefined;
  }
  if (b.length >= 30 && b[0] === 0x52 && b[8] === 0x57) {
    const kind = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
    if (kind === 'VP8 ') return { w: dv.getUint16(26, true) & 0x3fff, h: dv.getUint16(28, true) & 0x3fff };
    if (kind === 'VP8L') {
      const v = dv.getUint32(21, true);
      return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 };
    }
    if (kind === 'VP8X') return { w: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), h: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
  }
  return undefined;
}

/** The size a w×h texture is drawn at under a ceiling, keeping its shape. */
export function underCeiling(w: number, h: number, ceiling: number): { w: number; h: number } {
  if (ceiling <= 0 || (w <= ceiling && h <= ceiling)) return { w, h };
  const k = ceiling / Math.max(w, h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

export interface TextureBudgetHandle {
  /** Sizes planned for this model's textures, by their size in the file (`WxH`), as they are about to decode. */
  plan(sizes: ReadonlyMap<string, { w: number; h: number }>): void;
  /** The profile now in force. */
  profile(): MemoryProfile;
  /** A new world: nothing planned yet. */
  reset(): void;
}

/**
 * Decodes every texture no larger than the ceiling or the plan says, asking the decoder for that size directly, and
 * keeps the engine's own largest size at the ceiling for any path that resizes by it.
 */
export function installTextureBudget(engine: Decodes, profile: () => MemoryProfile): TextureBudgetHandle {
  const planned = new Map<string, { w: number; h: number }>();
  const caps = engine.getCaps();
  const deviceMax = caps.maxTextureSize;
  const keepCaps = (): void => {
    const c = profile().ceiling;
    caps.maxTextureSize = c > 0 ? Math.min(deviceMax, c) : deviceMax;
  };
  keepCaps();
  const decode = engine.createImageBitmap.bind(engine);
  engine.createImageBitmap = async (image, options) => {
    keepCaps();
    if (!(image instanceof Blob)) return decode(image, options);
    const size = imageHeaderSize(new Uint8Array(await image.slice(0, 65536).arrayBuffer()));
    if (!size) return decode(image, options);
    const fit = planned.get(`${size.w}x${size.h}`) ?? underCeiling(size.w, size.h, profile().ceiling);
    if (fit.w >= size.w && fit.h >= size.h) return decode(image, options);
    return decode(image, { ...options, resizeWidth: fit.w, resizeHeight: fit.h, resizeQuality: 'high' });
  };
  return {
    plan(sizes) {
      // A picture planned smaller stays smaller: a later model with room to spare never raises it.
      for (const [k, v] of sizes) {
        const was = planned.get(k);
        if (!was || v.w * v.h < was.w * was.h) planned.set(k, v);
      }
    },
    profile,
    reset: () => planned.clear(),
  };
}
