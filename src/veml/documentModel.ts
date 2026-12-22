// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * VEML typed document model.
 *
 * Hand-written from the VEML 3.1 XSD, using the generated JS binding as the
 * catalog of which fields are elements and which are attributes.
 *
 * PURE TYPES + XSD-DEFAULT CONSTANTS. Zero imports — no Babylon, no DOM.
 * The parser (src/veml/parser.ts) is the only producer; the scene builder
 * is the consumer. One-way parse: nothing here knows about scenes.
 *
 * Version note: 3.0 and 3.1 differ only by the additive `link` (base entity)
 * and `spawn` (environment) — one model represents both; `declaredVersion`
 * records what the wire document actually declared ('none' is the dominant
 * real-world case — conformance clauses A.2/A.3).
 */

export type VemlDeclaredVersion = '3.0' | '3.1' | '4.0' | 'none';

// ---------------------------------------------------------------------------
// Leaf value types + XSD attribute defaults (XSD lines 266–333).
// Defaults are applied AT PARSE TIME as data — consumers never re-default.
// ---------------------------------------------------------------------------

export interface VemlVec3 {
  x: number;
  y: number;
  z: number;
}

export interface VemlQuaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface VemlVec2 {
  x: number;
  y: number;
}

export const DEFAULT_POSITION: Readonly<VemlVec3> = { x: 0, y: 0, z: 0 };
/** XSD `rotation` defaults — identity quaternion 0,0,0,1. */
export const DEFAULT_ROTATION: Readonly<VemlQuaternion> = { x: 0, y: 0, z: 0, w: 1 };
/** XSD `scale` defaults — 1,1,1. */
export const DEFAULT_SCALE: Readonly<VemlVec3> = { x: 1, y: 1, z: 1 };
/** XSD `size` defaults — 1,1,1 (meters). */
export const DEFAULT_SIZE: Readonly<VemlVec3> = { x: 1, y: 1, z: 1 };
export const DEFAULT_POSITION_PERCENT: Readonly<VemlVec2> = { x: 0, y: 0 };
export const DEFAULT_SIZE_PERCENT: Readonly<VemlVec2> = { x: 1, y: 1 };

/**
 * A URI-bearing field: `raw` exactly as authored, `resolved` against the
 * world document's URL (clause A.9).
 */
export interface VemlResourceRef {
  raw: string;
  resolved: string;
}

/**
 * A metadata script declaration (§8.3). 3.1 scripts carry only the
 * URI pair; 4.0 scripts may carry `integrity` (§4.4 semantics — the loader
 * MUST verify when present, and a cross-origin `resolved` without it must
 * never load).
 */
export interface VemlScriptRef extends VemlResourceRef {
  integrity?: string;
}

// ---------------------------------------------------------------------------
// Transforms — dispatched on `xsi:type` of <transform> (clause A.5).
// ---------------------------------------------------------------------------

export interface VemlScaleTransform {
  kind: 'scaletransform';
  position: VemlVec3;
  rotation: VemlQuaternion;
  scale: VemlVec3;
}

export interface VemlSizeTransform {
  kind: 'sizetransform';
  position: VemlVec3;
  rotation: VemlQuaternion;
  size: VemlVec3;
}

export interface VemlCanvasTransform {
  kind: 'canvastransform';
  positionPercent: VemlVec2;
  sizePercent: VemlVec2;
  alignHorizontal?: 'center' | 'left' | 'right';
  alignVertical?: 'center' | 'top' | 'bottom';
  stretchToParent?: boolean;
}

export type VemlTransform = VemlScaleTransform | VemlSizeTransform | VemlCanvasTransform;

export const VEML_TRANSFORM_TYPES = [
  'scaletransform',
  'sizetransform',
  'canvastransform',
] as const;

// ---------------------------------------------------------------------------
// 3.1 additions — first-class fields, never capability warnings (A.10).
// ---------------------------------------------------------------------------

/** World-to-world hyperlink (VEML 3.1). An entity carrying one is a portal. */
export interface VemlLink {
  /** `href` exactly as authored. */
  href: string;
  /** href resolved against the world document URL (spec: relative resolves there). */
  resolvedHref: string;
  /** Element text — human-readable destination label; may be empty. */
  label: string;
}

/** Player start point (VEML 3.1). `<spawn/>` alone = origin + identity. */
export interface VemlSpawn {
  position: VemlVec3;
  rotation: VemlQuaternion;
}

// ---------------------------------------------------------------------------
// Entities — dispatched on `xsi:type` of <entity> (clause A.5).
// Base slots (XSD lines 528–539): transform, child entities, synchronizer,
// placement-socket*, link (3.1). Attributes: tag, id, on-load-event.
// ---------------------------------------------------------------------------

export interface VemlPlacementSocket {
  position: VemlVec3;
  rotation: VemlQuaternion;
  connectingOffset: VemlVec3;
}

export interface VemlEntityBase {
  /** The `xsi:type` local name as found on the wire (discriminant). */
  type: string;
  tag?: string;
  id?: string;
  /** VEML 3.x `on-load-event`: the NAME of a script function, called as `Name("id")`. */
  onLoadEvent?: string;
  /**
   * VEML 4.0 `on-load`: an ACTION name (§8.1), fired on the bus after every
   * declared script has loaded, failed or timed out (§8.3). Never code.
   */
  onLoadAction?: string;
  /**
   * VEML 4.0 §4.1 `solid`, when the entity states it. Absent: the nearest
   * entity above that states it decides, and solid when none does.
   */
  solid?: boolean;
  /** The `fog` profile's volumes this entity carries (profiles/fog.md), when the profile is declared and it carries any. */
  fogVolumes?: VemlFogVolume[];
  /** Absent in the model when the wire omitted it (XmlSerializer leniency, A.7). */
  transform?: VemlTransform;
  children: VemlEntity[];
  synchronizer?: string;
  /**
   * The vehicles profile's `car` this entity carries, as written: read by the vehicles chunk, which a world that
   * declares the profile loads. Present only for such a world.
   */
  vehicleCar?: { attributes: Record<string, string> };
  /** The `marks` profile's lines, sets of points and labels this entity carries (profiles/marks.md), as written; present only where the profile is declared. */
  marks?: VemlMark[];
  placementSockets: VemlPlacementSocket[];
  /** VEML 3.1 — presence makes the entity a portal. */
  link?: VemlLink;
  /**
   * VEML 4.0 `include` (§6.2): another document whose entities are composed
   * under this one after the world is entered. `raw` as authored, `resolved`
   * against the document that authored it. Absent on the 3.x path.
   */
  include?: { raw: string; resolved: string; integrity?: string };
  /**
   * VEML 4.0 `bounds` (§4.8): an author-declared box in the entity's local
   * space, metres. A promise about extent the client may trust before any
   * content exists — to defer loading what is far or out of view — and never
   * a limit on what renders once loaded. Absent on the 3.x path.
   */
  bounds?: { center: VemlVec3; size: VemlVec3 };
  /**
   * VEML 4.0 `instance` elements (§6.4) naming a prototype declared by
   * `href`: expanded by the session once the definition is fetched, after
   * entry. Inline prototypes expand at parse time into `children` and never
   * appear here. Absent on the 3.x path.
   */
  pendingInstances?: Array<{ prototype: string; bindings: Record<string, string> }>;
  /**
   * VEML 4.0 `lod` (§4.10): the alternative representations, ascending by
   * `range` (metres). Exactly one shows at a time, chosen by the viewer's
   * distance; a level is built the first time it is needed. An inline
   * instance in a level is already expanded into its `entities`; an `href`
   * one waits in its `pendingInstances` for the level. The entity's own
   * `children` render whatever the distance. Absent for anything but a `lod`.
   */
  lodLevels?: VemlLodLevel[];
}

/** One `level` of a `lod` (§4.10). An empty one means "render nothing beyond this range". */
export interface VemlLodLevel {
  range: number;
  entities: VemlEntity[];
  pendingInstances?: Array<{ prototype: string; bindings: Record<string, string> }>;
}

/** The 11 primitive mesh types — all carry a `color` element. */
export const VEML_PRIMITIVE_TYPES = [
  'cubemesh',
  'spheremesh',
  'capsulemesh',
  'cylindermesh',
  'planemesh',
  'torusmesh',
  'conemesh',
  'rectangularpyramidmesh',
  'tetrahedronmesh',
  'prismmesh',
  'archmesh',
] as const;

export type VemlPrimitiveType = (typeof VEML_PRIMITIVE_TYPES)[number];

/** Entity subtypes with no fields beyond the base (per XSD). */
export const VEML_MARKER_TYPES = [
  'container',
  'canvas',
  'voxel',
  'input',
  'waterblocker',
] as const;

export type VemlMarkerType = (typeof VEML_MARKER_TYPES)[number];

export interface VemlMarkerEntity extends VemlEntityBase {
  type: VemlMarkerType;
}

export interface VemlPrimitiveEntity extends VemlEntityBase {
  type: VemlPrimitiveType;
  color?: string;
}

export interface VemlMeshEntity extends VemlEntityBase {
  type: 'mesh';
  meshName?: string;
  meshResources: VemlResourceRef[];
  /**
   * Lighter files for the same model, ascending by the highest quality level
   * each is meant for (VEML 4.0 §4.4, `source`). Absent when the document
   * names none.
   */
  meshAlternatives?: VemlMeshAlternative[];
}

/** VEML 4.0 §4.4: the quality levels, ascending. */
export const VEML_QUALITY_LEVELS = ['low', 'medium', 'high', 'ultra'] as const;
export type VemlQualityLevel = (typeof VEML_QUALITY_LEVELS)[number];

/** One alternative file of a model, and the highest quality level it is meant for. */
export interface VemlMeshAlternative {
  quality: VemlQualityLevel;
  resource: VemlResourceRef;
}

/**
 * A light entity.
 *
 * The XSD `light` type is an EMPTY extension of `entity`, which on its own
 * means a default directional white intensity-1 light. These fields are a
 * FORWARD EXTENSION matching what the VEML Blender plugin emits: child
 * elements light-type/color/intensity/range/spot-angle/cast-shadows, plus
 * temperature. When absent, the light falls back to that default
 * (directional, white, intensity 1). `scale` is ignored per the XSD note.
 */
export interface VemlLightEntity extends VemlEntityBase {
  type: 'light';
  /** point | directional | spot (absent → directional). */
  lightType?: string;
  /** VEML color string (absent → white). */
  color?: string;
  /** Absent → 1. */
  intensity?: number;
  /** Point/spot only; directional ignores it. */
  range?: number;
  /** Spot only, in DEGREES (converted to radians at build). */
  spotAngle?: number;
  /** A directional or spot light casts shadows onto the world's meshes; point lights cannot. */
  castShadows: boolean;
  /** Colour temperature in kelvin, composed with `color` (6500 leaves it as authored). */
  temperature?: number;
}

export interface VemlAudioEntity extends VemlEntityBase {
  type: 'audio';
  audioFile?: VemlResourceRef;
  /** XSD element defaults: auto-play true, loop true, priority 0, volume 1, pitch 0, stereo-pan 0. */
  autoPlay: boolean;
  loop: boolean;
  priority: number;
  volume: number;
  pitch: number;
  stereoPan: number;
}

export interface VemlImageEntity extends VemlEntityBase {
  type: 'image';
  imageFile?: VemlResourceRef;
}

export interface VemlTextEntity extends VemlEntityBase {
  type: 'text';
  text?: string;
  fontSize?: number;
  font?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  textAlignHorizontal?: 'center' | 'left' | 'right';
  textAlignVertical?: 'center' | 'top' | 'bottom';
  textWrap?: 'no-wrap' | 'wrap';
}

export interface VemlButtonEntity extends VemlEntityBase {
  type: 'button';
  onClickEvent?: string;
  color?: string;
}

export interface VemlHtmlEntity extends VemlEntityBase {
  type: 'html';
  url?: VemlResourceRef;
  onMessage?: string;
  /** §4.6: the rectangle of the view the surface is drawn in (left, top, width, height as fractions); absent in the world. */
  screen?: readonly [number, number, number, number];
}

export interface VemlCharacterEntity extends VemlEntityBase {
  type: 'character';
  meshName?: string;
  meshResources: VemlResourceRef[];
  meshOffset?: VemlVec3;
  meshRotation?: VemlQuaternion;
  labelOffset?: VemlVec3;
}

export interface VemlTerrainLayer {
  diffuseTexture?: VemlResourceRef;
  normalTexture?: VemlResourceRef;
  maskTexture?: VemlResourceRef;
  specular?: string;
  metallic?: number;
  smoothness?: number;
}

export interface VemlTerrainEntity extends VemlEntityBase {
  type: 'terrain';
  layers: VemlTerrainLayer[];
  layerMasks?: string;
  length?: number;
  width?: number;
  height?: number;
  heights?: string;
  /** XSD attribute default "heightmap". */
  terrainType: string;
}

export interface VemlWaterEntity extends VemlEntityBase {
  type: 'water';
  shallowColor?: string;
  deepColor?: string;
  specularColor?: string;
  scatteringColor?: string;
  deepStart?: number;
  deepEnd?: number;
  distortion?: number;
  smoothness?: number;
  numWaves?: number;
  waveAmplitude?: number;
  waveSteepness?: number;
  waveSpeed?: number;
  waveLength?: number;
  waveScale?: number;
  waveIntensity?: number;
}

export interface VemlAutomobileWheel {
  wheelSubmesh?: string;
  wheelRadius?: number;
}

export interface VemlAutomobileEntity extends VemlEntityBase {
  type: 'automobile';
  meshName?: string;
  meshResources: VemlResourceRef[];
  wheels: VemlAutomobileWheel[];
  mass?: number;
  automobileType?: string;
}

export interface VemlAirplaneEntity extends VemlEntityBase {
  type: 'airplane';
  meshName?: string;
  meshResources: VemlResourceRef[];
  mass?: number;
}

/**
 * An entity whose `xsi:type` is missing or not one of the 28 schema types.
 * Base fields still parse; the parser emits an `unknown-entity-type` warning
 * and the entity registry decides presentation.
 */
export interface VemlUnknownEntity extends VemlEntityBase {
  known: false;
}

export type VemlEntity =
  | VemlMarkerEntity
  | VemlPrimitiveEntity
  | VemlMeshEntity
  | VemlLightEntity
  | VemlAudioEntity
  | VemlImageEntity
  | VemlTextEntity
  | VemlButtonEntity
  | VemlHtmlEntity
  | VemlCharacterEntity
  | VemlTerrainEntity
  | VemlWaterEntity
  | VemlAutomobileEntity
  | VemlAirplaneEntity
  | VemlUnknownEntity;

/** All 28 `xsi:type` entity subtype names. */
export const VEML_ENTITY_TYPES = [
  ...VEML_MARKER_TYPES,
  ...VEML_PRIMITIVE_TYPES,
  'mesh',
  'light',
  'audio',
  'image',
  'text',
  'button',
  'html',
  'character',
  'terrain',
  'water',
  'automobile',
  'airplane',
] as const;

// ---------------------------------------------------------------------------
// Metadata (XSD veml/metadata, lines 1205–1216).
// ---------------------------------------------------------------------------

export interface VemlInputEvent {
  input?: string;
  event?: string;
}

/** VEML 4.0 §8.2 `<input-binding input="…" action="…"/>`, verbatim. */
export interface VemlInputBinding {
  input: string;
  action: string;
}

/** 11 optional control-flag children (XSD `controlflags`, lines 228–242). */
export interface VemlControlFlags {
  leftVrPointer?: string;
  rightVrPointer?: string;
  leftVrPoker?: boolean;
  rightVrPoker?: boolean;
  leftHandInteraction?: boolean;
  rightHandInteraction?: boolean;
  turnLocomotion?: string;
  joystickMotion?: boolean;
  leftGrabMove?: boolean;
  rightGrabMove?: boolean;
  twoHandedGrabMove?: boolean;
}

export interface VemlSynchronizationService {
  type?: string;
  address?: string;
  id?: string;
  session?: string;
  /** VEML 4.0 §7 `ice-servers`: STUN/TURN URLs for the peer-authority mode, verbatim. */
  iceServers?: string;
}

export interface VemlMetadata {
  /** May be absent on the wire (A.7 leniency) despite XSD minOccurs=1. */
  title?: string;
  capabilities: string[];
  /**
   * VEML 4.0 §10 profile declarations — absent on the 3.x path.
   * The shell implements `lighting` (asset-layer KHR_lights_punctual honored,
   * default rig stands down — specs/veml/profiles/lighting.md); any other
   * declared profile degrades with a warning per §2/§10.
   */
  profiles?: string[];
  /** Ordered; each resolved against the world document URL. */
  scripts: VemlScriptRef[];
  inputEvents: VemlInputEvent[];
  /**
   * VEML 4.0 §8.2 `input-binding` declarations, verbatim and in order —
   * absent on the 3.x path. Resolved against the per-input defaults by the
   * session (`src/actions/inputBindings.ts`).
   */
  inputBindings?: VemlInputBinding[];
  controlFlags?: VemlControlFlags;
  synchronizationServices: VemlSynchronizationService[];
  /**
   * VEML 4.0 §6.2: every subsidiary reference (include or prototype) in
   * document order, resolved. Only the first sixteen are eligible for
   * composition, and the count is over all of them. Absent on the 3.x path.
   */
  subsidiaryRefs?: string[];
  /**
   * VEML 4.0 §6.4 prototypes declared by `href`, first declaration per name,
   * resolved against the document. Fetched by the session lazily — only a
   * name some `instance` uses — and only after entry. Inline prototypes are
   * expanded at parse time and are not listed. Absent on the 3.x path.
   */
  prototypes?: Array<{ name: string; url: string; integrity?: string }>;
  /**
   * VEML 4.0 §6.3 `manifest`: the JSON map from logical names to addresses
   * that this document's `manifest:` references resolve through. Fetched by
   * the session, once, only if a reference uses it. Absent on the 3.x path.
   */
  manifest?: { raw: string; resolved: string };
}

// ---------------------------------------------------------------------------
// Environment (XSD veml/environment, lines 1217–1226).
// ---------------------------------------------------------------------------

export interface VemlLiteFog {
  /** XSD attribute defaults: fog-enabled false, color "gray", density 0.5. */
  fogEnabled: boolean;
  color: string;
  density: number;
}

/**
 * Lite procedural sky — the XSD's ~57 defaulted attributes as a camelCase
 * bag. Values are string | number | boolean per each attribute's XSD type;
 * defaults from XSD lines 72–130 are pre-applied by the parser, so the sky
 * renderer never re-defaults.
 */
export interface VemlLiteProceduralSky {
  [key: string]: string | number | boolean | undefined;
  sunEntityTag?: string;
}

/**
 * Prototype of the `environment` profile's image-based-lighting
 * declaration. The `src` image supplies reflections and ambient light without
 * being drawn as the visible sky (a DCC viewport at World Opacity 0). The
 * OPTIONAL attributes carry the world's AUTHORED look as data: none of these
 * may be shell constants, and a
 * declaring world without them renders with neutral defaults (intensity 1,
 * diffuse 1, specular 1, no glazing coating, punctual lights kept).
 *
 * POSTURE — the §5.2 locomotion contract, verbatim: HINTS, never commands.
 * A shell SHOULD honor them and MAY clamp or REINTERPRET them as its
 * rendering evolves; invalid values are ignored, never fatal (§2).
 *
 * ATTRIBUTE TRIAGE (Principles 4/6 — a FROZEN set until the profile is
 * specified; add NOTHING here before then):
 * - WORLD SEMANTICS (defensible in any engine): `punctualLights`
 *   ("the environment is the sole light source"), `intensity` (exposure-like
 *   dominance of the environment).
 * - RENDERING HINTS (meaningful but engine-shaped): `diffuse`/`specular`
 *   encode a two-term irradiance/radiance split; `glazingF0` is physically
 *   definable (coated-glazing reflectance) but was tuned, not measured.
 * - SHELL-ERA COMPENSATION (candidate to NOT survive into the spec):
 *   `glazingBoost` — a fudge multiplier for this engine's missing
 *   transmission+coating; an independent implementation has no defensible
 *   mapping for it. A shell with real transmission SHOULD reinterpret or
 *   ignore it rather than double-apply.
 */
export interface VemlEnvironmentMap extends VemlResourceRef {
  /** scene-level environment intensity (default 1). */
  intensity?: number;
  /** Diffuse irradiance-fill strength (default 1). */
  diffuse?: number;
  /** Specular-only scale on the environment cube (default 1). */
  specular?: number;
  /** Extra environment term on declared glazing (default 1 = none). */
  glazingBoost?: number;
  /** Coated-glass reflectance floor for glazing (default 0 = authored F0). */
  glazingF0?: number;
  /**
   * 'exclude' = this world's authored look treats the environment as the ONLY
   * light source (a Material-Preview-referenced export) and its asset-carried
   * punctual lights must not render. Absent/'keep' = lights render normally —
   * the `lighting` profile's "world's declared lights are authoritative"
   * default. VEML-declared `light` entities are NEVER excluded.
   */
  punctualLights?: 'keep' | 'exclude';
}

export type VemlBackground =
  | {
      kind: 'color';
      color: string;
      /**
       * Prototype `environment` profile — an equirect image used as the ENVIRONMENT
       * (image-based lighting: reflections + ambient) WITHOUT being drawn as
       * the visible sky. Set only when a world declares
       * `<profile>environment</profile>`. Matches a DCC viewport whose World
       * Opacity is 0 (a plain backdrop while glass and metal reflect the
       * studio HDRI).
       */
      environmentMap?: VemlEnvironmentMap;
    }
  | { kind: 'panorama'; panorama: VemlResourceRef }
  | { kind: 'lite-procedural-sky'; sky: VemlLiteProceduralSky };

/**
 * VEML 4.0 §5.2 locomotion hints, read AHEAD of the 4.0 parser retarget:
 * hints, never commands — the controller SHOULD honor and MAY clamp them.
 * Only attributes in the valid form (finite, ≥ 0) land here; an invalid
 * value warns at parse and is treated as absent (§2 tolerance).
 */
export interface VemlLocomotion {
  /** m/s², positive magnitude acting downward. */
  gravity?: number;
  /** Meters — the apex a jump reaches above the feet. */
  jumpHeight?: number;
}

/**
 * VEML 4.0 §5.1 navigation — author preference, never command. `modes`
 * gates which locomotion modes a world ADVERTISES (e.g. whether the fly
 * toggle is offered); an empty array means no `modes` attribute was
 * declared — the shell treats that the SAME as no `<navigation>` element at
 * all (unrestricted). `speed` multiplies the walk (1.4 m/s) /
 * fly (5 m/s) baselines; absent = 1 (the XSD default).
 */
export interface VemlNavigation {
  modes: string[];
  speed?: number;
}

export interface VemlEnvironment {
  /** May be absent on the wire (A.7 leniency) despite XSD minOccurs=1. */
  background?: VemlBackground;
  liteFog?: VemlLiteFog;
  /** VEML 3.1 — parsed only; spawn RESOLUTION happens at scene build. */
  spawn?: VemlSpawn;
  /** VEML 4.0 §5.1 — present only when the document declares <navigation>. */
  navigation?: VemlNavigation;
  /** VEML 4.0 §5.2 — present only when the document declares <locomotion>. */
  locomotion?: VemlLocomotion;
  /**
   * The `client-hints` profile (profiles/client-hints.md): the world's
   * hints, validated, by their script names (`people.labels`, …). Present only
   * when the profile is declared and a `hints:hints` is carried.
   */
  clientHints?: Record<string, string>;
  /**
   * The `water` profile (profiles/water.md): the bodies a visitor can see
   * and enter, and the blockers that carve them. Present only when the
   * profile is declared and a body or blocker is carried, or when a 3.x
   * `water`/`waterblocker` entity mapped onto it at build.
   */
  water?: VemlWater;
  /**
   * The `planet` profile (profiles/planet.md): present only when the profile
   * is declared and a valid `planet:planet` is carried. The world is then a
   * planet, and its frame the planet's.
   */
  planet?: VemlPlanet;
  /** The `fog` profile's `fog:fog` (profiles/fog.md): present only when the profile is declared and one is carried. */
  fog?: VemlFog;
  /** The `fog` profile's volumes placed in `environment`, in the world frame. */
  fogVolumes?: VemlFogVolume[];
  /** The `marks` profile's elements placed in `environment`, in the world's own coordinates. */
  marks?: VemlMark[];
  entities: VemlEntity[];
}

/** A `marks:line`, `marks:points` or `marks:label` element as written: the marks chunk reads its attributes. */
export interface VemlMark {
  kind: 'line' | 'points' | 'label';
  attributes: Record<string, string>;
}

/** `fog:fog`, the world's fog, in the profile's units. */
export interface VemlFog {
  /** 0..1; 1 is 0.02 hidden per metre at the floor. */
  amount: number;
  /** Metres over which it thins by e; null is the same at every height. */
  height: number | null;
  /** The height, in metres, it lies on. */
  floor: number;
  color: VemlWaterColor;
  /** 0..1: 0 even everywhere, 1 some places clear. */
  patchiness: number;
  /** 0..4: 1 hides half of what is 10 km away. */
  haze: number;
}

/** `fog:volume`: thicker air in a unit shape the carrying entity places. Never solid. */
export interface VemlFogVolume {
  shape: 'box' | 'sphere' | 'cylinder' | 'cone';
  /** 0..1; 1 hides half of what lies 1 m into it. */
  density: number;
  color: VemlWaterColor;
  /** 0..1: the fraction of the way in over which it thickens from nothing. */
  falloff: number;
  /** 0..1: the light it gives of its own colour. */
  glow: number;
}

/** A colour with its components in 0..1, as the water profile's §4.5 colours resolve. */
export interface VemlWaterColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * `water:body`: a horizontal surface filling the top face of the box its
 * transform describes. `position.y` is the surface; the water fills
 * `extent.y` metres below it. Not an entity: nothing is parented to it and
 * no script sees it.
 */
export interface VemlWaterBody {
  position: VemlVec3;
  /** The box's extent in metres (the transform's scale). */
  extent: VemlVec3;
  color: VemlWaterColor;
  deepColor: VemlWaterColor;
  /** Metres of depth at which the colour has become `deepColor`; 0 is opaque. */
  clarity: number;
  /** 0..1: how much the surface moves. */
  waves: number;
}

/** `water:blocker`: a box in which water does not apply, in the world frame, rotation honoured. */
export interface VemlWaterBlocker {
  position: VemlVec3;
  rotation: VemlQuaternion;
  extent: VemlVec3;
}

export interface VemlWater {
  bodies: VemlWaterBody[];
  blockers: VemlWaterBlocker[];
}

/** A planet world (profiles/planet.md, `planet:planet`, `planet:entry`, `planet:site`). */
export interface VemlPlanet {
  /** The planet description. */
  src: VemlResourceRef;
  /** Metres, at altitude 0. */
  radius: number;
  /** Metres above altitude 0 within which the planet holds a visitor. */
  reach: number;
  /** lat, lon: the arrival of last resort. */
  spawn: [number, number];
  /**
   * The planet's day, each as declared and valid, absent otherwise (the
   * defaults are the day's, scene/planet/sun.ts): seconds a turn under the
   * sun takes (0 holds it still; absent, the planet declares no day), the
   * hour at longitude 0 at the epoch, the latitude the sun stands over at
   * noon, and the seconds from one high tide to the next.
   */
  dayLength?: number;
  time?: number;
  sunLatitude?: number;
  tidePeriod?: number;
  entries: VemlPlanetEntry[];
  sites: VemlPlanetSite[];
}

/** A site: an included world placed on the surface by geographic position. */
export interface VemlPlanetSite {
  href: VemlResourceRef;
  /** lat, lon, and optionally alt. */
  at: number[];
  /** Degrees clockwise from north. */
  heading: number;
  /** Metres: the site's declared bounds, for loading and culling. */
  radius: number;
  integrity?: string;
}

/** A named arrival on a planet's surface. */
export interface VemlPlanetEntry {
  id: string;
  /** lat, lon: the visitor's feet arrive on the ground here. */
  at: [number, number];
  /** heading (clockwise from north), pitch (above the horizon), in degrees. */
  look: [number, number];
}

// ---------------------------------------------------------------------------
// Document root.
// ---------------------------------------------------------------------------

export interface VemlDocument {
  /** What the wire declared: '3.0' | '3.1' | 'none' (clauses A.2/A.3). */
  declaredVersion: VemlDeclaredVersion;
  metadata: VemlMetadata;
  environment: VemlEnvironment;
}
