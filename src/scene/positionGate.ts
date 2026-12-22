// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Where the visitor stands is theirs to give (VEML 4.0 §9 `position-reporting`).
 *
 * The script host is wrapped so that, until the visitor allows it, no call
 * hands a world the visitor's position by any route. Gating one call is not
 * enough: a ray cast from the eye, or an entity made to ride the camera, says
 * the same thing. So every method of the host is classified here, and a test
 * holds the classification to the host's real methods: a new method fails
 * that test until someone decides which it is.
 *
 * Refused, a call answers as a host with nothing to give would (null or
 * false) and says so once in the console.
 */
import type { EntityApiHost, PointerRaycastHit } from '../sandbox/sandboxTypes';

/** What a world may do right now (§9): read live, so a grant takes effect on the next call. */
export interface ConsentGate {
  granted(capability: string): boolean;
}

/**
 * Whether a host method can hand a script the visitor's position.
 * - `gated`: it can; the gate replaces it.
 * - `pose-free`: it cannot. Notes on the near cases:
 *   - `cameraGetRotation` is where the visitor looks, not where they stand;
 *     it locates them only with something the look meets, which is why the
 *     pointer raycast is gated whole: what lies under the crosshair, asked
 *     for every frame, traces the line of sight against the world's own
 *     geometry, and the eye sits on it.
 *   - `cameraAttachToEntity`, `entityPlaceCameraOn`: the visitor is moved
 *     to an entity the world chose, so the world learns nothing it did not
 *     already know.
 *   - `inputGetMoveValue`, `inputGetLookValue`: the visitor's input, not a
 *     place. Summed from the spawn point they estimate a path, as distance-driven
 *     level activation does; a shell MAY blunt that (§ levels), and this one
 *     does not yet.
 *   - A press (an `input-binding` action, an on-click) names the entity it
 *     landed on whatever the gate says; it reaches the world by the action,
 *     not through this host. So a world still learns what the visitor
 *     pressed, and from that roughly where they were, press by press. That is
 *     what a click on a web page tells its site; highlighting what the
 *     crosshair is over is the shell's, and a world that wants its own asks
 *     for position-reporting.
 *   - `getPosition` and the other entity calls: an entity is where the world
 *     put it, unless it follows the camera or the feet, which is gated.
 *   - `worldCameraCall`: a world's own camera is where the world put it, and
 *     what it sees reaches the visitor's eyes only, never the script.
 *   - `markCreate`, `markCall`: a mark is where the world put it, and its
 *     calls answer only whether they were taken, never whether it is seen.
 *   - `worldCameraCapture`: the same camera's still picture, which stays on
 *     the shell's side for the visitor to save; the script holds an id.
 * - `host-only`: called by the client each frame, never reachable from a script.
 */
export type PoseExposure = 'gated' | 'pose-free' | 'host-only';

export const POSE_EXPOSURE: Readonly<Record<keyof EntityApiHost, PoseExposure>> = {
  createEntity: 'pose-free',
  createMirror: 'pose-free',
  moveMirror: 'pose-free',
  rotateMirror: 'pose-free',
  deleteMirror: 'pose-free',
  animateMirror: 'pose-free',
  isMirror: 'pose-free',
  get: 'pose-free',
  getByTag: 'pose-free',
  getAll: 'pose-free',
  getTag: 'pose-free',
  getType: 'pose-free',
  getPosition: 'pose-free',
  setPosition: 'pose-free',
  getRotation: 'pose-free',
  setRotation: 'pose-free',
  getScale: 'pose-free',
  setScale: 'pose-free',
  getTransform: 'pose-free',
  getSize: 'pose-free',
  setSize: 'pose-free',
  getEulerRotation: 'pose-free',
  setEulerRotation: 'pose-free',
  getParent: 'pose-free',
  setParent: 'pose-free',
  getChildren: 'pose-free',
  getVisibility: 'pose-free',
  setVisibility: 'pose-free',
  getHighlight: 'pose-free',
  setHighlight: 'pose-free',
  delete: 'pose-free',
  compare: 'pose-free',
  worldGetQueryParam: 'pose-free',
  worldLoadWorld: 'pose-free',
  worldLoadWebPage: 'pose-free',
  worldGetLoadState: 'pose-free',
  cameraGetPosition: 'gated',
  cameraSetPosition: 'pose-free',
  cameraGetRotation: 'pose-free',
  cameraSetRotation: 'pose-free',
  cameraGetFieldOfView: 'pose-free',
  worldCameraCreate: 'pose-free',
  worldCameraAll: 'pose-free',
  worldCameraCall: 'pose-free',
  markCreate: 'pose-free',
  markCall: 'pose-free',
  worldCameraCapture: 'pose-free',
  htmlPostMessage: 'pose-free',
  htmlCreate: 'pose-free',
  htmlSetScreen: 'pose-free',
  htmlGetScreen: 'pose-free',
  // Where on a page the visitor pressed, as a share of that page: nothing of where they stand or look.
  htmlTakeNextPress: 'pose-free',
  htmlLeaveNextPress: 'pose-free',
  environmentSetSkyTexture: 'pose-free',
  environmentSetSolidColorSky: 'pose-free',
  environmentSetSky: 'pose-free',
  environmentSetEnvironmentMap: 'pose-free',
  lightSetType: 'pose-free',
  lightSetProperties: 'pose-free',
  entitySetInteractionState: 'pose-free',
  entityGetInteractionState: 'pose-free',
  entityGetSolid: 'pose-free',
  entitySetSolid: 'pose-free',
  // An entity's share of sunlight answers only what the world's own script set.
  entitySetSunlight: 'pose-free',
  entityGetSunlight: 'pose-free',
  // The parts of a model are where the world's own script and file put them.
  entityModel: 'pose-free',
  // A picture is the world's own file, the same wherever anyone stands.
  imageTexture: 'pose-free',
  entityGetSoundNames: 'pose-free',
  entityPlaySound: 'pose-free',
  entityStopSound: 'pose-free',
  entitySetSoundVolume: 'pose-free',
  soundPlayFile: 'pose-free',
  soundStop: 'pose-free',
  soundSetVolume: 'pose-free',
  entitySetText: 'pose-free',
  entityGetText: 'pose-free',
  canvasMakeScreenCanvas: 'pose-free',
  canvasMakeWorldCanvas: 'pose-free',
  canvasIsScreenCanvas: 'pose-free',
  inputGetMoveValue: 'pose-free',
  inputGetLookValue: 'pose-free',
  inputGetKeyValue: 'pose-free',
  inputGetPointerRaycast: 'gated',
  inputIsVR: 'pose-free',
  inputGetGamepad: 'pose-free',
  cameraAttachToEntity: 'pose-free',
  cameraAddFollower: 'gated',
  cameraRemoveFollower: 'pose-free',
  entityPlaceCameraOn: 'pose-free',
  inputAddRigFollower: 'gated',
  inputRemoveRigFollower: 'pose-free',
  updateFollowers: 'host-only',
  characterMove: 'pose-free',
  characterJump: 'pose-free',
  characterSetPhysicalProperties: 'pose-free',
  characterGetPhysicalProperties: 'pose-free',
  updateCharacters: 'host-only',
};

/** The script host behind the `position-reporting` gate. */
export function gatedPosition(host: EntityApiHost | undefined, gate: ConsentGate, warn: (message: string) => void): EntityApiHost | undefined {
  if (!host) return host;
  const warned = new Set<string>();
  /** Whether the visitor allows it; refused, says so once for `call`. */
  const allowed = (call: string, refusal: string): boolean => {
    if (gate.granted('position-reporting')) return true;
    if (!warned.has(call)) {
      warned.add(call);
      warn(`[webverse] script: ${call} ${refusal} until the visitor allows position-reporting (§9)`);
    }
    return false;
  };
  return {
    ...host,
    cameraGetPosition: (local) => (allowed('Camera.GetPosition', 'is null') ? host.cameraGetPosition(local) : null),
    inputGetPointerRaycast: (): PointerRaycastHit | null =>
      allowed('Input.GetPointerRaycast', 'is null') ? host.inputGetPointerRaycast() : null,
    cameraAddFollower: (id) => (allowed('Camera.AddCameraFollower', 'is refused') ? host.cameraAddFollower(id) : false),
    inputAddRigFollower: (id) => (allowed('Input.AddRigFollower', 'is refused') ? host.inputAddRigFollower(id) : false),
  };
}
