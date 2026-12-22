// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Quality tiers: one dial for how much a device draws, so a world runs on a
 * small phone and looks its best on a strong desktop. A tier sets how far a
 * planet's blocks reach, how much detail its far terrain asks for, how many
 * of its tiles are kept, the shadows' sharpness, the render scale, the
 * temporal anti-aliasing and upscaling, and the contact shadows. The
 * visitor picks a tier, or `auto`, which starts from what the browser says
 * about the device (memory, cores, graphics card, touch).
 *
 * Zero imports, DOM-free, main-bundle.
 */

export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';
export const QUALITY_TIERS: readonly QualityTier[] = ['low', 'medium', 'high', 'ultra'];

export interface Temporal {
  antialias: boolean;
  /** 0.5 to 1; under 1 only with `antialias`, which rebuilds the detail. */
  upscale: number;
}

/** The visitor's choice: the tier's (`auto`), none, smoothed at the screen's size, or smoothed and upscaled. */
export type TemporalChoice = 'auto' | 'off' | 'antialias' | 'upscale';
export const TEMPORAL_CHOICES: readonly TemporalChoice[] = ['auto', 'off', 'antialias', 'upscale'];
/** The share of the screen's width and height an upscaled scene is drawn at. */
export const UPSCALE_SHARE = 0.67;

/** What the visitor's choice makes of the tier's temporal anti-aliasing; anything unknown is `auto`. */
export function temporalOf(choice: TemporalChoice | undefined, tier: Temporal): Temporal {
  if (choice === 'off') return { antialias: false, upscale: 1 };
  if (choice === 'antialias') return { antialias: true, upscale: 1 };
  if (choice === 'upscale') return { antialias: true, upscale: UPSCALE_SHARE };
  return tier;
}

/** Motion blur on a planet, the visitor's comfort choice: off unless they turn it on, and never in VR. */
export type MotionBlurChoice = 'off' | 'on';

/** Depth of field on a planet, the visitor's choice: `auto` follows the world's `planet.focus`, `off` never draws it, `on` draws it wherever the tier can. */
export type FocusChoice = 'auto' | 'off' | 'on';

/** A planet's terrain style, the visitor's choice: `auto` follows the world's `planet.terrain-style`, else smoothed or whole blocks. */
export type TerrainStyleChoice = 'auto' | 'smooth' | 'blocks';

/** The blocks' relief on a planet, the visitor's choice: `auto` follows the world's `planet.block-relief`, `off` draws them flat, `on` with relief even where the world asks for none. */
export type ReliefChoice = 'auto' | 'off' | 'on';

/** The things that move on a planet, the visitor's choice: `auto` follows the world's `planet.things`, else shown or hidden whatever it asks. */
export type ThingsChoice = 'auto' | 'shown' | 'hidden';

export interface ShadowDetail {
  distance: number;
  cascades: number;
  minCasterRadius: number;
}

export interface QualityProfile {
  tier: QualityTier;
  /** The most a light's shadow map may be, in texels; 0 draws no shadows. */
  shadowMapSize: number;
  /** The most meshes that cast the sun's shadow, the largest first; Infinity for all. */
  shadowCasters: number;
  /** How far the sun's shadow reaches (m), in how many cascades, and the radius (m) under which a mesh casts nothing. */
  shadowDetail: ShadowDetail;
  /**
   * The passes over the view every world may draw: the brightest things bloom, the sun's beams, the eye adapting to
   * the light, and ambient occlusion (the soft darkening where surfaces meet, drawn at half the view's size).
   */
  effects: { bloom: boolean; sunbeams: boolean; eyeAdaptation: boolean; ambientOcclusion: boolean };
  /** Pixels drawn per screen pixel, 0 to 1. */
  renderScale: number;
  /**
   * The most fog volumes drawn, nearest first (profiles/fog.md lets a shell draw fewer). Each costs one draw and
   * twelve samples a pixel over its screen area, plus one depth map for them all.
   */
  fogVolumes: number;
  /** On a planet: edges smoothed over frames (temporal anti-aliasing), and the share of the screen's width and height the scene is drawn at, the detail rebuilt from the frames before (1 draws it whole). */
  temporal: Temporal;
  planet: {
    /** Chunk columns out from the visitor whose blocks are drawn. */
    chunkRadius: number;
    /** On-screen error, in pixels, a far tile may show before it is refined. */
    maxScreenError: number;
    /** The same, with the eye high over the planet (farDetail.ts): finer, so the planet is drawn in detail from space. */
    farScreenError: number;
    /** Far tiles kept loaded beyond those shown, for coming back. */
    keepTiles: number;
    /**
     * The GPU's bytes the far tiles held at all, drawn or not, may come to (planetView.ts, HELD_BYTES). Past it,
     * behind the eye goes one level coarser, then the furthest go. Measured on high at a forest 300 m up, a full
     * turn held 351 MB with nothing let go; high's 450 keeps that with room.
     */
    heldBytes: number;
    /** The far terrain wears the game's textures; without, its colours. */
    textures: boolean;
    /** The sky's samples of the air (along each view ray, and each ray to the sun), the layers of noise in the clouds, whether the brightest things bloom, and whether the clouds are marched as volumes, with how many steps along the eye's line and toward the sun, and at what share of the screen's width and height (the march's cost goes as its square). */
    sky: { steps: number; lightSteps: number; cloudOctaves: number; bloom: boolean; cloudVolume: boolean; cloudSteps: number; cloudLightSteps: number; cloudScale: number };
    /** The planet's water mirrors its sky and the sun. */
    waterReflections: boolean;
    /** The planet's water measures how deep it is from what lies behind it (a depth map of the scene), so its bed fades as it deepens. */
    waterDepth: boolean;
    /** Foam on the planet's shores, where the water's depth is measured. */
    waterFoam: boolean;
    /** The sun's caustics on the planet's shallow beds: seen through the water where its depth is measured, and on the ground about an eye under it. */
    caustics: boolean;
    /** The planet's water mirrors the shore, trees and cliffs over it, traced across the picture drawn where its depth is measured: 0 not at all, 1 at full detail, 0.5 with half the steps along each ray. */
    waterMirror: number;
    /** The planet's plants and leaves sway in its wind. */
    sway: boolean;
    /** The eye adapts to the planet's light, brightening in shade and at night and darkening in the sun: a pass over the view. */
    eyeAdaptation: boolean;
    /** The sun's beams through clouds and trees: three passes, two of them at a quarter of the view's size. */
    sunbeams: boolean;
    /** The planet's blocks are drawn in the light their chunks carry: shaded in their corners, and glowing about their light sources at night. */
    blockLight: boolean;
    /** The thin dark line where a block, a plant or a person meets the ground in sun, which the sun's shadow map is too coarse to draw: a pass over the view's depth. */
    /** Absent is off. */
    contactShadows?: boolean;
  };
}

const MB = 1024 * 1024;

const PROFILES: Record<QualityTier, QualityProfile> = {
  // For a small phone: blocks only close by, coarse far terrain in colours, fewer pixels, no shadows.
  // The floor: no shadows, no passes over the view, few fog volumes, fewer pixels.
  low: { tier: 'low', shadowMapSize: 0, shadowCasters: 0, shadowDetail: { distance: 0, cascades: 0, minCasterRadius: 0 }, effects: { bloom: false, sunbeams: false, eyeAdaptation: false, ambientOcclusion: false }, renderScale: 0.6, fogVolumes: 8, temporal: { antialias: false, upscale: 1 }, planet: { chunkRadius: 2, maxScreenError: 32, farScreenError: 32, keepTiles: 16, heldBytes: 100 * MB, textures: false, sky: { steps: 6, lightSteps: 2, cloudOctaves: 2, bloom: false, cloudVolume: false, cloudSteps: 0, cloudLightSteps: 0, cloudScale: 1 }, waterReflections: false, waterDepth: false, waterFoam: false, caustics: false, waterMirror: 0, sway: false, blockLight: false, eyeAdaptation: false, sunbeams: false } },
  medium: { tier: 'medium', shadowMapSize: 512, shadowCasters: 64, shadowDetail: { distance: 60, cascades: 2, minCasterRadius: 0.5 }, effects: { bloom: false, sunbeams: false, eyeAdaptation: true, ambientOcclusion: false }, renderScale: 1, fogVolumes: 16, temporal: { antialias: false, upscale: 1 }, planet: { chunkRadius: 5, maxScreenError: 16, farScreenError: 6, keepTiles: 48, heldBytes: 200 * MB, textures: true, sky: { steps: 10, lightSteps: 3, cloudOctaves: 3, bloom: false, cloudVolume: false, cloudSteps: 0, cloudLightSteps: 0, cloudScale: 1 }, waterReflections: true, waterDepth: false, waterFoam: false, caustics: false, waterMirror: 0, sway: true, blockLight: true, eyeAdaptation: true, sunbeams: false } },
  high: { tier: 'high', shadowMapSize: 1024, shadowCasters: 256, shadowDetail: { distance: 100, cascades: 3, minCasterRadius: 0.25 }, effects: { bloom: true, sunbeams: false, eyeAdaptation: true, ambientOcclusion: true }, renderScale: 1, fogVolumes: 32, temporal: { antialias: true, upscale: UPSCALE_SHARE }, planet: { chunkRadius: 8, maxScreenError: 12, farScreenError: 2, keepTiles: 96, heldBytes: 450 * MB, textures: true, sky: { steps: 16, lightSteps: 4, cloudOctaves: 5, bloom: true, cloudVolume: true, cloudSteps: 32, cloudLightSteps: 4, cloudScale: 0.5 }, waterReflections: true, waterDepth: true, waterFoam: true, caustics: true, waterMirror: 0.5, sway: true, blockLight: true, eyeAdaptation: true, sunbeams: false, contactShadows: true } },
  ultra: { tier: 'ultra', shadowMapSize: 2048, shadowCasters: Infinity, shadowDetail: { distance: 150, cascades: 4, minCasterRadius: 0 }, effects: { bloom: true, sunbeams: true, eyeAdaptation: true, ambientOcclusion: true }, renderScale: 1, fogVolumes: 64, temporal: { antialias: true, upscale: 1 }, planet: { chunkRadius: 10, maxScreenError: 8, farScreenError: 1.5, keepTiles: 160, heldBytes: 800 * MB, textures: true, sky: { steps: 24, lightSteps: 6, cloudOctaves: 6, bloom: true, cloudVolume: true, cloudSteps: 56, cloudLightSteps: 6, cloudScale: 0.5 }, waterReflections: true, waterDepth: true, waterFoam: true, caustics: true, waterMirror: 1, sway: true, blockLight: true, eyeAdaptation: true, sunbeams: true, contactShadows: true } },
};

export function qualityProfile(tier: QualityTier): QualityProfile {
  return PROFILES[tier];
}

/** What a browser says about the device, each part when it says it. */
export interface DeviceFacts {
  /** `navigator.deviceMemory`: gigabytes, rounded down and capped at 8 by the browser. */
  memoryGB?: number;
  /** `navigator.hardwareConcurrency`. */
  cores?: number;
  /** The graphics card's name, as WebGL's renderer string gives it. */
  renderer?: string;
  /** A touch screen: a phone or a tablet, by its likeliest. */
  touch: boolean;
  /** The browser offers immersive VR. It answers late, so this is often known only after the page has started. */
  vr?: boolean;
  /** The browser says it is a mobile one: by its client hint, else by the `Mobile` token of its name. */
  mobile?: boolean;
}

/** The tier a page's address names for this visit (`?quality=low`), for measuring a tier; null for anything else. */
export function tierFromAddress(search: string): QualityTier | null {
  const asked = new URLSearchParams(search).get('quality');
  return (QUALITY_TIERS as readonly string[]).includes(asked ?? '') ? (asked as QualityTier) : null;
}

/** The facts from a window's navigator, and the renderer string when the engine knows it. */
export function readDeviceFacts(
  win: { navigator: { deviceMemory?: number; hardwareConcurrency?: number; maxTouchPoints?: number; userAgent?: string; userAgentData?: { mobile?: boolean } } },
  renderer?: string,
): DeviceFacts {
  const n = win.navigator;
  return {
    ...(typeof n.deviceMemory === 'number' ? { memoryGB: n.deviceMemory } : {}),
    ...(typeof n.hardwareConcurrency === 'number' ? { cores: n.hardwareConcurrency } : {}),
    ...(renderer ? { renderer } : {}),
    touch: (n.maxTouchPoints ?? 0) > 0,
    mobile: typeof n.userAgentData?.mobile === 'boolean' ? n.userAgentData.mobile : /\bMobile\b/.test(n.userAgent ?? ''),
  };
}

/** A renderer drawing in software: every frame costs the processor. */
const SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;
/**
 * A discrete graphics card's name. WebGPU names a card only by its architecture: NVIDIA's are all cards of their
 * own, while AMD's (rdna) are shared by integrated and discrete parts alike, so they are not known to be either.
 */
const DISCRETE = /geforce|rtx|nvidia|radeon rx|radeon pro|arc a\d|\b(maxwell|pascal|volta|turing|ampere|ada|lovelace|blackwell)\b/i;

/** Whether the device is known to have its own graphics card, by its name; one that shares the computer's memory is not. */
export const knownOwnCard = (renderer: string | undefined): boolean => renderer !== undefined && DISCRETE.test(renderer);

const RANK: Record<QualityTier, number> = { low: 0, medium: 1, high: 2, ultra: 3 };
/** The lower of two tiers. */
export const lowerTier = (a: QualityTier, b: QualityTier): QualityTier => (RANK[a] <= RANK[b] ? a : b);

/**
 * The tier a device starts on. A device whose graphics card is not known to be its own (integrated, or not named)
 * starts at medium at most: such a card shares the computer's memory, and its speed is not known until it draws.
 */
export function autoTier(d: DeviceFacts): QualityTier {
  const t = deviceTier(d);
  return knownOwnCard(d.renderer) ? t : lowerTier(t, 'medium');
}

/**
 * A headset that is its own computer: a mobile browser that offers immersive VR and names no graphics card of its
 * own. Its memory is shared with its system and its card, and it draws two eye buffers several times the size of a
 * phone's screen, so it is held to less than a computer of the same memory. A headset run from a computer's card
 * is that computer.
 *
 * Offering VR and an unnamed card are not enough: a browser on a desktop computer offers VR whether or not a
 * headset is plugged in, and WebGPU names a card only by an architecture. What a computer does not share is the
 * browser saying it is a mobile one, and only its saying so counts.
 */
export const standaloneHeadset = (d: DeviceFacts): boolean => d.vr === true && d.mobile === true && !knownOwnCard(d.renderer);

/**
 * A small device: a mobile browser, a touch screen, or less than 8 GB as the browser tells it (it rounds down and
 * stops at 8, so a computer of 8 GB or more reads 8). A browser that does not say is not taken for small.
 */
export const smallDevice = (d: DeviceFacts): boolean => d.mobile === true || d.touch || (d.memoryGB !== undefined && d.memoryGB < 8);

/** The highest tier Auto may climb to: where it starts, high for a card it could not name, medium for a standalone headset. */
export function autoCeiling(d: DeviceFacts): QualityTier {
  if (knownOwnCard(d.renderer)) return autoTier(d);
  return lowerTier(deviceTier(d), standaloneHeadset(d) ? 'medium' : 'high');
}

/** The tier the device's memory, cores and screen suggest, its card aside. */
function deviceTier(d: DeviceFacts): QualityTier {
  if (d.renderer && SOFTWARE.test(d.renderer)) return 'low';
  const small = (d.memoryGB !== undefined && d.memoryGB <= 4) || (d.cores !== undefined && d.cores <= 4);
  if (d.touch) return (d.memoryGB !== undefined && d.memoryGB <= 3) || (d.cores !== undefined && d.cores <= 4) ? 'low' : 'medium';
  if (small) return 'medium';
  if (d.renderer && DISCRETE.test(d.renderer) && (d.memoryGB ?? 0) >= 8 && (d.cores ?? 0) >= 8) return 'ultra';
  return 'high';
}

/** The tier in force: the visitor's, or the device's for `auto`. */
export function resolveTier(chosen: QualityTier | 'auto', d: DeviceFacts): QualityTier {
  return chosen === 'auto' ? autoTier(d) : chosen;
}
