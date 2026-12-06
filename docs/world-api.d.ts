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
  Compare(other: BaseEntity): boolean;
  Delete(): boolean;
  GetChildren(): BaseEntity[];
  GetEulerRotation(local: boolean): Vector3 | null;
  GetHighlight(): boolean;
  GetInteractionState(): unknown;
  GetParent(): BaseEntity | null;
  GetPhysicalProperties(): EntityPhysicalProperties | null;
  GetPosition(local: boolean): Vector3 | null;
  GetRotation(local: boolean): Quaternion | null;
  GetScale(): Vector3 | null;
  GetSize(): Vector3 | null;
  GetSolid(): boolean | null;
  GetSoundNames(): string[];
  GetText(): string | null;
  GetTransform(): unknown;
  GetVisibility(): boolean;
  IsScreenCanvas(): boolean;
  Jump(amount: number, discardIfFalling?: boolean): boolean;
  MakeScreenCanvas(synchronize?: boolean): boolean;
  MakeWorldCanvas(): boolean;
  Move(amount: Vector3): boolean;
  PlaceCameraOn(): boolean;
  PlaySound(name?: string): boolean;
  SetEulerRotation(euler: Vector3, local: boolean, synchronizeChange?: boolean): boolean;
  SetHighlight(highlight: boolean): boolean;
  SetInteractionState(state: InteractionStateValue): boolean;
  SetLightProperties(props: LightProperties): boolean;
  SetLightProperties(color: Color, temperature: number, intensity: number): boolean;
  SetLightProperties(range: number, intensity: number): boolean;
  SetLightProperties(range: number, innerSpotAngle: number, outerSpotAngle: number, color: Color, temperature: number, intensity: number): boolean;
  SetLightType(type: LightTypeValue): boolean;
  SetParent(parent: BaseEntity | null): boolean;
  SetPhysicalProperties(properties: EntityPhysicalProperties): boolean;
  SetPosition(position: Vector3, local: boolean): boolean;
  SetRotation(rotation: Quaternion, local: boolean): boolean;
  SetScale(scale: Vector3): boolean;
  SetSize(size: Vector3, synchronizeChange?: boolean): boolean;
  SetSolid(solid: boolean): boolean;
  SetSoundVolume(volume: number, name?: string): boolean;
  SetText(text: string): boolean;
  SetVisibility(visible: boolean): boolean;
  StopSound(name?: string): boolean;
}

declare class ButtonEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, onClick: () => void, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): ButtonEntity;
  static CreateAsync(parent: BaseEntity | null, onClick: () => void, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string): Promise<ButtonEntity>;
}

declare namespace Camera {
  function AddCameraFollower(entity: BaseEntity | null): boolean;
  function AttachToEntity(entity: BaseEntity | null, offset: number): boolean;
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
  function SetEnvironmentMap(src: string, options?: EnvironmentMapOptions): boolean;
  function SetSky(options?: SkyOptions): boolean;
  function SetSkyTexture(url: string): boolean;
  function SetSolidColorSky(color: Color): boolean;
}

declare class ImageEntity extends BaseEntity {
  constructor(id: string);
  static Create(parent: BaseEntity | null, imageFile: string, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string, onLoaded?: (entity: BaseEntity) => void): ImageEntity;
  static CreateAsync(parent: BaseEntity | null, imageFile: string, positionPercent: Vector2, sizePercent: Vector2, id?: string, tag?: string): Promise<ImageEntity>;
}

declare namespace Input {
  const IsVR: boolean;
  function AddRigFollower(entity: BaseEntity | null): boolean;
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
  function SetInterval(fn: () => void, seconds: number): boolean;
  function SetTimeout(fn: () => void, seconds: number): boolean;
  function StopInterval(id: string): boolean;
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

