// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Generate the world script API's type declarations from the sandbox prelude.
 *
 * `docs/world-api.d.ts` is what an editor and an assistant actually consume.
 * It is GENERATED rather than written, because the hand-written one rotted:
 * the prototype-era declaration file described the VEML 3.1 surface and was
 * missing `Chat` and `ClientHints`, both of which a world can call today. A
 * declaration file that lies is worse than none, because tooling believes it
 * and an author never sees the error until the sandbox refuses at runtime.
 *
 * What is read from the code, and therefore cannot drift: which globals exist,
 * which members each one has, and each member's parameter names and arity.
 *
 * What is curated here: the TYPES. Parameter names in the prelude are
 * untyped JavaScript, so `TYPES` below maps a parameter name to a type, and
 * generation FAILS on a name it has never seen. That failure is the point — a
 * new prelude function forces a deliberate typing decision instead of
 * silently becoming `unknown`.
 *
 *   node tools/world-api-dts.mjs            # print
 *   node tools/world-api-dts.mjs --write    # update docs/world-api.d.ts
 *   node tools/world-api-dts.mjs --check    # exit 1 if the file is stale
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "..");

export const PRELUDE = join(appRoot, "src", "sandbox", "worldApiPrelude.ts");

/**
 * The prelude is not the only place a world-visible global comes from. The
 * callback-registry bootstrap installs the timers on `globalThis` before the
 * prelude runs, so a reference built from the prelude alone is short by four
 * names that a world can absolutely call.
 *
 * Found when the documented surface was challenged as not being the current
 * one. It was not.
 */
export const REGISTRY = join(appRoot, "src", "sandbox", "callbackRegistry.ts");
export const OUTPUT = join(appRoot, "docs", "world-api.d.ts");

/**
 * Parameter name → TypeScript type. Curated, and complete by construction:
 * generation throws on an unmapped name.
 *
 * `unknown` is used where the prelude itself is unspecific — `a6`–`a9` are
 * genuinely unnamed trailing positionals on `MeshEntity.Create`, and saying so
 * is more useful than inventing a type for them.
 */
export const TYPES = {
  // identity and lookup
  id: "string", entityId: "string", sessionId: "string", clientId: "string",
  userId: "string", tag: "string", name: "string", key: "string",
  topic: "string", host: "string", url: "string", type: "string",
  // text and media
  message: "string", text: "string", imageFile: "string", meshObject: "string",
  meshResources: "string[]", _resources: "string[]", picture: "string | null",
  // numbers
  port: "number", interval: "number", seconds: "number",
  fontSize: "number", offset: "number",
  // booleans
  local: "boolean", visible: "boolean", highlight: "boolean", solid: "boolean", isSize: "boolean",
  tls: "boolean", synchronize: "boolean", synchronizeChange: "boolean",
  deleteWithClient: "boolean", discardIfFalling: "boolean",
  // value types
  position: "Vector3", rotation: "Quaternion", scale: "Vector3",
  size: "Vector3", euler: "Vector3", color: "Color",
  positionPercent: "Vector2", sizePercent: "Vector2",
  // objects
  parent: "BaseEntity | null", entity: "BaseEntity | null", other: "BaseEntity",
  properties: "EntityPhysicalProperties", state: "string", input: "string",
  transport: "number",
  // Callbacks are typed as FUNCTIONS, deliberately, though the runtime also
  // resolves a string naming a global — `invokeUserCallback` and
  // `__cb.store` both do `typeof f === 'string'`. The prelude calls that "the
  // legacy World API convention" and it exists so old worlds keep working. A
  // declaration file steers what gets written next, so it steers at closures;
  // the string form is described in docs/WORLD-API.md and typed nowhere.
  fn: "() => void", callback: "(...args: unknown[]) => void",
  onClick: "() => void", onLoaded: "(entity: BaseEntity) => void",
  onMessage: "(message: unknown) => void",
  // NOT here, by rule: `a`, `b`, `o`, `q`, `t`, `amount`, `value` — names that
  // say nothing about their type and mean different things in different
  // members (`amount` is a Vector3 in Move and a number in Jump). The first
  // version of this table typed them all `number`; they live in OVERRIDES, per
  // member, and a test keeps them out of this table.
  // constructor components — Vector2/3/4, Quaternion, Color,
  // EntityPhysicalProperties; Color's alpha `a` is in OVERRIDES
  x: "number", y: "number", z: "number", w: "number",
  r: "number", g: "number",
  // the value-type maths (the legacy signatures' names)
  vector: "Vector3", vector1: "Vector3", vector2: "Vector3", normal: "Vector3",
  normalOfPlane: "Vector3", axis: "Vector3", forward: "Vector3", up: "Vector3",
  quaternion: "Quaternion", quaternion1: "Quaternion", quaternion2: "Quaternion",
  maxLength: "number", maxDistance: "number", maxDegrees: "number", percent: "number",
  angle: "number", src: "string",
  angularDrag: "number", centerOfMass: "Vector3", drag: "number",
  gravitational: "boolean", mass: "number",
  // unnamed trailing positionals the prelude itself does not name
  a6: "unknown", a7: "unknown", a8: "unknown", a9: "unknown",
};

/**
 * Per-member parameter and return types, for the names a table keyed on the
 * parameter's name alone gets wrong. Keys are `Owner.member` (statics,
 * namespace functions, `Owner.constructor`) or `Owner.prototype.member`.
 * `params` maps a name to a type — a trailing `?` on the name marks a parameter
 * the prelude itself defaults; `overloads` replaces the extracted parameter
 * list with full signatures, one declaration each; `returns` fixes the return.
 */
/** @type {Record<string, { params?: Record<string, string>; overloads?: string[]; returns?: string }>} */
export const OVERRIDES = {
  // `amount` is a world-space displacement here and a height below; the host
  // reads it as a Vec3Like and as a number respectively.
  "BaseEntity.prototype.Move": { params: { amount: "Vector3" } },
  "BaseEntity.prototype.Jump": { params: { amount: "number", "discardIfFalling?": "boolean" } },
  // Four call shapes folded into six positionals by the prelude; each is
  // declared as the call an author actually writes.
  "BaseEntity.prototype.SetLightProperties": {
    overloads: [
      "props: LightProperties",
      "color: Color, temperature: number, intensity: number",
      "range: number, intensity: number",
      "range: number, innerSpotAngle: number, outerSpotAngle: number, color: Color, temperature: number, intensity: number",
    ],
  },
  // Value-type maths: the bodies read a.x, b.w and so on.
  "Vector3.GetDotProduct": { params: { a: "Vector3", b: "Vector3" }, returns: "number" },
  "Vector3.GetCrossProduct": { params: { a: "Vector3", b: "Vector3" }, returns: "Vector3" },
  "Vector3.GetDistance": { params: { a: "Vector3", b: "Vector3" }, returns: "number" },
  "Vector3.GetAngle": { params: { a: "Vector3", b: "Vector3" }, returns: "number" },
  "Vector3.LinearlyInterpolatePercent": {
    params: { a: "Vector3", b: "Vector3", t: "number" },
    returns: "Vector3",
  },
  "Vector3.prototype.AreEqual": { params: { o: "Vector3" }, returns: "boolean" },
  "Quaternion.Combine": { params: { a: "Quaternion", b: "Quaternion" }, returns: "Quaternion" },
  "Quaternion.GetDotProduct": { params: { a: "Quaternion", b: "Quaternion" }, returns: "number" },
  "Quaternion.GetNormalized": { params: { q: "Quaternion" }, returns: "Quaternion" },
  "Quaternion.prototype.AreEqual": { params: { o: "Quaternion" }, returns: "boolean" },
  // `from`/`to` are directions here; `up` defaults to +y in the prelude.
  "Quaternion.GetRotationFromToVector3s": { params: { from: "Vector3", to: "Vector3" }, returns: "Quaternion" },
  "Quaternion.CreateLookRotation": { params: { forward: "Vector3", "up?": "Vector3" }, returns: "Quaternion" },
  // Two constructors folded into one function: four components, or an angle in degrees about an axis.
  "Quaternion.constructor": { overloads: ["x?: number, y?: number, z?: number, w?: number", "angle: number, axis: Vector3"] },
  // The legacy tuples: Item1/Item2, as the engine's bridge spelled them.
  "Vector3.prototype.GetNormalizedAndOrthagonal": { returns: "{ Item1: Vector3; Item2: Vector3 }" },
  "Quaternion.prototype.GetAngleAxis": { returns: "{ Item1: number; Item2: Vector3 }" },
  "Quaternion.prototype.GetEulerAngles": { returns: "Vector3" },
  // The two looks the 4.0 profiles define; each takes its profile's attributes.
  "Environment.SetSky": { params: { "options?": "SkyOptions" }, returns: "boolean" },
  "Environment.SetEnvironmentMap": { params: { src: "string", "options?": "EnvironmentMapOptions" }, returns: "boolean" },
  // `b` is blue here and an operand everywhere else, so it is typed here, not by name.
  "Color.constructor": { params: { b: "number", a: "number" } },
  // Enum-taking members take the enum's values, not any string.
  "BaseEntity.prototype.SetLightType": { params: { type: "LightTypeValue" } },
  "BaseEntity.prototype.SetInteractionState": { params: { state: "InteractionStateValue" } },
  // The action bus (VEML 4.0 §8): `on` hands back the unsubscribe.
  "actions.on": { params: { name: "string", handler: "(data: unknown) => void" }, returns: "() => void" },
  "actions.fire": { params: { name: "string", data: "unknown" }, returns: "boolean" },
  // The frame callback hands its callback the frame's step in seconds; the gamepad read takes a slot, 0 to 3.
  "Time.OnFrame": { params: { fn: "(seconds: number) => void" }, returns: "UUID | null" },
  "Time.StopOnFrame": { params: { id: "UUID | string" }, returns: "boolean" },
  "Input.GetGamepad": { params: { index: "number" }, returns: "{ buttons: number[]; axes: number[] } | null" },
  // The world's sun and clock, and the share of the sun's light on an entity: null gives the sun or the clock back.
  "Environment.SetSun": { params: { direction: "Vector3 | null" }, returns: "boolean" },
  "Environment.GetSun": { returns: "Vector3 | null" },
  "Time.SetWorldClock": { params: { time: "number | null", "rate?": "number" }, returns: "boolean" },
  "Time.GetWorldClock": { returns: "{ time: number; rate: number } | null" },
  "BaseEntity.prototype.SetSunlight": { params: { share: "number" }, returns: "boolean" },
  "BaseEntity.prototype.GetSunlight": { returns: "number | null" },
  // `value` crosses as String(value) in the first three and as-is in the last.
  "ClientHints.Set": { params: { value: "string" } },
  "Dock.AddTool": { params: { callback: "() => void" }, returns: "string | null" },
  "Dock.RemoveTool": { returns: "boolean" },
  "Dock.ClearTools": { returns: "void" },
  // The programs the world's store runs: names in, a status and JSON out, or null where nothing was sent.
  "WorldServer.Request": { params: { plugin: "string", verb: "string", body: "unknown" }, returns: "Promise<{ status: number; body: unknown } | null> | null" },
  "WorldServer.Subscribe": { params: { plugin: "string", topic: "string", fn: "(body: unknown, n: number) => void", "options?": "{ rate?: number }" }, returns: "number | null" },
  "WorldServer.Unsubscribe": { params: { id: "number" }, returns: "boolean" },
  // A request with no answer, and how many of them went and did not.
  "WorldServer.Send": { params: { plugin: "string", verb: "string", "body?": "unknown" }, returns: "boolean" },
  "WorldServer.GetSendCounts": { returns: "{ sent: number; dropped: number } | null" },
  "LocalStorage.SetItem": { params: { value: "string | null" } },
  "WorldStorage.SetItem": { params: { value: "string | null" } },
  "Context.DefineContext": { params: { value: "unknown" } },
  // An entity's sounds: the ones its model carries, one by name or all.
  // The parts of an entity's model, by the names its file gives them.
  "BaseEntity.prototype.GetNodeNames": { returns: "string[]" },
  "BaseEntity.prototype.GetNodeTransform": { params: { name: "string" }, returns: "{ position: Vector3; rotation: Quaternion } | null" },
  "BaseEntity.prototype.SetNodeTransform": { params: { name: "string", "position?": "Vector3 | null", "rotation?": "Quaternion | null" }, returns: "boolean" },
  "BaseEntity.prototype.SetLitEntities": { params: { entities: "BaseEntity[] | null" }, returns: "boolean" },
  "BaseEntity.prototype.GetLitEntities": { returns: "BaseEntity[] | null" },
  "BaseEntity.prototype.GetNodeVisible": { params: { name: "string" }, returns: "boolean | null" },
  "BaseEntity.prototype.SetNodeVisible": { params: { name: "string", visible: "boolean" }, returns: "boolean" },
  "BaseEntity.prototype.GetNodeEmissive": { params: { name: "string" }, returns: "{ color: Color; strength: number } | null" },
  "BaseEntity.prototype.SetNodeEmissive": { params: { name: "string", "color?": "Color | null", "strength?": "number | null" }, returns: "boolean" },
  // A grid a script fills: made from arrays of floats, and written again from them; null for a grid that was refused.
  "MeshEntity.CreateGrid": {
    params: { grid: "GridOptions", "position?": "Vector3 | null", "rotation?": "Quaternion | null", "id?": "string | null", "onLoaded?": "(entity: BaseEntity) => void" },
    returns: "MeshEntity | null",
  },
  "BaseEntity.prototype.SetGridPositions": { params: { positions: "Float32Array" }, returns: "boolean" },
  "BaseEntity.prototype.SetGridShade": { params: { shade: "Float32Array" }, returns: "boolean" },
  // The same, read by the client from the world's own server: a plugin and the name of its data; true once the grid is written.
  "BaseEntity.prototype.SetGridPositionsFrom": { params: { plugin: "string", name: "string" }, returns: "Promise<boolean>" },
  "BaseEntity.prototype.SetGridShadeFrom": { params: { plugin: "string", name: "string" }, returns: "Promise<boolean>" },
  // A grid's second number a point, the ramp that colours by it, and its shade map; each array as its own bytes.
  "BaseEntity.prototype.SetGridValues": { params: { values: "Float32Array" }, returns: "boolean" },
  "BaseEntity.prototype.SetGridValuesFrom": { params: { plugin: "string", name: "string" }, returns: "Promise<boolean>" },
  "BaseEntity.prototype.SetGridRamp": { params: { ramp: "GridRamp | null" }, returns: "boolean" },
  "BaseEntity.prototype.SetGridShadeMap": { params: { map: "GridShadeMap | null" }, returns: "boolean" },
  "BaseEntity.prototype.SetGridDetail": { params: { detail: "GridDetail | null" }, returns: "boolean" },
  "BaseEntity.prototype.SetGridShadeMapFrom": { params: { plugin: "string", name: "string", width: "number", height: "number", "channels?": "1 | 4" }, returns: "Promise<boolean>" },
  // Many copies of an entity's model: eleven numbers a copy; null gives the one model back.
  "BaseEntity.prototype.SetCopies": { params: { copies: "Float32Array | null", "floats?": "11 | 13" }, returns: "boolean" },
  "BaseEntity.prototype.SetCopiesFrom": { params: { plugin: "string", name: "string", count: "number", "floats?": "11 | 13" }, returns: "Promise<boolean>" },
  // A hole in what an entity draws: a box, or the ellipse that fits it, in its own frame; the depth, left out, is the greater half.
  "BaseEntity.prototype.SetHole": { params: { center: "Vector3", "rotation": "Quaternion | null", halfX: "number", halfY: "number", "depth?": "number", "shape?": "'box' | 'round'" }, returns: "boolean" },
  "BaseEntity.prototype.ClearHole": { returns: "boolean" },
  "BaseEntity.prototype.GetSoundNames": { returns: "string[]" },
  "BaseEntity.prototype.PlaySound": { params: { "name?": "string" }, returns: "boolean" },
  "BaseEntity.prototype.StopSound": { params: { "name?": "string" }, returns: "boolean" },
  "BaseEntity.prototype.SetSoundVolume": { params: { volume: "number", "name?": "string" }, returns: "boolean" },
  // A sound from a file the world could load; null when it cannot play.
  "Sound.PlayFile": {
    params: { url: "string", "options?": "{ at?: BaseEntity; loop?: boolean; volume?: number }" },
    returns: "{ Stop(): boolean; SetVolume(volume: number): boolean } | null",
  },
  // The main view: its field of view in force, and following an entity at a place in its own coordinates.
  "Camera.GetFieldOfView": { returns: "number | null" },
  "Camera.AttachToEntity": { params: { "offset?": "Vector3" }, returns: "boolean" },
  // A world's own cameras (at most four); null at the limit or without view-control.
  "Camera.Create": { params: { "options?": "WorldCameraOptions" }, returns: "WorldCamera | null" },
  "Camera.GetAll": { returns: "WorldCamera[]" },
  "WorldCamera.prototype.SetPosition": { returns: "boolean" },
  "WorldCamera.prototype.GetPosition": { returns: "Vector3 | null" },
  "WorldCamera.prototype.SetRotation": { returns: "boolean" },
  "WorldCamera.prototype.GetRotation": { returns: "Quaternion | null" },
  "WorldCamera.prototype.LookAt": { returns: "boolean" },
  "WorldCamera.prototype.AttachToEntity": { params: { "offset?": "Vector3", "rotation?": "Quaternion" }, returns: "boolean" },
  "WorldCamera.prototype.SetFieldOfView": { params: { degrees: "number" }, returns: "boolean" },
  "WorldCamera.prototype.GetFieldOfView": { returns: "number | null" },
  "WorldCamera.prototype.SetClipPlanes": { params: { near: "number", far: "number" }, returns: "boolean" },
  "WorldCamera.prototype.SetRate": { params: { perSecond: "number" }, returns: "boolean" },
  "WorldCamera.prototype.ShowInViewport": { params: { width: "number", height: "number" }, returns: "boolean" },
  "WorldCamera.prototype.ShowOnEntity": { params: { "options?": "{ material?: string; width?: number; height?: number }" }, returns: "boolean" },
  "WorldCamera.prototype.Hide": { returns: "boolean" },
  "WorldCamera.prototype.Remove": { returns: "boolean" },
  // Lines, sets of points and labels (the marks profile); null where the world does not declare the profile.
  "Marks.CreateLine": { params: { "options?": "LineOptions" }, returns: "Mark | null" },
  "Marks.CreatePoints": { params: { "options?": "PointsOptions" }, returns: "Mark | null" },
  "Marks.CreateLabel": { params: { "options?": "LabelOptions" }, returns: "Mark | null" },
  "Mark.prototype.SetPoints": { params: { points: "Vector3[] | number[]", "colors?": "Color[] | number[] | null", "sizes?": "number[] | null" }, returns: "boolean" },
  "Mark.prototype.SetColor": { returns: "boolean" },
  "Mark.prototype.SetWidth": { params: { pixels: "number" }, returns: "boolean" },
  "Mark.prototype.SetDash": { params: { dash: "number", "gap?": "number" }, returns: "boolean" },
  "Mark.prototype.SetSize": { params: { pixels: "number" }, returns: "boolean" },
  "Mark.prototype.SetText": { returns: "boolean" },
  "Mark.prototype.SetPoint": { params: { v: "Vector3" }, returns: "boolean" },
  "Mark.prototype.SetOccluded": { params: { on: "boolean" }, returns: "boolean" },
  "Mark.prototype.SetOpacity": { params: { opacity: "number" }, returns: "boolean" },
  "Mark.prototype.SetSoft": { params: { on: "boolean" }, returns: "boolean" },
  "Mark.prototype.SetAdditive": { params: { on: "boolean" }, returns: "boolean" },
  "Mark.prototype.SetVisible": { params: { on: "boolean" }, returns: "boolean" },
  "Mark.prototype.SetEntity": { returns: "boolean" },
  "Mark.prototype.Remove": { returns: "boolean" },
  // Files and pictures: each answers a promise that settles and is never rejected. A dialog follows the visitor's
  // press, and a picture is a thing to save whose contents no script reads.
  "WorldCamera.prototype.Capture": { params: { "options?": "PictureOptions" }, returns: "Promise<Picture | null>" },
  "Picture.constructor": { params: { info: "{ id: string; width: number; height: number; type: string }" } },
  "Picture.prototype.Release": { returns: "boolean" },
  "File.Save": { params: { data: "string | ArrayBuffer | ArrayBufferView | Picture", "type?": "FileType" }, returns: "Promise<boolean>" },
  "File.Open": { params: { "types?": "FileType | FileType[]", "as?": "'text' | 'bytes'" }, returns: "Promise<OpenedFile | null>" },
  "File.GetLimits": { returns: "{ saveBytes: number; openBytes: number; nameLength: number } | null" },
  // Plain data to an html entity's page, which receives it as a message event.
  "BaseEntity.prototype.PostMessage": { params: { data: "unknown" }, returns: "boolean" },
  // A page a script makes, and a page on the visitor's view: a rectangle is left, top, width and height in fractions of it.
  "HTMLEntity.Create": { params: { options: "HtmlPageOptions" }, returns: "BaseEntity | null" },
  "BaseEntity.prototype.SetScreen": { params: { "rect?": "[number, number, number, number] | null" }, returns: "boolean" },
  "BaseEntity.prototype.GetScreen": { returns: "[number, number, number, number] | null" },
  "BaseEntity.prototype.TakeNextPress": { returns: "Promise<{ x: number; y: number } | null>" },
  "BaseEntity.prototype.LeaveNextPress": { returns: "boolean" },
};

/**
 * Globals that are objects of objects: the prelude builds `actions` as its own
 * object and installs it as `world.actions` (`var world = { actions: actions }`).
 * parent → { member: the private object's name }. The private name never
 * appears in the output.
 */
const NESTED = { world: { actions: "actions" } };

/**
 * Members the prelude adds to a nested global after building it, which the
 * extractor does not read: `world.supports` and `world.system` (VEML 4.0 §9).
 */
const OWN = {
  world: [
    "/** Whether this client has a capability (a group of commands, or one it can ask the visitor for) or a profile, by name. */",
    "function supports(name: string): boolean;",
    "/** Four coarse facts about the system the world runs on, read fresh each time; null where the client gives none. */",
    "const system: { readonly presentation: 'flat' | 'headset'; readonly touch: boolean; readonly quality: 'low' | 'medium' | 'high' | 'ultra'; readonly soundReady: boolean } | null;",
  ],
};

/**
 * Types the declarations refer to that no prelude global defines — the plain
 * spec object `SetLightProperties` accepts. Emitted ahead of the classes.
 */
const SUPPORTING = [
  "/** The sky profile's attributes by their script names; what is left out takes the profile's default. */",
  "declare interface SkyOptions {",
  "  zenith?: Color;",
  "  horizon?: Color;",
  "  blend?: number;",
  "  groundEnabled?: boolean;",
  "  groundColor?: Color;",
  "  groundHeight?: number;",
  "  groundFade?: number;",
  "  sunEnabled?: boolean;",
  "  sunDiameter?: number;",
  "  sunColor?: Color;",
  "  /** Degrees above the horizon, -90..90. */",
  "  sunElevation?: number;",
  "  /** Degrees clockwise from -Z seen from above, 0..360. */",
  "  sunAzimuth?: number;",
  "}",
  "/** The environment profile's tuning attributes; strengths are >= 0, glazingF0 is 0..1. */",
  "declare interface EnvironmentMapOptions {",
  "  intensity?: number;",
  "  diffuse?: number;",
  "  specular?: number;",
  "  glazingBoost?: number;",
  "  glazingF0?: number;",
  "  punctualLights?: 'keep' | 'exclude';",
  "}",
  "/** A light spec; a field left out is unchanged. temperature and the spot angles are recorded, not rendered. */",
  "declare interface LightProperties {",
  "  color?: Color;",
  "  intensity?: number;",
  "  range?: number;",
  "  innerSpotAngle?: number;",
  "  outerSpotAngle?: number;",
  "  temperature?: number;",
  "}",
  "/** Where a world's own camera starts: its place, its turn, its vertical field of view in degrees, and its own planes. */",
  "declare interface WorldCameraOptions {",
  "  position?: Vector3;",
  "  rotation?: Quaternion;",
  "  fov?: number;",
  "  near?: number;",
  "  far?: number;",
  "}",
  "/** What every mark may be made with: the entity that carries it (the world's own coordinates without one), whether nearer content hides it, whether it is drawn, and whether its colour is added to what is behind it. */",
  "declare interface MarkOptions {",
  "  entity?: BaseEntity | null;",
  "  occluded?: boolean;",
  "  visible?: boolean;",
  "  opacity?: number;",
  "  additive?: boolean;",
  "  color?: Color;",
  "}",
  "/** A line through its points: width, dash and gap in pixels; a dash of 0 is solid. */",
  "declare interface LineOptions extends MarkOptions {",
  "  points?: Vector3[] | number[];",
  "  closed?: boolean;",
  "  width?: number;",
  "  dash?: number;",
  "  gap?: number;",
  "}",
  "/** A set of points: each one's colour and size in pixels, or the set's; at infinity only directions count; soft fades each point to nothing at its rim; src names a glTF file of points. */",
  "declare interface PointsOptions extends MarkOptions {",
  "  points?: Vector3[] | number[];",
  "  colors?: Color[] | number[];",
  "  sizes?: number[];",
  "  size?: number;",
  "  atInfinity?: boolean;",
  "  soft?: boolean;",
  "  src?: string;",
  "  integrity?: string;",
  "}",
  "/** A label: its text, the point it is pinned to, its height in pixels, and which side of the point it sits on. */",
  "declare interface LabelOptions extends MarkOptions {",
  "  text?: string;",
  "  point?: Vector3;",
  "  size?: number;",
  "  anchor?: 'above' | 'below' | 'left' | 'right' | 'center';",
  "}",
  "/** A grid of points, row by row: three numbers a point in positions, one a point in shade (0 to 1, default 1), and the surface's colour (default white). */",
  "/** A ramp of 2 to 8 colours for a grid's values from low to high, drawn inside a circle about center in the entity's own frame. */",
  "declare interface GridRamp {",
  "  low: number;",
  "  high: number;",
  "  colors: Color[];",
  "  center: Vector3;",
  "  radius: number;",
  "  opacity?: number;",
  "  /** Values outside low to high: the nearer end's colour (the default), or none. */",
  "  outside?: 'clamp' | 'none';",
  "  /** False lays the ramp over the shaded surface as given; true, the default, lets shade multiply it. */",
  "  shaded?: boolean;",
  "  /** The width over which the ramp fades out at the circle's edge; 0, the default, is a hard edge. */",
  "  edge?: number;",
  "}",
  "/** A picture repeated across a grid every tile units of the entity's own x and z, multiplied over it about a middle grey. */",
  "declare interface GridDetail {",
  "  image: string;",
  "  tile: number;",
  "  strength?: number;",
  "  /** Where the entity's origin is on the ground the picture tiles: set it as you move the entity, and the picture stays put. */",
  "  offset?: Vector3;",
  "}",
  "/** A picture multiplied over a grid: one byte a pixel (a grey) or four, row by row, up to 2048 a side. */",
  "declare interface GridShadeMap {",
  "  width: number;",
  "  height: number;",
  "  pixels: Uint8Array;",
  "}",
  "declare interface GridOptions {",
  "  columns: number;",
  "  rows: number;",
  "  positions: Float32Array;",
  "  shade?: Float32Array;",
  "  color?: Color;",
  "}",
  "/** A page a script makes: its address, the rectangle of the view it is drawn in (or its place and size in the world), whether it lets presses through to the world, and the action its messages fire. */",
  "declare interface HtmlPageOptions {",
  "  url: string;",
  "  screen?: [number, number, number, number];",
  "  passThrough?: boolean;",
  "  position?: Vector3;",
  "  rotation?: Quaternion;",
  "  size?: Vector3;",
  "  parent?: BaseEntity;",
  "  tag?: string;",
  "  id?: string;",
  "  onMessage?: string;",
  "}",
  "/** The types a world may save and open: none is run by a system or shown as a page by a browser. */",
  "type FileType = 'text/plain' | 'text/csv' | 'application/json' | 'image/png' | 'image/jpeg' | 'application/octet-stream';",
  "/** The one file the visitor picked: its own name (never a path), its type, its length in bytes, and its contents as text or as bytes. */",
  "declare interface OpenedFile {",
  "  name: string;",
  "  type: FileType;",
  "  size: number;",
  "  text?: string;",
  "  bytes?: ArrayBuffer;",
  "}",
  "/** A captured picture's size in pixels (64 to 2048 a side) and its image type. */",
  "declare interface PictureOptions {",
  "  width?: number;",
  "  height?: number;",
  "  type?: 'image/png' | 'image/jpeg';",
  "}",
  "",
];

/** The override key for a row: `Vector3.GetDistance`, `BaseEntity.prototype.Move`. */
export function key(row) {
  return `${row.owner}.${row.kind === "method" ? "prototype." : ""}${row.member}`;
}

/** The type of one parameter of one member, per member first, then by name; null if neither knows it. */
export function paramType(row, p) {
  const mine = OVERRIDES[key(row)]?.params ?? {};
  if (p in mine) return { type: mine[p], optional: false };
  if (`${p}?` in mine) return { type: mine[`${p}?`], optional: true };
  if (p in TYPES) return { type: TYPES[p], optional: false };
  return null;
}

/**
 * The function body that starts at `from`, for the shape check: the rest of
 * the line when the function closes on its opening line, otherwise everything
 * up to the closing brace at the function's own indent.
 */
function bodyAt(source, from, indent) {
  const eol = source.indexOf("\n", from);
  const line = source.slice(from, eol === -1 ? undefined : eol);
  if (/\};?,?\s*$/.test(line)) return line;
  const close = source.indexOf(`\n${" ".repeat(indent)}}`, from);
  return source.slice(from, close === -1 ? undefined : close);
}

/**
 * The frozen enum objects — `var LightType = Object.freeze({ Directional:
 * 'directional', … })`. Not functions, so the signature extractor never saw
 * them, and the first generated file declared neither LightType nor
 * InteractionState while the prose's own examples used both.
 */
export function enums(source = readFileSync(PRELUDE, "utf8")) {
  return [...source.matchAll(/^ {2}var ([A-Za-z_]\w*) = Object\.freeze\(\{([^}]*)\}\);/gm)].map((m) => ({
    name: m[1],
    members: m[2]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((kv) => kv.split(":").map((s) => s.trim())),
  }));
}

/** child → parent, from `MeshEntity.prototype = Object.create(BaseEntity.prototype)`. */
export function parents(source = readFileSync(PRELUDE, "utf8")) {
  return new Map(
    [...source.matchAll(/^ {2}([A-Za-z_]\w*)\.prototype = Object\.create\(([A-Za-z_]\w*)\.prototype\);/gm)].map(
      (m) => [m[1], m[2]],
    ),
  );
}

/** `Namespace.Member(args)` for every function the prelude installs. */
export function signatures(source = readFileSync(PRELUDE, "utf8")) {
  const rows = [];
  for (const m of source.matchAll(/^ {2}var ([A-Za-z_]\w*) = \{([\s\S]*?)^ {2}\};/gm)) {
    for (const mm of m[2].matchAll(/^ {4}([A-Za-z_]\w*): function \(([^)]*)\)/gm)) {
      rows.push({
        owner: m[1],
        member: mm[1],
        params: split(mm[2]),
        kind: "namespace",
        body: bodyAt(m[2], mm.index + mm[0].length, 4),
      });
    }
  }
  // Members assigned from a FACTORY CALL rather than a function literal — the
  // primitive mesh factories, `MeshEntity.CreateCube = primFactory('cubemesh')`.
  // Twenty-two members live this way, and an extractor that only matched
  // `= function (` missed every one of them while the prose documented them.
  // Their parameters come from the factory's returned function.
  const factories = new Map();
  for (const f of source.matchAll(
    /^ {2}function (\w*[Ff]actory\w*)\([^)]*\) \{\s+return function \(([^)]*)\)/gm,
  )) {
    factories.set(f[1], split(f[2]));
  }
  for (const m of source.matchAll(/^ {2}([A-Za-z_]\w*)\.([A-Za-z_]\w*) = (\w+)\(/gm)) {
    const params = factories.get(m[3]);
    if (params) rows.push({ owner: m[1], member: m[2], params, kind: "static", body: undefined });
  }
  for (const m of source.matchAll(
    /^ {2}([A-Za-z_]\w*)\.(?:(prototype)\.)?([A-Za-z_]\w*) = function \(([^)]*)\)/gm,
  )) {
    rows.push({
      owner: m[1],
      member: m[3],
      params: split(m[4]),
      kind: m[2] ? "method" : "static",
      body: bodyAt(source, m.index + m[0].length, 2),
    });
  }
  // Constructors: the capitalised `function Vector3(x, y, z) {` declarations.
  // Without these the value types a script writes `new Color(…)` for were
  // declared with their methods but no way to make one — and Color and
  // EntityPhysicalProperties, which have no methods, were not declared at all,
  // so the file did not typecheck on its own while every call site named them.
  for (const m of source.matchAll(/^ {2}function ([A-Z]\w*)\(([^)]*)\) \{/gm)) {
    rows.push({ owner: m[1], member: "constructor", params: split(m[2]), kind: "ctor", body: undefined });
  }
  // Static getters: `defGetter(Vector3, 'zero', …)`, `defGetter(Input, 'IsVR', …)`.
  for (const m of source.matchAll(/^ {2}defGetter\(([A-Za-z_]\w*), '([A-Za-z_]\w*)'/gm)) {
    rows.push({ owner: m[1], member: m[2], params: [], kind: "getter", body: undefined });
  }
  return rows.sort((x, y) =>
    `${x.owner}.${x.kind}.${x.member}`.localeCompare(`${y.owner}.${y.kind}.${y.member}`),
  );
}

function split(args) {
  return args
    .split(",")
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
}

/** The declaration text. Throws on a parameter name `TYPES` does not know. */
export function generate(rows = signatures()) {
  const unmapped = [
    ...new Set(
      rows
        .filter((r) => !OVERRIDES[key(r)]?.overloads)
        .flatMap((r) => r.params.filter((p) => !paramType(r, p))),
    ),
  ];
  if (unmapped.length > 0) {
    throw new Error(
      `world-api-dts: no type for parameter name(s): ${unmapped.join(", ")}.\n` +
        `Add them to TYPES in tools/world-api-dts.mjs. This is deliberate: a new ` +
        `prelude function should force a typing decision, not become \`unknown\` quietly.`,
    );
  }

  // `consoleObj` is the prelude's private name for what it installs as
  // `console`. It is left out rather than renamed: the standard library already
  // declares `console`, with the right variadic shape, and a second declaration
  // under that name is a duplicate-identifier error wherever that library is
  // loaded. The built-ins note below says it exists. The NESTED owners are
  // private names too — `actions` is installed as `world.actions` — and are
  // emitted inside their parent instead of at the top level.
  const nestedOwners = new Set(Object.values(NESTED).flatMap((m) => Object.values(m)));
  const owners = [...new Set(rows.map((r) => r.owner))]
    // A nested global's own members are written from OWN, with their real types.
    .filter((o) => o !== "consoleObj" && !nestedOwners.has(o) && !(o in OWN))
    .sort();
  const out = [
    "// Copyright (c) 2019-2026 Five Squared Interactive",
    "// SPDX-License-Identifier: MIT",
    "",
    "/**",
    " * The WebVerse world script API — ambient declarations.",
    " *",
    " * GENERATED from src/sandbox/worldApiPrelude.ts by tools/world-api-dts.mjs.",
    " * Do not edit by hand; a test fails when this file and the prelude disagree.",
    " *",
    " * These globals exist inside a world's <script> sandbox. There is no window,",
    " * no document, no DOM, no fetch and no network. Prose for all of it is in",
    " * docs/WORLD-API.md. This is the surface the client's conformance document",
    " * calls section B, with VEML 4.0's action bus (world.actions.*) as the",
    " * one 4.0 addition: input bindings and on-load fire actions, scripts listen.",
    " *",
    " * Two honest limits. A parameter is declared REQUIRED unless the prelude",
    " * itself defaults it, or it is a trailing argument a Create factory passes",
    " * through to a host that defaults it (rotation, id, tag, onLoaded…) — the",
    " * prelude is untyped JavaScript and declaring an actually-required parameter",
    " * optional would be the harmful direction. And a return type no rule in the",
    " * generator matches is `unknown` rather than guessed.",
    " */",
    "",
    ...SUPPORTING,
  ];

  // The nested globals: `world` carries `actions`, whose members the extractor
  // read from the private `actions` object. Emitted as namespaces within a
  // namespace, so `world.actions.on` resolves in an editor.
  for (const [parent, members] of Object.entries(NESTED)) {
    out.push(`declare namespace ${parent} {`);
    for (const [member, inner] of Object.entries(members)) {
      out.push(`  namespace ${member} {`);
      for (const r of rows.filter((x) => x.owner === inner && x.kind === "namespace")) {
        for (const line of declarations(r, "function ")) out.push(`  ${line}`);
      }
      out.push("  }");
    }
    for (const line of OWN[parent] ?? []) out.push(`  ${line}`);
    out.push("}", "");
  }

  // Enums first: the classes refer to their value types.
  for (const e of enums()) {
    out.push(`declare const ${e.name}: { ${e.members.map(([k, v]) => `readonly ${k}: ${v}`).join("; ")} };`);
    out.push(`type ${e.name}Value = (typeof ${e.name})[keyof typeof ${e.name}];`, "");
  }

  const extendsOf = parents();
  for (const owner of owners) {
    const mine = rows.filter((r) => r.owner === owner);
    const methods = mine.filter((r) => r.kind === "method");
    const statics = mine.filter((r) => r.kind === "static");
    const nsMembers = mine.filter((r) => r.kind === "namespace");
    const ctor = mine.find((r) => r.kind === "ctor");
    const getters = mine.filter((r) => r.kind === "getter");

    if (nsMembers.length > 0) {
      out.push(`declare namespace ${owner} {`);
      for (const r of getters) out.push(`  const ${r.member}: ${returns(owner, r.member, "getter")};`);
      for (const r of nsMembers) out.push(...declarations(r, "function "));
      out.push("}", "");
    }
    if (ctor || methods.length > 0 || statics.length > 0) {
      const parent = extendsOf.get(owner);
      out.push(`declare class ${owner}${parent ? ` extends ${parent}` : ""} {`);
      // A constructor with overloads (Quaternion's components or angle-and-axis) declares each.
      if (ctor) for (const sig of OVERRIDES[key(ctor)]?.overloads ?? [typed(ctor)]) out.push(`  constructor(${sig});`);
      for (const r of getters) out.push(`  static readonly ${r.member}: ${returns(owner, r.member, "getter")};`);
      for (const r of statics) out.push(...declarations(r, "static "));
      for (const r of methods) out.push(...declarations(r, ""));
      out.push("}", "");
    }
  }
  out.push(...nativeTier());
  return out.join("\n");
}

/**
 * Globals that are NOT installed by the prelude because the sandbox provides
 * them itself — QuickJS natives, plus the timers that ride the callback
 * registry. They are callable from a world and so must be declared, or an
 * editor flags `setTimeout` as unknown in code that works.
 *
 * Curated rather than extracted, because there is nothing in the prelude to
 * extract: its header is what documents them, and `worldApiModern.test.ts` is
 * what proves they work. Note the units trap — these take MILLISECONDS where
 * `Time.SetTimeout` takes seconds.
 */
const TIMER_SIGNATURES = {
  setTimeout: "(handler: () => void, ms?: number): number",
  setInterval: "(handler: () => void, ms?: number): number",
  clearTimeout: "(id: number): void",
  clearInterval: "(id: number): void",
};

/**
 * QuickJS's own built-ins. Curated because there is no line of our code that
 * installs them — but not guessed: each is exercised by the sandbox suite, so
 * the claim that a world can call it is tested somewhere.
 *
 * Named, not declared. The standard library an editor already loads declares
 * every one of them, and a second `declare const Date` on top of it is an
 * error ("Cannot redeclare block-scoped variable"), which made the file fail
 * to typecheck on its own. What a world author needs to know is that these
 * exist in the sandbox and that nothing else from a browser does.
 */
const NATIVE_BUILTINS = [
  "// Date, Math, JSON, Promise, and console (log, info, warn, error, debug —",
  "// the client's own, routed to its log) — the standard library's declarations",
  "// apply. Nothing else from a browser exists: no window, document, fetch, or",
  "// DOM.",
];

/** Timers read from the registry that installs them, plus the built-ins. */
export function nativeTier(registrySource = readFileSync(REGISTRY, "utf8")) {
  const installed = [
    ...new Set(
      [...registrySource.matchAll(/globalThis\.([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/g)]
        .map((m) => m[1])
        .filter((n) => !n.startsWith("_")),
    ),
  ].sort();
  const unknown = installed.filter((n) => !(n in TIMER_SIGNATURES));
  if (unknown.length > 0) {
    throw new Error(
      `world-api-dts: the callback registry installs ${unknown.join(", ")}, which has no ` +
        `signature here. A world can call it, so it must be declared.`,
    );
  }
  return [
    "// Installed by src/sandbox/callbackRegistry.ts, before the prelude runs.",
    "// These take MILLISECONDS. Time.SetTimeout takes SECONDS.",
    ...installed.map((n) => `declare function ${n}${TIMER_SIGNATURES[n]};`),
    "",
    "// QuickJS built-ins, available to a world without anything installing them.",
    ...NATIVE_BUILTINS,
    "",
  ];
}

/**
 * Parameters a Create factory passes straight through to the host, which
 * defaults an absent one (`orNullId` turns an undefined id or tag into null;
 * an absent rotation, scale or callback is simply absent in the spec). The
 * trailing run of these on a factory is declared optional, so that
 * `MeshEntity.CreateCubeAsync(null, colour, position)` — the call the prose
 * shows and the tests make — typechecks. Nowhere else is anything optional
 * unless OVERRIDES says so.
 */
const FACTORY_DEFAULTED = new Set(["rotation", "scale", "isSize", "id", "tag", "onLoaded", "a6", "a7", "a8", "a9"]);

function typed(row) {
  const factory = row.kind === "static" && /^Create/.test(row.member);
  // A trailing parameter the body never reads is optional by construction —
  // `SetSize(size, synchronizeChange)` keeps the legacy signature and ignores
  // the second argument, so leaving it out changes nothing.
  const unread = (p) => row.body !== undefined && !new RegExp(`\\b${p}\\b`).test(row.body);
  let optionalFrom = row.params.length;
  while (
    optionalFrom > 0 &&
    ((factory && FACTORY_DEFAULTED.has(row.params[optionalFrom - 1])) || unread(row.params[optionalFrom - 1]))
  ) {
    optionalFrom--;
  }
  return row.params
    .map((p, i) => {
      const t = paramType(row, p);
      return `${p}${t.optional || i >= optionalFrom ? "?" : ""}: ${t.type}`;
    })
    .join(", ");
}

/** One declaration line per signature — several when the member has overloads. */
function declarations(row, prefix) {
  // A body with no `return` returns nothing, whatever a name-based rule says:
  // `WorldStorage.SetItem` starts with Set and returns void.
  const ret =
    row.body !== undefined && !/\breturn\b/.test(row.body)
      ? "void"
      : returns(row.owner, row.member, row.kind);
  const sigs = OVERRIDES[key(row)]?.overloads ?? [typed(row)];
  return sigs.map((s) => `  ${prefix}${row.member}(${s}): ${ret};`);
}

/**
 * Return types, by rule rather than per member.
 *
 * Rules, not a 127-entry table, because a table that size is where a wrong
 * entry hides. Anything no rule matches stays `unknown`, which is weak but
 * never misleading — an author can still write a correct call against it.
 */
export function returns(owner, member, kind) {
  const fixed = OVERRIDES[key({ owner, member, kind })]?.returns;
  if (fixed) return fixed;
  // A static getter on a value type yields that type (`Vector3.zero`); the one
  // on a namespace is a question (`Input.IsVR`).
  if (kind === "getter") return /^Is/.test(member) ? "boolean" : owner;
  if (member === "ToString") return "string";
  if (kind === "static" && /^Create/.test(member)) {
    return /Async$/.test(member) ? `Promise<${owner}>` : owner;
  }
  if (owner === "Entity") {
    return member === "GetAllEntities" ? "BaseEntity[]" : "BaseEntity | null";
  }
  if (owner === "Logging") return "void";
  if (/^(Set|Enable|Disable|Make|Add|Remove|Stop|Exit|Place|Attach)/.test(member)) return "boolean";
  if (member === "Delete" || member === "Compare") return "boolean";
  if (member === "Move" || member === "Jump") return "boolean";
  // `| null` is not decoration. GetPosition reads
  // `return p ? new Vector3(...) : null`, and a declaration that drops the
  // null is the harmful direction: generated code skips the check.
  if (/^Get(Position|Scale|Size|EulerRotation)$/.test(member)) return "Vector3 | null";
  if (/^Get(MoveValue|LookValue)$/.test(member)) return "Vector2";
  if (member === "GetRotation") return "Quaternion | null";
  if (member === "GetChildren") return "BaseEntity[]";
  if (member === "GetParent") return "BaseEntity | null";
  if (/^Get(Visibility|Highlight)$/.test(member)) return "boolean";
  // An entity that is gone answers null, which a world must check.
  if (member === "GetSolid") return "boolean | null";
  if (/^(GetText|GetUserTag|GetWorldLoadState|GetQueryParam|GetItem|GetKeyValue)$/.test(member)) {
    return "string | null";
  }
  if (member === "GetPhysicalProperties") return "EntityPhysicalProperties | null";
  if (member === "IsScreenCanvas") return "boolean";
  return "unknown";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = generate();
  if (process.argv.includes("--write")) {
    writeFileSync(OUTPUT, text + "\n");
    console.log(`world-api-dts: wrote ${OUTPUT}`);
  } else if (process.argv.includes("--check")) {
    const onDisk = readFileSync(OUTPUT, "utf8");
    if (onDisk !== text + "\n") {
      console.error("world-api-dts: docs/world-api.d.ts is stale. Run with --write.");
      process.exit(1);
    }
    console.log("world-api-dts: up to date");
  } else {
    console.log(text);
  }
}
