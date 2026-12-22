// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The WebVerse world script API — ambient declarations.
 *
 * GENERATED from src/sandbox/worldApiPrelude.ts by tools/world-api-dts.mjs.
 * Do not edit by hand; a test fails when this file and the prelude disagree.
 *
 * These globals exist inside a world's <script> sandbox. There is no window,
 * no document, no DOM, no fetch and no network. Prose for all of it is in
 * docs/WORLD-API.md. This is the surface the client's conformance document
 * calls section B, with VEML 4.0's action bus (world.actions.*) as the
 * one 4.0 addition: input bindings and on-load fire actions, scripts listen.
 *
 * Two honest limits. A parameter is declared REQUIRED unless the prelude
 * itself defaults it, or it is a trailing argument a Create factory passes
 * through to a host that defaults it (rotation, id, tag, onLoaded…) — the
 * prelude is untyped JavaScript and declaring an actually-required parameter
 * optional would be the harmful direction. And a return type no rule in the
 * generator matches is `unknown` rather than guessed.
 */

/** The sky profile's attributes by their script names; what is left out takes the profile's default. */
declare interface SkyOptions {
  zenith?: Color;
  horizon?: Color;
  blend?: number;
  groundEnabled?: boolean;
  groundColor?: Color;
  groundHeight?: number;
  groundFade?: number;
  sunEnabled?: boolean;
  sunDiameter?: number;
  sunColor?: Color;
  /** Degrees above the horizon, -90..90. */
  sunElevation?: number;
  /** Degrees clockwise from -Z seen from above, 0..360. */
  sunAzimuth?: number;
}
/** The environment profile's tuning attributes; strengths are >= 0, glazingF0 is 0..1. */
declare interface EnvironmentMapOptions {
  intensity?: number;
  diffuse?: number;
  specular?: number;
  glazingBoost?: number;
  glazingF0?: number;
  punctualLights?: 'keep' | 'exclude';
}
/** A light spec; a field left out is unchanged. temperature and the spot angles are recorded, not rendered. */
declare interface LightProperties {
  color?: Color;
  intensity?: number;
  range?: number;
  innerSpotAngle?: number;
  outerSpotAngle?: number;
  temperature?: number;
}
/** Where a world's own camera starts: its place, its turn, its vertical field of view in degrees, and its own planes. */
declare interface WorldCameraOptions {
  position?: Vector3;
  rotation?: Quaternion;
  fov?: number;
  near?: number;
  far?: number;
}
/** What every mark may be made with: the entity that carries it (the world's own coordinates without one), whether nearer content hides it, whether it is drawn, and whether its colour is added to what is behind it. */
declare interface MarkOptions {
  entity?: BaseEntity | null;
  occluded?: boolean;
  visible?: boolean;
  opacity?: number;
  additive?: boolean;
  color?: Color;
}
/** A line through its points: width, dash and gap in pixels; a dash of 0 is solid. */
declare interface LineOptions extends MarkOptions {
  points?: Vector3[] | number[];
  closed?: boolean;
  width?: number;
  dash?: number;
  gap?: number;
}
/** A set of points: each one's colour and size in pixels, or the set's; at infinity only directions count; soft fades each point to nothing at its rim; src names a glTF file of points. */
declare interface PointsOptions extends MarkOptions {
  points?: Vector3[] | number[];
  colors?: Color[] | number[];
  sizes?: number[];
  size?: number;
  atInfinity?: boolean;
  soft?: boolean;
  src?: string;
  integrity?: string;
}
/** A label: its text, the point it is pinned to, its height in pixels, and which side of the point it sits on. */
declare interface LabelOptions extends MarkOptions {
  text?: string;
  point?: Vector3;
  size?: number;
  anchor?: 'above' | 'below' | 'left' | 'right' | 'center';
}
/** A grid of points, row by row: three numbers a point in positions, one a point in shade (0 to 1, default 1), and the surface's colour (default white). */
/** A ramp of 2 to 8 colours for a grid's values from low to high, drawn inside a circle about center in the entity's own frame. */
declare interface GridRamp {
  low: number;
  high: number;
  colors: Color[];
  center: Vector3;
  radius: number;
  opacity?: number;
  /** Values outside low to high: the nearer end's colour (the default), or none. */
  outside?: 'clamp' | 'none';
  /** False lays the ramp over the shaded surface as given; true, the default, lets shade multiply it. */
  shaded?: boolean;
  /** The width over which the ramp fades out at the circle's edge; 0, the default, is a hard edge. */
  edge?: number;
}
/** A picture repeated across a grid every tile units of the entity's own x and z, multiplied over it about a middle grey. */
declare interface GridDetail {
  image: string;
  tile: number;
  strength?: number;
  /** Where the entity's origin is on the ground the picture tiles: set it as you move the entity, and the picture stays put. */
  offset?: Vector3;
}
/** A picture multiplied over a grid: one byte a pixel (a grey) or four, row by row, up to 2048 a side. */
declare interface GridShadeMap {
  width: number;
  height: number;
  pixels: Uint8Array;
}
declare interface GridOptions {
  columns: number;
  rows: number;
  positions: Float32Array;
  shade?: Float32Array;
  color?: Color;
}
/** A page a script makes: its address, the rectangle of the view it is drawn in (or its place and size in the world), whether it lets presses through to the world, and the action its messages fire. */
declare interface HtmlPageOptions {
  url: string;
  screen?: [number, number, number, number];
  passThrough?: boolean;
  position?: Vector3;
  rotation?: Quaternion;
  size?: Vector3;
  parent?: BaseEntity;
  tag?: string;
  id?: string;
  onMessage?: string;
}
/** The types a world may save and open: none is run by a system or shown as a page by a browser. */
type FileType = 'text/plain' | 'text/csv' | 'application/json' | 'image/png' | 'image/jpeg' | 'application/octet-stream';
/** The one file the visitor picked: its own name (never a path), its type, its length in bytes, and its contents as text or as bytes. */
declare interface OpenedFile {
  name: string;
  type: FileType;
  size: number;
  text?: string;
  bytes?: ArrayBuffer;
}
/** A captured picture's size in pixels (64 to 2048 a side) and its image type. */
declare interface PictureOptions {
  width?: number;
  height?: number;
  type?: 'image/png' | 'image/jpeg';
}

declare namespace world {
  namespace actions {
    function fire(name: string, data: unknown): boolean;
    function on(name: string, handler: (data: unknown) => void): () => void;
  }
  /** Whether this client has a capability (a group of commands, or one it can ask the visitor for) or a profile, by name. */
  function supports(name: string): boolean;
  /** Four coarse facts about the system the world runs on, read fresh each time; null where the client gives none. */
  const system: { readonly presentation: 'flat' | 'headset'; readonly touch: boolean; readonly quality: 'low' | 'medium' | 'high' | 'ultra'; readonly soundReady: boolean } | null;
}

declare const LightType: { readonly Directional: 'directional'; readonly Spot: 'spot'; readonly Point: 'point' };
type LightTypeValue = (typeof LightType)[keyof typeof LightType];

declare const InteractionState: { readonly Hidden: 'hidden'; readonly Static: 'static'; readonly Physical: 'physical'; readonly Placing: 'placing' };
type InteractionStateValue = (typeof InteractionState)[keyof typeof InteractionState];

declare class BaseEntity {
  constructor(id: string);
  ClearHole(): boolean;
  Compare(other: BaseEntity): boolean;
  Delete(): boolean;
  GetChildren(): BaseEntity[];
  GetEulerRotation(local: boolean): Vector3 | null;
  GetHighlight(): boolean;
  GetInteractionState(): unknown;
  GetLitEntities(): BaseEntity[] | null;
  GetNodeEmissive(name: string): { color: Color; strength: number } | null;
  GetNodeNames(): string[];
  GetNodeTransform(name: string): { position: Vector3; rotation: Quaternion } | null;
  GetNodeVisible(name: string): boolean | null;
  GetParent(): BaseEntity | null;
  GetPhysicalProperties(): EntityPhysicalProperties | null;
  GetPosition(local: boolean): Vector3 | null;
  GetRotation(local: boolean): Quaternion | null;
  GetScale(): Vector3 | null;
  GetScreen(): [number, number, number, number] | null;
  GetSize(): Vector3 | null;
  GetSolid(): boolean | null;
  GetSoundNames(): string[];
  GetSunlight(): number | null;
  GetText(): string | null;
  GetTransform(): unknown;
  GetVisibility(): boolean;
  IsScreenCanvas(): boolean;
  Jump(amount: number, discardIfFalling?: boolean): boolean;
  LeaveNextPress(): boolean;
  MakeScreenCanvas(synchronize?: boolean): boolean;
  MakeWorldCanvas(): boolean;
  Move(amount: Vector3): boolean;
  PlaceCameraOn(): boolean;
  PlaySound(name?: string): boolean;
  PostMessage(data: unknown): boolean;
  SetCopies(copies: Float32Array | null, floats?: 11 | 13): boolean;
  SetCopiesFrom(plugin: string, name: string, count: number, floats?: 11 | 13): Promise<boolean>;
  SetEulerRotation(euler: Vector3, local: boolean, synchronizeChange?: boolean): boolean;
  SetGridDetail(detail: GridDetail | null): boolean;
  SetGridPositions(positions: Float32Array): boolean;
  SetGridPositionsFrom(plugin: string, name: string): Promise<boolean>;
  SetGridRamp(ramp: GridRamp | null): boolean;
  SetGridShade(shade: Float32Array): boolean;
  SetGridShadeFrom(plugin: string, name: string): Promise<boolean>;
  SetGridShadeMap(map: GridShadeMap | null): boolean;
  SetGridShadeMapFrom(plugin: string, name: string, width: number, height: number, channels?: 1 | 4): Promise<boolean>;
  SetGridValues(values: Float32Array): boolean;
  SetGridValuesFrom(plugin: string, name: string): Promise<boolean>;
  SetHighlight(highlight: boolean): boolean;
  SetHole(center: Vector3, rotation: Quaternion | null, halfX: number, halfY: number, depth?: number, shape?: 'box' | 'round'): boolean;
  SetInteractionState(state: InteractionStateValue): boolean;
  SetLightProperties(props: LightProperties): boolean;
  SetLightProperties(color: Color, temperature: number, intensity: number): boolean;
  SetLightProperties(range: number, intensity: number): boolean;
  SetLightProperties(range: number, innerSpotAngle: number, outerSpotAngle: number, color: Color, temperature: number, intensity: number): boolean;
  SetLightType(type: LightTypeValue): boolean;
  SetLitEntities(entities: BaseEntity[] | null): boolean;
  SetNodeEmissive(name: string, color?: Color | null, strength?: number | null): boolean;
  SetNodeTransform(name: string, position?: Vector3 | null, rotation?: Quaternion | null): boolean;
  SetNodeVisible(name: string, visible: boolean): boolean;
  SetParent(parent: BaseEntity | null): boolean;
  SetPhysicalProperties(properties: EntityPhysicalProperties): boolean;
  SetPosition(position: Vector3, local: boolean): boolean;
  SetRotation(rotation: Quaternion, local: boolean): boolean;
  SetScale(scale: Vector3): boolean;
  SetScreen(rect?: [number, number, number, number] | null): boolean;
  SetSize(size: Vector3, synchronizeChange?: boolean): boolean;
  SetSolid(solid: boolean): boolean;
  SetSoundVolume(volume: number, name?: string): boolean;
  SetSunlight(share: number): boolean;
  SetText(text: string): boolean;
  SetVisibility(visible: boolean): boolean;
  StopSound(name?: string): boolean;
  TakeNextPress(): Promise<{ x: number; y: number } | null>;
}

declare class ButtonEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, onClick: () => void, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): ButtonEntity;
  static CreateAsync(parent: BaseEntity | null, onClick: () => void, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string): Promise<ButtonEntity>;
}

declare namespace Camera {
  function AddCameraFollower(entity: BaseEntity | null): boolean;
  function AttachToEntity(entity: BaseEntity | null, offset?: Vector3): boolean;
  function Create(options?: WorldCameraOptions): WorldCamera | null;
  function GetAll(): WorldCamera[];
  function GetFieldOfView(): number | null;
  function GetPosition(local: boolean): Vector3 | null;
  function GetRotation(local: boolean): Quaternion | null;
  function RemoveCameraFollower(entity: BaseEntity | null): boolean;
  function SetPosition(position: Vector3, local: boolean): boolean;
  function SetRotation(rotation: Quaternion, local: boolean): boolean;
}

declare class CanvasEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, position: Vector3, rotation?: Quaternion, scale?: Vector3, isSize?: boolean, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): CanvasEntity;
  static CreateAsync(parent: BaseEntity | null, position: Vector3, rotation?: Quaternion, scale?: Vector3, isSize?: boolean, id?: string, tag?: string): Promise<CanvasEntity>;
}

declare class CharacterEntity extends BaseEntity {
  constructor(id: string);
  static Create(): CharacterEntity;
  static CreateAsync(): Promise<CharacterEntity>;
}

declare namespace Chat {
  function OnMessage(callback: (...args: unknown[]) => void): unknown;
  function Post(text: string): unknown;
}

declare namespace ClientHints {
  function Get(name: string): unknown;
  function Set(name: string, value: string): boolean;
}

declare class Color {
  constructor(r: number, g: number, b: number, a: number);
  static readonly black: Color;
  static readonly blue: Color;
  static readonly clear: Color;
  static readonly cyan: Color;
  static readonly gray: Color;
  static readonly green: Color;
  static readonly grey: Color;
  static readonly magenta: Color;
  static readonly red: Color;
  static readonly white: Color;
  static readonly yellow: Color;
}

declare class ContainerEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, position: Vector3, rotation?: Quaternion, scale?: Vector3, isSize?: boolean, tag?: string, id?: string, onLoaded?: (entity: BaseEntity) => void): ContainerEntity;
  static CreateAsync(parent: BaseEntity | null, position: Vector3, rotation?: Quaternion, scale?: Vector3, isSize?: boolean, tag?: string, id?: string): Promise<ContainerEntity>;
}

declare namespace Context {
  function DefineContext(name: string, value: unknown): unknown;
  function GetContext(name: string): unknown;
}

declare namespace Dock {
  function AddTool(name: string, picture: string | null, callback: () => void): string | null;
  function ClearTools(): void;
  function RemoveTool(id: string): boolean;
}

declare namespace Entity {
  function Get(id: string): BaseEntity | null;
  function GetAllEntities(): BaseEntity[];
  function GetByTag(tag: string): BaseEntity | null;
}

declare class EntityPhysicalProperties {
  constructor(angularDrag: number, centerOfMass: Vector3, drag: number, gravitational: boolean, mass: number);
}

declare namespace Environment {
  function GetSun(): Vector3 | null;
  function SetEnvironmentMap(src: string, options?: EnvironmentMapOptions): boolean;
  function SetSky(options?: SkyOptions): boolean;
  function SetSkyTexture(url: string): boolean;
  function SetSolidColorSky(color: Color): boolean;
  function SetSun(direction: Vector3 | null): boolean;
}

declare namespace File {
  function GetLimits(): { saveBytes: number; openBytes: number; nameLength: number } | null;
  function Open(types?: FileType | FileType[], as?: 'text' | 'bytes'): Promise<OpenedFile | null>;
  function Save(name: string, data: string | ArrayBuffer | ArrayBufferView | Picture, type?: FileType): Promise<boolean>;
}

declare class HTMLEntity extends BaseEntity {
  constructor(id: string);
  static Create(options: HtmlPageOptions): BaseEntity | null;
}

declare class ImageEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, imageFile: string, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): ImageEntity;
  static CreateAsync(parent: BaseEntity | null, imageFile: string, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string): Promise<ImageEntity>;
}

declare namespace Input {
  const IsVR: boolean;
  function AddRigFollower(entity: BaseEntity | null): boolean;
  function GetGamepad(index: number): { buttons: number[]; axes: number[] } | null;
  function GetKeyValue(key: string): string | null;
  function GetLookValue(): Vector2;
  function GetMoveValue(): Vector2;
  function GetPointerRaycast(): unknown;
  function RemoveRigFollower(entity: BaseEntity | null): boolean;
}

declare class InputEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): InputEntity;
  static CreateAsync(parent: BaseEntity | null, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string): Promise<InputEntity>;
}

declare class LightEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, position: Vector3, rotation?: Quaternion, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): LightEntity;
  static CreateAsync(parent: BaseEntity | null, position: Vector3, rotation?: Quaternion, id?: string, tag?: string): Promise<LightEntity>;
}

declare namespace LocalStorage {
  function GetItem(key: string): string | null;
  function RemoveItem(key: string): void;
  function SetItem(key: string, value: string | null): void;
}

declare namespace Logging {
  function Log(message: string, type: string): void;
  function LogDebug(message: string): void;
  function LogError(message: string): void;
  function LogWarning(message: string): void;
}

declare class Mark {
  constructor(id: string);
  Remove(): boolean;
  SetAdditive(on: boolean): boolean;
  SetColor(color: Color): boolean;
  SetDash(dash: number, gap?: number): boolean;
  SetEntity(entity: BaseEntity | null): boolean;
  SetOccluded(on: boolean): boolean;
  SetOpacity(opacity: number): boolean;
  SetPoint(v: Vector3): boolean;
  SetPoints(points: Vector3[] | number[], colors?: Color[] | number[] | null, sizes?: number[] | null): boolean;
  SetSize(pixels: number): boolean;
  SetSoft(on: boolean): boolean;
  SetText(text: string): boolean;
  SetVisible(on: boolean): boolean;
  SetWidth(pixels: number): boolean;
}

declare namespace Marks {
  function CreateLabel(options?: LabelOptions): Mark | null;
  function CreateLine(options?: LineOptions): Mark | null;
  function CreatePoints(options?: PointsOptions): Mark | null;
}

declare class MeshEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, meshObject: string, meshResources: string[], position: Vector3, rotation?: Quaternion, a6?: unknown, a7?: unknown, a8?: unknown, a9?: unknown): MeshEntity;
  static CreateArch(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateArchAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateAsync(parent: BaseEntity | null, meshObject: string, meshResources: string[], position: Vector3, rotation?: Quaternion, a6?: unknown, a7?: unknown, a8?: unknown): Promise<MeshEntity>;
  static CreateCapsule(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateCapsuleAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateCone(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateConeAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateCube(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateCubeAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateCylinder(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateCylinderAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateGrid(parent: BaseEntity | null, grid: GridOptions, position?: Vector3 | null, rotation?: Quaternion | null, id?: string | null, onLoaded?: (entity: BaseEntity) => void): MeshEntity | null;
  static CreatePlane(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreatePlaneAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreatePrism(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreatePrismAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateRectangularPyramid(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateRectangularPyramidAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateSphere(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateSphereAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateTetrahedron(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateTetrahedronAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
  static CreateTorus(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string, onLoaded?: (entity: BaseEntity) => void): MeshEntity;
  static CreateTorusAsync(parent: BaseEntity | null, color: Color, position: Vector3, rotation?: Quaternion, id?: string): Promise<MeshEntity>;
}

declare class Picture {
  constructor(info: { id: string; width: number; height: number; type: string });
  Release(): boolean;
}

declare class Quaternion {
  constructor(x?: number, y?: number, z?: number, w?: number);
  constructor(angle: number, axis: Vector3);
  static readonly identity: Quaternion;
  static Combine(a: Quaternion, b: Quaternion): Quaternion;
  static CreateLookRotation(forward: Vector3, up?: Vector3): Quaternion;
  static FromEulerAngles(x: number, y: number, z: number): unknown;
  static GetAngle(quaternion1: Quaternion, quaternion2: Quaternion): unknown;
  static GetDotProduct(a: Quaternion, b: Quaternion): number;
  static GetInverse(quaternion: Quaternion): unknown;
  static GetNormalized(q: Quaternion): Quaternion;
  static GetRotationFromToVector3s(from: Vector3, to: Vector3): Quaternion;
  static Interpolate(quaternion1: Quaternion, quaternion2: Quaternion, maxDegrees: number): unknown;
  static LinearlyInterpolate(quaternion1: Quaternion, quaternion2: Quaternion, maxDistance: number): unknown;
  static LinearlyInterpolatePercent(quaternion1: Quaternion, quaternion2: Quaternion, percent: number): unknown;
  static LinearlyInterpolatePercentUnclamped(quaternion1: Quaternion, quaternion2: Quaternion, percent: number): unknown;
  static SphericallyInterpolate(quaternion1: Quaternion, quaternion2: Quaternion, percent: number): unknown;
  static SphericallyInterpolateUnclamped(quaternion1: Quaternion, quaternion2: Quaternion, percent: number): unknown;
  AreEqual(o: Quaternion): boolean;
  GetAngleAxis(): { Item1: number; Item2: Vector3 };
  GetEulerAngles(): Vector3;
  ToString(): string;
}

declare namespace Sound {
  function PlayFile(url: string, options?: { at?: BaseEntity; loop?: boolean; volume?: number }): { Stop(): boolean; SetVolume(volume: number): boolean } | null;
}

declare class TextEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, text: string, fontSize: number, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): TextEntity;
  static CreateAsync(parent: BaseEntity | null, text: string, fontSize: number, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string): Promise<TextEntity>;
}

declare namespace Time {
  function CallAsynchronously(fn: () => void): unknown;
  function GetWorldClock(): { time: number; rate: number } | null;
  function OnFrame(fn: (seconds: number) => void): UUID | null;
  function SetInterval(fn: () => void, seconds: number): boolean;
  function SetTimeout(fn: () => void, seconds: number): boolean;
  function SetWorldClock(time: number | null, rate?: number): boolean;
  function StopInterval(id: string): boolean;
  function StopOnFrame(id: UUID | string): boolean;
}

declare class UUID {
  constructor(input: string);
  static NewUUID(): unknown;
  static Parse(input: string): unknown;
  ToString(): string;
}

declare class Vector2 {
  constructor(x: number, y: number);
  static readonly one: Vector2;
  static readonly zero: Vector2;
  ToString(): string;
}

declare class Vector3 {
  constructor(x: number, y: number, z: number);
  static readonly back: Vector3;
  static readonly down: Vector3;
  static readonly forward: Vector3;
  static readonly left: Vector3;
  static readonly negativeInfinity: Vector3;
  static readonly one: Vector3;
  static readonly positiveInfinity: Vector3;
  static readonly right: Vector3;
  static readonly up: Vector3;
  static readonly zero: Vector3;
  static GetAngle(a: Vector3, b: Vector3): number;
  static GetClampedVector3(vector: Vector3, maxLength: number): unknown;
  static GetCrossProduct(a: Vector3, b: Vector3): Vector3;
  static GetDistance(a: Vector3, b: Vector3): number;
  static GetDotProduct(a: Vector3, b: Vector3): number;
  static GetMax(vector1: Vector3, vector2: Vector3): unknown;
  static GetMin(vector1: Vector3, vector2: Vector3): unknown;
  static GetReflectedVector(vector: Vector3, normal: Vector3): unknown;
  static GetSignedAngle(vector1: Vector3, vector2: Vector3, axis: Vector3): unknown;
  static LinearlyInterpolate(vector1: Vector3, vector2: Vector3, maxDistance: number): unknown;
  static LinearlyInterpolatePercent(a: Vector3, b: Vector3, t: number): Vector3;
  static LinearlyInterpolatePercentUnclamped(vector1: Vector3, vector2: Vector3, percent: number): unknown;
  static Project(vector: Vector3, normal: Vector3): unknown;
  static ProjectOnPlane(vector: Vector3, normalOfPlane: Vector3): unknown;
  AreEqual(o: Vector3): boolean;
  GetNormalized(): unknown;
  GetNormalizedAndOrthagonal(vector1: Vector3, vector2: Vector3): { Item1: Vector3; Item2: Vector3 };
  Normalize(): void;
  ToString(): string;
}

declare class Vector4 {
  constructor(x: number, y: number, z: number, w: number);
  static readonly one: Vector4;
  static readonly zero: Vector4;
  ToString(): string;
}

declare namespace World {
  function GetQueryParam(key: string): string | null;
  function GetWorldLoadState(): string | null;
  function LoadWebPage(url: string): void;
  function LoadWorld(url: string): void;
}

declare class WorldCamera {
  constructor(id: string);
  AttachToEntity(entity: BaseEntity | null, offset?: Vector3, rotation?: Quaternion): boolean;
  Capture(options?: PictureOptions): Promise<Picture | null>;
  GetFieldOfView(): number | null;
  GetPosition(): Vector3 | null;
  GetRotation(): Quaternion | null;
  Hide(): boolean;
  LookAt(position: Vector3): boolean;
  Remove(): boolean;
  SetClipPlanes(near: number, far: number): boolean;
  SetFieldOfView(degrees: number): boolean;
  SetPosition(position: Vector3): boolean;
  SetRate(perSecond: number): boolean;
  SetRotation(rotation: Quaternion): boolean;
  ShowInViewport(x: number, y: number, width: number, height: number): boolean;
  ShowOnEntity(entity: BaseEntity | null, options?: { material?: string; width?: number; height?: number }): boolean;
}

declare namespace WorldServer {
  function GetSendCounts(): { sent: number; dropped: number } | null;
  function Request(plugin: string, verb: string, body: unknown): Promise<{ status: number; body: unknown } | null> | null;
  function Send(plugin: string, verb: string, body?: unknown): boolean;
  function Subscribe(plugin: string, topic: string, fn: (body: unknown, n: number) => void, options?: { rate?: number }): number | null;
  function Unsubscribe(id: number): boolean;
}

declare namespace WorldStorage {
  function GetItem(key: string): string | null;
  function SetItem(key: string, value: string | null): void;
}

// Installed by src/sandbox/callbackRegistry.ts, before the prelude runs.
// These take MILLISECONDS. Time.SetTimeout takes SECONDS.
declare function clearInterval(id: number): void;
declare function clearTimeout(id: number): void;
declare function setInterval(handler: () => void, ms?: number): number;
declare function setTimeout(handler: () => void, ms?: number): number;

// QuickJS built-ins, available to a world without anything installing them.
// Date, Math, JSON, Promise, and console (log, info, warn, error, debug —
// the client's own, routed to its log) — the standard library's declarations
// apply. Nothing else from a browser exists: no window, document, fetch, or
// DOM.

