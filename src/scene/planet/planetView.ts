// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A planet world in a scene (specs/veml/profiles/planet.md). Loaded on
 * demand, only for a world that declares the profile.
 *
 * Floating origin: the planet hangs under one root node, turned and shifted
 * so that an anchor near the visitor is the scene's origin, with the ground's
 * up along +y, north along −z and east along −x (the sky profile's compass).
 * The first-person controller, whose gravity is −y, then walks the planet as
 * it walks any world. As the visitor moves away, the anchor moves to them.
 *
 * Terrain: the description's 3D Tiles tileset, read by tiles3d.ts and drawn
 * from glTF tiles, which enter as any glTF asset does (§4.4), in the planet's
 * frame. A visitor stands on their `ground`.
 *
 * Zoom, when the host turns it on: the mouse wheel lifts the camera from the
 * visitor's eyes to orbit and back, through the controller's external camera
 * control. Tiles are chosen by on-screen error, so the ground gives way to the
 * whole planet with no swap.
 *
 * Blocks: on a planet with the cube-sphere surface scheme, an area's chunks
 * are drawn around the visitor at every zoom, and the terrain under them is
 * cut away (areaChunks.ts).
 *
 * Held or not: in a world of several planets (planetSystem.ts), only the
 * planet that holds the visitor keeps them on its ground and draws what
 * surrounds them (its air, clouds, sun, water, blocks); one that does not
 * is drawn from its terrain alone, wherever the world puts it.
 *
 * Sites: the worlds on the planet's surface, loaded by distance from the eye
 * (planetSites.ts), under the planet's root.
 */

import { Ray } from '@babylonjs/core/Culling/ray.core';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import type { TargetCamera } from '@babylonjs/core/Cameras/targetCamera';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { Observer } from '@babylonjs/core/Misc/observable';
import { Scene } from '@babylonjs/core/scene';

/** A scene's materials and textures, by their types there: material modules are imported only through the shader manifest. */
type Material = Scene['materials'][number];
type BaseTexture = Scene['textures'][number];
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { VemlPlanet } from '../../veml/documentModel';
import { probeWalkableSurfaceOver, probeWalkableSurfaceY, rayMayMeet } from '../../controller/groundProbe';
import { geographic, planetList } from '../../veml/planetValues';
import { readPlanetDescription, terrainStyleOf, withStyle, type PlanetDescription } from './planetDescription';
import { thingsLookOf } from './thingsLook';
import { planetTokenFor, readPlanetEdit, type PlanetEditInfo } from './planetEdit';
import { retireAfterFrames } from './retire';
import type { PlanetEditor } from './editChunk';
import { geoOf, geoPoint, localFrame, planetToTileset, type Vec3 } from './planetFrame';
import { meshReadyInEveryPass } from './meshReadiness';
import { createTileTree, tilesToLighten, tilesToRelease, type TileTree } from './tiles3d';
import { groundMeetsRay } from './sunSight';
import { createTileFades, type TileFade, type TileFadeHandle, type TileFadeModule } from './tileFade';
import type { HorizonShadowsHandle, HorizonShadowsModule } from './horizonShadows';
import { CUBE_SPHERE_SCHEME, readCubeSphere } from './cubeSphere';
import { createAreaChunks, DEFAULT_CHUNK_RADIUS, type AreaChunks, type TileSurface } from './areaChunks';
import { emptiesAsNodes, holdPlaces, placesOf } from './holdPlaces';
import { createBoxIndex, type BoxIndex } from './boxIndex';
import { atmosphereOf, hazeDensity, skyColour, sunlight } from './atmosphere';
import { hourAt, planetDay, planetTide, sunDirection } from './sun';
import { STAR_DEFAULTS, starsTurn } from './stars';
import { fogLayerOf, hazeBeta, type FogLayer, type FogSettings } from './fog';
import { parseColor } from '@fivesqd/veml-parse';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { Light } from '@babylonjs/core/Lights/light';
import type { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import type { IShadowLight } from '@babylonjs/core/Lights/shadowLight';
import type { ShadowChunkModule } from '../shadowChunk';
import type { Atmosphere } from './atmosphere';
import { cloudHintsOf, type CloudHints } from '../../hints/planetHints';
import { createPicturesView, type PicturesModule, type PicturesView } from './picturesView';
import { CLOUD_DEFAULTS, CLOUD_LAYER_COUNT, CLOUD_OCTAVES, cloudLayersOf, cloudScaleOf, cloudShadow, type CloudLayer, type CloudSettings } from './clouds';
import { UNDERWATER_DEFAULTS, WATER_DEFAULTS, createWaterReflections, underwaterLook, type DrawnPicture, type WaterReflectAsk, type WaterReflectModule } from './waterSky';
import { mirrorAskOf } from './waterMirror';
import { SHORE_DEFAULTS, WATER_MOTION_DEFAULTS, waveFrameAt, type WaterMotion, type WaveFrame } from './waterMotion';
import { SWAY_DEFAULTS, createSway, swayAskOf, type SwayAsk, type SwayModule } from './sway';
import { createWaitingWatch } from './waiting';
import { exposureOf, sunbeamsOf, type Exposure } from './eye';
import { focusAt, focusOf, gradeOf } from './gradeFocus';
import { BLOCK_LIGHT_DEFAULTS, blockLightAskOf, createBlockLight, type BlockLightAsk, type BlockLightModule, type SkyFillLight } from './blockLight';
import { SKY_FILL_DEFAULT, skyFillAskOf, skyFillChange } from './skyFill';
import { BLOCK_RELIEF_DEFAULT, blockReliefAskOf, blockReliefOf } from './blockRelief';
import { createContactAndBlur, type ContactShadowsModule, type MotionBlurModule } from './contactAndBlur';
import { castsIntoCascade, castsIntoSlice, shadowMapStale, sunStillAngle, withinShadowReach, type ShadowPose } from './sunShadows';
import { createSites, siteAskOf, type LoadSite, type SiteBudget, type Sites } from './planetSites';
import { setAway } from './awayMaterials';
import { screenErrorAt } from './farDetail';
import { compileAhead, pipelineWaiting } from '../../engine/compileAhead';
import { hostStore } from '../../host/straightFourHost';
import { MAX_ASKS_WAITING, MAX_TILE_ASKS_AGAIN, retryAfterMs } from './retryAfter';

// ---- pure parts ----------------------------------------------------------------

export interface AnchorTransform {
  lat: number;
  lon: number;
  alt: number;
  /** Planet frame to scene: the anchor to the origin, its local frame to the scene's axes. */
  apply(p: Vec3): Vec3;
  /** Scene to planet frame. */
  unapply(s: Vec3): Vec3;
  /** The local axes (x west, y up, z south) in the planet frame: the rotation's rows. */
  axes: [Vec3, Vec3, Vec3];
  /** The anchor's planet point. */
  origin: Vec3;
}

export function anchorTransform(radius: number, lat: number, lon: number, alt: number): AnchorTransform {
  const f = localFrame(lat, lon);
  return anchorOf(geoPoint(radius, lat, lon, alt), [f.x, f.y, f.z], radius);
}

/** Any anchor: its planet point, and the scene's axes in the planet's frame (orthonormal, the planet's handedness). */
export function anchorOf(origin: Vec3, axes: [Vec3, Vec3, Vec3], radius: number): AnchorTransform {
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const { lat, lon, alt } = geoOf(origin, radius);
  return {
    lat,
    lon,
    alt,
    axes,
    origin,
    apply(p) {
      const d: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
      return [dot(axes[0], d), dot(axes[1], d), dot(axes[2], d)];
    },
    unapply(s) {
      return [0, 1, 2].map((k) => origin[k]! + axes[0][k]! * s[0] + axes[1][k]! * s[1] + axes[2][k]! * s[2]) as Vec3;
    },
  };
}

export interface Arrival {
  at: [number, number];
  /** Metres over altitude 0, where the fragment gives one: the visitor arrives there, in the air, flying. */
  alt?: number;
  look: [number, number];
  warnings: string[];
}

/**
 * Where a visitor arrives on a planet opened directly (the profile's Arrival,
 * steps 1, 2 and 4). An `on` pair names the planet, which is the world
 * around it's to find (planetSystem.ts): here it is passed over.
 */
export function arrivalOf(planet: VemlPlanet, fragment: string): Arrival {
  const warnings: string[] = [];
  const fallback = (): Arrival => {
    const d = planet.entries.find((e) => e.id === 'default');
    return d ? { at: d.at, look: d.look, warnings } : { at: planet.spawn, look: [0, 0], warnings };
  };
  if (!fragment) return fallback();
  if (/^(at|on|look)=/.test(fragment)) {
    const pairs = new Map<string, string>();
    for (const part of fragment.split('&')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      let name: string, value: string;
      try {
        name = decodeURIComponent(part.slice(0, eq));
        value = decodeURIComponent(part.slice(eq + 1));
      } catch {
        warnings.push('veml:planet:unknown-fragment');
        continue;
      }
      if (!pairs.has(name)) pairs.set(name, value);
    }
    // Without `at`, the planet's own arrival.
    if (!pairs.has('at')) return fallback();
    const at = geographic(pairs.get('at'), true);
    if (!at) {
      warnings.push('veml:planet:unknown-fragment');
      return fallback();
    }
    let look: [number, number] = [0, 0];
    if (pairs.has('look')) {
      const l = planetList(pairs.get('look'), 2);
      if (!l || l[1]! < -90 || l[1]! > 90) warnings.push('veml:planet:unknown-fragment');
      else look = [l[0]!, l[1]!];
    }
    return { at: [at[0]!, at[1]!], ...(at[2] !== undefined ? { alt: at[2] } : {}), look, warnings };
  }
  let id: string;
  try {
    id = decodeURIComponent(fragment);
  } catch {
    id = fragment;
  }
  const entry = planet.entries.find((e) => e.id === id);
  if (entry) return { at: entry.at, look: entry.look, warnings };
  warnings.push('veml:planet:unknown-fragment');
  return fallback();
}

/** The camera over the feet at height `h`, looking down at them along the heading `yaw`. */
export function zoomPose(feet: Vec3, yaw: number, h: number): { position: Vec3; yaw: number; pitch: number } {
  // From 35° just off the ground to straight down (89°) from about 3 km up.
  const t = Math.min(1, Math.max(0, Math.log(Math.max(h, 1) / 2) / Math.log(3000 / 2)));
  const pitch = ((35 + (89 - 35) * t) * Math.PI) / 180;
  const back = h / Math.tan(pitch);
  // The controller's yaw 0 faces +z; the camera sits behind the feet, along −forward.
  const position: Vec3 = [feet[0] - Math.sin(yaw) * back, feet[1] + h, feet[2] - Math.cos(yaw) * back];
  return { position, yaw, pitch };
}

/** Ground this high over altitude 0 may stand beyond the horizon: higher than any mountain a planet draws. */
const HORIZON_RISE_M = 10_000;

/**
 * The camera's far plane for an eye `d` metres from the centre of a planet
 * of radius `radius`: to its horizon, and on to the tops of mountains past
 * it, or of its air (`air` metres high) where that is higher, from the
 * ground, flying or zoomed out; never under ten kilometres.
 */
export function farPlane(d: number, radius: number, air = 0): number {
  const over = (r: number) => Math.sqrt(Math.max(0, r * r - radius * radius));
  // Above the air, its sky surrounds the eye (atmosphereChunk.ts), reaching
  // a little past the eye's distance from the centre on the far side.
  const sky = air > 0 && d > radius + air ? 2.1 * d : 0;
  return Math.max(10_000, over(d) + over(radius + Math.max(HORIZON_RISE_M, air)), sky);
}

/** The night sky's part of a frame: the turn from the scene's axes to the stars' sky (row vectors), the time, and the stars the world asks for. */
export interface SkyFrame {
  toStars: Matrix;
  timeS: number;
  starDensity: number;
  starSeed: number;
  /** How many of the stars are drawn, 0 to 1; absent, all of them. Space draws them too, so the sky draws them all. */
  strength?: number;
}

/** The atmosphere as drawn, by the code-split chunk (atmosphereChunk.ts). */
export interface AtmosphereHandle {
  /** Each frame: the eye and the planet's centre in the scene, the direction toward the sun, and the stars. */
  update(eye: Vector3, centre: Vector3, sun: Vector3, sky?: SkyFrame): void;
  isReady(): boolean;
  dispose(): void;
}

/** What the air's veil needs each frame: the eye, the planet and its sun, and the haze and fog to lay along the eye's lines. */
export interface AirVeilFrame {
  eye: Vector3;
  centre: Vector3;
  /** The turn from the scene's axes to the planet's (row vectors). */
  toPlanet: Matrix;
  /** Toward the sun, in the scene. */
  sun: Vector3;
  /** The haze's colours: the sky's, level with the eye toward the sun and away from it, and overhead. */
  hazeToward: Vec3;
  hazeAway: Vec3;
  hazeZenith: Vec3;
  /** The haze's thickness at altitude 0, per metre, and the height in which it falls by e. */
  hazeBeta: number;
  hazeHeight: number;
  fog: FogLayer;
  /** The fog's colour as lit now: its own colour in the sun's and the sky's light. */
  fogLight: Vec3;
}

/** The air's veil on the scene's lit materials, as drawn by the atmosphere chunk. */
export interface AirVeilHandle {
  update(v: AirVeilFrame): void;
  dispose(): void;
}

/** A planet's air seen from outside, over a planet that does not hold the visitor, by the code-split chunk. */
export interface AirShellHandle {
  /**
   * Each frame: the eye, the planet's centre as drawn, how much smaller it is drawn (1 at its own size), toward
   * the sun, how much of it is drawn, 0 to 1, and how thick the haze over its ground is against the shell's own (1),
   * as the planet's `planet.haze` asks.
   */
  update(eye: Vector3, drawnCentre: Vector3, scale: number, sun: Vector3, strength?: number, haze?: number): void;
  setEnabled(on: boolean): void;
  isReady(): boolean;
  dispose(): void;
}

/** A planetary system's sky: toward its sun in the scene, and its stars. */
export interface SystemSky {
  sun: Vector3;
  stars: SkyFrame;
}

/** The world's sun as one planet has it: toward the sun in the planet's own frame, and the turn from that frame to the world's (by rows). */
export interface WorldSunOnPlanet {
  sun: Vec3;
  toWorld: readonly [Vec3, Vec3, Vec3];
}

/** The stars and the sun with no air before them (atmosphereChunk.ts): in space, and in the sky of a planet with no air. */
export interface StarFieldHandle {
  /** Each frame: the eye, the direction toward the sun, and the stars of the planet's own sky. */
  update(eye: Vector3, sun: Vector3, sky: SkyFrame): void;
  setEnabled(on: boolean): void;
  isReady(): boolean;
  dispose(): void;
}

export interface AtmosphereModule {
  createStarField?(scene: Scene, opts: { engineKind?: string }): StarFieldHandle;
  createAirVeil?(scene: Scene, a: Atmosphere, opts: { engineKind?: string }): AirVeilHandle;
  createAtmosphere(scene: Scene, a: Atmosphere, opts: { engineKind?: string; steps: number; lightSteps: number }): AtmosphereHandle;
  createAirShell?(scene: Scene, a: Atmosphere, opts: { engineKind?: string; steps: number; lightSteps: number; renderingGroupId?: number }): AirShellHandle;
}

/** The clouds as drawn, by the code-split chunk (cloudChunk.ts). */
export interface CloudsHandle {
  /** The world's clouds changed: drawn so from the next frame. */
  setLayer(layer: CloudLayer): void;
  /**
   * Each frame: the eye and the planet's centre in the scene, the turn from
   * the scene's axes to the planet's, the direction toward the sun, the time
   * in seconds, and the haze to fade far cloud by: its thickness per metre at
   * altitude 0, the height in which it falls by e, and the planet's radius.
   * `drawn`, for a planet drawn smaller about a point (placeRoot): where its
   * centre is drawn and how much smaller. `centre` is then that drawn centre,
   * and `eye` is as far from it as the eye truly is from the planet's.
   */
  update(eye: Vector3, centre: Vector3, toPlanet: Matrix, sun: Vector3, timeS: number, haze: { beta: number; height: number; planetRadius: number }, strength?: number, drawn?: { centre: Vector3; scale: number }): void;
  /** Drawn in this rendering group: the away planets' (BODY_GROUP) for a planet that does not hold the visitor. */
  setGroup?(id: number): void;
  /**
   * Seen from outside the hold (on): only the sheet's near side, pulled in front
   * of the planet's own ground in depth. From far off the sheet lies closer to
   * the ground than the depth can tell apart, and its far side would show through.
   */
  setOutside?(on: boolean): void;
  setEnabled?(on: boolean): void;
  isReady(): boolean;
  dispose(): void;
}

/** The clouds' shadows on the scene's lit materials, as drawn by the chunk. */
export interface CloudShadowsHandle {
  /** The layers there are now, lowest first. */
  setLayers(layers: CloudLayer[]): void;
  /** Each frame: the planet's centre in the scene, the turn to its frame, the direction toward the sun, the time in seconds. */
  update(centre: Vector3, toPlanet: Matrix, sun: Vector3, timeS: number, strength?: number): void;
  dispose(): void;
}

/** The sun's light in the eye, as drawn by the code-split chunk (sunEffectsChunk.ts). */
export interface SunEffectsHandle {
  /** Each frame: the eye and the direction toward the sun in the scene, how strongly the sun flares and how much the brightest things bloom, 0 to 1. */
  update(eye: Vector3, sun: Vector3, flare: number, bloom: number, tint?: Vec3): void;
  dispose(): void;
}

export interface SunEffectsModule {
  createSunEffects(scene: Scene, camera: TargetCamera, opts: { engineKind?: string; bloom: boolean }): SunEffectsHandle;
}

/** What the eye sees each frame, for the code-split eye chunk (eyeChunk.ts). */
export interface EyeFrame {
  /** Seconds since the frame before. */
  dtS: number;
  /** How the eye adapts, or a fixed exposure; null where the visitor's tier does not adapt. */
  exposure: Exposure | null;
  /** How strongly the world asks the sun's beams to show, 0 to 1, where the tier draws them; 0 for none. */
  sunbeams: number;
  /** The sine of the sun's elevation over the visitor's horizon. */
  sunHeight: number;
  /** Toward the sun, in the scene. */
  sun: Vector3;
}

/** The eye's passes after the scene is drawn: it adapts to the light, and sees the sun's beams. */
export interface EyeHandle {
  update(frame: EyeFrame): void;
  dispose(): void;
}

export interface EyeModule {
  /** `sunbeams`: whether the visitor's tier draws the sun's beams at all. */
  createEye(scene: Scene, camera: TargetCamera, opts: { engineKind?: string; sunbeams: boolean }): EyeHandle;
}

/** The temporal anti-aliasing's passes, by the code-split chunk (temporalChunk.ts): they run themselves each frame. */
export interface TemporalHandle {
  /** The picture the passes made last, at the screen's size: the frame before, while the next is drawn; null before the first. */
  latest?(): DrawnPicture | null;
  dispose(): void;
}

export interface TemporalModule {
  /** `upscale`: the share of the screen's width and height the scene is drawn at, 0.5 to 1. */
  createTemporal(scene: Scene, camera: TargetCamera, opts: { engineKind?: string; upscale: number }): TemporalHandle;
}

/** The view's look each frame, for the code-split chunk (gradeFocusChunk.ts). */
export interface GradeFocusFrame {
  /** The URL of the world's own look-up table, or null for no grade. */
  grade: string | null;
  /** How strongly the far ground softens, 0 to 1, and from how far off, in metres; null for none. */
  focus: { strength: number; distanceM: number } | null;
}

/** The colour grade and the focus, the last pass on the camera. */
export interface GradeFocusHandle {
  update(frame: GradeFocusFrame): void;
  dispose(): void;
}

export interface GradeFocusModule {
  /** `fetchImpl` fetches the world's table; `warn` says when it cannot be had. */
  createGradeFocus(scene: Scene, camera: TargetCamera, opts: { engineKind?: string; fetchImpl: (url: string) => Promise<Response>; warn: (name: string, detail: string) => void }): GradeFocusHandle;
}

export interface CloudsModule {
  createClouds(scene: Scene, layer: CloudLayer, opts: { engineKind?: string; octaves: number; volume?: { steps: number; lightSteps: number; scale?: number } }): CloudsHandle;
  createCloudShadows(scene: Scene, opts: { engineKind?: string }): CloudShadowsHandle;
}

// ---- the view ------------------------------------------------------------------

/** The parts of the first-person controller the view drives. */
export interface PlanetController {
  feetPosition(): Vector3;
  readonly yaw: number;
  /** Radians, positive looking down. */
  readonly pitch?: number;
  teleportFeet(position: Vector3): void;
  setExternalPositionControl(active: boolean): void;
  applyExternalCamera(worldPos: Vector3, rotation?: Quaternion): void;
  /** Turns the visitor (radians; positive pitch looks down). */
  setOrientation?(yaw: number, pitch: number): void;
  setFlyMode?(on: boolean): void;
  isFlyMode?(): boolean;
}

export interface PlanetView {
  /** Where the visitor's feet arrive, in scene coordinates, and their facing. */
  arrival: { feet: Vector3; yaw: number; pitch: number };
  attachController(controller: PlanetController): void;
  /** The meshes walked on; given a column, (x, z), less any whose world box cannot reach the vertical line through it. */
  walkableMeshes(x?: number, z?: number): readonly AbstractMesh[];
  /**
   * The water at a point: a planet's seas and lakes, from its chunks and its
   * terrain. The point is in water when the first thing over it is a water
   * surface; the bed is the ground under it. Null when dry.
   */
  waterAt(point: Vector3): { surfaceY: number; bedY: number | null } | null;
  tick(deltaMs: number): void;
  /** A mouse wheel turn: positive zooms out. Nothing unless the zoom is on. */
  wheel(deltaY: number): void;
  /** Resolves when no fetch the view started is pending. */
  idle(): Promise<void>;
  dispose(): void;
  /** Where the planet's frame is in the scene now. */
  anchorNow(): AnchorTransform;
  /**
   * Puts the planet's frame there in the scene: the world it is in moved, or
   * the origin did. `near` draws it `scale` times its size about a scene
   * point, the eye, where it is too far off for the camera's far plane: it
   * looks the same from there.
   */
  setAnchor(a: AnchorTransform, near?: { scale: number; about: Vec3 }): void;
  /** Whether the planet holds the visitor: keeps them on its ground and draws their surroundings. */
  setHeld(on: boolean): void;
  /** The visitor arrives on the planet at a latitude and longitude, facing a heading and pitch in degrees: on its ground once it is there. */
  arriveAt(at: [number, number], look: [number, number], alt?: number): void;
  /** Whether the planet is drawn at all. */
  setShown(on: boolean): void;
  /**
   * Whether this planet, not holding the visitor, sets the scene's sun from its own day: the system's largest does while
   * no planet holds them, so the sun stands where it will once this planet does.
   */
  setSunFromAfar?(on: boolean): void;
  /** Its own sky now: toward its sun in the scene, and its stars, from its own day and frame. */
  skyNow?(): SystemSky;
  /**
   * The sky of the system it is in, which it lights its ground by and draws
   * its stars from; null for its own. One planet's day gives a system its sky
   * (planetSystem.ts), so the sun and the stars stand still as the visitor
   * passes out of a planet's hold into space. A planet that declares its own
   * day keeps it while it holds the visitor: the planet profile makes its
   * hour the same for every visitor on it.
   */
  setSystemSky?(sky: SystemSky | null): void;
  /**
   * The world's own sun (the planet profile, A world's sun and clock), or null where the world has none. While it
   * has one the planet is lit from it and its own day places no sun, held or not, and its stars stand still in the
   * world's coordinates.
   */
  setWorldSun?(sun: WorldSunOnPlanet | null): void;
  /** The eye's height over the ground under it, metres, as last looked at while held. */
  height(): number;
  /** The seconds of terrain where the eye looks still to come, at the rate tiles are arriving (terrainBacklogS). */
  terrainBacklogS?(): number;
}

export interface PlanetViewOptions {
  scene: Scene;
  camera: TargetCamera;
  planet: VemlPlanet;
  /** The world URL's fragment, without '#'. */
  fragment: string;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  /** Test seam: how long a far tile's host has to begin answering before the ask is let go (default `TILE_ANSWER_MS`). */
  tileAnswerMs?: number;
  /** Loads a glb from its bytes; `name` is the URL they came from, which the files it links are beside. */
  loadGlb: (bytes: ArrayBuffer, name: string) => Promise<AssetContainer>;
  warn: (name: string, detail: string) => void;
  /**
   * Where the visitor is, as an arrival fragment for the world URL
   * (`at=lat,lon&look=heading,pitch`), about once a second while they move or
   * turn: a host keeps it in the address, so a reload or a shared link
   * arrives there.
   */
  onPlace?: (fragment: string) => void;
  /** Whether the visitor is waiting for the ground (waiting.ts), said each time it changes. */
  onWaiting?: (on: boolean) => void;
  /**
   * How much the view draws, from the visitor's quality tier
   * (settings/quality.ts): the blocks' reach in chunk columns, the far
   * terrain's on-screen error target in pixels, and the far tiles kept
   * beyond those shown. Without it, the high tier's; except `temporal`, the
   * edges smoothed over frames and the share of the screen drawn, which is off
   * without it.
   */
  quality?: { chunkRadius: number; maxScreenError: number; farScreenError?: number; keepTiles: number; heldBytes?: number; textures?: boolean; sky?: { steps: number; lightSteps: number; cloudOctaves?: number; bloom?: boolean; cloudVolume?: boolean; cloudSteps?: number; cloudLightSteps?: number, cloudScale?: number }; waterReflections?: boolean, waterDepth?: boolean, waterFoam?: boolean, caustics?: boolean, waterMirror?: number, sway?: boolean, blockLight?: boolean, eyeAdaptation?: boolean, sunbeams?: boolean, temporal?: { antialias: boolean; upscale: number }, contactShadows?: boolean, motionBlur?: () => boolean, focus?: () => string, terrainStyle?: () => string, relief?: () => string, things?: () => string };
  /**
   * The planet's air: the sky drawn by the code-split atmosphere chunk, which
   * `load` fetches, over a black clear colour, and the haze on the ground.
   * `air` is the world's `planet.air` client hint: `auto` (the default) for
   * the view's own height, `none` (or `0`) for no air at all, or the height in
   * metres it reaches. The quality tier's `sky` sets its samples. Without it, or
   * with no air, the world's own background and fog. `loadClouds` fetches the
   * clouds' chunk, the first time the world's clouds cover any of the sky.
   * `loadEye` fetches the eye's chunk, the first time the eye adapts or the
   * sun's beams are wanted. `loadTemporal` fetches the temporal
   * anti-aliasing's passes, with the air or without it, where the tier's
   * `temporal` asks for them.
   */
  atmosphere?: { load: () => Promise<AtmosphereModule>; loadClouds?: () => Promise<CloudsModule>; loadEffects?: () => Promise<SunEffectsModule>; loadEye?: () => Promise<EyeModule>; loadTemporal?: () => Promise<TemporalModule>; engineKind?: string; air?: string };
  /**
   * Whether the wheel lifts the camera from the visitor's eyes to orbit: the
   * world's `planet.zoom` client hint, read at each turn of the wheel and each
   * frame, so a world script can change it. Off without it.
   */
  zoom?: boolean | (() => boolean);
  /**
   * The clouds the world's `hints:planet` asks for (src/hints/planetHints.ts),
   * read when wanted, so a script's change shows at once. Clouds live in the
   * air, so a planet with no air has none whatever this says.
   */
  clouds?: () => CloudHints;
  /**
   * The world's client hints in force (`ClientHints.Get`), read when wanted;
   * the clouds come from them when `clouds` is not given. The reading is
   * here, in the code-split view, not in the host.
   */
  hint?: (name: string) => string | null;
  /** The world document's URL: a relative URL in its hints (the colour grade's table) resolves against it, as every VEML URL does. Without it, against the planet description's. */
  worldUrl?: string;
  /**
   * Digging and placing (editChunk.ts), loaded only for a planet whose
   * description offers editing. Default: a dynamic import of the chunk.
   */
  loadEdit?: () => Promise<typeof import('./editChunk')>;
  /** Tells the world's scripts of each edit's outcome, as the action `planet.edit`. */
  act?: (name: string, data: unknown) => void;
  /**
   * The visitor's clock, in milliseconds since 1970-01-01T00:00:00Z
   * (default `Date.now`): the planet's day and tide are read off it, so
   * visitors whose clocks agree see the same sun and water.
   */
  now?: () => number;
  /**
   * The world's own clock (the planet profile, A world's sun and clock), read when wanted: the world's time now in
   * seconds, which the planet's hour and tide are then read off in place of the visitor's clock, and its rate, at
   * which the clouds drift and an undeclared day passes. Null, or absent, where the world has none.
   * A cloud map's sequence of pictures follows its time too.
   */
  worldClock?: () => { timeS: number; rate: number } | null;
  /**
   * The sun's shadows, read each frame: while true, the blocks near the visitor
   * cast the sun's shadows (the scene's first directional light) and they and
   * the far terrain receive them. Off without it.
   */
  sunShadows?: () => boolean;
  /** How far from the eye, in metres, the sun's shadows reach, read each frame; `auto` or absent for as far as the blocks are drawn. */
  shadowReach?: () => number | 'auto';
  /**
   * The near and far planes the world itself asks for, read each frame: each one given replaces the plane the planet
   * would choose for where the eye is. Absent, or a plane left out, the planet chooses.
   */
  clip?: () => { near?: number; far?: number };
  /**
   * What the sun's shadows are drawn with: the visitor's shadow-map size (0
   * draws none, whatever the world asks) and the code-split shadow chunk.
   */
  shadows?: { mapSize: number; load: () => Promise<ShadowChunkModule>; engineKind?: string };
  /**
   * Whether the planet's water reflects its sky and the sun, how strongly
   * (0 none, 1 as water does) and how much a ripple leans it, read each frame
   * so a world can change them. Without it, the shell's (waterSky.ts). The
   * quality tier's `waterReflections: false` turns them off for the visitor.
   */
  waterReflections?: () => WaterReflectAsk;
  /** Test seam: fetches the drawing of a planet's pictures, its night lights and cloud map, the first time one is wanted (default: dynamic `import('./picturesChunk')`). */
  loadPictures?: () => Promise<PicturesModule>;
  /** Test seam: fetches the reflections' code-split chunk the first time they are on (default: dynamic `import('./waterReflectChunk')`). */
  loadWaterReflections?: () => Promise<WaterReflectModule>;
  /**
   * How strongly and how fast the planet's plants and leaves sway (each 0 to 4),
   * read each frame; without it, from the world's `planet.sway` and
   * `planet.sway-speed` hints (sway.ts). They lean the way the clouds' wind
   * (`planet.wind`) blows. The quality tier's `sway: false` stills them for the visitor.
   */
  sway?: () => SwayAsk;
  /** Test seam: fetches the sway's code-split chunk the first time it is wanted (default: dynamic `import('./swayChunk')`). */
  loadSway?: () => Promise<SwayModule>;
  /**
   * How strongly the blocks' corners are shaded (0 to 1), how brightly their
   * light sources glow (0 to 2) and in what colour, read each frame; without
   * it, from the world's `planet.block-shading`, `planet.block-glow` and
   * `planet.block-glow-color` hints (blockLight.ts). The glow shows as the
   * planet's sun sets. The quality tier's `blockLight: false` leaves both out.
   */
  blockLight?: () => BlockLightAsk;
  /** Test seam: fetches the blocks' light chunk the first time it is wanted (default: dynamic `import('./blockLightChunk')`). */
  loadBlockLight?: () => Promise<BlockLightModule>;
  /** Test seam: fetches the terrain tiles' dissolve (default: dynamic `import('./tileFadeChunk')`). */
  loadTileFade?: () => Promise<TileFadeModule>;
  /** Test seam: fetches the terrain's horizon shadows, for a planet that names horizon data (default: dynamic `import('./horizonShadowsChunk')`). */
  loadHorizonShadows?: () => Promise<HorizonShadowsModule>;
  /**
   * How strongly the sky's fill light is turned and coloured, 0 (as the
   * world set its hemispheric light) to 2: read live, from the world's
   * `planet.sky-fill` hint (skyFill.ts). Drawn by the blocks' light, so the
   * quality tier's `blockLight: false` leaves it out.
   */
  skyFill?: () => number;
  /**
   * How much relief the blocks' own pictures give their faces, 0 (flat, as
   * today) to 2: read live, from the world's `planet.block-relief` hint
   * (blockRelief.ts). Drawn by the blocks' light, so the quality tier's
   * `blockLight: false` leaves it out.
   */
  blockRelief?: () => number;
  /**
   * Whether the visitor is presenting in VR, read each frame: motion blur
   * (the visitor's `quality.motionBlur` choice, read each frame, off
   * without it) is never drawn then. The tier's `contactShadows` draws the
   * contact shadows, while the sun casts shadows (contactAndBlur.ts).
   */
  presenting?: () => boolean;
  /** Test seams: fetch the contact shadows' and the motion blur's code-split chunks (default: dynamic `import()`). */
  loadContactShadows?: () => Promise<ContactShadowsModule>;
  loadMotionBlur?: () => Promise<MotionBlurModule>;
  /** Test seam: fetches the grade and focus's code-split chunk the first time either is wanted (default: dynamic `import('./gradeFocusChunk')`). */
  loadGradeFocus?: () => Promise<GradeFocusModule>;
  /**
   * A planet in a world of several that does not start out holding the
   * visitor: no arrival, and nothing drawn but its terrain until it holds
   * them (setHeld).
   */
  body?: boolean;
  /** Builds a site's document under the node given: without it, the planet's sites are not drawn. */
  loadSite?: LoadSite;
  /** The world's one budget of loaded sites, shared with its other planets (planetSites.ts); without it, this planet's alone. */
  siteBudget?: SiteBudget;
}

/**
 * The rendering group a planet that does not hold the visitor is drawn in:
 * after the one that holds them, its sky included, keeping its depth. The
 * sky lies behind every other planet, but tens of kilometres off, with a near
 * plane of centimetres, the depth buffer can barely tell them apart.
 */
export const BODY_GROUP = 1;
/**
 * The clouds of the planet that holds the visitor: after the planets in its sky (BODY_GROUP), which they cover, and
 * against the depth its ground wrote, which still hides them. Drawn with its ground they wrote no depth, and a moon drawn
 * after them showed through.
 */
export const HELD_CLOUDS_GROUP = 2;
/** The least height of the sphere a planet's night lights are carried on, as a share of its radius: above its ground where it has no air to be above. */
const PICTURE_CARRIER_SHARE = 0.02;
/** Frames new cloud layers are ready before the layers they replace are let go: a marched volume's first frames are a picture of the one before. */
const CLOUDS_SETTLE_FRAMES = 2;
/**
 * The layer a planet that does not hold the visitor draws its ground in: the sky's fill light, which lights the ground
 * of the planet that holds them from every side, leaves it out, so it has a night side. Inside the camera's own mask.
 */
export const AWAY_LAYER = 0x08000000;
const setAwayLayer = (m: { layerMask: number }, on: boolean) => {
  m.layerMask = on ? m.layerMask | AWAY_LAYER : m.layerMask & ~AWAY_LAYER;
};

/** Metres along a chunk column's edge. */
const CHUNK_M = 16;
/** The sun's cascades: four, split mostly by distance, so the nearest is crisp. */
const SUN_CASCADES = 4;
const SUN_CASCADE_LAMBDA = 0.8;
/** How tall, in metres, the tallest things that cast are taken to be: how far the sun may move before their shadows do. */
const SHADOW_CASTER_TALL_M = 16;

/**
 * How far from the eye the sun's shadows reach: `asked` metres where the world
 * says, otherwise half as far again as the blocks are drawn (`chunkRadius`
 * columns), and a margin for the trees on them.
 */
export function shadowReachOf(chunkRadius: number, asked?: number): number {
  if (asked !== undefined && Number.isFinite(asked) && asked > 0) return asked;
  return Math.max(64, chunkRadius * CHUNK_M * 1.5 + 32);
}

/**
 * How far the terrain's water is pushed back in depth, so the chunks' water at
 * the same height wins: a slope-scaled polygon offset while the eye is close
 * to the ground, where the two meet beside the visitor, and always the least
 * the depth can tell apart, to settle ties. From high up a slope-scaled push
 * at a grazing angle would put far water behind its own bed.
 */
const TILE_WATER_DEPTH_OFFSET = 2;
const TILE_WATER_DEPTH_UNITS = 2;
/** The far tiles' parts that the planet's blocks can lie flush on: pushed back in depth, as the far water is. */
const FLUSH_PARTS = new Set(['ground', 'leaves', 'plants', 'glass']);
/** Metres over the ground beyond which the eye is high: the terrain's water takes no slope-scaled push. */
const HIGH_EYE_M = 200;
/**
 * The near plane's share of the eye's height over the ground, while that is
 * more than the host's own near plane: a depth buffer spends its precision
 * close to the near plane, and from kilometres up, a near plane of centimetres
 * leaves metres of error far off, which shallow water loses to its bed.
 */
const NEAR_PER_CLEARANCE = 1 / 200;
/** Frames between looks at the eye's height over the ground. */
const CLEARANCE_EVERY = 10;

/** A URL with `query` added to its own. */
const withQuery = (url: string, query: string): string => {
  const hash = url.indexOf('#');
  const [base, frag] = hash < 0 ? [url, ''] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes('?') ? '&' : '?'}${query}${frag}`;
};

/** The ways a planet's far tiles can draw their trees, as the world's `planet.far-trees` hint names them. */
const FAR_TREES = ['blocks', 'crowns', 'cutouts'] as const;

/**
 * The terrain's URL as the world and the tier ask for it: in the style the
 * ground is drawn in (its `{style}` filled), in colours for a tier without
 * textures, and with its trees drawn as the world's `planet.far-trees` hint
 * says (`auto`, the default, leaves it to the host). Read as the planet
 * loads, and again for a new style.
 */
export function terrainUrlOf(terrain: string, opts: { textures?: boolean; farTrees?: string | null; style?: string }): string {
  const styled = withStyle(terrain, opts.style);
  let url = opts.textures === false ? withQuery(styled, 'textures=0') : styled;
  const trees = FAR_TREES.find((t) => t === opts.farTrees);
  if (trees) url = withQuery(url, `trees=${trees}`);
  return url;
}

/** How often, in milliseconds, the view says where the visitor is while they move. */
const PLACE_EVERY_MS = 1000;

/** Tiles fetched at once: past a browser's six a host, which a tile server speaking HTTP/2 lifts. */
const PARALLEL = 16;
/** Tiles being read on the page at once, their bytes in: past it, no more are fetched, so arrived bytes do not pile up unread. */
const READING_AT_ONCE = 2 * PARALLEL;
/**
 * The deepest level of a planet's terrain asked for coarsest first: under its
 * root, the faces' level 0 to level 6, whose triangles are narrow enough for
 * the near chunks to read heights from. Finer tiles are asked for by how
 * large their absence looks, so those under the eye come before far ones.
 */
const COARSE_FIRST_DEPTH = 7;
/** How long a far tile's host has to begin answering before the ask is let go: a host making a tile answers at once with what it has. */
const TILE_ANSWER_MS = 20_000;
/** The least rate, in tiles a second, the terrain still to come is reckoned at: before any has come, or none are coming. */
const BACKLOG_MIN_RATE = 5;
/** How quickly the rate tiles arrive at is followed, in seconds. */
const RATE_EASE_S = 1;

/** How much coarser the terrain is asked for per unit of the eye's speed over its height (a second), and at most. */
const MOTION_GAIN = 3;
const MOTION_MAX = 4;
/** How quickly the eye's speed is followed, in seconds, so the detail neither twitches nor lags a stop for long. */
const MOTION_EASE_S = 0.5;

/**
 * The screen error the terrain is asked for at, `base` at rest, coarser the faster the eye moves for its height
 * (`relSpeed`, its speed over its height, a second), at most MOTION_MAX times: tiles that flash past are not seen,
 * and a dive at full detail wanted a thousand of them.
 */
export function motionScreenError(base: number, relSpeed: number): number {
  return base * Math.min(MOTION_MAX, 1 + MOTION_GAIN * Math.max(0, relSpeed));
}

/** The seconds of terrain still to come: the tiles still wanted where the eye looks over the rate tiles are arriving at. */
export function terrainBacklogS(wanted: number, ratePerS: number): number {
  return wanted / Math.max(ratePerS, BACKLOG_MIN_RATE);
}
/**
 * Frames a tile is warmed, drawn unseen, before it may be shown: enough for a draw left out for want of a pipeline
 * to be seen. Shown before its pipelines were built, a finer tile was left out of the frame, and the ground had a
 * black square where the coarser one had been.
 */
export const WARM_FRAMES = 2;
/** The dissolve a warming tile is drawn with: every pixel dropped. */
const UNSEEN: TileFade = { threshold: 0, side: 1 };
/** Frames a tile waits for a picture that is not ready (one that failed to load never is) before it is shown anyway. */
export const PICTURE_GIVE_UP_FRAMES = 120;
/** Seconds ahead along its path the eye's next tiles are fetched, with what fetches are left over. */
export const PREFETCH_AHEAD_S = 1.5;

/**
 * Where the eye will be PREFETCH_AHEAD_S from now at its velocity, in the planet's frame; null when it is all but
 * still (it would move under a hundredth of its height). Never under a quarter of its height over `groundR`: a
 * descent slows as it nears the ground, so the path's straight line would run into it.
 */
export function aheadOf(eye: Vec3, velocity: Vec3, groundR: number): Vec3 | null {
  const r = Math.hypot(eye[0], eye[1], eye[2]);
  const height = Math.max(1, r - groundR);
  const step: Vec3 = [velocity[0] * PREFETCH_AHEAD_S, velocity[1] * PREFETCH_AHEAD_S, velocity[2] * PREFETCH_AHEAD_S];
  if (Math.hypot(step[0], step[1], step[2]) < height / 100) return null;
  const p: Vec3 = [eye[0] + step[0], eye[1] + step[1], eye[2] + step[2]];
  const pr = Math.hypot(p[0], p[1], p[2]);
  const lowest = groundR + height / 4;
  if (pr >= lowest) return p;
  const k = lowest / Math.max(pr, 1e-9);
  return [p[0] * k, p[1] * k, p[2] * k];
}

/** Tiles kept loaded beyond those shown. */
const KEEP = 96;
/**
 * The GPU's bytes the far tiles held at all, drawn or not, may come to.
 * Read tiles still wanted from where the eye is are held past `KEEP`
 * (letGoOfTiles); this bounds them by what they cost, not by how many: the
 * finest levels' cuts are many times the wide ones'. At a forest 300 m up a
 * full turn held 351 MB with nothing let go. Past it, behind the eye goes one
 * level coarser, then the furthest go (tilesToRelease). Each tier sets its
 * own (settings/quality.ts); this is high's.
 */
const HELD_BYTES = 450 * 1024 * 1024;
/** Milliseconds between marks of what the far tiles held come to (planetView's markHeld): by the clock, so a slow tab marks too. */
const HELD_MARK_MS = 2000;
/**
 * Past this from the visitor a held tile drops the page's copy of its vertices; one drawn within the second is
 * fetched again, the nearest first and a few a pass. The page reads a tile's vertices only near the visitor:
 * the blocks cut it within their reach (at most 11 chunks of 16 m, on ultra), the ground and water under the
 * feet and the eye, the sky's ground colour within 48 m. The sun-sight ray, which crosses far tiles, asks one
 * with no copy by its bounds (sunSight.ts). Each fetch again is a request the tile server answers 304
 * (no-cache, with an ETag) and a parse. Looked at every second.
 */
const VERTICES_DROP_BEYOND_M = 600;
const VERTICES_BACK_WITHIN_M = 400;
const VERTICES_BACK_AT_ONCE = 2;
/**
 * Columns past the blocks' reach within which a tile always keeps its copy: the blocks read tiles out to their reach
 * and four columns more (areaChunks' keepRadius + 1), and the ground and water under the feet lie within that.
 */
const NEAR_COPY_COLUMNS = 4;
const LIGHTEN_EVERY_MS = 1000;

/**
 * Meshes' vertex and index buffers' bytes on the GPU, as they are laid out: a point's share of each buffer is its
 * stride, padding included, and a buffer two attributes share (interleaved) is counted once.
 */
function gpuBytesOf(meshes: readonly AbstractMesh[]): number {
  let bytes = 0;
  for (const m of meshes) {
    const verts = m.getTotalVertices();
    const kinds = (m as AbstractMesh & { getVerticesDataKinds?: () => string[] }).getVerticesDataKinds?.() ?? [];
    const counted = new Set<unknown>();
    for (const kind of kinds) {
      const vb = m.getVertexBuffer(kind);
      if (!vb) continue;
      const buffer = (vb as unknown as { _buffer?: unknown })._buffer ?? vb;
      if (counted.has(buffer)) continue;
      counted.add(buffer);
      bytes += verts * vb.byteStride;
    }
    const indices = (m as Mesh).getIndices?.(false, false);
    const wide = indices instanceof Uint32Array || (!(indices instanceof Uint16Array) && m.getTotalVertices() > 65535);
    bytes += m.getTotalIndices() * (wide ? 4 : 2);
  }
  return bytes;
}
/** How far, in metres, the visitor walks before the anchor moves to them. */
const REANCHOR_M = 256;
/** Faces inside the ground a visitor in it is lifted past in one frame, on the way to its top. */
const MAX_LIFTS = 16;
/** How far, in metres, an arriving visitor moves before they are off the spot they arrived on. */
const ARRIVAL_M = 0.5;
/** How far, in metres, the ground under the arrival may drop before the visitor is put on it rather than left to fall: more than a jump. */
const ARRIVAL_DROP_M = 2;
/** How far over a point a water surface is looked for. */
const WATER_REACH_M = 64;
/** How far either side of the water's surface the look under it comes in, metres, and how long the eye's state takes to go all the way in or out. */
const UNDER_BLEND_M = 0.04;
const UNDER_EASE_MS = 120;
/** How far under the eye the surface over it is looked for from: more than the blend, and more than the lift the look takes over a point. */
const UNDER_PROBE_M = 0.25;
/** Samples along each view ray and each ray to the sun, without a quality tier. */
const SKY_STEPS = { steps: 16, lightSteps: 4 };
/** Where, about the eye, the view looks for the lowest ground, for the fog's floor (one point a frame); how far up and down; and how far toward what a round finds the floor moves. */
const FOG_FLOOR_REACH_M = 2000;
const FOG_FLOOR_SAMPLES: [number, number][] = [[0, 0], [250, 0], [-250, 0], [0, 250], [0, -250], [180, 180], [-180, 180], [180, -180], [-180, -180]];
const FOG_FLOOR_EASE = 0.3;
/** How often, in frames, the view looks for ground between the eye and the sun. */
const SUN_SIGHT_EVERY = 6;
/**
 * How much of the world's own sky light a planet's sky gives, by default:
 * less than all of it, so the sun's shadows show against what the sky
 * fills them with. A world sets its own (planet.sky-light).
 */
export const SKY_LIGHT_DEFAULT = 0.6;
/** How often the sky's fill light looks at the sky and the ground again, in ms. */
const SKY_FILL_EVERY_MS = 1000;
/** How far from the visitor, in metres, the ground's colour is taken for the sky's fill light. */
const SKY_FILL_GROUND_M = 48;
/** How much of the sky's light the ground keeps at night, against the day's. */
const NIGHT_SKY_LIGHT = 0.12;
/** Toward the sun, in the scene, before the day has begun. */
const DEFAULT_SUN = new Vector3(0.3, 0.6, 0.3).normalize();

/** On-screen error, in pixels, a tile may show before it is refined. */
const MAX_SCREEN_ERROR = 12;

/**
 * Of the far tiles shown over a changed block, the finest: those within half again the smallest's size (two tiles of
 * one level meeting at the block). A coarser tile barely changes for one block, and costs the host seconds to build.
 */
export function finestTiles(over: ReadonlyArray<{ url: string; radius: number }>): string[] {
  if (over.length === 0) return [];
  const least = Math.min(...over.map((t) => t.radius));
  return over.filter((t) => t.radius < least * 1.5).map((t) => t.url);
}

interface LoadedTile {
  state: 'loading' | 'ready' | 'failed';
  container?: AssetContainer;
  meshes: AbstractMesh[];
  ground: AbstractMesh[];
  /** Its water surfaces, known when it arrives: a frame looks for the water under the eye and the feet more than once. */
  water: AbstractMesh[];
  /** Its nodes and meshes, parents first, their world matrices held. */
  places: TransformNode[];
  lastShown: number;
  /** Being fetched again, drawn as it was until it is in. */
  reloading?: boolean;
  /** Its vertex and index buffers' bytes on the GPU, in the types they are drawn in, counted when it arrives. */
  gpuBytes?: number;
  /** Far from the visitor, it has dropped the page's copy of its vertices: only the GPU's is kept (`tilesToLighten`). */
  lean?: boolean;
  /** Whether what it is drawn with is built, so it can draw: it is not shown before. */
  drawable?: boolean;
  /** The frame it could first draw, and whether its pictures have since come (or it gave up on them). */
  drawableAt?: number;
  pictured?: boolean;
  /** The frame it was first warmed, and whether it has since drawn, its pipelines built: it is not shown before. */
  warmFrom?: number;
  warm?: boolean;
  /** Whether every material it draws with carries the dissolve (tileFade.ts), so it may fade in and out. */
  fadable?: boolean;
  /** Its place in the tile tree that asked for it (tiles3d.ts), and which tree that was. */
  key?: string | undefined;
  tree?: TileTree;
  /** Failed: how many times in a row, and the frame from which it is asked for again. */
  failures?: number;
  retryAt?: number;
  /** How many times it has been asked for again on its host's word (`Retry-After`). */
  asksAgain?: number;
  /** The host's tag for the tile drawn, so the same tile answered again is not loaded again. */
  etag?: string;
}

/** Frames before a failed tile is asked for again, doubling with each failure in a row up to the most: about 1 s to 30 s. */
const TILE_RETRY_FRAMES = 60;
const TILE_RETRY_MAX_FRAMES = 1800;

export async function createPlanetView(o: PlanetViewOptions): Promise<PlanetView> {
  const { scene, camera, planet } = o;
  // A planet that starts out not holding the visitor has no arrival of its own.
  const arrived: Arrival = o.body ? { at: planet.spawn, look: [0, 0], warnings: [] } : arrivalOf(planet, o.fragment);
  for (const w of arrived.warnings) o.warn(w, `#${o.fragment}`);
  // Whether the planet holds the visitor; and how many times it has come to, so what was asked for before it last let go is dropped.
  let held = o.body !== true;
  let heldTimes = held ? 1 : 0;
  let gone = false;

  const root = new TransformNode('planet', scene);
  let anchor = anchorTransform(planet.radius, arrived.at[0], arrived.at[1], 0);
  // How much smaller, and about which scene point, the planet is drawn; none at its own size.
  let drawnNear: { scale: number; about: Vec3 } | undefined;
  // Each mesh's world matrix brought up to date once a frame (and again after the origin moves), however
  // many lines the view casts at the ground and the water: a planet's walkable set is thousands of meshes.
  let freshStamp = 0;
  const freshAt = new WeakMap<AbstractMesh, number>();
  const freshen = (m: AbstractMesh) => {
    if (freshAt.get(m) === freshStamp) return;
    m.computeWorldMatrix(true);
    freshAt.set(m, freshStamp);
  };
  // The world boxes of the meshes walked on, of the blocks' alone, and of the water surfaces, so a line looks
  // only at the meshes whose box it crosses: one index a list, since each keeps the list it read last.
  const walkBoxes = createBoxIndex(freshen);
  const blockBoxes = createBoxIndex(freshen);
  const waterBoxes = createBoxIndex(freshen);
  const placeRoot = () => {
    freshStamp++;
    // Babylon multiplies row vectors: scene = p · M, so M's columns are the local axes.
    const [x, y, z] = anchor.axes;
    const m = Matrix.FromValues(x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, 0, 0, 0, 1);
    root.rotationQuaternion = Quaternion.FromRotationMatrix(m);
    const t = anchor.apply([0, 0, 0]);
    // Drawn smaller about a point, it looks from there as it would at its own size.
    const k = drawnNear?.scale ?? 1;
    const about = drawnNear?.about ?? [0, 0, 0];
    root.scaling.setAll(k);
    root.position.set(k * t[0] + (1 - k) * about[0], k * t[1] + (1 - k) * about[1], k * t[2] + (1 - k) * about[2]);
    root.computeWorldMatrix(true);
  };
  placeRoot();

  const pending = new Set<Promise<unknown>>();
  const track = <T>(p: Promise<T>): Promise<T> => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
    return p;
  };

  // Tiles swapped for finer or coarser ones dissolve into them (tileFade.ts): the tiles' materials, each mesh's fade
  // this frame, the swaps under way, and the plugin, fetched now so it is there before the first tile is.
  const tileMaterials = new WeakSet<object>();
  const fadeByMesh = new WeakMap<AbstractMesh, TileFade>();
  const fades = createTileFades();
  let fadeFx: TileFadeHandle | undefined;
  let fadeDrawn = new Set<string>();
  let fadeHolding = new Set<string>();
  void track(
    (async () => {
      try {
        const m = await (o.loadTileFade ?? (() => import('./tileFadeChunk')))();
        if (!gone) fadeFx = m.createTileFadeOn(scene, { isTileMaterial: (mat) => tileMaterials.has(mat), fadeOf: (mesh) => fadeByMesh.get(mesh) });
      } catch (err) {
        o.warn('veml:planet:tile-fade-unavailable', String(err));
      }
    })(),
  );
  // The terrain's long shadows at a low sun (horizonShadows.ts), for a planet whose description names horizon data:
  // fetched then, and a tile that arrives meanwhile waits for it, since a plugin put on a material that has drawn
  // rebuilds its shader. A planet that names none fetches nothing and waits for nothing.
  let horizonFx: HorizonShadowsHandle | undefined;
  let horizonGate: Promise<void> | undefined;
  const loadHorizon = (directions: number) => {
    horizonGate = track(
      (async () => {
        try {
          const m = await (o.loadHorizonShadows ?? (() => import('./horizonShadowsChunk')))();
          if (!gone) horizonFx = m.createHorizonShadowsOn(scene, { isTileMaterial: (mat) => tileMaterials.has(mat), root, directions, warn: (name) => o.warn(name, planet.src.resolved) });
        } catch (err) {
          o.warn('veml:planet:horizon-unavailable', String(err));
        }
      })(),
    );
  };

  // The description, then its terrain, and its surface scheme's blocks.
  let tree: TileTree | undefined;
  let chunks: AreaChunks | undefined;
  // Digging and placing, where the planet offers it: its blocks drawn again as the planet changes them, near and far.
  let editor: PlanetEditor | undefined;
  // What the planet offers for editing, loaded only while it holds the visitor.
  let editOffer: PlanetEditInfo | undefined;
  let editAsked = false;
  const loadEditor = async (offer: PlanetEditInfo) => {
    editAsked = true;
    const times = heldTimes;
    try {
      const m = await (o.loadEdit ?? (() => import('./editChunk')))();
      if (gone || !chunks || !held || times !== heldTimes) return;
      const near = chunks;
      editor = m.createPlanetEditor({
        scene,
        camera,
        canvas: scene.getEngine().getRenderingCanvas(),
        edit: offer,
        // The world the visitor opened; with none known, no write origin vouches and nothing is offered.
        documentUrl: o.worldUrl ?? '',
        hint: (n) => o.hint?.(n) ?? null,
        // How the things that move are drawn: the world's hints under the visitor's choice, read live.
        things: () => thingsLookOf((n) => o.hint?.(n), o.quality?.things?.() ?? 'auto'),
        // Reads and writes both by the view's fetch, which is the world's: a write carries its own pass and no cookie.
        fetchImpl: (u, init) => o.fetchImpl(u, init),
        token: () => planetTokenFor(offer, (k) => hostStore('passes')?.getItem(k) ?? null),
        area: () => near.area(),
        reload: (slot, corner) => near.reload(slot, corner),
        drawn: { meshes: (at, radius) => near.walkableNear(at, radius), Ray },
        // The far tiles over a change are fetched again; each answers with what it was only while its record is the same.
        // One shown is fetched now; one hidden (a coarser tile, which a host takes longest to build) once it next shows.
        refreshTiles: (at) => {
          const over: Array<{ url: string; radius: number }> = [];
          for (const [url, t] of [...tiles]) {
            if (t.state !== 'ready' || !t.meshes.some((m) => m.getBoundingInfo().boundingBox.intersectsPoint(at))) continue;
            if (shown.has(url)) over.push({ url, radius: Math.max(...t.meshes.map((m) => m.getBoundingInfo().boundingSphere.radiusWorld)) });
            else outdated.add(url);
          }
          for (const url of finestTiles(over)) reloadTile(url);
        },
        ...(o.act ? { act: o.act } : {}),
      });
    } catch (err) {
      o.warn('veml:planet:edit-unavailable', String(err));
    }
  };
  let description: PlanetDescription | undefined;
  /** The pictures the description names, its night lights and cloud map, and their view once one is first wanted. */
  let picturesNamed: PlanetDescription['pictures'];
  let pictures: PicturesView | undefined;
  // The worlds on the planet's surface, once its description has said which.
  let sites: Sites | undefined;
  /**
   * The style the ground is drawn in: the visitor's choice, or on their `auto` the one the world's
   * `planet.terrain-style` hint asks for, both read live (the menu or a script may change them), where the host serves
   * it, else the host's own.
   */
  const styleNow = (): string | undefined =>
    description ? terrainStyleOf(o.hint?.('planet.terrain-style'), description.styles, o.quality?.terrainStyle?.() ?? 'auto') : undefined;
  // The start-up stages, each marked once in the page's performance timeline (`webverse:<stage>`), for a slow start to be read.
  const stagesMarked = new Set<string>();
  const markStage = (stage: string) => {
    if (stagesMarked.has(stage)) return;
    stagesMarked.add(stage);
    try {
      performance.mark(`webverse:${stage}`);
    } catch {
      // No timeline here: nothing to mark.
    }
  };
  // The style the tile tree is drawn in.
  let treeStyle: string | undefined;
  const treeOf = (d: PlanetDescription, style: string | undefined) =>
    createTileTree({
      // A tier without textures asks the planet for its terrain in colours, and the world says how its far trees
      // are drawn and in what style; the host passes the ask on to every tile.
      url: terrainUrlOf(d.terrain, { textures: o.quality?.textures, farTrees: o.hint?.('planet.far-trees'), ...(style ? { style } : {}) }),
      fetchJson: async (url) => {
        const r = await o.fetchImpl(url);
        if (!r.ok) throw new Error(`${r.status} ${url}`);
        return r.json();
      },
    });
  void track(
    (async () => {
      try {
        const res = await o.fetchImpl(planet.src.resolved);
        const json: unknown = res.ok ? await res.json() : null;
        const read = readPlanetDescription(json, planet.src.resolved);
        if (!read.ok) {
          o.warn(read.reason, planet.src.resolved);
          return;
        }
        for (const w of read.warnings) o.warn(w, planet.src.resolved);
        description = read.description;
        if (description.horizon) loadHorizon(description.horizon.directions);
        markStage('planet-description');
        picturesNamed = read.description.pictures;
        // A scheme this shell does not know is ignored: the planet is drawn from its terrain.
        const surface = read.description.surface;
        if (surface?.scheme === CUBE_SPHERE_SCHEME) {
          const cs = readCubeSphere(surface, planet.src.resolved);
          for (const w of cs.warnings) o.warn(w, planet.src.resolved);
          if (cs.surface) {
            chunks = createAreaChunks({
              scene, surface: cs.surface, radius: planet.radius, fetchImpl: o.fetchImpl, loadGlb: o.loadGlb, warn: o.warn,
              wantCopy: (m) => copyFor(m),
              ...(o.quality ? { chunkRadius: o.quality.chunkRadius } : {}),
            });
            editOffer = readPlanetEdit(json, planet.src.resolved);
            if (editOffer && held) void track(loadEditor(editOffer));
          }
        }
        if (o.loadSite && !gone) {
          sites = createSites({ scene, root, radius: planet.radius, sites: [...planet.sites, ...read.description.sites], load: o.loadSite, ask: () => siteAskOf((n) => o.hint?.(n)), ...(o.siteBudget ? { budget: o.siteBudget } : {}), warn: o.warn });
        }
        treeStyle = styleNow();
        tree = treeOf(read.description, treeStyle);
        await track(tree.idle());
        markStage('planet-tileset');
      } catch (err) {
        o.warn('veml:planet:description-unavailable', String(err));
      }
    })(),
  );

  // The air: as high as the world says, or none; the world's own sky colour and fog kept to give back.
  const airHint = o.atmosphere?.air ?? 'auto';
  const airTop = Number(airHint);
  const air = airHint !== 'auto' && airHint !== 'none' && Number.isFinite(airTop) ? atmosphereOf(planet.radius, { top: airTop }) : atmosphereOf(planet.radius);
  const atmosphere = airHint === 'none' || airTop === 0 ? undefined : o.atmosphere;
  const zoomOn = (): boolean => (typeof o.zoom === 'function' ? o.zoom() : o.zoom === true);
  let sky: AtmosphereHandle | undefined;
  let veil: AirVeilHandle | undefined;
  /** Whether what was asked for while the planet held the visitor `times` times is still wanted. */
  const stale = (times: number) => gone || !held || times !== heldTimes;
  // The world's own sky, as it was when the planet came to hold the visitor, given back when it lets them go.
  let worldSky = { clear: scene.clearColor.clone(), fogMode: scene.fogMode, fogColor: scene.fogColor.clone(), fogDensity: scene.fogDensity };
  /** The air, drawn while the planet holds the visitor. */
  const raiseAir = () => {
    worldSky = { clear: scene.clearColor.clone(), fogMode: scene.fogMode, fogColor: scene.fogColor.clone(), fogDensity: scene.fogDensity };
    if (!atmosphere) return;
    const { load, engineKind } = atmosphere;
    const times = heldTimes;
    scene.clearColor.set(0, 0, 0, 1);
    void track(
      (async () => {
        try {
          const m = await load();
          if (stale(times)) return;
          sky = m.createAtmosphere(scene, air, { ...(engineKind ? { engineKind } : {}), ...(o.quality?.sky ?? SKY_STEPS) });
          if (m.createAirVeil) veil = m.createAirVeil(scene, air, { ...(engineKind ? { engineKind } : {}) });
        } catch (err) {
          o.warn('veml:planet:atmosphere-unavailable', String(err));
        }
      })(),
    );
  };
  /** A scene vector in the planet's frame. */
  const toPlanet = (s: Vector3): Vec3 => {
    const [x, y, z] = anchor.axes;
    return [0, 1, 2].map((k) => x[k]! * s.x + y[k]! * s.y + z[k]! * s.z) as Vec3;
  };
  /** A number from the world's hints, or undefined for `auto`, nothing, or what is not a number. */
  const dayNumber = (name: string): number | undefined => {
    const v = o.hint?.(name);
    if (v === undefined || v === null || v === 'auto') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  // The day: the sun fixed in the planet's frame as it turns (sun.ts). A planet that declares its day has the
  // same hour for every visitor, read off the visitor's own clock; one that does not has the shell's, on a clock
  // that starts with the view. `dayClockS` is the view's own either way, and what the sky's animations run on.
  // A world with a clock of its own gives the time in place of the visitor's clock, and the rate time passes at.
  const nowS = () => o.worldClock?.()?.timeS ?? (o.now ?? Date.now)() / 1000;
  const rateNow = () => o.worldClock?.()?.rate ?? 1;
  const { day, shared: dayShared } = planetDay(planet, arrived.at[1]);
  const tideClock = planetTide(planet);
  let dayClockS = 0;
  /** The view's own clock for the hour of a planet that declares no day: it passes at the world clock's rate. */
  let hourClockS = 0;
  /** The seconds the day's hour is read at: since the epoch where the day is the planet's, else since the view opened. */
  const dayAtS = () => (dayShared ? nowS() : hourClockS);
  /** A planet-frame direction in the scene. */
  const toSceneVector = (v: Vec3): Vector3 => {
    const [x, y, z] = anchor.axes;
    return new Vector3(x[0] * v[0] + x[1] * v[1] + x[2] * v[2], y[0] * v[0] + y[1] * v[1] + y[2] * v[2], z[0] * v[0] + z[1] * v[1] + z[2] * v[2]);
  };
  let sunNow = DEFAULT_SUN.clone();
  /** How much of the noon sun's light reaches the eye this frame, 0 to 1, its colour, and how much of the day's sky light. */
  let sunStrength = 1;
  let sunTint: Vec3 = [1, 1, 1];
  let skyGlow = 1;
  /** The sine of the sun's elevation over the visitor's horizon, this frame. */
  let sunHeight = 1;
  /** How much of the day's sky light there is this frame, 0 at night to 1 by day: what the blocks' glow is weighed against. */
  let dayShare = 1;
  /** Toward the sun, in the scene, this frame. */
  const sunInScene = (): Vector3 => sunNow.clone();
  /**
   * The night sky this frame: the stars the world asks for, in a sky fixed
   * while the planet turns under it, so it turns in the planet's frame as the
   * sun does, a quarter about the axis every six hours.
   */
  /** The system's sky it draws by, when it is not its own (setSystemSky). */
  let systemSky: SystemSky | null = null;
  /**
   * The system's sky, where it is the one drawn by: not while this planet holds the visitor and declares its own day,
   * whose hour the planet profile makes the same for every visitor on it.
   */
  const givenSky = (): SystemSky | null => {
    if (worldSun) return { sun: toSceneVector(worldSun.sun), stars: worldStars(worldSun) };
    return held && dayShared ? null : systemSky;
  };
  /** The world's own sun, where it has one: it comes before the planet's day and the system's sky alike. */
  let worldSun: WorldSunOnPlanet | null = null;
  /** The stars under the world's sun: the planet's own, in a sky that stands still in the world's coordinates. */
  const worldStars = (w: WorldSunOnPlanet): SkyFrame => {
    const [x, y, z] = anchor.axes;
    const toPlanetM = Matrix.FromValues(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1);
    const [a, b, c] = w.toWorld;
    const toWorldM = Matrix.FromValues(a[0], b[0], c[0], 0, a[1], b[1], c[1], 0, a[2], b[2], c[2], 0, 0, 0, 0, 1);
    return { ...ownSkyFrame(), toStars: toPlanetM.multiply(toWorldM) };
  };
  /** Toward the sun in the scene by its own day. */
  const daySun = (): Vector3 => toSceneVector(sunDirection(day, dayAtS())).normalize();
  const skyFrame = (): SkyFrame => givenSky()?.stars ?? ownSkyFrame();
  const ownSkyFrame = (): SkyFrame => {
    const v = o.hint?.('planet.stars');
    const density = v === 'none' ? 0 : dayNumber('planet.stars') ?? STAR_DEFAULTS.density;
    const seed = dayNumber('planet.star-seed') ?? STAR_DEFAULTS.seed;
    const turn = starsTurn(hourAt(day, dayAtS()));
    const [x, y, z] = anchor.axes;
    const toPlanetM = Matrix.FromValues(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1);
    const c = Math.cos(turn), s = Math.sin(turn);
    // Back through the turn in longitude (from +x toward +z), to the sky the stars hang in.
    const undo = Matrix.FromValues(c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1);
    return { toStars: toPlanetM.multiply(undo), timeS: dayClockS, starDensity: density, starSeed: seed };
  };
  // The stars and the sun where no air is drawn: in space by the largest planet while none holds the visitor, and in
  // the sky of a planet with no air that holds them. Loaded the first time it is wanted.
  let starField: StarFieldHandle | undefined;
  let starsAsked = false;
  const drawStars = (eye: Vector3, wanted: boolean, sun: Vector3) => {
    if (!wanted) {
      starField?.setEnabled(false);
      return;
    }
    if (!starField) {
      const from = o.atmosphere;
      if (starsAsked || !from) return;
      starsAsked = true;
      void track(
        (async () => {
          try {
            const m = await from.load();
            if (gone || !m.createStarField) return;
            starField = m.createStarField(scene, from.engineKind ? { engineKind: from.engineKind } : {});
          } catch (err) {
            o.warn('veml:planet:atmosphere-unavailable', String(err));
          }
        })(),
      );
      return;
    }
    starField.setEnabled(true);
    starField.update(eye, sun, skyFrame());
  };
  /** The eye's height over the planet's radius, metres. */
  const eyeAltitude = (): number => {
    camera.computeWorldMatrix();
    const e = anchor.unapply([camera.globalPosition.x, camera.globalPosition.y, camera.globalPosition.z]);
    return Math.hypot(e[0], e[1], e[2]) - planet.radius;
  };
  // The world's lights as it set them, given back with the view: its sun (its first directional
  // light, or one of the view's own) is turned to the day's sun and dimmed and reddened by the air
  // its light comes through; its sky lights fade to a faint glow at night.
  const asSet = new Map<Light, { intensity: number; diffuse: Color3 }>();
  let ownSun: DirectionalLight | undefined;
  const remember = (l: Light) => {
    if (!asSet.has(l)) asSet.set(l, { intensity: l.intensity, diffuse: l.diffuse.clone() });
    return asSet.get(l)!;
  };
  const driveSun = (eyeOnPlanet: Vec3, deltaMs: number) => {
    dayClockS += deltaMs / 1000;
    hourClockS += (deltaMs / 1000) * rateNow();
    sunNow = givenSky()?.sun.normalize() ?? daySun();
    const sun = toPlanet(sunNow);
    let light = scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight | undefined;
    if (!light) light = ownSun = new DirectionalLight('planetSun', sunNow.scale(-1), scene);
    const e = Math.hypot(eyeOnPlanet[0], eyeOnPlanet[1], eyeOnPlanet[2]) || 1;
    const up: Vec3 = [eyeOnPlanet[0] / e, eyeOnPlanet[1] / e, eyeOnPlanet[2] / e];
    const sunUp = up[0] * sun[0] + up[1] * sun[1] + up[2] * sun[2];
    sunHeight = sunUp;
    // The light through the air, against the light from overhead: the world's sun is as the world set it at noon.
    const through = atmosphere ? sunlight(air, eyeOnPlanet, sun) : sunUp > 0 ? ([1, 1, 1] as Vec3) : ([0, 0, 0] as Vec3);
    const overhead = atmosphere ? sunlight(air, eyeOnPlanet, up) : ([1, 1, 1] as Vec3);
    const share = through.map((v, k) => Math.min(1, v / Math.max(overhead[k]!, 1e-6))) as Vec3;
    const strongest = Math.max(...share);
    sunStrength = strongest;
    const base = remember(light);
    light.direction = sunNow.scale(-1);
    light.intensity = base.intensity * strongest;
    if (strongest > 0) light.diffuse = new Color3(base.diffuse.r * (share[0] / strongest), base.diffuse.g * (share[1] / strongest), base.diffuse.b * (share[2] / strongest));
    const daylight = Math.min(1, Math.max(0, (sunUp + 0.2) / 0.35));
    dayShare = daylight * daylight * (3 - 2 * daylight);
    const glow = NIGHT_SKY_LIGHT + (1 - NIGHT_SKY_LIGHT) * dayShare;
    skyGlow = glow;
    const skyLight = dayNumber('planet.sky-light') ?? SKY_LIGHT_DEFAULT;
    sunTint = strongest > 0 ? (share.map((v) => v / strongest) as Vec3) : [1, 1, 1];
    for (const l of scene.lights) {
      if (l.getClassName() !== 'HemisphericLight') continue;
      l.intensity = remember(l).intensity * glow * skyLight;
    }
    turnSkyFill(eyeOnPlanet, up, sun, sunUp, light, deltaMs);
  };
  // The sky's fill light turned and coloured (skyFill.ts): the world's first hemispheric light is left as set,
  // and the change from it is handed to the ground's plugin. The sky is looked at, and the ground under the
  // visitor (groundNear), once a second.
  let skyFillNow: SkyFillLight | null = null;
  let skySeen: Vec3 | undefined;
  let groundNear: Vec3 | undefined;
  let skyFillClockMs = Infinity;
  const turnSkyFill = (eyeOnPlanet: Vec3, up: Vec3, sun: Vec3, sunUp: number, light: DirectionalLight, deltaMs: number) => {
    const strength = o.skyFill ? o.skyFill() : o.hint ? skyFillAskOf(o.hint) : SKY_FILL_DEFAULT;
    const hemi = scene.lights.find((l) => l.getClassName() === 'HemisphericLight') as (Light & { groundColor: Color3 }) | undefined;
    if (strength <= 0 || !atmosphere || !hemi) {
      skyFillNow = null;
      return;
    }
    skyFillClockMs += deltaMs;
    if (skyFillClockMs >= SKY_FILL_EVERY_MS || !skySeen) {
      skyFillClockMs = 0;
      // Overhead, and about the horizon toward the sun, away from it and to either side, ten degrees up.
      let flat: Vec3 = [sun[0] - up[0] * sunUp, sun[1] - up[1] * sunUp, sun[2] - up[2] * sunUp];
      const fl = Math.hypot(...flat);
      flat = fl > 1e-6 ? (flat.map((v) => v / fl) as Vec3) : Math.abs(up[0]) < 0.9 ? [0, -up[2], up[1]] : [up[2], 0, -up[0]];
      const across: Vec3 = [up[1] * flat[2] - up[2] * flat[1], up[2] * flat[0] - up[0] * flat[2], up[0] * flat[1] - up[1] * flat[0]];
      const at = (h: Vec3): Vec3 => {
        const d: Vec3 = [h[0] + 0.18 * up[0], h[1] + 0.18 * up[1], h[2] + 0.18 * up[2]];
        const l = Math.hypot(...d);
        return skyColour(air, eyeOnPlanet, [d[0] / l, d[1] / l, d[2] / l], sun, 8, 2);
      };
      const zenith = skyColour(air, eyeOnPlanet, up, sun, 8, 2);
      const round = [flat, flat.map((v) => -v) as Vec3, across, across.map((v) => -v) as Vec3].map(at);
      skySeen = zenith.map((z, k) => 0.5 * z + 0.125 * round.reduce((s, c) => s + c[k]!, 0)) as Vec3;
      groundNear = groundAbout();
    }
    const world = { sky: [remember(hemi).diffuse.r, remember(hemi).diffuse.g, remember(hemi).diffuse.b] as Vec3, ground: [hemi.groundColor.r, hemi.groundColor.g, hemi.groundColor.b] as Vec3 };
    const onGround = light.intensity * Math.max(0, sunUp);
    const change = skyFillChange({
      world,
      sky: skySeen!,
      // Without the ground's colour, the world's own from below.
      ground: groundNear ?? [0, 0, 0],
      sunOnGround: [light.diffuse.r * onGround, light.diffuse.g * onGround, light.diffuse.b * onGround],
      fill: hemi.intensity,
      strength,
    });
    if (!groundNear) change.ground = [0, 0, 0];
    const u = toSceneVector(up).normalize();
    skyFillNow = { up: [u.x, u.y, u.z], sky: change.sky, ground: change.ground };
  };
  // The fog the world's hints ask for, read live: `none` for none, the shell's for `auto`.
  const fogWanted = (): FogLayer => {
    const n = (name: string): number | undefined => {
      const v = o.hint?.(name);
      if (v === undefined || v === null || v === 'auto') return undefined;
      const x = Number(v);
      return Number.isFinite(x) ? x : undefined;
    };
    const s: FogSettings = {};
    const amount = o.hint?.('planet.fog') === 'none' ? 0 : n('planet.fog');
    if (amount !== undefined) s.amount = amount;
    const height = n('planet.fog-height');
    if (height !== undefined) s.height = height;
    s.floor = n('planet.fog-floor') ?? fogFloorFound;
    const patchiness = n('planet.fog-patchiness');
    if (patchiness !== undefined) s.patchiness = patchiness;
    const colour = o.hint?.('planet.fog-color');
    if (colour && colour !== 'auto') {
      const c = parseColor(colour).color;
      if (c.form !== 'neutral') s.color = [c.r, c.g, c.b];
    }
    return fogLayerOf(air, s);
  };
  /** How thick the world asks its haze to be: 1 the shell's, 0 for none. */
  const hazeStrength = (): number => {
    const v = o.hint?.('planet.haze');
    if (v === 'none') return 0;
    const x = v === undefined || v === null || v === 'auto' ? 1 : Number(v);
    return Number.isFinite(x) ? Math.max(0, x) : 1;
  };
  /** The haze as the clouds fade by it, this frame. */
  let cloudHaze = { beta: 0, height: 1, planetRadius: planet.radius };
  // The fog's floor, where the world gives none: the lowest ground about the eye (no lower than the
  // sea's level, which the fog lies on over the water), looked for every so often and eased toward.
  let fogFloorFound = 0;
  let fogFloorSeen = false;
  // One look a frame, round the points about the eye, so no frame pays for them all.
  let floorLook = 0;
  let roundLowest = Infinity;
  const findFogFloor = () => {
    // About the eye, which stands where the visitor does, or over them while zoomed.
    const f = camera.globalPosition;
    const [dx, dz] = FOG_FLOOR_SAMPLES[floorLook]!;
    const x = f.x + dx, z = f.z + dz;
    const y = groundUnder(x, z, f.y + FOG_FLOOR_REACH_M, f.y - FOG_FLOOR_REACH_M);
    if (y !== undefined) {
      const p = anchor.unapply([x, y, z]);
      roundLowest = Math.min(roundLowest, Math.hypot(p[0], p[1], p[2]) - planet.radius);
    }
    floorLook = (floorLook + 1) % FOG_FLOOR_SAMPLES.length;
    if (floorLook !== 0) return;
    const lowest = roundLowest;
    roundLowest = Infinity;
    if (!Number.isFinite(lowest)) return;
    const target = Math.max(0, lowest);
    fogFloorFound = fogFloorSeen ? fogFloorFound + (target - fogFloorFound) * FOG_FLOOR_EASE : target;
    fogFloorSeen = true;
  };
  /**
   * The sky drawn around the planet's centre, and the haze and fog laid along
   * the eye's lines by the veil, which belong to the place, so the scene's own
   * fog (a thickness around the eye) is off while the air is drawn; under
   * water, the water's look is the scene's fog.
   */
  const drawAir = (eye: Vector3, eyeOnPlanet: Vec3) => {
    if (!atmosphere) return;
    const sun = sunInScene();
    const c = anchor.apply([0, 0, 0]);
    const centre = new Vector3(c[0], c[1], c[2]);
    sky?.update(eye, centre, sun, skyFrame());
    const strength = hazeStrength();
    cloudHaze = { beta: hazeBeta(air, strength), height: air.rayleighHeight, planetRadius: planet.radius };
    scene.fogMode = Scene.FOGMODE_NONE;
    if (!veil) return;
    findFogFloor();
    // The sky's colours the haze takes, by the way the eye looks: level toward the sun's bearing and away from it, and overhead.
    const sunP = toPlanet(sun);
    const e = Math.hypot(eyeOnPlanet[0], eyeOnPlanet[1], eyeOnPlanet[2]) || 1;
    const up: Vec3 = [eyeOnPlanet[0] / e, eyeOnPlanet[1] / e, eyeOnPlanet[2] / e];
    const along = sunP[0] * up[0] + sunP[1] * up[1] + sunP[2] * up[2];
    let flat: Vec3 = [sunP[0] - up[0] * along, sunP[1] - up[1] * along, sunP[2] - up[2] * along];
    const fl = Math.hypot(...flat);
    flat = fl > 1e-6 ? [flat[0] / fl, flat[1] / fl, flat[2] / fl] : toPlanet(new Vector3(0, 0, -1));
    const away: Vec3 = [-flat[0], -flat[1], -flat[2]];
    const hazeToward = skyColour(air, eyeOnPlanet, flat, sunP, 8, 2);
    const hazeAway = skyColour(air, eyeOnPlanet, away, sunP, 8, 2);
    const hazeZenith = skyColour(air, eyeOnPlanet, up, sunP, 8, 2);
    const fog = fogWanted();
    const lit = fog.color.map((v, k) => v * (0.35 * skyGlow + 0.65 * sunStrength * sunTint[k]!)) as Vec3;
    const [x, y, z] = anchor.axes;
    const toPlanetM = Matrix.FromValues(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1);
    veil.update({ eye: eye.clone(), centre, toPlanet: toPlanetM, sun, hazeToward, hazeAway, hazeZenith, hazeBeta: cloudHaze.beta, hazeHeight: air.rayleighHeight, fog, fogLight: lit });
  };

  // The planet's pictures in this view: nothing of them is made or fetched for a planet whose description names none.
  const picturesOf = (): PicturesView | undefined => {
    if (pictures || !picturesNamed || gone) return pictures;
    pictures = createPicturesView({
      scene, pictures: picturesNamed, load: o.loadPictures ?? (() => import('./picturesChunk')), fetchImpl: (u) => o.fetchImpl(u), warn: o.warn, track,
      ...(o.atmosphere?.engineKind ? { engineKind: o.atmosphere.engineKind } : {}),
      // Carried above the ground and the air: the air's top where there is air, and never lower than a share of the radius.
      planetRadius: planet.radius, carrierRadius: planet.radius + Math.max(atmosphere ? air.top : 0, PICTURE_CARRIER_SHARE * planet.radius),
      ...(planet.dayLength !== undefined ? { dayLength: planet.dayLength } : {}),
    });
    return pictures;
  };
  // The clouds: fetched once the world's cover any of the sky, then a layer drawn for each the world
  // lists, kept in step with its hints, and their shadows on the scene's lit materials.
  let cloudChunk: CloudsModule | undefined;
  let cloudsAsked = false;
  const cloudLayers: { handle: CloudsHandle; drawn: string }[] = [];
  /** Layers drawn before the way they are drawn changed (from inside the hold or outside it), kept until the new ones are ready, so no frame goes without clouds. */
  let retiringClouds: { handle: CloudsHandle; away: boolean }[] = [];
  /** Whether the layers drawn now are drawn from outside the hold. */
  let cloudsAway = false;
  /** Frames the layers drawn now have been ready for: a marched volume draws through a picture of the frame before. */
  let cloudsReadyFrames = 0;
  let shadows: CloudShadowsHandle | undefined;
  let shadowsDrawn = '';
  let cloudTimeS = 0;
  const cloudsWanted = (): CloudLayer[] | null => {
    const ask = o.clouds ?? (o.hint ? () => cloudHintsOf(o.hint!) : undefined);
    if (!atmosphere || !ask) return null;
    const h = ask();
    // `none` keeps the layers drawn, covering nothing; `auto` is the shell's own layers.
    const count = h.cover === 'auto' ? CLOUD_LAYER_COUNT : h.cover === 'none' ? Math.max(cloudLayers.length, 1) : h.cover.length;
    const at = <T>(list: (T | 'auto')[], i: number): T | undefined => {
      const e = list[i];
      return e === undefined || e === 'auto' ? undefined : e;
    };
    // How thick each layer is, from the world's planet.cloud-thickness: one entry a layer, `auto` for the shell's.
    const perLayer = (name: string) => (o.hint?.(name) ?? '').split(/\s+/).map((e) => (e === '' || e === 'auto' || !Number.isFinite(Number(e)) ? undefined : Number(e)));
    const thicknessAsked = perLayer('planet.cloud-thickness');
    // How much each layer's cloud bases rise and fall from cloud to cloud, from planet.cloud-base-variety, 0 to 1 a layer.
    const varietyAsked = perLayer('planet.cloud-base-variety');
    const asked = Array.from({ length: count }, (_, i) => {
      const cover = Array.isArray(h.cover) ? at(h.cover, i) : undefined;
      const s: Partial<CloudSettings> = {};
      if (cover !== undefined) s.cover = cover;
      const altitude = at(h.altitude, i), size = at(h.size, i), wind = at(h.wind, i), color = at(h.color, i), opacity = at(h.opacity, i), shadow = at(h.shadow, i);
      if (altitude !== undefined) s.altitude = altitude;
      if (size !== undefined) s.size = size;
      if (wind !== undefined) s.wind = wind;
      if (color !== undefined) s.color = color;
      if (opacity !== undefined) s.opacity = opacity;
      if (shadow !== undefined) s.shadow = shadow;
      const thickness = thicknessAsked[i];
      if (thickness !== undefined) s.thickness = thickness;
      const baseVariety = varietyAsked[i];
      if (baseVariety !== undefined) s.baseVariety = baseVariety;
      return s;
    });
    const layers = cloudLayersOf(air, asked);
    return h.cover === 'none' ? layers.map((l) => ({ ...l, cover: 0 })) : layers;
  };
  /** The layers drawn now, lowest first: none until the clouds' chunk has come. */
  let layersDrawn: CloudLayer[] = [];
  /** How the layers are drawn now, flat or as volumes and with how many steps: a change draws them anew. */
  let cloudsMode = '';
  const drawClouds = (eye: Vector3, deltaMs: number, away = false) => {
    cloudTimeS += (deltaMs / 1000) * rateNow();
    const hinted = cloudsWanted();
    if (!hinted || !atmosphere?.loadClouds) return;
    // A cloud map stands in the place of the layers the hints give: one layer, or none while its first picture is on its way.
    const mapped = picturesOf()?.cloudMapLayers(hinted, nowS());
    const layers = mapped ?? hinted;
    if (!mapped && !cloudChunk) {
      if (cloudsAsked || !layers.some((l) => l.cover > 0)) return;
      cloudsAsked = true;
      const { loadClouds } = atmosphere;
      void track(
        (async () => {
          try {
            const m = await loadClouds();
            if (!gone) cloudChunk = m;
          } catch (err) {
            o.warn('veml:planet:clouds-unavailable', String(err));
          }
        })(),
      );
      return;
    }
    const engineKind = atmosphere.engineKind;
    const octaves = o.quality?.sky?.cloudOctaves ?? CLOUD_OCTAVES;
    // As volumes where the visitor's tier marches them and the world does not turn that off (planet.cloud-volume); otherwise flat.
    // Marched at the tier's share of the screen, or the world's (planet.cloud-detail: full, half or quarter).
    const sky = o.quality?.sky;
    // From outside the hold, sheets: the whole planet is a few hundred pixels, and a march there costs the ground's.
    const volume = !away && sky?.cloudVolume === true && o.hint?.('planet.cloud-volume') !== 'off'
      ? { steps: sky.cloudSteps ?? 32, lightSteps: sky.cloudLightSteps ?? 4, scale: cloudScaleOf(sky.cloudScale ?? 1, o.hint?.('planet.cloud-detail')) }
      : undefined;
    const mode = mapped ? JSON.stringify({ map: true, away }) : JSON.stringify({ volume: volume ?? null, away });
    if (mode !== cloudsMode) {
      for (const { handle } of cloudLayers.splice(0)) retiringClouds.push({ handle, away: cloudsAway });
      cloudsMode = mode;
      cloudsAway = away;
      cloudsReadyFrames = 0;
    }
    // A layer for each the world lists: new ones drawn, those it no longer lists let go.
    while (cloudLayers.length < layers.length) {
      const layer = layers[cloudLayers.length]!;
      const handle = mapped ? pictures!.createCloudMap(layer) : cloudChunk!.createClouds(scene, layer, { ...(engineKind ? { engineKind } : {}), octaves, ...(volume ? { volume } : {}) });
      if (away) {
        handle.setGroup?.(BODY_GROUP);
        handle.setOutside?.(true);
        // Its group keeps the depth of what is in front, whether or not this planet's ground ever comes to set it so.
        scene.setRenderingAutoClearDepthStencil(BODY_GROUP, false, false, false);
      } else {
        handle.setGroup?.(HELD_CLOUDS_GROUP);
        scene.setRenderingAutoClearDepthStencil(HELD_CLOUDS_GROUP, false, false, false);
      }
      cloudLayers.push({ handle, drawn: JSON.stringify(layer) });
    }
    while (cloudLayers.length > layers.length) cloudLayers.pop()!.handle.dispose();
    layers.forEach((layer, i) => {
      const key = JSON.stringify(layer);
      const drawn = cloudLayers[i]!;
      if (key !== drawn.drawn) {
        drawn.handle.setLayer(layer);
        drawn.drawn = key;
      }
    });
    // A cloud map casts no shadow and dims no flare: what the layers before it cast, where there were any, is taken off.
    const shading = mapped ? layersDrawn.map((l) => ({ ...l, cover: 0 })) : layers;
    layersDrawn = mapped ? [] : layers;
    if (!mapped) shadows ??= cloudChunk!.createCloudShadows(scene, { ...(engineKind ? { engineKind } : {}) });
    const all = JSON.stringify(shading);
    if (shadows && all !== shadowsDrawn) {
      shadows.setLayers(shading);
      shadowsDrawn = all;
    }
    if (mapped) pictures!.showCloudMap(cloudLayers.map((l) => l.handle), nowS());
    const c = anchor.apply([0, 0, 0]);
    const centre = new Vector3(c[0], c[1], c[2]);
    const [x, y, z] = anchor.axes;
    // Row vectors, as Babylon multiplies them: a scene vector times this is the planet's.
    const toPlanetM = Matrix.FromValues(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1);
    // Whole however high the eye is: seen from outside the hold they are drawn too, so they never fade in or out.
    const inside = (handle: CloudsHandle) => handle.update(eye, centre, toPlanetM, sunInScene(), cloudTimeS, cloudHaze, 1);
    // From outside: where the planet is drawn, smaller about a point beyond the camera's reach (placeRoot), and lit by
    // the scene's sun, as its air is. A sheet's cloud is read by the direction from the drawn centre, which drawing
    // smaller does not turn; the eye is given as far from that centre as it truly is from the planet's. The haze between
    // is the air's, which its shell draws over them. Their shadows are the held planet's to cast.
    const k = drawnNear?.scale ?? 1;
    const about = drawnNear?.about ?? [0, 0, 0];
    const drawn = new Vector3(k * c[0] + (1 - k) * about[0], k * c[1] + (1 - k) * about[1], k * c[2] + (1 - k) * about[2]);
    const eyeAtOwnSize = drawn.add(eye.subtract(drawn).scale(1 / k));
    const light = scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight | undefined;
    const sun = light ? light.direction.scale(-1).normalize() : sunInScene();
    const noHaze = { beta: 0, height: cloudHaze.height, planetRadius: cloudHaze.planetRadius };
    const outside = (handle: CloudsHandle) => handle.update(eyeAtOwnSize, drawn, toPlanetM, sun, cloudTimeS, noHaze, 1, { centre: drawn, scale: k });
    for (const { handle } of cloudLayers) (away ? outside : inside)(handle);
    shadows?.update(centre, toPlanetM, away ? sun : sunInScene(), cloudTimeS, away ? 0 : 1);
    // The layers drawn before go once these have been ready to draw for a few frames; until then they are drawn as they were.
    if (retiringClouds.length > 0) {
      cloudsReadyFrames = cloudLayers.every(({ handle }) => handle.isReady()) ? cloudsReadyFrames + 1 : 0;
      if (cloudsReadyFrames > CLOUDS_SETTLE_FRAMES) {
        for (const { handle } of retiringClouds) handle.dispose();
        retiringClouds = [];
      } else for (const r of retiringClouds) (r.away ? outside : inside)(r.handle);
    }
  };

  // The night lights, where the description names them: placed as the clouds are, in their group, lit by no one and
  // shown where the sun the planet is lit by is down.
  const drawNightLights = (eye: Vector3, away = false) => {
    const pictures = picturesNamed?.nightLights ? picturesOf() : undefined;
    if (!pictures) return;
    const c = anchor.apply([0, 0, 0]);
    const centre = new Vector3(c[0], c[1], c[2]);
    const [x, y, z] = anchor.axes;
    const toPlanetM = Matrix.FromValues(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, 0, 0, 0, 1);
    if (!away) {
      pictures.drawNightLights({ eye, centre, toPlanet: toPlanetM, sun: sunInScene(), group: HELD_CLOUDS_GROUP, outside: false });
      scene.setRenderingAutoClearDepthStencil(HELD_CLOUDS_GROUP, false, false, false);
      return;
    }
    const k = drawnNear?.scale ?? 1;
    const about = drawnNear?.about ?? [0, 0, 0];
    const drawn = new Vector3(k * c[0] + (1 - k) * about[0], k * c[1] + (1 - k) * about[1], k * c[2] + (1 - k) * about[2]);
    const light = scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight | undefined;
    const sun = light ? light.direction.scale(-1).normalize() : sunInScene();
    pictures.drawNightLights({ eye: drawn.add(eye.subtract(drawn).scale(1 / k)), centre: drawn, toPlanet: toPlanetM, sun, drawn: { centre: drawn, scale: k }, group: BODY_GROUP, outside: true });
    scene.setRenderingAutoClearDepthStencil(BODY_GROUP, false, false, false);
  };
  // The sun's flare and the bloom: fetched once the world wants either, then as strong as it asks,
  // the flare dimmed by the air and cloud in front of the sun and gone with the ground in the way.
  let effects: SunEffectsHandle | undefined;
  let effectsAsked = false;
  let groundClear = 1;
  const strength = (name: string): number => {
    const v = o.hint?.(name);
    if (v === 'none') return 0;
    const n = v === undefined || v === null || v === 'auto' ? 1 : Number(v);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
  };
  const drawEffects = (eye: Vector3, eyeOnPlanet: Vec3) => {
    const loadEffects = atmosphere?.loadEffects;
    if (!loadEffects) return;
    const bloomAllowed = o.quality?.sky?.bloom !== false;
    const flareAsked = strength('planet.sun-flare');
    const bloomAsked = bloomAllowed ? strength('planet.bloom') : 0;
    if (!effects) {
      if (effectsAsked || (flareAsked <= 0 && bloomAsked <= 0)) return;
      effectsAsked = true;
      const engineKind = atmosphere.engineKind;
      void track(
        (async () => {
          try {
            const m = await loadEffects();
            if (held && !gone && !effects) effects = m.createSunEffects(scene, camera, { ...(engineKind ? { engineKind } : {}), bloom: bloomAllowed });
          } catch (err) {
            o.warn('veml:planet:effects-unavailable', String(err));
          }
        })(),
      );
      return;
    }
    // The ground between the eye and the sun, looked for every few frames.
    if (frame % SUN_SIGHT_EVERY === 0) {
      const ray = new Ray(eye.clone(), sunNow.clone(), camera.maxZ);
      // Whether any ground is in the way, not which is nearest: the first triangle met answers it.
      // A far tile with no copy of its vertices is asked by its bounds (sunSight.ts).
      groundClear = walkBoxes.meeting(view.walkableMeshes(), ray).some((m) => (freshen(m), rayMayMeet(ray, m) && groundMeetsRay([m], ray, (x) => noCopy.has(x)))) ? 0 : 1;
    }
    const sun = toPlanet(sunNow);
    const throughCloud = layersDrawn.length ? cloudShadow(layersDrawn.map((l) => ({ ...l, shadow: l.opacity })), eyeOnPlanet, sun, cloudTimeS) : 1;
    effects.update(eye, sunNow, flareAsked * sunStrength * throughCloud * groundClear, bloomAsked, sunTint);
  };

  // The eye: it adapts to the light where the visitor's tier allows (by default, unless the world fixes the
  // exposure), and sees the sun's beams where the tier draws them; the eye's chunk is fetched once either is wanted.
  let eyeFx: EyeHandle | undefined;
  let eyeAsked = false;
  const drawEye = (deltaMs: number) => {
    const loadEye = atmosphere?.loadEye;
    if (!loadEye) return;
    const read = (name: string) => o.hint?.(name);
    const beamsAllowed = o.quality?.sunbeams === true;
    const frame: EyeFrame = {
      dtS: deltaMs / 1000,
      exposure: exposureOf(read, o.quality?.eyeAdaptation !== false),
      sunbeams: sunbeamsOf(read, beamsAllowed),
      sunHeight,
      sun: sunNow.clone(),
    };
    if (!eyeFx) {
      const wanted = frame.sunbeams > 0 || frame.exposure?.mode === 'auto' || (frame.exposure?.mode === 'fixed' && frame.exposure.value !== 1);
      if (eyeAsked || !wanted) return;
      eyeAsked = true;
      const engineKind = atmosphere.engineKind;
      void track(
        (async () => {
          try {
            const m = await loadEye();
            if (held && !gone && !eyeFx) eyeFx = m.createEye(scene, camera, { ...(engineKind ? { engineKind } : {}), sunbeams: beamsAllowed });
          } catch (err) {
            o.warn('veml:planet:eye-unavailable', String(err));
          }
        })(),
      );
      return;
    }
    eyeFx.update(frame);
  };

  // Edges smoothed over frames, and the scene drawn smaller and rebuilt from them, where the visitor's tier or choice
  // asks: the code-split passes go first on the camera for the view's life. Off, nothing is fetched or added.
  let temporalFx: TemporalHandle | undefined;
  const temporalAsk = o.quality?.temporal;
  const loadTemporal = o.atmosphere?.loadTemporal;
  /** The temporal passes, while the planet holds the visitor: one planet's at a time. */
  const raiseTemporal = () => {
    if (!temporalAsk?.antialias || !loadTemporal) return;
    const engineKind = o.atmosphere?.engineKind;
    const times = heldTimes;
    void track(
      (async () => {
        try {
          const m = await loadTemporal();
          if (!stale(times)) temporalFx = m.createTemporal(scene, camera, { ...(engineKind ? { engineKind } : {}), upscale: temporalAsk.upscale });
        } catch (err) {
          o.warn('veml:planet:temporal-unavailable', String(err));
        }
      })(),
    );
  };

  // Contact shadows and motion blur, the visitor's device and comfort settings: each fetched only once wanted.
  const makeContactAndBlur = () =>
    createContactAndBlur({
      scene,
      camera,
      ...(o.atmosphere?.engineKind ? { engineKind: o.atmosphere.engineKind } : {}),
      contactShadows: o.quality?.contactShadows === true,
      ...(o.quality?.motionBlur ? { motionBlur: o.quality.motionBlur } : {}),
      ...(o.presenting ? { presenting: o.presenting } : {}),
      loadContactShadows: o.loadContactShadows ?? (() => import('./contactShadowsChunk')),
      loadMotionBlur: o.loadMotionBlur ?? (() => import('./motionBlurChunk')),
      track: (p) => void track(p),
      warn: o.warn,
    });
  let contactAndBlur = makeContactAndBlur();

  // The view's look, last on the camera: the world's colour grade, and the far ground softened while the eye is high,
  // where the visitor's tier draws them. The chunk is fetched once either is wanted; a world that grades nothing,
  // seen from the ground, never fetches it. The grade follows the tone mapping, so it is drawn on the tiers whose eye
  // adapts (medium and up); the focus reads the scene's depth, so on the tiers that measure the water's (high and up).
  let gradeFocusFx: GradeFocusHandle | undefined;
  let gradeFocusAsked = false;
  const drawGradeFocus = () => {
    const read = (name: string) => o.hint?.(name);
    const frame: GradeFocusFrame = {
      grade: gradeOf(read, o.quality?.eyeAdaptation !== false, o.worldUrl ?? planet.src.resolved),
      focus: focusOf(read, o.quality?.waterDepth !== false, o.quality?.focus?.() ?? 'auto') ? focusAt(clearance) : null,
    };
    if (!gradeFocusFx) {
      if (gradeFocusAsked || (!frame.grade && !frame.focus)) return;
      gradeFocusAsked = true;
      const load = o.loadGradeFocus ?? (() => import('./gradeFocusChunk'));
      const engineKind = o.atmosphere?.engineKind;
      void track(
        (async () => {
          try {
            const m = await load();
            if (held && !gone && !gradeFocusFx) gradeFocusFx = m.createGradeFocus(scene, camera, { ...(engineKind ? { engineKind } : {}), fetchImpl: o.fetchImpl, warn: o.warn });
          } catch (err) {
            o.warn('veml:planet:grade-focus-unavailable', String(err));
          }
        })(),
      );
      return;
    }
    gradeFocusFx.update(frame);
  };

  // The sun's shadows: while the world wants them and the visitor's device draws them, the blocks
  // near the visitor cast the sun's shadows, and they and the far terrain receive them. The sun is
  // the scene's first directional light. Where the world's own light already casts, its generator
  // takes the blocks too and stays the world's; otherwise the view makes one of its own.
  let sunCast: { light: Scene['lights'][number]; generator: ShadowGenerator; own: boolean; held?: Observer<Camera> } | undefined;
  let sunCastAsked = false;
  const sunCasters = new Set<AbstractMesh>();
  // How often the casters have come or gone, and what the view's own map showed when it was last drawn.
  let casterChanges = 0;
  let drawnPose: ShadowPose | undefined;
  // The plants' and the leaves' sway, as the world asks: their shadows move with them.
  const swayAsk = o.sway ?? (o.hint ? () => swayAskOf(o.hint!) : () => SWAY_DEFAULTS);
  const castersSway = () => o.quality?.sway !== false && swayAsk().strength > 0 && [...sunCasters].some((m) => !!m.material?.shadowDepthWrapper);
  // The view's own map is drawn only when something it shows has changed: looked at as each frame is about to draw it.
  const holdOrDraw = (light: Scene['lights'][number], generator: ShadowGenerator) => {
    if (light.intensity <= 0) return;
    const map = generator.getShadowMap();
    if (!map) return;
    const forward = camera.getDirection(Vector3.Forward());
    const up = camera.getDirection(Vector3.Up());
    const toSun = (light as DirectionalLight).direction;
    const reach = sunReach();
    const pose: ShadowPose = {
      eye: [camera.globalPosition.x, camera.globalPosition.y, camera.globalPosition.z],
      forward: [forward.x, forward.y, forward.z],
      up: [up.x, up.y, up.z],
      fov: camera.fov,
      aspect: scene.getEngine().getAspectRatio(camera),
      reach,
      sun: [toSun.x, toSun.y, toSun.z],
      casters: casterChanges,
      moving: castersSway(),
    };
    // The nearest cascade's texel, once it has been placed; until then, the whole reach's.
    const c = generator as ShadowGenerator & { getCascadeMinExtents?(i: number): Vector3 | null; getCascadeMaxExtents?(i: number): Vector3 | null };
    const min = c.getCascadeMinExtents?.(0);
    const max = c.getCascadeMaxExtents?.(0);
    const across = min && max && Number.isFinite(max.x - min.x) && max.x > min.x ? max.x - min.x : 2 * reach;
    if (shadowMapStale(drawnPose, pose, sunStillAngle(across / map.getSize().width, SHADOW_CASTER_TALL_M))) {
      map.resetRefreshCounter();
      drawnPose = pose;
    }
  };
  // The host's say, or the world's hints (on unless it turns them off), or none without either.
  const sunShadowsAsked = (): boolean => (o.sunShadows ? o.sunShadows() : o.hint ? o.hint('planet.sun-shadows') !== 'off' : false);
  const sunShadowsWanted = () => sunShadowsAsked() && (o.shadows?.mapSize ?? 0) > 0;
  const reachAsked = (): number | 'auto' => {
    if (o.shadowReach) return o.shadowReach();
    const n = Number(o.hint?.('planet.shadow-reach'));
    return Number.isFinite(n) && n > 0 ? n : 'auto';
  };
  const sunReach = () => {
    const asked = reachAsked();
    return shadowReachOf(o.quality?.chunkRadius ?? DEFAULT_CHUNK_RADIUS, typeof asked === 'number' ? asked : undefined);
  };
  const dropSunShadows = () => {
    if (!sunCast) return;
    for (const m of sunCasters) sunCast.generator.removeShadowCaster(m, false);
    sunCasters.clear();
    if (sunCast.held) scene.onBeforeCameraRenderObservable.remove(sunCast.held);
    if (sunCast.own) sunCast.generator.dispose();
    sunCast = undefined;
    drawnPose = undefined;
  };
  const castSunShadows = () => {
    if (!sunShadowsWanted()) {
      dropSunShadows();
      return;
    }
    const light = scene.lights.find((l) => l.getClassName() === 'DirectionalLight');
    if (!light) return;
    if (sunCast && (sunCast.light !== light || (sunCast.own && light.getShadowGenerator() !== sunCast.generator))) dropSunShadows();
    if (!sunCast) {
      const theirs = light.getShadowGenerator() as ShadowGenerator | null;
      if (theirs) sunCast = { light, generator: theirs, own: false };
      else {
        if (sunCastAsked || !o.shadows) return;
        sunCastAsked = true;
        const { load, mapSize, engineKind } = o.shadows;
        void track(
          (async () => {
            try {
              const m = await load();
              if (engineKind === 'webgpu') await m.loadWebGPUShadowShaders();
              if (gone || !held || !sunShadowsWanted() || light.isDisposed() || light.getShadowGenerator()) return;
              const sunLight = light as unknown as IShadowLight;
              let g: ShadowGenerator;
              if (m.CascadedShadowGenerator.IsSupported) {
                const c = new m.CascadedShadowGenerator(mapSize, light as unknown as ConstructorParameters<typeof m.CascadedShadowGenerator>[1]);
                c.numCascades = SUN_CASCADES;
                c.lambda = SUN_CASCADE_LAMBDA;
                // Cascades snapped to whole texels, so the shadows hold still as the visitor walks and the origin moves.
                c.stabilizeCascades = true;
                c.shadowMaxZ = sunReach();
                // Each cascade draws only the casters whose shadows can fall on what the eye sees through it: its slice of
                // the view, and the end of the slice before, which blends into it. The slices' corners are the generator's
                // own, worked out as it places the cascades; without them, the cascade's whole square.
                const inCascade: AbstractMesh[] = [];
                const cornersOf = c as unknown as { _frustumCornersWorldSpace?: Vector3[][] };
                c.getShadowMap()!.getCustomRenderList = (layer, list, length) => {
                  const view = c.getCascadeViewMatrix(layer);
                  const min = c.getCascadeMinExtents(layer);
                  const max = c.getCascadeMaxExtents(layer);
                  if (!view || !min || !max || !list) return null;
                  const corners = cornersOf._frustumCornersWorldSpace;
                  const own = corners?.[layer];
                  const slice = own?.length === 8 ? [...own, ...(corners?.[layer - 1] ?? [])].map((p): Vec3 => [p.x, p.y, p.z]) : null;
                  // Two texels about each, for the filtering's reach.
                  const margin = (2 * (max.x - min.x)) / mapSize;
                  inCascade.length = 0;
                  for (let i = 0; i < length; i++) {
                    const mesh = list[i] as AbstractMesh;
                    const b = mesh.getBoundingInfo().boundingSphere;
                    const centre: Vec3 = [b.centerWorld.x, b.centerWorld.y, b.centerWorld.z];
                    const casts = slice ? castsIntoSlice(view.m, slice, centre, b.radiusWorld, margin) : castsIntoCascade(view.m, [min.x, min.y, min.z], [max.x, max.y, max.z], centre, b.radiusWorld);
                    if (casts) inCascade.push(mesh);
                  }
                  return inCascade;
                };
                g = c;
              } else {
                g = new m.ShadowGenerator(mapSize, sunLight);
              }
              g.usePercentageCloserFiltering = true;
              g.filteringQuality = m.ShadowGenerator.QUALITY_MEDIUM;
              g.bias = 0.002;
              g.normalBias = 0.02;
              // Drawn when asked to, never on a timer; asked just before each frame draws its shadow maps. While the sun
              // is down its light is out, so the map rests until sunrise.
              g.getShadowMap()!.refreshRate = 0;
              const watch = scene.onBeforeCameraRenderObservable.add((cam) => {
                if (cam === camera) holdOrDraw(light, g);
              });
              sunCast = { light, generator: g, own: true, held: watch };
            } catch (err) {
              o.warn('veml:planet:shadows-unavailable', String(err));
            } finally {
              sunCastAsked = false;
            }
          })(),
        );
        return;
      }
    }
    if (sunCast.own) {
      // As far as the world asks, or as far as the blocks reach, read live.
      if ('shadowMaxZ' in sunCast.generator) (sunCast.generator as ShadowGenerator & { shadowMaxZ: number }).shadowMaxZ = sunReach();
    }
    // The blocks drawn now cast, their water aside (it lets the light through); those let go leave the shadows.
    const now = chunks?.meshes() ?? [];
    const drawn = new Set(now);
    for (const m of now) {
      if (sunCasters.has(m) || m.material?.name === 'water') continue;
      sunCasters.add(m);
      sunCast.generator.addShadowCaster(m, false);
      casterChanges++;
    }
    for (const m of [...sunCasters]) {
      if (drawn.has(m)) continue;
      sunCasters.delete(m);
      sunCast.generator.removeShadowCaster(m, false);
      casterChanges++;
    }
    // The blocks and the far terrain receive: the far terrain only receives, too coarse to cast, and the blocks are the
    // ground near the visitor. Under the view's own map, only what lies within the shadows' reach: beyond it they hold nothing.
    const eye = camera.globalPosition;
    const eyeAt: Vec3 = [eye.x, eye.y, eye.z];
    const reach = sunCast.own ? sunReach() : Infinity;
    const receive = (m: AbstractMesh) => {
      const b = m.getBoundingInfo().boundingSphere;
      m.receiveShadows = withinShadowReach([b.centerWorld.x, b.centerWorld.y, b.centerWorld.z], b.radiusWorld, eyeAt, reach);
    };
    for (const m of now) receive(m);
    for (const u of shown) for (const m of tiles.get(u)?.meshes ?? []) receive(m);
  };

  // The world's hints for its water, read live: `none` for none, the shell's for `auto`.
  const waterAsked = (): WaterReflectAsk => {
    const strength = o.hint?.('planet.water-reflections');
    const rippleAsked = o.hint?.('planet.water-ripple');
    const ripple = rippleAsked === null || rippleAsked === undefined || rippleAsked === 'auto' ? NaN : Number(rippleAsked);
    const s = Number(strength);
    // The shore's: `none` for none, the shell's for `auto`.
    const shore = (name: string, auto: number): number => {
      const v = o.hint?.(name);
      if (v === 'none') return 0;
      const x = v === undefined || v === null || v === 'auto' ? NaN : Number(v);
      return Number.isFinite(x) ? Math.max(0, x) : auto;
    };
    return {
      on: strength !== 'none',
      strength: Number.isFinite(s) && strength !== 'auto' && strength !== null ? s : WATER_DEFAULTS.strength,
      ripple: Number.isFinite(ripple) ? ripple : WATER_DEFAULTS.ripple,
      foam: shore('planet.foam', SHORE_DEFAULTS.foam),
      foamWidth: shore('planet.foam-width', SHORE_DEFAULTS.foamWidth),
      caustics: shore('planet.caustics', SHORE_DEFAULTS.caustics),
      mirror: mirrorAskOf(o.hint?.('planet.water-mirror')),
    };
  };
  // How the world's water moves, read live from its hints: `none` for none, the shell's for `auto`; the tide's period is the planet's (sun.ts).
  const waterMotionAsked = (): WaterMotion => {
    const n = (name: string): number | undefined => {
      const v = o.hint?.(name);
      if (v === undefined || v === null || v === 'auto') return undefined;
      const x = Number(v);
      return Number.isFinite(x) ? x : undefined;
    };
    return {
      waves: o.hint?.('planet.waves') === 'none' ? 0 : Math.max(0, n('planet.waves') ?? WATER_MOTION_DEFAULTS.waves),
      waveLength: Math.max(0.5, n('planet.wave-length') ?? WATER_MOTION_DEFAULTS.waveLength),
      waveBearing: n('planet.wave-direction') ?? WATER_MOTION_DEFAULTS.waveBearing,
      tide: o.hint?.('planet.tide') === 'none' ? 0 : Math.max(0, n('planet.tide') ?? WATER_MOTION_DEFAULTS.tide),
      tidePeriod: tideClock.period,
      clarity: Math.max(0.1, n('planet.water-clarity') ?? WATER_MOTION_DEFAULTS.clarity),
      waveSpeed: Math.max(0, n('planet.wave-speed') ?? WATER_MOTION_DEFAULTS.waveSpeed),
      waveReach: Math.max(0, n('planet.wave-reach') ?? WATER_MOTION_DEFAULTS.waveReach),
      shallowFall: Math.min(1, Math.max(0, n('planet.shallow-fall') ?? WATER_MOTION_DEFAULTS.shallowFall)),
    };
  };
  // The frame the waves are laid out in: east and north at a point near the visitor, moved only once they are a third of the
  // radius from it, so the waves' pattern holds still wherever the visitor can see it.
  let waveFrame: WaveFrame | undefined;
  const wavesAbout = (eyeOnPlanet: Vec3): WaveFrame => {
    const d = waveFrame ? Math.hypot(eyeOnPlanet[0] - waveFrame.origin[0], eyeOnPlanet[1] - waveFrame.origin[1], eyeOnPlanet[2] - waveFrame.origin[2]) : Infinity;
    if (d > planet.radius / 3) {
      const l = Math.hypot(...eyeOnPlanet) || 1;
      waveFrame = waveFrameAt([(eyeOnPlanet[0] / l) * planet.radius, (eyeOnPlanet[1] / l) * planet.radius, (eyeOnPlanet[2] / l) * planet.radius]);
    }
    return waveFrame!;
  };
  // The water: its reflections, its waves and its tide, as the world asks; the visitor's tier may leave its reflections and
  // its depth out, never its motion. The chunk is imported from here, the code-split view, so a world that is not a planet
  // carries none of it.
  const makeWater = () =>
    createWaterReflections({
      scene,
      load: o.loadWaterReflections ?? (() => import('./waterReflectChunk')),
      ask: o.waterReflections ?? (o.hint ? waterAsked : () => WATER_DEFAULTS),
      ...(o.atmosphere?.engineKind ? { engineKind: o.atmosphere.engineKind } : {}),
      track,
      warn: o.warn,
      reflect: o.quality?.waterReflections !== false,
      depth: o.quality?.waterDepth === true,
      foam: o.quality?.waterFoam === true,
      caustics: o.quality?.caustics === true,
      mirror: o.quality?.waterMirror ?? 0,
      // The frame before, which the water mirrors what stands over it from: the temporal passes' picture where they run.
      ...(temporalAsk?.antialias && loadTemporal ? { previousFrame: () => temporalFx?.latest?.() ?? null } : {}),
    });
  let water = makeWater();
  /**
   * The look under the water this frame, handed to the water the next: its colour about the eye, the metres of water over an
   * eye under it (0 out of it), how far under it the eye is, 0 to 1, eased across the surface, and the fog's thickness by it.
   */
  let underLook: { colour: Vec3; overEye: number; eyeUnder: number; fogDensity: number } = { colour: UNDERWATER_DEFAULTS.colour, overEye: 0, eyeUnder: 0, fogDensity: 0 };
  // The plants' and the leaves' sway, as the world asks, in the wind its lowest clouds drift on; a tier may leave it out.
  const makeSway = () =>
    createSway({
      scene,
      load: o.loadSway ?? (() => import('./swayChunk')),
      ask: swayAsk,
      ...(o.atmosphere?.engineKind ? { engineKind: o.atmosphere.engineKind } : {}),
      track,
      warn: o.warn,
      allowed: o.quality?.sway !== false,
    });
  let sway = makeSway();
  // The blocks' corner shade and their light sources' glow, as the world asks; a tier may leave them out.
  const makeBlockLight = () =>
    createBlockLight({
      scene,
      load: o.loadBlockLight ?? (() => import('./blockLightChunk')),
      ask: o.blockLight ?? (o.hint ? () => blockLightAskOf(o.hint!) : () => BLOCK_LIGHT_DEFAULTS),
      ...(o.atmosphere?.engineKind ? { engineKind: o.atmosphere.engineKind } : {}),
      track,
      warn: o.warn,
      allowed: o.quality?.blockLight !== false,
    });
  let blockLight = makeBlockLight();
  /** The wind at the ground, metres a second eastward: the lowest cloud layer's, as the world sets it. */
  const groundWind = (): number => {
    const asked = (o.clouds ? o.clouds() : o.hint ? cloudHintsOf(o.hint) : undefined)?.wind[0];
    return typeof asked === 'number' ? asked : CLOUD_DEFAULTS.wind;
  };

  const tiles = new Map<string, LoadedTile>();
  const keep = o.quality?.keepTiles ?? KEEP;
  // Since the view began, for the held mark: the tiles each rule let go, and those let go that were asked for
  // again, by depth in the tree.
  const letGoBy: Record<'unwanted' | 'coarser' | 'furthest', Record<string, number>> = { unwanted: {}, coarser: {}, furthest: {} };
  const askedAgain: Record<string, number> = {};
  const everLetGo = new Set<string>();
  const depthOf = (key: string | undefined): string => String(key?.split('/').length ?? 0);
  const heldBytes = o.quality?.heldBytes ?? HELD_BYTES;
  let loading = 0;
  /** Tiles whose bytes are in, being read on the page. */
  let reading = 0;
  let frame = 0;
  let sinceHeldMark = 0;
  let sinceLighten = 0;
  /** Far tiles' meshes that dropped the page's copy of their vertices (lightenTiles). */
  const noCopy = new WeakSet<AbstractMesh>();
  // The host's near plane, kept for whenever the eye is near the ground; the eye's height over the ground, looked at now and then.
  const standingNear = camera.minZ;
  let clearance = 0;
  // Whether the next frame held looks at the ground under the eye whatever the frame: the first one after the planet
  // takes hold of the visitor, who may be put in its frame only after it does.
  let fitDepths = false;
  /** The terrain's water materials, given their depth offset for the eye's height. */
  const waterMaterials = new Set<Material>();
  let eyeHigh = false;
  /**
   * The planet that holds the visitor yields its terrain's water to the chunks' near the eye, and keeps it over its bed
   * from high up. A planet that does not hold them has no chunks' water to yield to, and is drawn smaller about the eye,
   * which squeezes its sea and its bed into the same depths: its water wins every tie with its bed.
   */
  const offsetWater = (m: Material) => {
    m.zOffset = !held ? -TILE_WATER_DEPTH_OFFSET : eyeHigh ? 0 : TILE_WATER_DEPTH_OFFSET;
    m.zOffsetUnits = !held ? -TILE_WATER_DEPTH_UNITS : TILE_WATER_DEPTH_UNITS;
  };
  /** The far tiles' parts that blocks can lie flush on, given their depth offset as the water is. */
  const flushMaterials = new Set<Material>();
  /**
   * Where the planet holds the visitor its blocks are drawn, and a far tile cut from the same blocks lies flush on
   * them: pushed back as the far water is, so the blocks win every tie. A planet that does not hold them draws no
   * blocks, and nothing is pushed.
   */
  const offsetFlush = (m: Material) => {
    m.zOffset = held && !eyeHigh ? TILE_WATER_DEPTH_OFFSET : 0;
    m.zOffsetUnits = held ? TILE_WATER_DEPTH_UNITS : 0;
  };
  /** Every water material, and every part blocks lie flush on, offset again for whether the planet holds the visitor and how high the eye is. */
  const reoffsetWater = () => {
    // A tile's own materials go with it; the shared ones stay with the view.
    for (const m of [...waterMaterials]) {
      if (scene.materials.includes(m)) offsetWater(m);
      else waterMaterials.delete(m);
    }
    for (const m of [...flushMaterials]) {
      if (scene.materials.includes(m)) offsetFlush(m);
      else flushMaterials.delete(m);
    }
  };
  const setEyeHigh = (high: boolean) => {
    if (high === eyeHigh) return;
    eyeHigh = high;
    reoffsetWater();
  };
  /**
   * One material and one texture for every tile primitive that wears the same
   * picture, which a tile's material names in its glTF extras (`picture`):
   * a planet's tiles wear a few dozen pictures, and each tile carrying its own
   * copy of each had thousands of materials and textures loaded. The shared
   * ones are the view's, let go with it; a tile's own copies are let go as it
   * loads. A material naming no picture is the tile's own.
   */
  const shared = new Map<string, Material>();
  const textureOf = (m: Material): BaseTexture | null =>
    (m as Material & { albedoTexture?: BaseTexture | null }).albedoTexture ?? (m as Material & { diffuseTexture?: BaseTexture | null }).diffuseTexture ?? null;
  const pictureOf = (m: Material): string | undefined => {
    const p = (m.metadata as { gltf?: { extras?: { picture?: unknown } } } | null)?.gltf?.extras?.picture;
    return typeof p === 'string' ? p : undefined;
  };
  const shareMaterials = (container: AssetContainer) => {
    for (const mesh of container.meshes) {
      const mat = mesh.material;
      const picture = mat ? pictureOf(mat) : undefined;
      if (!mat || !picture || !textureOf(mat)) continue;
      const key = `${mat.name}|${picture}`;
      const have = shared.get(key);
      if (have) mesh.material = have;
      else shared.set(key, mat);
    }
    const sharedSet = new Set(shared.values());
    const used = new Set(container.meshes.map((m) => m.material));
    // Shared materials and their textures leave the container, so letting go of the tile keeps them.
    for (const mat of [...container.materials]) {
      if (sharedSet.has(mat)) {
        container.materials.splice(container.materials.indexOf(mat), 1);
        const tex = textureOf(mat);
        if (tex) {
          const i = container.textures.indexOf(tex);
          if (i >= 0) container.textures.splice(i, 1);
          tex._parentContainer = null;
          if (!scene.textures.includes(tex)) scene.addTexture(tex);
        }
        mat._parentContainer = null;
        if (!scene.materials.includes(mat)) scene.addMaterial(mat);
      } else if (!used.has(mat)) {
        // A copy no mesh wears now: gone, with its texture.
        container.materials.splice(container.materials.indexOf(mat), 1);
        const tex = textureOf(mat);
        if (tex) {
          const i = container.textures.indexOf(tex);
          if (i >= 0) container.textures.splice(i, 1);
          tex.dispose();
        }
        mat.dispose();
      }
    }
  };
  /**
   * A tile's meshes wearing the `name` material as one mesh of parts, a part
   * a picture, under a material of parts also named `name`. The glTF reader
   * makes a mesh of each primitive, and a textured tile has one primitive a
   * picture: measured, a planet's tiles went from about 2,000 meshes to
   * 6,500 and the page's memory doubled with them. The primitives sit at
   * their node's origin, so they are merged in that frame and the merged
   * mesh hangs where they did.
   */
  const mergeParts = (container: AssetContainer, name: string) => {
    // A part that carries horizon data is left as it is: merging keeps only the vertex data the engine names.
    const all = container.meshes.filter((m): m is Mesh => m instanceof Mesh && m.material?.name === name && m.getTotalVertices() > 0 && !m.isVerticesDataPresent('horizon0'));
    // Only parts whose vertices carry the same data merge (the parts in colours carry no texture
    // coordinates); a tile whose parts cannot is drawn as they are, never dropped.
    const alike = new Map<string, Mesh[]>();
    for (const m of all) {
      const kinds = `${m.parent?.uniqueId ?? ''}|${m.getVerticesDataKinds().sort().join(',')}`;
      alike.set(kinds, [...(alike.get(kinds) ?? []), m]);
    }
    for (const parts of alike.values()) {
      if (parts.length < 2) continue;
      const parent = parts[0]!.parent;
      for (const m of parts) m.parent = null;
      let merged: Mesh | null = null;
      try {
        merged = Mesh.MergeMeshes(parts, true, true, undefined, false, true);
      } catch {
        merged = null;
      }
      if (!merged) {
        for (const m of parts) if (!m.isDisposed()) m.parent = parent;
        continue;
      }
      scene.removeMesh(merged);
      merged.parent = parent;
      if (merged.material) {
        merged.material.name = name;
        scene.removeMaterial(merged.material);
        container.materials.push(merged.material);
      }
      container.meshes = container.meshes.filter((m) => !parts.includes(m as Mesh));
      container.meshes.push(merged);
    }
  };
  /**
   * The tiles drawn when the style last changed, by their place in the tree, standing in for the new style's tiles
   * until those arrive (tiles3d.ts): what was drawn covers each place once, so the old tile at a place, or else the
   * old tiles under it, cover it whole.
   */
  const standing = new Map<string, string>();
  const standFor = (key: string): string[] | undefined => {
    const at = standing.get(key);
    if (at !== undefined) return [at];
    if (standing.size === 0) return undefined;
    const under: string[] = [];
    const prefix = `${key}/`;
    for (const [k, u] of standing) if (k.startsWith(prefix)) under.push(u);
    return under.length > 0 ? under : undefined;
  };
  /**
   * Ask for a tile again when its host said to (`Retry-After`): a tile it is
   * still making, or a host busy saving. A drawn tile is fetched again and
   * stays drawn until the new one is in; one not drawn yet is asked for on
   * the next frame that wants it. Bounded per tile, however often the host
   * says to, and in how many wait at once across the planet. The host sets
   * the pace: short while a tile is being made, minutes while it waits its
   * turn.
   */
  type AskAgain = { url: string; t: LoadedTile; due: number; timer?: ReturnType<typeof setTimeout> };
  // The places hold the soonest due; a tile with no place waits in line, never dropped, and takes one as it frees.
  const askAgainPlaced = new Set<AskAgain>();
  let askAgainQueued: AskAgain[] = [];
  /** A host's "not ready yet", as the planet profile has it: 503 or 429. What is drawn stays, and it is asked again when the host says. */
  const notReadyYet = (status: number) => status === 503 || status === 429;
  const stillHeld = (a: AskAgain) => !gone && tiles.get(a.url) === a.t;
  const placeAskAgain = (a: AskAgain) => {
    askAgainPlaced.add(a);
    a.timer = setTimeout(() => {
      askAgainPlaced.delete(a);
      if (stillHeld(a)) {
        if (a.t.state === 'ready') reloadTile(a.url);
        else if (a.t.state === 'failed') a.t.retryAt = frame;
      }
      placeNextAskAgain();
    }, Math.max(0, a.due - Date.now()));
  };
  const placeNextAskAgain = () => {
    askAgainQueued = askAgainQueued.filter(stillHeld).sort((x, y) => x.due - y.due);
    while (askAgainPlaced.size < MAX_ASKS_WAITING && askAgainQueued.length > 0) placeAskAgain(askAgainQueued.shift()!);
  };
  const askAgainLater = (url: string, t: LoadedTile, ms: number) => {
    if ((t.asksAgain ?? 0) >= MAX_TILE_ASKS_AGAIN) return;
    t.asksAgain = (t.asksAgain ?? 0) + 1;
    const a: AskAgain = { url, t, due: Date.now() + ms };
    if (askAgainPlaced.size < MAX_ASKS_WAITING) return placeAskAgain(a);
    // Places full: the one due last gives way to this one if this is due sooner, and waits in line itself.
    let last: AskAgain | undefined;
    for (const p of askAgainPlaced) if (!last || p.due > last.due) last = p;
    if (last && last.due > a.due) {
      clearTimeout(last.timer);
      askAgainPlaced.delete(last);
      askAgainQueued.push(last);
      placeAskAgain(a);
    } else askAgainQueued.push(a);
    askAgainQueued = askAgainQueued.filter(stillHeld);
  };
  const loadTile = (url: string, from: TileTree) => {
    const held = tiles.get(url);
    // A failed tile is asked for again once its wait is over; anything else held is left as it is.
    if ((held && !(held.state === 'failed' && frame >= (held.retryAt ?? 0))) || loading >= PARALLEL || reading >= READING_AT_ONCE) return;
    const t: LoadedTile = { state: 'loading', meshes: [], ground: [], water: [], places: [], lastShown: frame, key: from.keyOf(url), tree: from, ...(held?.failures ? { failures: held.failures } : {}), ...(held?.asksAgain ? { asksAgain: held.asksAgain } : {}) };
    tiles.set(url, t);
    loading++;
    if (everLetGo.has(url)) {
      const d = depthOf(t.key);
      askedAgain[d] = (askedAgain[d] ?? 0) + 1;
    }
    markStage('planet-first-tile-asked');
    // The place is given up once the bytes are in: the read is the page's own work, and the next tiles are fetched meanwhile.
    let fetching = true;
    const fetched = () => {
      if (!fetching) return;
      fetching = false;
      loading--;
    };
    let read = false;
    const fail = () => {
      t.state = 'failed';
      t.failures = (t.failures ?? 0) + 1;
      t.retryAt = frame + Math.min(TILE_RETRY_MAX_FRAMES, TILE_RETRY_FRAMES * 2 ** (t.failures - 1));
    };
    void track(
      (async () => {
        try {
          // A host that has not begun to answer in time is let go, so the ask does not hold one of the few at once
          // for good and keep finer tiles from being asked for. It is asked again as a failed tile is.
          const letGo = new AbortController();
          const timer = setTimeout(() => letGo.abort(), o.tileAnswerMs ?? TILE_ANSWER_MS);
          let res: Response;
          try {
            res = await o.fetchImpl(url, { signal: letGo.signal });
          } finally {
            clearTimeout(timer);
          }
          if (res.status === 204) {
            t.state = 'ready';
            return;
          }
          const again = retryAfterMs(res);
          if (!res.ok) {
            fail();
            if (notReadyYet(res.status) && again !== null) askAgainLater(url, t, again);
            return;
          }
          const bytes = await res.arrayBuffer();
          fetched();
          read = true;
          reading++;
          const container = await o.loadGlb(bytes, url);
          if (horizonGate) await horizonGate;
          if (!tiles.has(url)) {
            container.dispose();
            return;
          }
          adoptTile(t, container);
          const etag = res.headers.get('ETag');
          if (etag !== null) t.etag = etag;
          t.state = 'ready';
          arrivedSince++;
          if (again !== null) askAgainLater(url, t, again);
        } catch (err) {
          fail();
          o.warn('veml:planet:content-failed', `${url}: ${String(err)}`);
        } finally {
          fetched();
          if (read) reading--;
        }
      })(),
    );
  };
  /** A tile's meshes, arrived, drawn under the planet's root (hidden until the frame shows them). */
  const adoptTile = (t: LoadedTile, container: AssetContainer) => {
    shareMaterials(container);
    mergeParts(container, 'ground');
    mergeParts(container, 'water');
    // The terrain's water after the chunks' and pushed back in depth: where both lie, only the chunks' shows.
    for (const m of container.meshes) {
      if (m.material && FLUSH_PARTS.has(m.material.name)) {
        for (const mat of [m.material, ...((m.material as Material & { subMaterials?: (Material | null)[] }).subMaterials ?? [])]) {
          if (!mat) continue;
          flushMaterials.add(mat);
          offsetFlush(mat);
        }
        continue;
      }
      if (m.material?.name !== 'water') continue;
      m.alphaIndex = 1;
      for (const mat of [m.material, ...((m.material as Material & { subMaterials?: (Material | null)[] }).subMaterials ?? [])]) {
        if (!mat) continue;
        waterMaterials.add(mat);
        offsetWater(mat);
      }
    }
    for (const mat of [...container.materials, ...shared.values()]) tileMaterials.add(mat);
    container.addAllToScene();
    // Its dissolve on its materials before they first draw: put on after, it would rebuild their shaders.
    fadeFx?.update();
    horizonFx?.update();
    t.fadable = container.meshes.every((m) => !m.material || !!m.material.pluginManager?.getPlugin('TileFade'));
    // Drawn once what they are drawn with is built: a tile of a new kind does not stall the frame.
    for (const m of container.meshes) compileAhead(m);
    // The ground of a planet that does not hold the visitor takes none of the surroundings of the one that does.
    if (!held) {
      for (const mat of [...container.materials, ...shared.values()]) setAway(mat, true);
      for (const m of container.meshes) {
        m.renderingGroupId = BODY_GROUP;
        setAwayLayer(m, true);
      }
      scene.setRenderingAutoClearDepthStencil(BODY_GROUP, false, false, false);
    }
    for (const m of container.meshes) {
      if (!m.parent) m.parent = root;
      m.isPickable = false;
      m.setEnabled(false);
    }
    for (const n of container.transformNodes) if (!n.parent) n.parent = root;
    emptiesAsNodes(container, scene);
    // A tile never moves on the planet: its places are worked out here, and again only when the origin moves.
    t.places = placesOf(container);
    holdPlaces(t.places);
    t.container = container;
    t.meshes = container.meshes;
    t.ground = container.meshes.filter((m) => m.material?.name === 'ground');
    for (const g of t.ground) {
      g.checkCollisions = true;
      // Far ground is opaque. A tile may write its colour as four numbers (four 16-bit ones are smaller than
      // three floats), and the glTF reader marks any mesh so written as having vertex alpha, which would draw it
      // blended: sorted with the see-through things, never hiding the sun.
      g.hasVertexAlpha = false;
    }
    t.water = container.meshes.filter((m) => m.material?.name === 'water');
    t.gpuBytes = gpuBytesOf(container.meshes);
    t.lean = false;
  };
  /**
   * Fetch a drawn tile again (the planet changed under it), keeping it drawn
   * as it was until the new one is in, so the ground never goes from under
   * anyone. A tile whose record has not changed answers with what it was.
   */
  const reloadTile = (url: string, evenUnchanged = false) => {
    const t = tiles.get(url);
    if (!t || t.state !== 'ready' || t.reloading) return;
    t.reloading = true;
    void track(
      (async () => {
        try {
          const res = await o.fetchImpl(url);
          const again = retryAfterMs(res);
          // The same tile again (unchanged, or busy host saving): what is drawn stays, and it is asked for again when
          // the host says. Unless it is fetched again for the vertices it dropped (`lightenTiles`).
          const etag = res.headers.get('ETag') ?? undefined;
          if (!evenUnchanged && (res.status === 304 || (res.ok && etag !== undefined && etag === t.etag))) {
            if (again !== null) askAgainLater(url, t, again);
            return;
          }
          if (!res.ok) {
            if (notReadyYet(res.status) && again !== null) askAgainLater(url, t, again);
            return;
          }
          if (res.status === 204) return;
          const container = await o.loadGlb(await res.arrayBuffer(), url);
          if (horizonGate) await horizonGate;
          if (tiles.get(url) !== t) {
            container.dispose();
            return;
          }
          const shownNow = t.meshes.some((m) => m.isEnabled());
          const old = t.container;
          adoptTile(t, container);
          if (etag !== undefined) t.etag = etag;
          else delete t.etag;
          for (const m of t.meshes) m.setEnabled(shownNow);
          if (old) retireAfterFrames(scene, old);
          if (again !== null) askAgainLater(url, t, again);
        } catch (err) {
          o.warn('veml:planet:content-failed', `${url}: ${String(err)}`);
        } finally {
          t.reloading = false;
        }
      })(),
    );
  };
  const unloadTile = (url: string) => {
    const t = tiles.get(url);
    if (!t) return;
    tiles.delete(url);
    outdated.delete(url);
    if (t.key !== undefined && standing.get(t.key) === url) standing.delete(t.key);
    t.container?.dispose();
  };

  let shown = new Set<string>();
  // Tiles over a change made while they were hidden: fetched again when they next show.
  const outdated = new Set<string>();
  let controller: PlanetController | undefined;
  /**
   * The mean colour of the far ground about the visitor's feet, from the
   * colours its tiles' points carry (linear, as glTF holds them), for the
   * sky's fill light; undefined where no tile there carries colours.
   */
  const groundAbout = (): Vec3 | undefined => {
    const f = controller?.feetPosition();
    if (!f) return undefined;
    const sum: Vec3 = [0, 0, 0];
    let n = 0;
    const p = new Vector3();
    for (const u of shown) {
      for (const m of tiles.get(u)?.ground ?? []) {
        const b = m.getBoundingInfo().boundingBox;
        if (Vector3.Distance(b.centerWorld, f) > b.extendSizeWorld.length() + SKY_FILL_GROUND_M) continue;
        const pos = m.getVerticesData('position');
        const col = m.getVerticesData('color');
        if (!pos || !col) continue;
        const size = col.length / (pos.length / 3);
        const w = m.getWorldMatrix();
        const step = Math.max(1, Math.floor(pos.length / 3 / 4000));
        for (let i = 0; i < pos.length / 3; i += step) {
          Vector3.TransformCoordinatesFromFloatsToRef(pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!, w, p);
          if (Vector3.Distance(p, f) > SKY_FILL_GROUND_M) continue;
          for (let k = 0; k < 3; k++) sum[k] = sum[k]! + col[size * i + k]!;
          n++;
        }
      }
    }
    return n > 0 ? (sum.map((v) => v / n) as Vec3) : undefined;
  };
  let zoom = 0;
  // Whether the arriving visitor has been put on the ground yet.
  let placed = false;
  // Where an arrival with an altitude puts them instead: there, flying (the ground lifts one it finds under it).
  let arriveHigh: number | undefined = o.body ? undefined : arrived.alt;
  // Where they arrived, and how high their feet were when last seen there, until they walk off it, rise from it or the blocks are under them.
  let arrivedAt: { x: number; y: number; z: number } | null = null;

  /** The highest ground under (x, z) between `from` and `to` in the scene, from `meshes` (the terrain shown) and the index of their boxes. */
  const groundUnder = (
    x: number,
    z: number,
    from: number,
    to: number,
    boxes: BoxIndex = walkBoxes,
    meshes: readonly AbstractMesh[] = view.walkableMeshes(),
  ): number | undefined => {
    const ray = new Ray(new Vector3(x, from, z), new Vector3(0, -1, 0), from - to);
    let best: number | undefined;
    for (const m of boxes.meeting(meshes, ray)) {
      freshen(m);
      if (!rayMayMeet(ray, m)) continue;
      const hit = ray.intersectsMesh(m);
      if (hit.hit && hit.pickedPoint && (best === undefined || hit.pickedPoint.y > best)) best = hit.pickedPoint.y;
    }
    return best;
  };

  /** The water surfaces drawn: the chunks' and the shown terrain tiles' (the sea). */
  const waterMeshes = (): AbstractMesh[] => {
    const out: AbstractMesh[] = [];
    for (const url of shown) {
      const t = tiles.get(url);
      if (t?.state === 'ready') out.push(...t.water);
    }
    if (chunks) out.push(...chunks.water());
    return out;
  };

  /** The nearest of `meshes` straight over a point, within the water's reach, as a distance. */
  const nearestOver = (origin: Vector3, boxes: BoxIndex, meshes: readonly AbstractMesh[]): number => {
    const ray = new Ray(origin, new Vector3(0, 1, 0), WATER_REACH_M);
    let best = Infinity;
    for (const m of boxes.meeting(meshes, ray)) {
      freshen(m);
      if (!rayMayMeet(ray, m)) continue;
      const hit = ray.intersectsMesh(m);
      if (hit.hit && hit.distance < best) best = hit.distance;
    }
    return best;
  };

  const waterAt = (point: Vector3): { surfaceY: number; bedY: number | null } | null => {
    // How far the surface stands over the level it is drawn at here: the tide, and the swell near the eye, as the water's shader raises it.
    camera.computeWorldMatrix();
    const raise = water.raiseAt(anchor.unapply([point.x, point.y, point.z]), Vector3.Distance(point, camera.globalPosition));
    // A little over the point, so the ground it stands on is not taken for a roof; lower by a crest over the drawn level.
    const origin = new Vector3(point.x, point.y + 0.05 - Math.max(0, raise), point.z);
    const drawn = nearestOver(origin, waterBoxes, waterMeshes());
    if (drawn === Infinity) return null;
    // Ground between the point and the water keeps it dry: a cave under a lake.
    if (nearestOver(origin, walkBoxes, view.walkableMeshes()) < drawn) return null;
    const surfaceY = origin.y + drawn + raise;
    // Over the water as it stands now (low tide, a trough): dry.
    if (point.y > surfaceY) return null;
    return { surfaceY, bedY: probeWalkableSurfaceY((x, z) => view.walkableMeshes(x, z), point.x, point.z, point.y, freshen) };
  };

  // The look under the water the world asks for, read live: `none` for none, the shell's for `auto`.
  const underwaterAsked = (): { density: number; colour: Vec3 } | null => {
    const v = o.hint?.('planet.underwater-fog');
    if (v === 'none') return null;
    const x = v === undefined || v === null || v === 'auto' ? NaN : Number(v);
    const asked = o.hint?.('planet.underwater-color');
    const c = asked && asked !== 'auto' ? parseColor(asked).color : undefined;
    return {
      density: Number.isFinite(x) ? Math.max(0, x) : UNDERWATER_DEFAULTS.density,
      colour: c && c.form !== 'neutral' ? [c.r, c.g, c.b] : UNDERWATER_DEFAULTS.colour,
    };
  };
  // The tint under the water: the world's water colour, darker and bluer-green the deeper the eye, lit by the day, with the
  // world's own fog left as it is: the water's shaders lay this one on, never the scene's fog, which gives every material one
  // more input and on WebGPU can carry one past the sixteen a draw may take, so that it is not drawn at all.
  // How far under the water the eye is, 0 to 1, eased toward what the surface over it says.
  let eyeUnder = 0;
  const tintUnderWater = (deltaMs: number) => {
    camera.computeWorldMatrix();
    const eye = camera.globalPosition;
    const asked = underwaterAsked();
    // The surface as drawn at the eye, looked for from a little under it, so an eye a few centimetres over it still knows how
    // far over it is: the look comes in over the centimetres either side, not at a line the swell carries back and forth.
    const at = asked ? waterAt(new Vector3(eye.x, eye.y - UNDER_PROBE_M, eye.z)) : null;
    const over = at ? at.surfaceY - eye.y : -Infinity;
    const target = Math.min(1, Math.max(0, (over + UNDER_BLEND_M) / (2 * UNDER_BLEND_M)));
    const want = target * target * (3 - 2 * target);
    // At most all of the way in UNDER_EASE_MS: a swell that carries the surface past the eye and back moves it only a little.
    const step = deltaMs / UNDER_EASE_MS;
    eyeUnder = want > eyeUnder ? Math.min(want, eyeUnder + step) : Math.max(want, eyeUnder - step);
    const light = sunTint.map((t) => 0.35 * skyGlow + 0.65 * sunStrength * t) as Vec3;
    const overEye = Math.max(0, over);
    const look = underwaterLook(overEye, { colour: asked?.colour ?? UNDERWATER_DEFAULTS.colour, density: asked?.density ?? 0, light });
    underLook = { colour: look.colour, overEye, eyeUnder, fogDensity: look.density * eyeUnder };
  };

  /**
   * The visitor stands on the ground. They arrive before it does, so they are
   * put on it once the terrain under them has come, and kept on it while
   * finer tiles replace coarser ones, which can put the ground hundreds of
   * metres higher or lower, until they walk off the spot or the blocks are
   * under them. After that the walker has them. Since it never treats ground
   * over the feet as floor, one under every surface of the ground is lifted
   * onto the lowest surface over them (the ground's, not the leaves over
   * it), however far up; one inside the ground (flown into it, or left in it
   * as finer ground arrives), onto its top, however deep. Someone standing on
   * ground or in the air over it is left alone, whatever is over them: a
   * tree's leaves, a cave's roof.
   */
  /** An arrival with an altitude: the visitor there, flying, whether or not any ground has come under them yet. */
  const arriveInAir = () => {
    if (!controller || placed || arriveHigh === undefined) return;
    const f = controller.feetPosition();
    placed = true;
    arrivedAt = null;
    controller.setFlyMode?.(true);
    controller.teleportFeet(new Vector3(f.x, arriveHigh, f.z));
    arriveHigh = undefined;
  };
  const keepOnGround = () => {
    if (!controller || zoom > 0) return;
    const f = controller.feetPosition();
    if (!placed) {
      const y = groundUnder(f.x, f.z, f.y + 20000, f.y - 20000);
      if (y === undefined) return;
      placed = true;
      arrivedAt = { x: f.x, y, z: f.z };
      controller.teleportFeet(new Vector3(f.x, y, f.z));
      return;
    }
    if (arrivedAt) {
      const blocks = chunks ? groundUnder(f.x, f.z, f.y + 20000, f.y - 20000, blockBoxes, chunks.walkable()) : undefined;
      const moved = Math.hypot(f.x - arrivedAt.x, f.z - arrivedAt.z) > ARRIVAL_M || f.y > arrivedAt.y + 0.3;
      if (moved || blocks !== undefined) arrivedAt = null;
      else {
        // The ground under the spot, found higher (they are under it) or lower by more than a jump.
        const y = probeWalkableSurfaceY((x, z) => view.walkableMeshes(x, z), f.x, f.z, f.y, freshen);
        arrivedAt.y = f.y;
        if (y !== null && (y > f.y + 0.3 || y < f.y - ARRIVAL_DROP_M)) {
          arrivedAt.y = y;
          controller.teleportFeet(new Vector3(f.x, y, f.z));
        }
        return;
      }
    }
    // The probe's surface: the highest at or under the feet, or, for one under every surface, the lowest over them.
    const meshes = view.walkableMeshes();
    const walkable = (x?: number, z?: number) => (x === undefined || z === undefined ? meshes : walkBoxes.column(meshes, x, z));
    const below = probeWalkableSurfaceY(walkable, f.x, f.z, f.y, freshen);
    if (below === null) return;
    let y = below > f.y + 0.3 ? below : f.y;
    // Ground beneath the feet does not put them over the ground: inside it, a face that faces up can lie under them,
    // where two pieces of it meet. Inside, the nearest surface over the feet is the top of what they are in; in the air
    // under a roof (a cave's, a tree's) it is the roof's underside, and they are left there.
    for (let i = 0; i < MAX_LIFTS; i++) {
      const over = probeWalkableSurfaceOver(walkable, f.x, y + 0.3, f.z, freshen);
      if (!over || over.up <= 0) break;
      y = over.y;
    }
    if (y > f.y) controller.teleportFeet(new Vector3(f.x, y, f.z));
  };

  // Where the visitor was last said to be, and the time since it was looked at.
  let toldAt: [number, number, number] | null = null;
  let toldLook: [number, number] = [arrived.look[0], arrived.look[1]];
  let sinceTold = 0;
  const tellPlace = (deltaMs: number) => {
    if (!controller || !o.onPlace) return;
    sinceTold += deltaMs;
    if (sinceTold < PLACE_EVERY_MS) return;
    sinceTold = 0;
    const f = controller.feetPosition();
    const p = anchor.unapply([f.x, f.y, f.z]);
    if (!toldAt) toldAt = anchor.unapply([view.arrival.feet.x, view.arrival.feet.y, view.arrival.feet.z]);
    // The heading and pitch the arrival turns into this yaw and pitch.
    const heading = ((((controller.yaw - Math.PI) * 180) / Math.PI) % 360 + 360) % 360;
    const pitch = (-(controller.pitch ?? 0) * 180) / Math.PI;
    const moved = Math.hypot(p[0] - toldAt[0], p[1] - toldAt[1], p[2] - toldAt[2]) > 0.5;
    const turned = Math.abs(((heading - toldLook[0] + 540) % 360) - 180) > 2 || Math.abs(pitch - toldLook[1]) > 2;
    if (!moved && !turned) return;
    toldAt = p;
    toldLook = [heading, pitch];
    const g = geoOf(p, planet.radius);
    // Flying, where in the air too: a link arrives there, flying.
    const alt = controller.isFlyMode?.() ? `,${g.alt.toFixed(1)}` : '';
    o.onPlace(`at=${g.lat.toFixed(6)},${g.lon.toFixed(6)}${alt}&look=${heading.toFixed(1)},${pitch.toFixed(1)}`);
  };

  // Whether the visitor is waiting for the ground: what is on its way, tiles and chunks, and whether any is under them.
  const waitingWatch = createWaitingWatch();
  let waitingSaid = false;
  const tellWaiting = (deltaMs: number) => {
    if (!o.onWaiting) return;
    const f = controller?.feetPosition();
    const grounded = placed && !!f && groundUnder(f.x, f.z, f.y + 20000, f.y - 20000) !== undefined;
    const now = waitingWatch.step(deltaMs, { busy: loading > 0 || reading > 0 || (chunks?.inFlight() ?? 0) > 0, grounded });
    if (now === waitingSaid) return;
    waitingSaid = now;
    o.onWaiting?.(now);
  };

  const reanchor = () => {
    if (!controller || zoom > 0) return;
    const f = controller.feetPosition();
    if (Math.hypot(f.x, f.z) < REANCHOR_M) return;
    const p = anchor.unapply([f.x, f.y, f.z]);
    const g = geoOf(p, planet.radius);
    moveAnchor(anchorTransform(planet.radius, g.lat, g.lon, 0));
    const s = anchor.apply(p);
    controller.teleportFeet(new Vector3(s[0], s[1], s[2]));
  };

  /** The planet's frame put elsewhere in the scene: the root, and the places of the tiles that hang from it. */
  const moveAnchor = (a: AnchorTransform, near?: { scale: number; about: Vec3 }) => {
    anchor = a;
    drawnNear = near;
    placeRoot();
    for (const t of tiles.values()) holdPlaces(t.places);
  };

  /**
   * The terrain tiles the eye wants, at `eyeOnPlanet`, shown, and the rest
   * hidden; returns the style they are drawn in. When the world asks for
   * another style, the tiles drawn now stand in for its own, place for place,
   * until they arrive (its tileset first).
   */
  const drawTiles = (eyeOnPlanet: Vec3): string | undefined => {
    const style = styleNow();
    if (!tree) return style;
    if (description && style !== treeStyle) {
      treeStyle = style;
      tree = treeOf(description, style);
      standing.clear();
      for (const u of shown) {
        const t = tiles.get(u);
        if (t && t.state !== 'loading' && t.key !== undefined) standing.set(t.key, u);
      }
    }
    const position = planetToTileset(eyeOnPlanet);
    // The eye's speed over its height, in the planet's frame (a moved origin is no motion), eased.
    const nowMs = (o.now ?? Date.now)();
    const dtS = (nowMs - motionAt) / 1000;
    const altitudeNow = Math.max(10, Math.hypot(eyeOnPlanet[0], eyeOnPlanet[1], eyeOnPlanet[2]) - planet.radius);
    if (motionFrom && dtS > 0 && dtS < 1) {
      const moved = Math.hypot(eyeOnPlanet[0] - motionFrom[0], eyeOnPlanet[1] - motionFrom[1], eyeOnPlanet[2] - motionFrom[2]);
      const ease = 1 - Math.exp(-dtS / MOTION_EASE_S);
      motion += (moved / dtS / altitudeNow - motion) * ease;
      for (let i = 0; i < 3; i++) velocity[i] = velocity[i]! + ((eyeOnPlanet[i]! - motionFrom[i]!) / dtS - velocity[i]!) * ease;
    }
    motionFrom = eyeOnPlanet;
    motionAt = nowMs;
    // Finer from high up, so the planet is drawn in detail from space; the ground below it hides what lies behind it.
    const near = o.quality?.maxScreenError ?? MAX_SCREEN_ERROR;
    const altitude = Math.hypot(eyeOnPlanet[0], eyeOnPlanet[1], eyeOnPlanet[2]) - planet.radius;
    const floor = description?.floor;
    const engine = scene.getEngine();
    // Ready once it can draw: arrived, and what it is drawn with built. Shown while its shader was still being built,
    // a tile is skipped by the engine for those frames, and the ground has a hole where the coarser one had been. The
    // mesh is asked too: a merged tile's MultiMaterial says it is ready whatever its parts' shaders, and the mesh's own
    // check builds each part's, so it is built before the tile is shown, not first when it is drawn. So does every
    // other pass that draws it (meshReadiness.ts). Then its pictures, which its material lets it draw without. Last,
    // on WebGPU, the pipelines it is drawn with: until they are built a streamed mesh is left out of the frame
    // (compileAhead.ts), so the tile is warmed first, drawn with every pixel dropped, until it draws.
    warming.clear();
    const ready = (u: string) => {
      const t = tiles.get(u);
      // A failed tile is not ready: the coarser one stays drawn in its place, rather than nothing, until it arrives.
      if (!t || t.state === 'loading' || t.state === 'failed') return false;
      t.drawable ||= t.meshes.every((m) => !m.material || (m.material.isReady(m) && m.isReady(true) && meshReadyInEveryPass(scene, m)));
      if (!t.drawable) return false;
      if (!t.pictured) {
        t.drawableAt ??= frame;
        t.pictured = frame - t.drawableAt >= PICTURE_GIVE_UP_FRAMES || t.meshes.every((m) => !m.material || picturesReady(m.material));
        if (!t.pictured) return false;
      }
      if (!t.warm) {
        t.warmFrom ??= frame;
        // Drawn on two frames and left out of neither: a mesh never drawn (out of sight) has nothing to wait for. With
        // no ground drawn yet there is none to keep in its place, and it is shown at once.
        t.warm = shown.size === 0 || (frame - t.warmFrom >= WARM_FRAMES && !t.meshes.some(pipelineWaiting));
        if (!t.warm) {
          warming.add(u);
          return false;
        }
      }
      return true;
    };
    const selectError = motionScreenError(screenErrorAt(altitude, near, o.quality?.farScreenError ?? near), motion);
    const sel = tree.select(
      {
        position,
        screenHeight: engine.getRenderHeight() || 720,
        fovY: camera.fov,
        // Which way the eye looks, so what lies behind it is fetched coarser and after what it sees.
        forward: planetToTileset(toPlanet(camera.getDirection(Vector3.Forward()))),
        aspect: (engine.getRenderWidth() || 1280) / (engine.getRenderHeight() || 720),
      },
      { maxScreenError: selectError, ready, stand: standFor, coarseFirstDepth: COARSE_FIRST_DEPTH, ...(floor !== undefined ? { occluder: planet.radius + floor } : {}) },
    );
    // What a read tile is held against: wanted from this place, whichever way the eye looks (letGoOfTiles).
    heldFrom = { tree, eye: { position, screenHeight: engine.getRenderHeight() || 720, fovY: camera.fov }, error: selectError };
    for (const u of sel.request) loadTile(u, tree);
    requested = new Set(sel.request);
    // Fetches left over go to where the eye will be: the tiles it will want there, after all it wants here.
    const ahead = aheadOf(eyeOnPlanet, velocity, planet.radius + (floor ?? 0));
    if (ahead && loading < PARALLEL) {
      const aheadAltitude = Math.hypot(ahead[0], ahead[1], ahead[2]) - planet.radius;
      const then = tree.select(
        { position: planetToTileset(ahead), screenHeight: engine.getRenderHeight() || 720, fovY: camera.fov, forward: planetToTileset(toPlanet(camera.getDirection(Vector3.Forward()))), aspect: (engine.getRenderWidth() || 1280) / (engine.getRenderHeight() || 720) },
        { maxScreenError: motionScreenError(screenErrorAt(aheadAltitude, near, o.quality?.farScreenError ?? near), motion), ready, stand: standFor, coarseFirstDepth: COARSE_FIRST_DEPTH, ...(floor !== undefined ? { occluder: planet.radius + floor } : {}) },
      );
      for (const u of then.request) {
        loadTile(u, tree);
        requested.add(u);
      }
    }
    const next = new Set(sel.show);
    // Drawn: the tiles shown, and those still dissolving out; each mesh with its fade this frame.
    const f = fades.update(next, (o.now ?? Date.now)(), (u) => tiles.get(u)?.fadable === true);
    for (const u of fadeDrawn) if (!f.drawn.has(u)) for (const m of tiles.get(u)?.meshes ?? []) m.setEnabled(false);
    if (next.size > 0) markStage('planet-first-tile-drawn');
    for (const u of f.drawn) {
      const t = tiles.get(u);
      if (!t) continue;
      if (next.has(u)) t.lastShown = frame;
      const fade = f.fadeOf(u);
      for (const m of t.meshes) {
        m.setEnabled(true);
        if (fade) fadeByMesh.set(m, fade);
        else fadeByMesh.delete(m);
      }
    }
    fadeDrawn = f.drawn;
    fadeHolding = new Set([...f.drawn].filter((u) => f.holding(u)));
    // Tiles warming: drawn, so their pipelines are asked for, but with every pixel dropped (a tile without the dissolve
    // shows the frame its pipelines are in, over the tile it will replace).
    for (const u of warmDrawn) if (!warming.has(u) && !f.drawn.has(u)) for (const m of tiles.get(u)?.meshes ?? []) m.setEnabled(false);
    for (const u of warming) {
      if (f.drawn.has(u)) continue;
      for (const m of tiles.get(u)?.meshes ?? []) {
        m.setEnabled(true);
        fadeByMesh.set(m, UNSEEN);
      }
    }
    warmDrawn = new Set(warming);
    shown = next;
    for (const u of outdated) {
      if (!shown.has(u)) continue;
      outdated.delete(u);
      reloadTile(u);
    }
    waiting = new Set(sel.waiting);
    wantedInView = sel.wantedInView;
    return style;
  };

  /** Lets go of the tiles shown longest ago, beyond a few kept for coming back. */
  // Tiles arrived and wanted, waiting for the tiles beside them before they are drawn: let go, they were fetched again.
  let waiting = new Set<string>();
  // Tiles still asked for, arrived ones among them while they warm: let go, they were fetched again.
  let requested = new Set<string>();
  // Tiles warming this frame, and those drawn warming last frame.
  const warming = new Set<string>();
  let warmDrawn = new Set<string>();
  let wantedInView = 0;
  /** Whether a material's pictures have arrived; one drawn each frame (a reflection) is not one that arrives. */
  const picturesReady = (material: Material): boolean => {
    const parts = (material as { subMaterials?: (Material | null)[] }).subMaterials ?? [material];
    return parts.every((part) => (part?.getActiveTextures() ?? []).every((picture) => picture.isRenderTarget || picture.isReady()));
  };
  // The eye's speed over its height, eased, and where and when it was last seen.
  let motion = 0;
  let motionFrom: Vec3 | null = null;
  // The eye's velocity in the planet's frame, metres a second, eased as its speed is.
  const velocity: Vec3 = [0, 0, 0];
  let motionAt = 0;
  // Tiles come since the last frame, and the rate they come at, eased.
  let arrivedSince = 0;
  let arrivalRate = 0;
  /**
   * What the far tiles held now come to, in the page's timeline as one mark, `webverse:planet-held`, its
   * detail `{ held, shown, bytes, page, byDepth }`: the tiles read, those drawn, their vertex and index buffers'
   * bytes on the GPU in the types they are drawn in, the bytes of the page's own copies, and the GPU's bytes by
   * the tiles' depth in the tree. The mark is replaced each time, so the timeline holds one.
   */
  const markHeld = (): void => {
    let bytes = 0;
    const byDepth: Record<string, number> = {};
    // The page's copy: each array once, and a view as the whole buffer it keeps alive (a tile's file, for one).
    const pageBuffers = new Set<ArrayBufferLike>();
    let page = 0;
    const count = (data: unknown): void => {
      if (ArrayBuffer.isView(data)) {
        if (!pageBuffers.has(data.buffer)) {
          pageBuffers.add(data.buffer);
          page += data.buffer.byteLength;
        }
      } else if (Array.isArray(data)) page += data.length * 8;
    };
    for (const t of tiles.values()) {
      const gpu = t.gpuBytes ?? 0;
      bytes += gpu;
      const depth = String(t.key?.split('/').length ?? 0);
      byDepth[depth] = (byDepth[depth] ?? 0) + gpu;
      for (const m of t.meshes) {
        const kinds = (m as AbstractMesh & { getVerticesDataKinds?: () => string[] }).getVerticesDataKinds?.() ?? [];
        for (const kind of kinds) count((m.getVertexBuffer(kind) as unknown as { _buffer?: { _data?: unknown } } | null)?._buffer?._data);
        count((m as Mesh).getIndices?.(false, false));
      }
    }
    try {
      performance.clearMarks('webverse:planet-held');
      // What the near blocks' step saw, and how many meshes of the tiles drawn now have no copy in the page.
      let shownNoCopy = 0;
      for (const u of shown) for (const m of tiles.get(u)?.meshes ?? []) if (noCopy.has(m)) shownNoCopy++;
      const near = chunks ? { ...chunks.seen(), shownNoCopy } : { exit: 'no-area-surface', shownNoCopy };
      performance.mark('webverse:planet-held', { detail: { held: tiles.size, shown: shown.size, bytes, page, byDepth, letGo: letGoBy, askedAgain, near } });
    } catch {
      // No timeline here: nothing to mark.
    }
  };
  /** The tree, the eye and the threshold of the last selection: what a read tile not drawn is held against. */
  let heldFrom: { tree: TileTree; eye: { position: Vec3; screenHeight: number; fovY: number }; error: number } | undefined;
  /**
   * Let go of read tiles not drawn now. One still wanted from where the eye is, whichever way it looks, is held:
   * turning away and back reads nothing again. The rest past `keep` go, the finest first; past `heldBytes` of
   * the GPU's altogether, behind the eye goes one level coarser, then the furthest go (tilesToRelease).
   */
  const letGoOfTiles = () => {
    let total = 0;
    for (const t of tiles.values()) total += t.gpuBytes ?? 0;
    // What the planet's pictures hold on the card comes out of what its tiles may.
    const tileBytes = heldBytes - (pictures?.heldBytes() ?? 0);
    if (tiles.size <= shown.size + keep && total <= tileBytes) return;
    const from = heldFrom;
    let shownBytes = 0;
    const shownKeys = new Set<string>();
    for (const u of shown) {
      const t = tiles.get(u);
      shownBytes += t?.gpuBytes ?? 0;
      if (t?.key !== undefined) shownKeys.add(t.key);
    }
    const idle = [...tiles.entries()]
      .filter(([u, t]) => !shown.has(u) && !waiting.has(u) && !requested.has(u) && !fadeHolding.has(u) && t.state !== 'loading')
      .map(([url, t]) => {
        const own = from !== undefined && t.tree === from.tree;
        return {
          url,
          wanted: own && from.tree.wantedFrom(url, from.eye, from.error),
          distance: own ? from.tree.distanceTo(url, from.eye.position) : Infinity,
          depth: t.key?.split('/').length ?? 0,
          lastShown: t.lastShown,
          bytes: t.gpuBytes ?? 0,
          key: t.key,
        };
      });
    const onLetGo = (url: string, reason: 'unwanted' | 'coarser' | 'furthest'): void => {
      const d = depthOf(tiles.get(url)?.key);
      letGoBy[reason][d] = (letGoBy[reason][d] ?? 0) + 1;
      everLetGo.add(url);
    };
    for (const u of tilesToRelease(idle, { keep, ceilingBytes: Math.max(0, tileBytes - shownBytes), heldKeys: shownKeys, onLetGo })) unloadTile(u);
  };
  /**
   * Far tiles keep only what the GPU draws: the page's copy of their vertices is dropped (Babylon's
   * `clearCachedData`), with the tile's file a part of it still pointed into. One the visitor comes near again is
   * fetched again, drawn as it was until it is in. Nothing far reads a tile's vertices: the blocks cut only
   * tiles within their reach, and the ground and water are looked for under the feet.
   */
  const lightenTiles = () => {
    const from = heldFrom;
    if (from === undefined) return;
    // Each tile measured by the tree it came from (a change of style makes a new tree, and the old one's tiles stay
    // drawn), from the eye to the nearest point of its volume. A tile its tree cannot place is not called far.
    // Near is within the reach the blocks, the ground under the feet and the water read, from the feet.
    const f = controller?.feetPosition();
    const feet = f ? planetToTileset(anchor.unapply([f.x, f.y, f.z])) : from.eye.position;
    const nearM = ((o.quality?.chunkRadius ?? DEFAULT_CHUNK_RADIUS) + NEAR_COPY_COLUMNS) * CHUNK_M;
    const ready = [...tiles.entries()].filter(([, t]) => t.state === 'ready' && !t.reloading);
    const { drop, restore } = tilesToLighten(
      ready.map(([url, t]) => {
        const by = t.tree ?? from.tree;
        const distance = by.distanceTo(url, from.eye.position);
        return {
          url,
          distance: Number.isFinite(distance) ? distance : 0,
          lean: t.lean === true,
          shown: shown.has(url),
          near: by.distanceTo(url, feet) <= nearM,
        };
      }),
      { dropBeyondM: VERTICES_DROP_BEYOND_M, restoreWithinM: VERTICES_BACK_WITHIN_M, maxRestore: VERTICES_BACK_AT_ONCE },
    );
    for (const url of drop) {
      const t = tiles.get(url)!;
      for (const m of t.meshes) {
        (m as Mesh).geometry?.clearCachedData();
        m.checkCollisions = false;
      }
      for (const m of t.meshes) {
        noCopy.add(m);
        droppedFrom.set(m, url);
      }
      t.lean = true;
    }
    for (const url of restore) reloadTile(url, true);
  };
  /** Which tile each mesh whose copy was dropped belongs to. */
  const droppedFrom = new WeakMap<AbstractMesh, string>();
  /** The near blocks met a mesh with no copy: its tile is fetched again now, not at the next pass. */
  const copyFor = (m: AbstractMesh) => {
    const url = droppedFrom.get(m);
    const t = url === undefined ? undefined : tiles.get(url);
    if (url !== undefined && t?.lean === true && t.state === 'ready' && !t.reloading) reloadTile(url, true);
  };

  /** Frames between looks at which sites are near enough to load. */
  const SITES_EVERY = 15;
  const tickSites = (eyeOnPlanet: Vec3) => {
    if (sites && frame % SITES_EVERY === 1) sites.tick(eyeOnPlanet);
  };

  /** A frame of a planet that does not hold the visitor: its terrain, and its sites, as the eye sees them; its blocks put away. */
  let sunFromAfar = false;
  const bodyFrame = (deltaMs: number) => {
    // Its day goes on while it does not hold the visitor: its sky may be the system's.
    dayClockS += deltaMs / 1000;
    hourClockS += (deltaMs / 1000) * rateNow();
    if (sunFromAfar) {
      sunNow = givenSky()?.sun.normalize() ?? daySun();
      const light = scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight | undefined;
      if (light) light.direction = sunNow.scale(-1);
    }
    camera.computeWorldMatrix();
    const eye = camera.globalPosition;
    const eyeOnPlanet = anchor.unapply([eye.x, eye.y, eye.z]);
    tickSites(eyeOnPlanet);
    drawTiles(eyeOnPlanet);
    chunks?.update({ toScene: (p) => anchor.apply(p), fromScene: (s) => anchor.unapply(s), feet: undefined, active: false, tiles: [] });
    letGoOfTiles();
    drawClouds(eye, deltaMs, true);
    drawNightLights(eye, true);
    drawShell(eye);
    drawStars(eye, sunFromAfar, sunNow);
  };

  // Its air seen from outside, while it does not hold the visitor: loaded once the planet has air to show.
  let shell: AirShellHandle | undefined;
  let shellAsked = false;
  const drawShell = (eye: Vector3) => {
    // The sky's fill light, the planet that holds the visitor's, leaves this one's ground out: it has a night side.
    for (const l of scene.lights) if (l.getClassName() === 'HemisphericLight') l.excludeWithLayerMask |= AWAY_LAYER;
    if (!atmosphere) return;
    if (!shell && !shellAsked && !held) {
      shellAsked = true;
      const times = heldTimes;
      void track(
        (async () => {
          try {
            const m = await atmosphere.load();
            if (gone || held || times !== heldTimes || !m.createAirShell) return;
            shell = m.createAirShell(scene, air, { ...(atmosphere.engineKind ? { engineKind: atmosphere.engineKind } : {}), ...(o.quality?.sky ?? SKY_STEPS), renderingGroupId: BODY_GROUP });
            // Its group keeps the depth of what is in front, whether or not this planet's ground ever comes to set it so.
            scene.setRenderingAutoClearDepthStencil(BODY_GROUP, false, false, false);
            shell.setEnabled(root.isEnabled(false));
          } catch (err) {
            o.warn('veml:planet:atmosphere-unavailable', String(err));
          }
        })(),
      );
    }
    if (!shell) return;
    // Where it is drawn: smaller about a point when it lies beyond the camera's reach (placeRoot).
    const k = drawnNear?.scale ?? 1;
    const about = drawnNear?.about ?? [0, 0, 0];
    const t = anchor.apply([0, 0, 0]);
    const drawn = new Vector3(k * t[0] + (1 - k) * about[0], k * t[1] + (1 - k) * about[1], k * t[2] + (1 - k) * about[2]);
    // Lit by the sun that lights its ground: the scene's, which the planet that holds the visitor sets.
    const light = scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight | undefined;
    const sun = light ? light.direction.scale(-1).normalize() : sunNow;
    shell.update(eye, drawn, k, sun, 1, hazeStrength());
  };

  /** Whether the planet's ground is away: outside the air of the planet that holds the visitor (awayMaterials.ts). */
  const markAway = (on: boolean) => {
    if (on) scene.setRenderingAutoClearDepthStencil(BODY_GROUP, false, false, false);
    for (const t of tiles.values()) {
      for (const mat of t.container?.materials ?? []) setAway(mat, on);
      for (const m of t.meshes) {
        m.renderingGroupId = on ? BODY_GROUP : 0;
        setAwayLayer(m, on);
      }
    }
    for (const mat of shared.values()) setAway(mat, on);
  };

  /** The planet comes to hold the visitor: its air, its passes and its water, and its editing where it offers it. */
  const raise = () => {
    heldTimes++;
    markAway(false);
    // Its own sky draws its air once it is ready; until then the air seen from outside goes on (see tick).
    shellAsked = false;
    // High or not at once, and how high, by the eye's altitude, rather than at the next look at the ground under it:
    // a visitor coming in from space would otherwise have the near plane of a visitor on the ground for those frames,
    // which leaves too little depth to keep the planet's sea over its bed. The eye may be put in the planet's frame
    // after this, as a hand-over does: the first frame held looks again (fitDepths).
    const altitude = eyeAltitude();
    setEyeHigh(altitude > HIGH_EYE_M);
    if (altitude > HIGH_EYE_M) clearance = Math.max(clearance, altitude);
    fitDepths = true;
    raiseAir();
    raiseTemporal();
    if (editOffer && !editAsked) void track(loadEditor(editOffer));
  };

  /**
   * The planet lets the visitor go: everything it drew about them, and its
   * light on the world's lights and sky, given back, so that the planet that
   * holds them next draws its own. What it fetched for them is kept for when
   * it holds them again.
   */
  const lower = () => {
    markAway(true);
    dropSunShadows();
    sunCastAsked = false;
    water.dispose();
    water = makeWater();
    sway.dispose();
    sway = makeSway();
    blockLight.dispose();
    blockLight = makeBlockLight();
    contactAndBlur.dispose();
    contactAndBlur = makeContactAndBlur();
    for (const [l, s] of asSet) {
      if (l.isDisposed()) continue;
      l.intensity = s.intensity;
      l.diffuse = s.diffuse;
    }
    asSet.clear();
    ownSun?.dispose();
    ownSun = undefined;
    sky?.dispose();
    sky = undefined;
    veil?.dispose();
    veil = undefined;
    // The layers stay drawn until those drawn from outside are ready (drawClouds): the mode changes with the hold.
    cloudsMode = '';
    layersDrawn = [];
    shadows?.dispose();
    shadows = undefined;
    shadowsDrawn = '';
    effects?.dispose();
    effects = undefined;
    effectsAsked = false;
    eyeFx?.dispose();
    eyeFx = undefined;
    eyeAsked = false;
    temporalFx?.dispose();
    temporalFx = undefined;
    gradeFocusFx?.dispose();
    gradeFocusFx = undefined;
    gradeFocusAsked = false;
    skyFillNow = null;
    if (atmosphere) {
      scene.clearColor.copyFrom(worldSky.clear);
      scene.fogMode = worldSky.fogMode;
      scene.fogColor = worldSky.fogColor;
      scene.fogDensity = worldSky.fogDensity;
    }
    editor?.dispose();
    editor = undefined;
    editAsked = false;
  };

  const view: PlanetView = {
    arrival: { feet: new Vector3(0, arriveHigh ?? 0, 0), yaw: (arrived.look[0] * Math.PI) / 180 + Math.PI, pitch: (-arrived.look[1] * Math.PI) / 180 },
    attachController(c) {
      controller = c;
    },
    waterAt(point) {
      return waterAt(point);
    },
    walkableMeshes(x, z) {
      const out: AbstractMesh[] = [];
      for (const url of shown) {
        const t = tiles.get(url);
        if (t?.state === 'ready') out.push(...t.ground);
      }
      if (chunks) out.push(...chunks.walkable());
      return x === undefined || z === undefined ? out : walkBoxes.column(out, x, z);
    },
    tick(deltaMs = 16) {
      markStage('planet-first-tick');
      frame++;
      if (deltaMs > 0) {
        arrivalRate += (arrivedSince / (deltaMs / 1000) - arrivalRate) * (1 - Math.exp(-deltaMs / 1000 / RATE_EASE_S));
        arrivedSince = 0;
      }
      freshStamp++;
      if (!held) return bodyFrame(deltaMs);
      reanchor();
      tellPlace(deltaMs);
      tellWaiting(deltaMs);
      // The world turned the zoom off while the visitor was zoomed out: their eyes back.
      if (controller && zoom > 0 && !zoomOn()) {
        zoom = 0;
        controller.setExternalPositionControl(false);
        camera.minZ = 0.05;
      }
      if (controller && zoom > 0) {
        const f = controller.feetPosition();
        const pose = zoomPose([f.x, f.y, f.z], controller.yaw, zoom);
        controller.applyExternalCamera(new Vector3(...pose.position), Quaternion.FromEulerAngles(pose.pitch, pose.yaw, 0));
        camera.minZ = Math.max(0.05, zoom / 1000);
      }
      camera.computeWorldMatrix();
      const eye = camera.globalPosition;
      const eyeOnPlanet = anchor.unapply([eye.x, eye.y, eye.z]);
      camera.maxZ = farPlane(Math.hypot(eyeOnPlanet[0], eyeOnPlanet[1], eyeOnPlanet[2]), planet.radius, atmosphere ? air.top : 0);
      // The eye's height over the ground under it sets the near plane and the water's offset.
      if (fitDepths || frame % CLEARANCE_EVERY === 1) {
        const ground = probeWalkableSurfaceY((x, z) => view.walkableMeshes(x, z), eye.x, eye.z, eye.y, freshen);
        // No ground found under an eye just taken hold of: its altitude, as when it was taken hold of.
        const altitude = fitDepths ? eyeAltitude() : 0;
        clearance = ground !== null ? eye.y - ground : altitude > HIGH_EYE_M ? altitude : clearance;
        setEyeHigh(clearance > HIGH_EYE_M);
        fitDepths = false;
      }
      // Never by a height over the eye's altitude: the ground looked for every few frames lags an eye coming down fast.
      camera.minZ = Math.max(zoom > 0 ? Math.max(0.05, zoom / 1000) : standingNear, view.height() * NEAR_PER_CLEARANCE);
      const asked = o.clip?.();
      if (asked?.near !== undefined) camera.minZ = asked.near;
      if (asked?.far !== undefined) camera.maxZ = asked.far;
      driveSun(eyeOnPlanet, deltaMs);
      drawAir(eye, eyeOnPlanet);
      // The air seen from outside, kept until the planet's own sky is ready to draw it, so it is never without air.
      if (shell) {
        if (sky?.isReady()) {
          shell.dispose();
          shell = undefined;
        } else drawShell(eye);
      }
      drawClouds(eye, deltaMs);
      drawNightLights(eye);
      // With no air, the sky is space's; and with air, until its own sky is ready to draw its stars.
      drawStars(eye, !atmosphere || !sky?.isReady(), sunInScene());
      drawEffects(eye, eyeOnPlanet);
      drawEye(deltaMs);
      drawGradeFocus();
      {
        const c = anchor.apply([0, 0, 0]);
        const s = sunInScene();
        const bg = scene.clearColor;
        const waves = wavesAbout(eyeOnPlanet);
        const e = toSceneVector(waves.east), nn = toSceneVector(waves.north);
        water.frame({
          eye: [eye.x, eye.y, eye.z],
          centre: c,
          eyeOnPlanet,
          sunOnPlanet: toPlanet(s),
          sunInScene: [s.x, s.y, s.z],
          air: atmosphere ? air : undefined,
          background: [bg.r, bg.g, bg.b],
          deltaMs,
          ...(tideClock.shared ? { tideS: nowS() } : {}),
          motion: waterMotionAsked(),
          waves,
          wavesInScene: { origin: anchor.apply(waves.origin), east: [e.x, e.y, e.z], north: [nn.x, nn.y, nn.z] },
          under: underLook,
        });
        // The gusts are laid out about the waves' origin, which holds still about the visitor; east and north are the
        // visitor's own, so the plants about them move along their ground, not into it.
        const up = new Vector3(eye.x - c[0], eye.y - c[1], eye.z - c[2]).normalize();
        const flat = (v: Vector3): Vec3 => {
          const t = v.subtract(up.scale(Vector3.Dot(v, up))).normalize();
          return [t.x, t.y, t.z];
        };
        sway.frame({ origin: anchor.apply(waves.origin), east: flat(e), north: flat(nn), windMs: groundWind(), deltaMs });
        blockLight.frame({ day: dayShare, fill: skyFillNow, relief: blockReliefOf(o.blockRelief ? o.blockRelief() : o.hint ? blockReliefAskOf(o.hint) : BLOCK_RELIEF_DEFAULT, o.quality?.relief?.() ?? 'auto') });
      }
      // After the sun's shadows are settled for the frame: a generator let go this frame is never read again.
      const passes = () => contactAndBlur.frame({ dtS: deltaMs / 1000, shadows: sunCast?.generator ?? null });
      tickSites(eyeOnPlanet);
      arriveInAir();
      if (!tree) return passes();
      markStage('planet-held-frame');
      const style = drawTiles(eyeOnPlanet);
      if (chunks) {
        const f = controller?.feetPosition();
        const surfaces: TileSurface[] = [];
        for (const u of shown) {
          const t = tiles.get(u);
          if (t?.state === 'ready') surfaces.push({ url: u, meshes: t.meshes.filter((m) => m.getTotalVertices() > 0) });
        }
        editor?.tick();
        chunks.update({
          toScene: (p) => anchor.apply(p),
          fromScene: (s) => anchor.unapply(s),
          feet: f ? [f.x, f.y, f.z] : undefined,
          active: true,
          tiles: surfaces,
          style,
        });
      }
      castSunShadows();
      passes();
      keepOnGround();
      tintUnderWater(deltaMs);
      letGoOfTiles();
      sinceLighten += deltaMs;
      if (sinceLighten >= LIGHTEN_EVERY_MS) {
        sinceLighten = 0;
        lightenTiles();
      }
      sinceHeldMark += deltaMs;
      if (sinceHeldMark >= HELD_MARK_MS) {
        sinceHeldMark = 0;
        markHeld();
      }
    },
    wheel(deltaY) {
      if (!controller || !zoomOn()) return;
      const steps = deltaY / 100;
      if (steps > 0) zoom = zoom === 0 ? 4 : Math.min(zoom * 1.3 ** steps, (planet.radius + planet.reach) * 4);
      else if (zoom > 0) {
        zoom = zoom * 1.3 ** steps;
        if (zoom < 3) zoom = 0;
      }
      controller.setExternalPositionControl(zoom > 0);
      if (zoom === 0) camera.minZ = 0.05;
    },
    async idle() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
      await chunks?.idle();
    },
    anchorNow: () => anchor,
    setAnchor(a, near) {
      moveAnchor(a, near);
    },
    setHeld(on) {
      if (on === held || gone) return;
      if (on) {
        held = true;
        // A visitor handed over is where they are (flown in from space, in the air): not put on the ground as an
        // arrival is. A link's arrival, which follows, puts them there itself (arriveAt).
        placed = true;
        arrivedAt = null;
        raise();
        reoffsetWater();
      } else {
        lower();
        held = false;
        reoffsetWater();
        // Zoomed out over this planet: the visitor's eyes back, for the planet that holds them next.
        if (controller && zoom > 0) controller.setExternalPositionControl(false);
        zoom = 0;
        camera.minZ = standingNear;
      }
    },
    arriveAt(at, look, alt) {
      moveAnchor(anchorTransform(planet.radius, at[0], at[1], 0));
      placed = false;
      arriveHigh = alt;
      arrivedAt = null;
      if (!controller) return;
      if (zoom > 0) controller.setExternalPositionControl(false);
      zoom = 0;
      controller.setFlyMode?.(false);
      controller.teleportFeet(new Vector3(0, 0, 0));
      controller.setOrientation?.((look[0] * Math.PI) / 180 + Math.PI, (-look[1] * Math.PI) / 180);
    },
    skyNow: () => ({ sun: daySun(), stars: ownSkyFrame() }),
    setSystemSky(sky) {
      systemSky = sky;
    },
    setWorldSun(sun) {
      worldSun = sun;
    },
    setSunFromAfar(on) {
      sunFromAfar = on && !held;
    },
    setShown(on) {
      root.setEnabled(on);
      shell?.setEnabled(on);
      for (const { handle } of [...cloudLayers, ...retiringClouds]) handle.setEnabled?.(on);
      pictures?.setShown(on);
    },
    // The ground is looked for under the eye only every few frames, and from high up may not be found at all: never
    // higher than the eye's altitude over the planet now, or a visitor flying in from space at the speed of their
    // last height goes through the ground before the next look.
    height: () => Math.min(clearance, Math.max(0, eyeAltitude())),
    terrainBacklogS: () => terrainBacklogS(wantedInView, arrivalRate),
    dispose() {
      if (held) lower();
      gone = true;
      for (const a of askAgainPlaced) clearTimeout(a.timer);
      askAgainPlaced.clear();
      askAgainQueued = [];
      fadeFx?.dispose();
      fadeFx = undefined;
      horizonFx?.dispose();
      horizonFx = undefined;
      shell?.dispose();
      shell = undefined;
      for (const { handle } of [...cloudLayers.splice(0), ...retiringClouds]) handle.dispose();
      starField?.dispose();
      starField = undefined;
      retiringClouds = [];
      shadows?.dispose();
      shadows = undefined;
      pictures?.dispose();
      pictures = undefined;
      water.dispose();
      sway.dispose();
      blockLight.dispose();
      contactAndBlur.dispose();
      sites?.dispose();
      chunks?.dispose();
      for (const u of [...tiles.keys()]) unloadTile(u);
      for (const mat of shared.values()) {
        textureOf(mat)?.dispose();
        mat.dispose();
      }
      shared.clear();
      root.dispose();
    },
  };
  // A planet that holds the visitor from the start draws their surroundings now.
  if (held) {
    raiseAir();
    raiseTemporal();
  }
  return view;
}
