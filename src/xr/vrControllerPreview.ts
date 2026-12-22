// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The controllers a headset shows, in the world on a flat page, to be
 * looked at without a headset.
 *
 * Each model there is, left and right, is read by the headset's own loader
 * and held in front of the visitor where they stand when the world has
 * loaded: level, pointing away from them, a left hand's on the left. What
 * is right is plain to see: each controller's handle comes toward the
 * viewer, its buttons are on top, and a left is a left. `&turn=90` turns
 * them a quarter turn to be seen from the side; `&tilt=1` tips them forward
 * and rolls them a little, as a hand holds them; `&only=<profile>` holds one
 * pair alone, close, to be seen large. `&press=trigger,x`, `&trigger=0.5`,
 * `&squeeze=0.5`, `&stick=0.8,-1` and `&touch=y,thumbrest` press, tilt and
 * touch, as a hand would.
 *
 * It draws in the world's own scene, so it needs nothing of the engine that
 * the page has not already loaded. Opened with
 * `?vr-panel=preview&controllers=1`, and loaded only then. In WebGL2
 * (`&engine=webgl2`) the page can be captured as a picture.
 */
import { EngineStore } from '@babylonjs/core/Engines/engineStore';
import type { Scene } from '@babylonjs/core/scene';
import { loadControllerModel } from './vrControllerLoader';
import { CONTROLLER_PROFILES, controllerModelUrl } from './vrControllerModels';
import { inputFromAddress, partStates } from './vrControllerParts';
import type { PoseQuat } from './xrPose';

/** How far apart the two hands are held, how far each pair stands from the next, and how far off and how low. */
const HANDS_APART_M = 0.16;
const PAIRS_APART_M = 0.34;
const AHEAD_M = 0.75;
const BELOW_EYES_M = 0.16;
/** One pair alone (`&only=<profile>`) is held this close, to be seen large. */
const ALONE_AHEAD_M = 0.34;
const ALONE_BELOW_EYES_M = 0.06;

const times = (a: PoseQuat, b: PoseQuat): PoseQuat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
const about = (x: number, y: number, z: number, angle: number): PoseQuat => ({ x: x * Math.sin(angle / 2), y: y * Math.sin(angle / 2), z: z * Math.sin(angle / 2), w: Math.cos(angle / 2) });

/**
 * The world's scene: of every scene on the page, the one with a camera and the most in it. The page can hold
 * others (one made after the world's, with nothing to look at in it), so the last one made is not asked for.
 */
export function pickWorldScene(engines: ReadonlyArray<{ scenes?: readonly Scene[] }>): Scene | null {
  let best: Scene | null = null;
  for (const engine of engines) {
    for (const scene of engine.scenes ?? []) {
      if (!(scene.activeCamera ?? scene.cameras?.[0]) || scene.meshes.length === 0) continue;
      if (best === null || scene.meshes.length > best.meshes.length) best = scene;
    }
  }
  return best;
}

/** What is on the page, in a few words, for the note while it waits. */
function seen(): string {
  const engines = EngineStore.Instances as ReadonlyArray<{ scenes?: readonly Scene[] }>;
  const scenes = engines.flatMap((e) => [...(e.scenes ?? [])]);
  return `${engines.length} engine(s), ${scenes.length} scene(s): ${scenes.map((s) => `${s.meshes.length} meshes, ${s.cameras?.length ?? 0} camera(s)`).join('; ') || 'none'}`;
}

/** The world's scene once there is one, or null after a minute without. Says what it sees while it waits. */
async function worldScene(say: (words: string) => void): Promise<Scene | null> {
  for (let i = 0; i < 240; i++) {
    const scene = pickWorldScene(EngineStore.Instances as ReadonlyArray<{ scenes?: readonly Scene[] }>);
    if (scene) return scene;
    say(`Controllers: waiting for the world (${seen()}).`);
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

export async function showVrControllerPreview(doc: Document, search: string): Promise<void> {
  const note = doc.createElement('p');
  note.id = 'webverse-vr-controller-preview';
  note.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483001;margin:0;padding:8px 12px;border-radius:8px;background:rgba(14,16,22,0.82);color:#dfe3ea;font:13px/1.4 system-ui,sans-serif';
  doc.body.appendChild(note);
  // Where it has got to, on the page and for whoever reads `window.__webverseVrControllers`: a preview that
  // stops without a word is no use to the person it is for.
  const status: { state: string; shown: number; problems: string[] } = { state: 'starting', shown: 0, problems: [] };
  (doc.defaultView as (Window & { __webverseVrControllers?: unknown }) | null)!.__webverseVrControllers = status;
  const at = (state: string, words: string = state): void => {
    status.state = state;
    note.textContent = `Controllers: ${words}`;
  };
  try {
    at('waiting for the world', `waiting for the world (${seen()}).`);
    await run(doc, search, note, status, at);
  } catch (err) {
    at(`stopped while ${status.state}`, `stopped while ${status.state}: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
  }
}

type Status = { state: string; shown: number; problems: string[] };

/** One model may take this long to be fetched and read before the preview says so and moves on. */
const MODEL_WAIT_MS = 15000;

async function run(doc: Document, search: string, note: HTMLElement, status: Status, at: (state: string, words?: string) => void): Promise<void> {
  const params = new URLSearchParams(search);
  const turn = (Number(params.get('turn') ?? 0) * Math.PI) / 180 || 0;
  const tilted = params.get('tilt') === '1';
  const scene = await worldScene((words) => void (note.textContent = words));
  at('world found', `world found (${seen()}).`);
  const camera = scene ? (scene.activeCamera ?? scene.cameras[0]) : undefined;
  if (!scene || !camera) {
    note.textContent = `Controllers: no world loaded to show them in (${seen()}).`;
    return;
  }
  // Where the visitor stands and the way they face, level.
  const eye = camera.globalPosition;
  // The camera's own forward, read from its matrix: asking it for a ray needs a part of the engine a flat page
  // has not loaded.
  // A flat page's camera draws nothing nearer than a metre; a hand is nearer than that, as it is in a headset.
  camera.minZ = Math.min(camera.minZ, 0.05);
  const m = camera.getWorldMatrix().m;
  const yaw = Math.atan2(m[8] ?? 0, m[10] ?? 1);
  const ahead = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  // The grip, in the scene: facing the way the visitor faces, then turned and tipped as asked.
  let rotation = times(about(0, 1, 0, yaw), about(0, 1, 0, turn));
  if (tilted) rotation = times(rotation, times(about(1, 0, 0, 0.7), about(0, 0, 1, 0.35)));

  const said = status.problems;
  const only = params.get('only');
  const profiles = CONTROLLER_PROFILES.filter((p) => only === null || p === only);
  const aheadM = profiles.length === 1 ? ALONE_AHEAD_M : AHEAD_M;
  const belowM = profiles.length === 1 ? ALONE_BELOW_EYES_M : BELOW_EYES_M;
  const across = (profiles.length - 1) * PAIRS_APART_M;
  let i = 0;
  for (const profile of profiles) {
    const middle = i++ * PAIRS_APART_M - across / 2;
    for (const hand of ['left', 'right'] as const) {
      const side = middle + (hand === 'left' ? -HANDS_APART_M / 2 : HANDS_APART_M / 2);
      const origin = { x: eye.x + ahead.x * aheadM + right.x * side, y: eye.y - belowM, z: eye.z + ahead.z * aheadM + right.z * side };
      try {
        const url = controllerModelUrl(profile, hand);
        at(`fetching ${profile} ${hand}`, `fetching ${profile} ${hand} (${status.shown} of ${profiles.length * 2} shown so far).`);
        // Each step is named as it is reached, so a model that never arrives says where it stopped.
        const stepped = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const res = await fetch(input, init);
          at(`reading ${profile} ${hand}`, `reading ${profile} ${hand} (HTTP ${res.status}).`);
          return res;
        }) as typeof fetch;
        const node = await Promise.race([
          loadControllerModel(url, hand, scene, stepped),
          new Promise<never>((_, no) => setTimeout(() => no(new Error(`no answer in ${MODEL_WAIT_MS / 1000} s, while ${status.state}`)), MODEL_WAIT_MS)),
        ]);
        node.place(origin, rotation);
        // Pressed, tilted and touched as the address asks, to see the parts move without a headset.
        const input = inputFromAddress(search, hand);
        if (input) node.setInput?.(partStates(hand, input));
        node.setEnabled(true);
        status.shown++;
      } catch (err) {
        said.push(`${profile} ${hand}: not shown (${err instanceof Error ? err.message : String(err)})`);
      }
    }
  }
  status.state = 'shown';
  note.textContent =
    `Controllers shown: ${status.shown} of ${profiles.length * 2}. Left to right: ${profiles.join(', ')}; each a left and a right, ahead of where you stood when they loaded. ` +
    `Held ${tilted ? 'tipped forward and rolled' : 'level'}${turn ? `, turned ${params.get('turn')} degrees` : ', pointing away from you'}.` +
    (said.length > 0 ? ` ${said.join('; ')}.` : '');
}
