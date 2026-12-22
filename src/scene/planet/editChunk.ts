// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Digging and placing blocks on a planet — CODE-SPLIT.
 *
 * A REGISTERED CHUNK MANIFEST MODULE (MANIFEST_MODULES and ALLOWLIST in
 * tooling/check-shader-imports.mjs): the import site of `MaterialPluginBase`
 * for the cut a predicted dig makes, loaded only by dynamic `import()` from
 * the planet view, for a planet whose description offers editing. A planet
 * that does not never fetches it.
 *
 * What it does, about the visitor, every frame:
 * - fetches the nodes of the chunks within reach (planetEdit.ts) and
 *   points at the block under the crosshair (editPick.ts), outlined;
 * - digs and places on the world's keys (`planet.edit-keys`, by default the
 *   primary and secondary buttons), while the view holds the pointer;
 * - shows each change at once: a placed block is drawn as its own box in its
 *   icon, and a dug block is cut out of the blocks drawn, by a material
 *   plugin that discards what lies inside it (up to four at once, by world
 *   position, adding no varying);
 * - sends the edit, a session write, and undoes the guess with the reason if
 *   the planet refuses it;
 * - hears the planet's changes in its WorldSync room, its own and others',
 *   and draws each changed chunk, and the far tiles over it, again. Where
 *   it hears nothing it draws the edited chunk again a little later, and
 *   again until the planet shows the change.
 * - edits at one block go one after another, each sent expecting what the
 *   one before left there; only the newest guess at a block shows.
 * - a bar of nine blocks (number keys and the wheel choose one) and a menu
 *   of every block offered (`e`), each the world's to hide.
 * Every outcome is told to the world's scripts as the action `planet.edit`.
 *
 * A visitor not signed in, on a planet that names its client at its issuer,
 * finds the bar covered by a notice; it opens the issuer's sign-in in a
 * popup (signIn.ts), whose return page on the planet's own origin hands the
 * code back to this tab, so the visitor stays in the world, where they
 * stood, and edits once it is done.
 *
 * A change the room tells is drawn once per version: a chunk told of many
 * times while it is being drawn is drawn once more after, not once each.
 *
 * The shaders are written in WGSL for WebGPU and GLSL for WebGL2, chosen by
 * the material's shader language, kept in step.
 */
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { Material } from '@babylonjs/core/Materials/material';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Ray } from '@babylonjs/core/Culling/ray.core';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { createClient } from '@fivesqd/worldsync/client';
import { GetClass } from '@babylonjs/core/Misc/typeStore';
import type { StandardMaterial, Texture } from '../../engine/shaderImports';
import { pickBlock, type Picked, type Vec3 } from './editPick';
import { discoverIssuer, exchangeForPass, finishSignIn, loadShellSignIn, passIssuerFor, passIssuerUsed, shellBaseFrom, startSignIn, upstreamToken, usePassIssuer, type IssuerEndpoints, type KeyStore, type ShellSignIn, type SignInReturn, type TrustedPassIssuer } from './signIn';
import { changeOf, decodeNodes, editAskOf, sendEdit, writesVouchedAs, type EditAsk, type MapblockNodes, type PlanetEditInfo } from './planetEdit';
import { materialArrivals } from './materialArrivals';
import { worldAccessOf } from '../../net/worldRequests';
import { createMovingThings, type ThingsLook } from './movingThings';
import { hostSession, hostStore } from '../../host/straightFourHost';
import { drawOrigin, fromDrawnToRef } from '../drawOrigin';

/** The smallest socket: a browser's WebSocket, or a test's. */
export interface EditSocket {
  send(text: string): void;
  close(): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: { data?: unknown }) => void): void;
}

export interface PlanetEditorOptions {
  scene: Scene;
  camera: { globalPosition: Vector3; getDirection(axis: Vector3): Vector3 };
  /** Where the visitor clicks; edits are taken only while it holds the pointer. */
  canvas: HTMLElement | null;
  edit: PlanetEditInfo;
  /** The world document the visitor opened: the planet's write origin must list it for the planet's description. */
  documentUrl: string;
  hint: (name: string) => string | null;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  /** The visitor's token for this planet (planetEdit.ts, `planetTokenFor`), or null when they are not signed in to it. */
  token: () => string | null;
  /** The slot drawn about the visitor, and the node its chunks hang under. */
  area: () => { slot: string; node: TransformNode } | undefined;
  /** Draw a chunk again, by slot and lowest corner. */
  /** Draws a chunk again; false where it was not (no answer, or a newer drawing was asked meanwhile). */
  reload: (slot: string, corner: [number, number, number]) => Promise<boolean | void>;
  /** Draw again the far tiles over a point in the scene. */
  refreshTiles?: (at: Vector3) => void;
  /** Tell the world's scripts (the action bus). */
  act?: (name: string, data: unknown) => void;
  /** Tell the visitor, briefly. Default: a line on the page. */
  say?: (text: string) => void;
  openSocket?: (url: string) => EditSocket;
  /** Where a sign-in keeps the token (by default the browser's local storage, where `token` reads it). */
  keep?: KeyStore;
  /** Where a sign-in in progress is kept (by default this tab's session storage). */
  pending?: KeyStore;
  /** The shell's return page for a sign-in (by default signin-done.html beside the page). */
  redirectUri?: string;
  /** The shell's own sign-in (by default its deployment's webverse.config.json beside the shell's files); never a world's. */
  shellSignIn?: () => Promise<ShellSignIn | null>;
  /** Where the shell's own files are (by default from this code's own address, `shellBaseFrom`); never the page's base. */
  shellBase?: string;
  /** Opens the issuer's sign-in (by default in a popup); null when the browser refused. */
  openWindow?: (url: string) => Window | null;
  /** While the part of the planet an edit is in starts: how often it is asked again, and when it is given up on. */
  wake?: { retryMs: number; giveUpMs: number };
  /** With a pass, the area the visitor is in is woken: again this often while they stay, and never more often than this for one area. */
  arrive?: { everyMs: number; atMostEveryMs: number };
  /** After an applied edit: when its chunk is first drawn again, how often after that until the planet shows it, and when its guess is given up on. */
  confirm?: { firstMs: number; everyMs: number; forgetMs: number };
  /**
   * What the blocks are drawn with, so a pointer meets a part-block where its drawn surface is, not its whole block:
   * the meshes within `radius` of a point in the area, water left out, and the shell's own ray class (this chunk
   * carries no copy of it).
   */
  drawn?: { meshes(at: Vec3, radius: number): readonly AbstractMesh[]; Ray: typeof Ray };
  /** How the things that move are drawn (thingsLook.ts), read each frame; the shell's own where absent. */
  things?: () => ThingsLook;
  /** Builds a look's shader for a mesh ahead of its first drawing. Default: the material's own `forceCompilationAsync`. */
  compile?: (mat: Material, mesh: Mesh) => Promise<void> | void;
}

export interface EditorState {
  pointed: (Picked & { name: string }) | null;
  selected: string | null;
  /** Edits sent and not yet shown by the planet's own blocks. */
  pending: number;
}

export interface PlanetEditor {
  tick(): void;
  /** The planet's room told of a change (`op/apply`'s path and intent). */
  changed(path: string, intent: unknown): void;
  idle(): Promise<void>;
  state(): EditorState;
  dispose(): void;
}

/**
 * Dug blocks cut out at once, at most: enough for the digs that gather while a region wakes. Each costs every
 * fragment of the ground a box test.
 */
const CUTS = 8;
/** How long a guess waits for the planet's own change before the chunk is drawn again anyway, then how often it is
 * drawn again until the planet shows it, in milliseconds. */
const CONFIRM_FIRST_MS = 400;
const CONFIRM_EVERY_MS = 600;
/** A guess the planet never shows is dropped after this long. */
const FORGET_MS = 30_000;
/** A hole's wall where its block's picture does not come: a plain earth colour. */
const WALL_PLAIN = new Color3(0.36, 0.3, 0.24);
/** How much of its own picture a guess shows where the sun does not reach it, as the sky lights the planet's blocks. */
const GUESS_AMBIENT = 0.45;
/** The depth test that always passes (the engine's ALWAYS), and the outline's place last among the see-through. */
const ALWAYS = 519;
const OUTLINE_LAST = 1_000_000;
/** A part of the planet asleep starts when edited: the edit is asked again this often, for this long, in milliseconds. */
const WAKE_RETRY_MS = 1000;
const WAKE_GIVE_UP_MS = 120_000;
/** With a pass, the area the visitor is in is woken on arrival and again this often while they stay; never more often than this for one area. */
const ARRIVE_EVERY_MS = 5 * 60_000;
const ARRIVE_AT_MOST_EVERY_MS = 60_000;
const BAR = 9;
/** How long after a chunk's nodes could not be had they are asked for again, in milliseconds. */
const RETRY_NODES_MS = 2000;
/** A block's icon that failed is asked for again after this, doubling each time, this many times: 1 s to 32 s. */
const ICON_RETRY_MS = 1000;
const ICON_RETRIES = 6;
/** How long after the pass issuer refused a pass it is asked again, in milliseconds. */
const RETRY_EXCHANGE_MS = 30_000;
const MB = 16;
/** How far a region's map reaches from its origin on every axis, in blocks: there is nothing to ask for beyond it. */
const MAP_EDGE = 31007;
/** The visitor's body about the eye, in blocks: half its width, and how far it reaches below and above the eye. */
const BODY_HALF = 0.3;
const BODY_BELOW = 1.7;
const BODY_ABOVE = 0.2;

const REASONS: Record<string, string> = {
  protected: 'That spot is protected.',
  'out-of-reach': 'That block is out of reach.',
  'not-allowed': 'You may not edit this planet.',
  'not-offered': 'That block is not offered here.',
  changed: 'That block had already changed.',
  rate: 'Too many edits at once: slow down.',
  'sign-in': 'Sign in to edit this planet.',
  unavailable: 'The planet did not answer; try again.',
  'region-not-running': 'This part of the planet did not start; try again later.',
};
const WAKING = 'Waking this part of the planet…';

// ---- the cut a predicted dig makes ----

// A fragment within a dug block is cut; one on its boundary only where it faces out of the block (the block's own
// faces), not into it (the faces about its hole, which the chunk drawn again after the dig has on the same planes).
// Without a normal, the whole boundary is cut. A box whose w is 2 is a part-block's: cut up to 1.25 over its middle,
// where a rising ramp's slope may stand. Each box's offset from the fragment (digR) and half size (digH) first.
const BOXES = Array.from({ length: CUTS }, (_, i) => i);
const boxGlsl = (i: number) =>
  `  vec3 digR${i} = digA - digBox${i}.xyz - vec3(0.0, digBox${i}.w > 1.5 ? 0.375 : 0.0, 0.0);\n  vec3 digH${i} = vec3(0.502, digBox${i}.w > 1.5 ? 0.877 : 0.502, 0.502);`;
const cutGlsl = (i: number) =>
  `(digBox${i}.w > 0.5 && all(lessThan(abs(digR${i}), digH${i})) && (all(lessThan(abs(digR${i}), digH${i} - vec3(0.012))) || dot(digN, digR${i}) > 0.0))`;
const boxWgsl = (i: number) =>
  `  let digR${i} = digA - uniforms.digBox${i}.xyz - vec3f(0.0, select(0.0, 0.375, uniforms.digBox${i}.w > 1.5), 0.0);\n  let digH${i} = vec3f(0.502, select(0.502, 0.877, uniforms.digBox${i}.w > 1.5), 0.502);`;
const cutWgsl = (i: number) =>
  `(uniforms.digBox${i}.w > 0.5 && all(abs(digR${i}) < digH${i}) && (all(abs(digR${i}) < digH${i} - vec3f(0.012)) || dot(digN, digR${i}) > 0.0))`;
const CUT_GLSL = `#ifdef DIGCUT
{
  vec3 digA = (digToArea * vec4(vPositionW, 1.0)).xyz;
#ifdef NORMAL
  vec3 digN = (digToArea * vec4(vNormalW, 0.0)).xyz;
#else
  vec3 digN = vec3(0.0);
#endif
${BOXES.map(boxGlsl).join('\n')}
  if (${BOXES.map(cutGlsl).join(' ||\n      ')}) discard;
#ifndef NORMAL
  if (${BOXES.map((i) => `(digBox${i}.w > 0.5 && all(lessThan(abs(digR${i}), digH${i})))`).join(' ||\n      ')}) discard;
#endif
}
#endif
`;
const CUT_WGSL = `#ifdef DIGCUT
{
  let digA = (uniforms.digToArea * vec4f(fragmentInputs.vPositionW, 1.0)).xyz;
#ifdef NORMAL
  let digN = (uniforms.digToArea * vec4f(fragmentInputs.vNormalW, 0.0)).xyz;
#else
  let digN = vec3f(0.0);
#endif
${BOXES.map(boxWgsl).join('\n')}
  if (${BOXES.map(cutWgsl).join(' ||\n      ')}) { discard; }
#ifndef NORMAL
  if (${BOXES.map((i) => `(uniforms.digBox${i}.w > 0.5 && all(abs(digR${i}) < digH${i}))`).join(' ||\n      ')}) { discard; }
#endif
}
#endif
`;

/** The cuts' code for a language, as the plugin injects it; exported for its tests. */
export function selectDigCutCode(engineKind?: string): { fragment: string; uniforms: string } {
  return engineKind === 'webgpu'
    ? { fragment: CUT_WGSL, uniforms: `#ifdef DIGCUT\nuniform digToArea: mat4x4f;\n${BOXES.map((i) => `uniform digBox${i}: vec4f;\n`).join('')}#endif\n` }
    : { fragment: CUT_GLSL, uniforms: `#ifdef DIGCUT\nuniform mat4 digToArea;\n${BOXES.map((i) => `uniform vec4 digBox${i};\n`).join('')}#endif\n` };
}

interface CutState {
  boxes: Vec3[];
  /** Per box: a part-block's, cut up to where a ramp may rise over its block (a block and a quarter over its middle). */
  tall: boolean[];
  toArea: Matrix;
}

class DigCutPlugin extends MaterialPluginBase {
  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private readonly cuts: CutState,
  ) {
    super(material, 'DigCut', 330, { DIGCUT: false }, true, true);
  }

  private _isEnabled = true;

  /** The blocks cut now: for tests. */
  boxes(): number[][] {
    return this._isEnabled ? this.cuts.boxes.map((b) => [...b]) : [];
  }

  /** Which of them are cut tall: for tests. */
  tall(): boolean[] {
    return this._isEnabled ? [...this.cuts.tall] : [];
  }

  get isEnabled(): boolean {
    return this._isEnabled;
  }

  set isEnabled(value: boolean) {
    if (this._isEnabled === value) return;
    this._isEnabled = value;
    this.markAllDefinesAsDirty();
    this._enable(value);
  }

  override getClassName(): string {
    return 'DigCutPlugin';
  }

  override isCompatible(language: ShaderLanguage): boolean {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }

  /** The way into the area's axes from where the scene is drawn about, worked out again each time it is handed over. */
  private readonly about = new Matrix();

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0]): void {
    (defines as unknown as Record<string, boolean>)['DIGCUT'] = this._isEnabled;
  }

  override getUniforms(language: ShaderLanguage = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: 'digToArea', size: 16, type: 'mat4' },
        ...BOXES.map((i) => ({ name: `digBox${i}`, size: 4, type: 'vec4' })),
      ],
      fragment: selectDigCutCode(language === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2').uniforms,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer, scene: Scene): void {
    if (!this._isEnabled) return;
    // The point drawn reaches the shader counted from where the scene is drawn about: the way into the area's own
    // axes starts from there too.
    ubo.updateMatrix('digToArea', fromDrawnToRef(this.cuts.toArea, drawOrigin(scene), this.about));
    for (let i = 0; i < CUTS; i++) {
      const b = this.cuts.boxes[i];
      ubo.updateFloat4(`digBox${i}`, b?.[0] ?? 0, b?.[1] ?? 0, b?.[2] ?? 0, b ? (this.cuts.tall[i] ? 2 : 1) : 0);
    }
  }

  override getCustomCode(shaderType: string, language: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    return { CUSTOM_FRAGMENT_MAIN_BEGIN: selectDigCutCode(language === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2').fragment };
  }
}

/** The materials a dig is cut out of: the blocks' and the terrain's lit ones, glass among them. */
export const CUT_NAMES: ReadonlySet<string> = new Set(['ground', 'leaves', 'plants', 'glass']);
const cuttable = (m: Material) => CUT_NAMES.has(m.name) && (m.getClassName() === 'StandardMaterial' || m.getClassName() === 'PBRMaterial');

// ---- the editor ----

interface Guess {
  op: 'dig' | 'place';
  slot: string;
  pos: Vec3;
  corner: Vec3;
  at: number;
  mesh?: Mesh;
  /** Still waiting for the planet's answer. */
  sent: boolean;
  /** The node it leaves there: air for a dig. */
  node: string;
  /** A part-block shown whole: the planet's own blocks show it once this, the part-block, is gone from there. */
  gone?: string;
  /** A part-block the planet said it made whole (`filled`): the editor takes `node` as there until its blocks show it. */
  whole?: boolean;
  /** A dig's: the node dug. The planet's blocks show the dig once it is gone, whatever came in (air, or water). */
  dug?: string;
  /** When the editor stops waiting for the planet's blocks to show it. */
  forgetAt?: number;
  /** A dig of a part-block with nothing solid over it, whose drawn slope may stand into the block over it. */
  part?: boolean;
}

/** Whether a chunk's node, as the planet's blocks give it, shows a guess. */
const shows = (g: Guess, there: string): boolean => (g.gone !== undefined ? there !== g.gone : g.dug !== undefined ? there !== g.dug : there === g.node);

/** A block's six neighbours, as offsets. */
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

const cornerOf = (p: Vec3): Vec3 => [Math.floor(p[0] / MB) * MB, Math.floor(p[1] / MB) * MB, Math.floor(p[2] / MB) * MB];
const key3 = (p: readonly number[]) => p.join('_');

export function createPlanetEditor(o: PlanetEditorOptions): PlanetEditor {
  const { scene, edit } = o;
  const pending = new Set<Promise<unknown>>();
  const track = <T>(p: Promise<T>): Promise<T> => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
    return p;
  };
  let disposed = false;
  const doc = typeof document === 'undefined' ? undefined : document;

  // The blocks the planet offers.
  let offered: string[] = [];
  void track(
    (async () => {
      try {
        const r = await o.fetchImpl(edit.blocks);
        const j = r.ok ? ((await r.json()) as { blocks?: unknown }) : {};
        offered = Array.isArray(j.blocks) ? j.blocks.filter((b): b is string => typeof b === 'string') : [];
      } catch {
        offered = [];
      }
    })(),
  );

  // Mapblocks' nodes, by slot and corner.
  // Per chunk: its nodes as last read; `stale` where reading them again failed, and they are asked for again shortly.
  const nodes = new Map<string, { state: 'loading' | 'ready' | 'failed'; data?: MapblockNodes; at?: number; stale?: boolean }>();
  // Per chunk: how many times its nodes have been asked for.
  const asking = new Map<string, number>();
  // The block guessed at a place: the latest edit's there still shown (a fill's aside, which only draws), so that one
  // edit's guess going leaves another's at the same block.
  const guessAt = (slot: string, p: Vec3): string | undefined => {
    for (let i = guesses.length - 1; i >= 0; i--) {
      const g = guesses[i]!;
      if ((g.gone === undefined || g.whole) && g.slot === slot && g.pos[0] === p[0] && g.pos[1] === p[1] && g.pos[2] === p[2]) return g.node;
    }
    return undefined;
  };
  /** Whether any guess is at a block, a part-block shown whole while its place is unanswered too. */
  const shownAt = (slot: string, p: Vec3): boolean => guesses.some((g) => g.slot === slot && g.pos[0] === p[0] && g.pos[1] === p[1] && g.pos[2] === p[2]);
  /**
   * What the guesses older than `g` at its block leave there (a part-block the planet made whole among them), or, with
   * none, the planet's own node; undefined where neither is known.
   */
  const nameBefore = (g: Guess): string | undefined => {
    const i = guesses.indexOf(g);
    for (let j = (i < 0 ? guesses.length : i) - 1; j >= 0; j--) {
      const o2 = guesses[j]!;
      if ((o2.gone === undefined || o2.whole) && o2.slot === g.slot && key3(o2.pos) === key3(g.pos)) return o2.node;
    }
    return plainAt(g.slot, g.pos)?.name;
  };
  /** A node as the planet's blocks give it, no guess taken. */
  const plainAt = (slot: string, p: Vec3): { name: string; solid: boolean; partial: boolean; replaceable: boolean } | undefined => {
    const c = cornerOf(p);
    const n = nodes.get(`${slot}|${key3(c)}`)?.data;
    const [x, y, z] = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    return n ? { name: n.name(x, y, z), solid: n.solid(x, y, z), partial: n.partial(x, y, z), replaceable: n.replaceable(x, y, z) } : undefined;
  };
  /** Whether a guess older than `g` stands at its block. */
  const olderAt = (g: Guess): boolean => {
    const i = guesses.indexOf(g);
    return guesses.slice(0, i < 0 ? guesses.length : i).some((o2) => o2.slot === g.slot && key3(o2.pos) === key3(g.pos));
  };
  const fetchNodes = (slot: string, c: Vec3): Promise<void> => {
    const area = edit.areas.get(slot);
    if (!area) return Promise.resolve();
    const k = `${slot}|${key3(c)}`;
    const held = nodes.get(k);
    nodes.set(k, { state: held?.data ? 'ready' : 'loading', ...(held?.data ? { data: held.data } : {}) });
    // Only the newest asking's answer is kept: an older one answered later would put back what was there before.
    const mine = (asking.get(k) ?? 0) + 1;
    asking.set(k, mine);
    return track(
      (async () => {
        try {
          const r = await o.fetchImpl(area.nodes(c[0], c[1], c[2]));
          if (!r.ok) throw new Error(String(r.status));
          const data = decodeNodes(await r.json());
          if (asking.get(k) === mine) nodes.set(k, { state: 'ready', data });
        } catch {
          // Asked again shortly (tick): a planet busy saving its map answers the next time. What was had stays meanwhile.
          const had = nodes.get(k)?.data;
          if (asking.get(k) === mine) nodes.set(k, had ? { state: 'ready', data: had, at: Date.now(), stale: true } : { state: 'failed', at: Date.now() });
        }
      })(),
    );
  };
  const nameAt = (slot: string, p: Vec3): string | undefined => {
    const g = guessAt(slot, p);
    if (g !== undefined) return g;
    const c = cornerOf(p);
    const n = nodes.get(`${slot}|${key3(c)}`)?.data;
    return n?.name(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
  };
  const replaceableAt = (slot: string, p: Vec3): boolean => {
    if (guessAt(slot, p) !== undefined) return false;
    const c = cornerOf(p);
    return nodes.get(`${slot}|${key3(c)}`)?.data?.replaceable(p[0] - c[0], p[1] - c[1], p[2] - c[2]) ?? false;
  };
  const partialAt = (slot: string, p: Vec3): boolean => {
    if (guessAt(slot, p) !== undefined) return false;
    const c = cornerOf(p);
    return nodes.get(`${slot}|${key3(c)}`)?.data?.partial(p[0] - c[0], p[1] - c[1], p[2] - c[2]) ?? false;
  };
  const solidAt = (slot: string, p: Vec3): boolean => {
    const g = guessAt(slot, p);
    if (g !== undefined) return g !== 'air';
    const c = cornerOf(p);
    const n = nodes.get(`${slot}|${key3(c)}`)?.data;
    return n ? n.solid(p[0] - c[0], p[1] - c[1], p[2] - c[2]) : false;
  };

  // The shell's own mesh and material classes, found by name and by the scene's default material's kind: this chunk
  // carries no copy of them (and so no shader of its own), and the shell's first download does not grow for it.
  const Lit = scene.defaultMaterial.constructor as typeof StandardMaterial;
  const Meshes = GetClass('BABYLON.Mesh') as (typeof Mesh & { CreateBox(name: string, size: number, scene: Scene): Mesh }) | null;
  if (!Meshes?.CreateBox) throw new Error('the shell has no box builder');
  const box = (name: string, x: number, y: number, z: number): Mesh => {
    const b = Meshes.CreateBox(name, 1, scene);
    b.scaling.set(x, y, z);
    return b;
  };

  // The outline: twelve thin bars about a block, black (light under water, where black does not show). It stands on
  // the block's floor: its bottom ring there, its top ring as high as the block is drawn, its posts between.
  const outlineLook = new Lit('planet-edit-outline', scene);
  outlineLook.disableLighting = true;
  outlineLook.emissiveColor = new Color3(0.05, 0.05, 0.05);
  // Among the see-through, and after them all: drawn over the water when seen through it.
  outlineLook.alpha = 0.999;
  const OUTLINE_UNDER_WATER = new Color3(0.85, 0.9, 0.95);
  const OUTLINE_IN_AIR = new Color3(0.05, 0.05, 0.05);
  const ring = (name: string): Mesh => {
    const t = 0.02, l = 1.02;
    const bars: Mesh[] = [];
    for (const a of [-0.5, 0.5]) {
      bars.push(box('bar', l, t, t), box('bar', t, t, l));
      bars[bars.length - 2]!.position.set(0, 0, a);
      bars[bars.length - 1]!.position.set(a, 0, 0);
    }
    const m = Meshes.MergeMeshes(bars, true)!;
    m.name = name;
    m.material = outlineLook;
    m.isPickable = false;
    return m;
  };
  const outline = ring('planet-edit-outline');
  const outlineTop = ring('planet-edit-outline-top');
  outlineTop.parent = outline;
  const outlinePosts = (() => {
    const bars: Mesh[] = [];
    for (const a of [-0.5, 0.5])
      for (const b of [-0.5, 0.5]) {
        bars.push(box('bar', 0.02, 1, 0.02));
        bars[bars.length - 1]!.position.set(a, 0.5, b);
      }
    const m = Meshes.MergeMeshes(bars, true)!;
    m.name = 'planet-edit-outline-posts';
    m.material = outlineLook;
    m.isPickable = false;
    m.parent = outline;
    return m;
  })();
  for (const m of [outline, outlineTop, outlinePosts]) m.alphaIndex = OUTLINE_LAST;
  outline.setEnabled(false);
  /** The outline about a block, `high` metres over its floor. */
  const outlineAt = (block: Vec3, high: number) => {
    outline.position.set(block[0], block[1] - 0.5, block[2]);
    outlineTop.position.y = high;
    outlinePosts.scaling.y = high;
  };
  /** A flat square on a water's surface, where a block may be built: no block to dig is suggested. */
  const surfaceMarkAt = (block: Vec3) => {
    outline.position.set(block[0], block[1] + 0.5 - THIN, block[2]);
    outlineTop.position.y = THIN;
    outlinePosts.scaling.y = THIN;
  };

  // The cuts of predicted digs, on every cuttable material as it arrives.
  const cuts: CutState = { boxes: [], tall: [], toArea: Matrix.Identity() };
  let cutPlugins: Array<{ plugin: DigCutPlugin; material: Material }> = [];
  const arrivals = materialArrivals(scene);
  const attachCuts = () =>
    arrivals.take((m) => {
      if (cuttable(m) && !m.pluginManager?.getPlugin('DigCut')) {
        cutPlugins.push({ plugin: new DigCutPlugin(m, cuts), material: m });
        // The plugins of materials gone with their chunks go too.
        if (cutPlugins.length % 64 === 0) cutPlugins = cutPlugins.filter((p) => scene.materials.includes(p.material));
      }
    });
  attachCuts();

  // A guess's shader is built before the first click, for a box like the guesses' own: a material draws nothing until
  // its shader is built, which takes frames, and a hole whose walls are not drawn yet shows the planet's inside.
  const warm = box('planet-edit-warm', 1, 1, 1);
  warm.isPickable = false;
  warm.setEnabled(false);
  const compile = o.compile ?? ((mat: Material, mesh: Mesh) => void mat.forceCompilationAsync(mesh).catch(() => {}));
  /**
   * The one plain look every guess and wall starts in: an earth colour, lit from all sides as the planet's blocks are
   * by their sky (the sun's light, and a share of its own where the sun does not reach). Built once, at the start.
   */
  const plain = new Lit('planet-edit-plain', scene);
  plain.specularColor = new Color3(0, 0, 0);
  plain.diffuseColor = WALL_PLAIN;
  plain.emissiveColor = WALL_PLAIN.scale(GUESS_AMBIENT);
  compile(plain, warm);
  // Each block's pictured look, by name, and whether it is ready to draw: its picture come and its shader built.
  const pictured = new Map<string, { look: StandardMaterial; ready: boolean }>();
  const picturedLook = (slot: string, name: string): StandardMaterial | undefined => {
    const key = `${slot}|${name}`;
    const had = pictured.get(key);
    if (had) return had.look;
    const icon = edit.areas.get(slot)?.icon(name);
    const Tex = GetClass('BABYLON.Texture') as typeof Texture | null;
    if (!icon || !Tex) return undefined;
    const look = new Lit(`planet-edit-wall-${name}`, scene);
    look.specularColor = new Color3(0, 0, 0);
    look.emissiveColor = new Color3(GUESS_AMBIENT, GUESS_AMBIENT, GUESS_AMBIENT);
    const entry = { look, ready: false };
    pictured.set(key, entry);
    const tex: Texture = new Tex(icon, scene, true, true, Tex.NEAREST_SAMPLINGMODE, () => {
      if (disposed) return void tex.dispose();
      look.diffuseTexture = tex;
      look.emissiveTexture = tex;
      void Promise.resolve(compile(look, warm)).then(() => (entry.ready = !disposed));
    }, () => tex.dispose());
    return look;
  };
  /** Dress a guess's mesh: the plain look now, wanting a block's pictured look, which it gets once that is ready. */
  const dressed = new Set<Mesh>();
  const dress = (m: Mesh, slot: string, name: string | undefined) => {
    m.material = plain;
    const wants = name === undefined ? undefined : picturedLook(slot, name);
    m.metadata = wants ? { wants } : null;
    dressed.add(m);
  };
  /** Every frame: a guess's mesh gets the pictured look it wants once that is ready. */
  const dressUp = () => {
    for (const m of dressed) {
      if (m.isDisposed()) {
        dressed.delete(m);
        continue;
      }
      const wants = (m.metadata as { wants?: StandardMaterial } | null)?.wants;
      if (!wants) continue;
      for (const e of pictured.values())
        if (e.look === wants && e.ready) {
          m.material = wants;
          m.metadata = null;
        }
    }
  };
  /**
   * A hole's wall against a neighbour: the neighbour's name where it is solid (a part-block too: the chunk drew no
   * face between them either), its pictured look made; null (plain) where its blocks are not known yet; undefined (no
   * wall) against air or a liquid.
   */
  const wallAgainst = (slot: string, n: Vec3): string | null | undefined => {
    const name = nameAt(slot, n);
    if (name === undefined) return null;
    if (!solidAt(slot, n)) return undefined;
    picturedLook(slot, name);
    return name;
  };

  const guesses: Guess[] = [];
  // The edit under way at each block (slot and position), which the next edit there waits on.
  const underway = new Map<string, Promise<void>>();
  const syncCuts = () => {
    // Only the newest guess at a block shows: a block placed and then dug is gone, and back if the dig is refused. A
    // dig a newer place there stands in cuts nothing out of the chunk drawn with that place in it.
    const seen = new Set<string>();
    const digs: Guess[] = [];
    for (let i = guesses.length - 1; i >= 0; i--) {
      const g = guesses[i]!;
      const at = `${g.slot}|${key3(g.pos)}`;
      const newest = !seen.has(at);
      g.mesh?.setEnabled(newest);
      if (newest && g.op === 'dig') digs.push(g);
      seen.add(at);
    }
    const cut = digs.slice(0, CUTS).reverse();
    cuts.boxes = cut.map((g) => g.pos);
    cuts.tall = cut.map((g) => !!g.part);
  };
  const drop = (g: Guess) => {
    const i = guesses.indexOf(g);
    if (i >= 0) guesses.splice(i, 1);
    g.mesh?.dispose();
    syncCuts();
  };
  /** A guess the planet's blocks show, and every older one at its block, which it stands over. */
  const confirmed = (g: Guess) => {
    const i = guesses.indexOf(g);
    if (i < 0) return;
    for (const old of guesses.slice(0, i + 1)) if (old.slot === g.slot && key3(old.pos) === key3(g.pos)) drop(old);
  };

  // The visitor's say: a line at the foot of the view, gone after a few seconds.
  const toast = doc?.createElement('div');
  if (toast) {
    toast.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);padding:6px 12px;border-radius:6px;background:rgba(0,0,0,.7);color:#fff;font:14px system-ui,sans-serif;pointer-events:none;display:none;z-index:20';
    doc!.body.appendChild(toast);
  }
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const say =
    o.say ??
    ((text: string) => {
      if (!toast) return;
      toast.textContent = text;
      toast.style.display = 'block';
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => (toast.style.display = 'none'), 3000);
    });

  // Signing in: a notice over the bar, while the planet would let the visitor edit once signed in.
  const planet = edit.signIn && edit.issuer && edit.writeOrigin ? { passIssuer: edit.issuer, audience: edit.signIn.clientId, resource: edit.writeOrigin } : undefined;
  const notice = planet ? doc?.createElement('button') : undefined;
  if (notice) {
    notice.type = 'button';
    notice.dataset.planetSignIn = '';
    notice.textContent = 'Sign in to edit this planet';
    notice.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:none;padding:12px 20px;border:0;border-radius:6px;background:rgba(0,0,0,.7);color:#fff;font:15px system-ui,sans-serif;cursor:pointer;z-index:21';
    doc!.body.appendChild(notice);
  }
  const keep = (): KeyStore | undefined => o.keep ?? hostStore('passes');
  const pendingStore = (): KeyStore | undefined => o.pending ?? hostSession('passes');
  // Nothing is offered, signing in or writing, until the write origin vouches for this description and for the
  // world that names it.
  let vouched = false;
  void track(
    writesVouchedAs(edit, o.fetchImpl, o.documentUrl).then((v) => {
      vouched = v === 'vouched';
      // Said by name: a planet whose write origin lists no documents yet loses editing, and should not lose it silently.
      if (v === 'document-unlisted') console.warn(`[webverse] veml:planet:document-not-vouched: ${edit.writeOrigin} lists ${edit.description} but not for ${o.documentUrl}: editing is not offered`);
    }),
  );
  // The shell's own files, found from its own code, not the page: the page may be a world's, among its author's files.
  const shellBase = o.shellBase ?? shellBaseFrom(import.meta.url, import.meta.env.DEV);
  const returnPage = o.redirectUri ?? new URL('signin-done.html', shellBase).href;
  // The shell's own sign-in, and whether it trusts this planet's pass issuer with it; then where upstream signs visitors in,
  // asked before the visitor clicks, so the popup opens at once. Nothing here is read from the planet or its pass issuer.
  let found: { config: ShellSignIn; passIssuer: TrustedPassIssuer; upstream: IssuerEndpoints | null } | null = null;
  let untrusted = false;
  const finding = planet
    ? track(
        (async () => {
          const config = await (o.shellSignIn ?? (() => loadShellSignIn(shellBase, (u) => globalThis.fetch(u))))();
          const passIssuer = passIssuerFor(config, planet.passIssuer);
          if (!config || !passIssuer) {
            untrusted = true;
            if (notice) notice.textContent = 'This WebVerse can’t sign you in to edit this planet';
            return null;
          }
          found = { config, passIssuer, upstream: await discoverIssuer(config.issuer, o.fetchImpl) };
          return found;
        })(),
      )
    : undefined;
  /** This tab's upstream sign-in, while it lasts. */
  const upstream = (): string | null => {
    const held = pendingStore();
    return found && held ? upstreamToken(held, found.config.issuer, found.config.clientId) : null;
  };
  /** Whether the visitor has chosen, in this tab, to use their sign-in with this planet's pass issuer. */
  const used = (): boolean => {
    const held = pendingStore();
    return !!found && !!held && passIssuerUsed(held, found.passIssuer.issuer);
  };
  // A pass is asked for one at a time, only of a trusted pass issuer at its declared endpoint, and not again soon after a refusal.
  // The area the visitor is in is woken when they arrive and kept awake while they stay, with the pass: a POST to its
  // wake route, never more often than a minute apart for one area, and again every five minutes. Its answer is nothing to
  // act on: the first edit there is asked again while the area starts, as ever.
  const arriving = o.arrive ?? { everyMs: ARRIVE_EVERY_MS, atMostEveryMs: ARRIVE_AT_MOST_EVERY_MS };
  const wokenAt = new Map<string, number>();
  let stayingIn: string | undefined;
  const wakeOnArrival = (slot: string, token: string) => {
    const wake = edit.areas.get(slot)?.wake;
    const arrived = slot !== stayingIn;
    stayingIn = slot;
    if (!wake) return;
    const t = Date.now();
    const last = wokenAt.get(slot);
    if (last !== undefined && t - last < (arrived ? arriving.atMostEveryMs : arriving.everyMs)) return;
    wokenAt.set(slot, t);
    void track(o.fetchImpl(wake, { method: 'POST', headers: { authorization: `Bearer ${token}` } }).then(() => undefined, () => undefined));
  };
  let exchanging = false;
  let refusedAt = -Infinity;
  const exchange = () => {
    const kept = keep();
    const subject = upstream();
    if (!planet || !found || !kept || !subject || !vouched || !used() || exchanging || Date.now() - refusedAt < RETRY_EXCHANGE_MS) return;
    exchanging = true;
    void track(
      exchangeForPass({ passIssuer: found.passIssuer.issuer, exchange: found.passIssuer.tokenEndpoint, subjectToken: subject, audience: planet.audience, resource: planet.resource, keep: kept, fetchImpl: o.fetchImpl }).then((out) => {
        exchanging = false;
        if (out.ok || disposed) return;
        refusedAt = Date.now();
        say(out.reason === 'invalid_target' ? 'This planet is not one your sign-in can edit.' : 'The planet’s pass could not be had; try again later.');
      }),
    );
  };
  const onNotice = () => {
    const held = pendingStore();
    if (!planet || !held || !finding || !vouched) return;
    void track(
      (async () => {
        const where = await finding;
        if (!where) return say('This WebVerse can’t sign you in to edit this planet.');
        // The visitor's click is their say-so to use their sign-in with this pass issuer, in this tab.
        usePassIssuer(held, where.passIssuer.issuer);
        if (upstream()) return exchange();
        if (!where.upstream) return say('The sign-in could not be reached; try again later.');
        const url = await startSignIn({ issuer: where.config.issuer, clientId: where.config.clientId, redirectUri: returnPage, endpoints: where.upstream, pending: held });
        doc?.exitPointerLock?.();
        const opened = o.openWindow ? o.openWindow(url) : globalThis.open?.(url, 'webverse-sign-in', 'popup,width=480,height=640');
        if (!opened) say('The browser blocked the sign-in window: allow pop-ups for this page and try again.');
      })(),
    );
  };
  notice?.addEventListener('click', onNotice);
  // The return page is the shell's own; a message from anywhere else is not the sign-in's return.
  const onMessage = (e: MessageEvent) => {
    const d = e.data as Partial<SignInReturn> & { type?: unknown };
    if (disposed || !planet || !vouched || e.origin !== new URL(returnPage).origin || !d || d.type !== 'sign-in:return') return;
    const held = pendingStore();
    if (!held) return;
    const message: SignInReturn = { code: typeof d.code === 'string' ? d.code : null, state: typeof d.state === 'string' ? d.state : null, error: typeof d.error === 'string' ? d.error : null };
    void track(
      (async () => {
        const out = await finishSignIn({ origin: e.origin, message, pending: held, fetchImpl: o.fetchImpl });
        if (disposed) return;
        say(out.ok ? 'Signed in: you can edit this planet.' : out.reason === 'access_denied' ? 'Sign-in canceled.' : 'Sign-in did not finish; try again.');
        if (out.ok) exchange();
      })(),
    );
  };
  if (notice) globalThis.addEventListener?.('message', onMessage);

  // The crosshair, the bar and the menu.
  const crosshair = doc?.createElement('div');
  if (crosshair) {
    crosshair.style.cssText = 'position:fixed;left:50%;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;pointer-events:none;display:none;z-index:20;background:linear-gradient(#fff,#fff) center/2px 16px no-repeat,linear-gradient(#fff,#fff) center/16px 2px no-repeat;mix-blend-mode:difference';
    doc!.body.appendChild(crosshair);
  }
  const barKey = `webverse:planet-edit-bar:${edit.blocks}`;
  let bar: string[] = [];
  try {
    const kept = JSON.parse(hostStore('settings')?.getItem(barKey) ?? 'null') as unknown;
    if (Array.isArray(kept)) bar = kept.filter((b): b is string => typeof b === 'string').slice(0, BAR);
  } catch {
    // A browser without storage starts with the planet's own blocks.
  }
  let slotIndex = 0;
  const barEl = doc?.createElement('div');
  if (barEl) {
    barEl.dataset.planetBar = '';
    barEl.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:none;gap:4px;padding:4px;background:rgba(0,0,0,.45);border-radius:6px;z-index:20';
    doc!.body.appendChild(barEl);
  }
  // A block's icon: one that fails to arrive (its server busy) is asked for again, after a second and then twice as long
  // each time, a few times, rather than left blank until the bar is drawn anew.
  const iconImage = (src: string): HTMLImageElement => {
    const img = doc!.createElement('img');
    // An image element is asked for with its site's cookies: never this page's own site for a world from another.
    if (worldAccessOf(o.scene).refuses(src)) return img;
    let tries = 0;
    img.addEventListener('error', () => {
      if (disposed || tries >= ICON_RETRIES) return;
      tries++;
      setTimeout(() => {
        if (!disposed && img.isConnected) img.src = src;
      }, ICON_RETRY_MS * 2 ** (tries - 1));
    });
    img.src = src;
    return img;
  };
  let barDrawn = '';
  // The bar's pictures, one per picture address, kept across the bar's drawings: a picture made anew shows blank for a
  // frame or two while the browser decodes it again, even from its cache.
  const barPictures = new Map<string, HTMLImageElement>();
  const drawBar = (ask: EditAsk, slot: string | undefined) => {
    if (!barEl) return;
    const sig = `${slot}|${slotIndex}|${bar.join(',')}`;
    if (sig === barDrawn) return;
    barDrawn = sig;
    barEl.replaceChildren(
      ...bar.map((b, i) => {
        const cell = doc!.createElement('div');
        cell.title = b;
        cell.style.cssText = `width:40px;height:40px;border:2px solid ${i === slotIndex ? '#fff' : 'transparent'};border-radius:4px;background:rgba(255,255,255,.08)`;
        const icon = slot ? edit.areas.get(slot)?.icon(b) : undefined;
        if (icon) {
          let img = barPictures.get(icon);
          if (!img) {
            img = iconImage(icon);
            img.alt = b;
            img.style.cssText = 'width:100%;height:100%;image-rendering:pixelated';
            barPictures.set(icon, img);
          }
          cell.appendChild(img);
        }
        return cell;
      }),
    );
    void ask;
  };
  const saveBar = () => {
    try {
      hostStore('settings')?.setItem(barKey, JSON.stringify(bar));
    } catch {
      // Kept for this visit only.
    }
  };

  let menuEl: HTMLDivElement | undefined;
  const closeMenu = () => {
    menuEl?.remove();
    menuEl = undefined;
  };
  const openMenu = (ask: EditAsk, slot: string) => {
    if (!doc || menuEl) return closeMenu();
    doc.exitPointerLock?.();
    const m = doc.createElement('div');
    m.style.cssText = 'position:fixed;inset:10% 15%;background:rgba(20,20,24,.92);color:#fff;font:14px system-ui,sans-serif;border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;z-index:30';
    const search = doc.createElement('input');
    search.placeholder = 'Find a block';
    search.style.cssText = 'padding:6px;border-radius:4px;border:0';
    const grid = doc.createElement('div');
    grid.style.cssText = 'overflow:auto;display:flex;flex-wrap:wrap;gap:4px;align-content:flex-start';
    // Grouped by the part of a name before its colon: a game's own groups of blocks.
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      const groups = new Map<string, string[]>();
      for (const b of ask.blocks) {
        if (q && !b.toLowerCase().includes(q)) continue;
        const g = b.split(':')[0] ?? '';
        groups.set(g, [...(groups.get(g) ?? []), b]);
      }
      grid.replaceChildren();
      for (const [g, list] of groups) {
        const head = doc.createElement('div');
        head.textContent = g;
        head.style.cssText = 'width:100%;opacity:.7;margin-top:6px';
        grid.appendChild(head);
        for (const b of list) {
          const img = iconImage(edit.areas.get(slot)?.icon(b) ?? '');
          img.title = b;
          img.alt = b;
          img.style.cssText = 'width:36px;height:36px;image-rendering:pixelated;cursor:pointer;background:rgba(255,255,255,.08);border-radius:3px';
          img.addEventListener('click', () => {
            bar[slotIndex] = b;
            saveBar();
            barDrawn = '';
            closeMenu();
          });
          grid.appendChild(img);
        }
      }
    };
    search.addEventListener('input', draw);
    m.append(search, grid);
    draw();
    doc.body.appendChild(m);
    menuEl = m;
    search.focus();
  };

  // The ask, and what is pointed at, as of the last frame.
  let ask: EditAsk = editAskOf(o.hint, { policy: edit.policy, reach: edit.reach, blocks: [], signedIn: false });
  let pointed: (Picked & { name: string }) | null = null;
  let pointedSlot: string | undefined;
  // The block whose neighbours' wall looks were last made ahead.
  let warmedAt = '';

  const eyeInArea = (node: TransformNode): { eye: Vec3; dir: Vec3; inverse: Matrix } => {
    node.computeWorldMatrix(true);
    const inverse = node.getWorldMatrix().clone().invert();
    const e = Vector3.TransformCoordinates(o.camera.globalPosition, inverse);
    const d = Vector3.TransformNormal(o.camera.getDirection(Vector3.Forward()), inverse);
    return { eye: [e.x, e.y, e.z], dir: [d.x, d.y, d.z], inverse };
  };

  const selected = (): string | null => {
    if (!ask.bar) return ask.blocks[0] ?? null;
    return bar[slotIndex] ?? null;
  };

  const outcome = (g: Guess, op: 'dig' | 'place', node: string, data: Record<string, unknown>) =>
    o.act?.('planet.edit', { op, x: g.pos[0], y: g.pos[1], z: g.pos[2], node, ...data });

  /**
   * Draw a chunk again from the planet, its nodes too, and let its guesses go once both show them. The nodes are read
   * first, so the chunk drawn after is at least as new as they are; a guess goes only where the chunk was drawn. The
   * far tiles over it are fetched again once, when a guess there is shown.
   */
  const redraw = async (slot: string, corner: Vec3) => {
    const area = o.area();
    await fetchNodes(slot, corner);
    const n = nodes.get(`${slot}|${key3(corner)}`)?.data;
    const drawn = await o.reload(slot, corner);
    heights.clear();
    if (drawn === false || !n || disposed) return;
    // A guess goes once the planet's own blocks show it; a change told before this edit reached the map leaves it.
    const showing = guesses.filter((g) => !g.sent && g.slot === slot && key3(g.corner) === key3(corner) && shows(g, n.name(g.pos[0] - corner[0], g.pos[1] - corner[1], g.pos[2] - corner[2])));
    if (showing.length === 0) return;
    // A dug block at the chunk's edge uncovers a face of a block in the chunk beside it, never drawn while covered:
    // that chunk is drawn again first, so the hole has its floor and walls when the guess's go.
    const beside = new Set<string>();
    for (const g of showing)
      if (g.op === 'dig')
        for (const d of SIDES) {
          const nb: Vec3 = [g.pos[0] + d[0], g.pos[1] + d[1], g.pos[2] + d[2]];
          const c = cornerOf(nb);
          if (key3(c) !== key3(corner) && (plainAt(slot, nb)?.solid ?? true)) beside.add(key3(c));
        }
    if (beside.size > 0) await Promise.all([...beside].map((k) => o.reload(slot, k.split('_').map(Number) as Vec3)));
    if (disposed) return;
    let shown = false;
    for (const g of showing) {
      if (!guesses.includes(g)) continue;
      confirmed(g);
      shown = true;
    }
    if (shown && area && area.slot === slot && o.refreshTiles) {
      area.node.computeWorldMatrix(true);
      o.refreshTiles(Vector3.TransformCoordinates(new Vector3(corner[0] + 8, corner[1] + 8, corner[2] + 8), area.node.getWorldMatrix()));
    }
  };
  /**
   * Where no room tells of the change, a chunk with applied guesses waiting in it is drawn again until the planet shows
   * them: one drawing at a time for the chunk, however many guesses wait there; a guess not shown in time is let go.
   */
  const confirming = new Set<string>();
  const confirm = (slot: string, corner: Vec3) => {
    const key = `${slot}|${key3(corner)}`;
    if (confirming.has(key)) return;
    confirming.add(key);
    const timing = o.confirm ?? { firstMs: CONFIRM_FIRST_MS, everyMs: CONFIRM_EVERY_MS, forgetMs: FORGET_MS };
    const waiting = () => guesses.filter((g) => !g.sent && g.slot === slot && key3(g.corner) === key3(corner));
    const again = (ms: number) =>
      setTimeout(() => {
        if (disposed) return void confirming.delete(key);
        for (const g of waiting()) if (g.forgetAt !== undefined && Date.now() >= g.forgetAt) drop(g);
        if (waiting().length === 0) return void confirming.delete(key);
        void track(
          redraw(slot, corner).catch(() => {}).then(() => {
            if (!disposed && waiting().length > 0) again(timing.everyMs);
            else confirming.delete(key);
          }),
        );
      }, ms);
    again(timing.firstMs);
  };
  /**
   * Where a part-block is pointed at, or over, the block the crosshair meets on the drawn chunks instead of the
   * walk's: a ramp is less than its block, and a rising one stands into the block over it. Elsewhere the walk's
   * answer stands, as the chunks drawn leave out a placed block not yet in them and still hold a dug one.
   */
  const drawnPick = (slot: string, eye: Vec3, inverse: Matrix, walked: Picked | null): Picked | null => {
    // A guess is in no chunk drawn yet: the walk, which knows it, stands where it stopped at one.
    if (!o.drawn || (walked && shownAt(slot, walked.block))) return walked;
    const { Ray } = o.drawn;
    const meshes = o.drawn.meshes(eye, ask.reach + 1);
    const from = o.camera.globalPosition;
    const ray = new Ray(from.clone(), o.camera.getDirection(Vector3.Forward()).normalize(), ask.reach);
    let best: { d: number; p: Vector3; n: Vector3 } | undefined;
    let drawnNear = false;
    for (const m of meshes) {
      if (!m.isEnabled() || !m.isVisible || m.material?.name === 'water') continue;
      drawnNear = true;
      m.computeWorldMatrix();
      const s = m.getBoundingInfo().boundingSphere;
      if (Vector3.Distance(s.centerWorld, from) > ask.reach + s.radiusWorld) continue;
      // A mesh is met by the ray in its own space; a mesh with nothing to meet but its bounds says no face.
      const info = m.intersects(Ray.Transform(ray, m.getWorldMatrix().clone().invert()), false);
      if (!info.hit || !info.pickedPoint || info.faceId < 0 || info.distance > ask.reach || (best && info.distance >= best.d)) continue;
      const n = info.getNormal(true, false);
      if (n) best = { d: info.distance, p: info.pickedPoint, n };
    }
    // Nothing drawn within reach along the crosshair, where the walk stopped only at a part-block's empty top: nothing.
    if (!best) return drawnNear && walked && partialAt(slot, walked.block) ? null : walked;
    const p = Vector3.TransformCoordinates(best.p, inverse);
    const n = Vector3.TransformNormal(best.n, inverse).normalize();
    // The face met, seen from the eye: a face met from behind says the other way.
    if (Vector3.Dot(n, Vector3.TransformNormal(ray.direction, inverse)) > 0) n.scaleInPlace(-1);
    // The block the surface met is part of: a hair inside it.
    const q = [p.x - n.x * 0.01, p.y - n.y * 0.01, p.z - n.z * 0.01];
    let block: Vec3 = [Math.floor(q[0]! + 0.5), Math.floor(q[1]! + 0.5), Math.floor(q[2]! + 0.5)];
    // A dug block's faces stay in the chunk drawn until it is drawn again, cut out of sight: the walk knows better.
    if (shownAt(slot, block)) return walked;
    if (!solidAt(slot, block)) {
      // A rising ramp's top, in the block over it: no ramp stands more than a block and a quarter over its middle.
      const below: Vec3 = [block[0], block[1] - 1, block[2]];
      // A part-block drawn a little under its floor, in the block under it (a shore cap laid level with the water).
      const above: Vec3 = [block[0], block[1] + 1, block[2]];
      if (partialAt(slot, below) && solidAt(slot, below) && q[1]! <= below[1] + 1.25) block = below;
      else if (partialAt(slot, above) && solidAt(slot, above) && q[1]! >= above[1] - 0.5 - SUNK) block = above;
      else return walked;
    }
    if (!partialAt(slot, block) && !(walked && partialAt(slot, walked.block))) return walked;
    // The face: the surface's most upright axis, then x, then z, as the walk names them.
    const a = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    const k = a[1]! >= a[0]! && a[1]! >= a[2]! ? 1 : a[0]! >= a[2]! ? 0 : 2;
    const face: Vec3 = [0, 0, 0];
    face[k] = Math.sign([n.x, n.y, n.z][k]!);
    return { block, face, place: [block[0] + face[0], block[1] + face[1], block[2] + face[2]] };
  };
  /**
   * How high over its floor a part-block is drawn at its middle: the drawn chunks met straight down there, between its
   * floor and a block and a quarter over it (no ramp rises higher); a whole block where nothing is drawn there. The
   * middle, not the highest corner: a slope rising to one corner is outlined about where it stands, not as the block
   * over it. Kept per block until its chunk is drawn again.
   */
  const heights = new Map<string, number>();
  /** How far under its floor a part-block may be drawn and still be its own (a shore cap at the water), and the thinnest outline. */
  const SUNK = 0.5;
  const THIN = 0.06;
  const drawnHeight = (slot: string, block: Vec3): number => {
    const key = `${slot}|${key3(block)}`;
    const kept = heights.get(key);
    if (kept !== undefined) return kept;
    const node = o.area()?.node;
    if (!o.drawn || !node) return 1;
    const { Ray } = o.drawn;
    const meshes = o.drawn.meshes(block, 2);
    node.computeWorldMatrix(true);
    const world = node.getWorldMatrix();
    const inverse = world.clone().invert();
    const floor = block[1] - 0.5;
    const top = block[1] + 1.25;
    const down = Vector3.TransformNormal(new Vector3(0, -1, 0), world).normalize();
    let best = -Infinity;
    {
      const from = Vector3.TransformCoordinates(new Vector3(block[0], top, block[2]), world);
      const ray = new Ray(from, down, top - floor + SUNK);
      for (const m of meshes) {
        if (!m.isEnabled() || m.material?.name === 'water') continue;
        m.computeWorldMatrix();
        const info = m.intersects(Ray.Transform(ray, m.getWorldMatrix().clone().invert()), false);
        if (!info.hit || !info.pickedPoint || info.faceId < 0) continue;
        best = Math.max(best, Vector3.TransformCoordinates(info.pickedPoint, inverse).y);
      }
    }
    // Drawn at or a little under its floor (a shore cap laid level with the water): a thin slab at the floor.
    // Nothing drawn there yet (its chunk not in): a whole block for now, measured again next time.
    if (best === -Infinity) return 1;
    const high = Math.max(THIN, Math.min(best, top) - floor);
    heights.set(key, high);
    return high;
  };
  const idleNodes = async () => {
    while (pending.size > 0) await Promise.allSettled([...pending]);
  };

  const act = (op: 'dig' | 'place') => {
    if (disposed || !pointed || !pointedSlot) return;
    if (op === 'dig' ? !ask.dig : !ask.place) return;
    const token = o.token();
    const area = edit.areas.get(pointedSlot);
    const node = o.area()?.node;
    const writeOrigin = edit.writeOrigin;
    if (!token || !area || !node || !writeOrigin) return;
    const block = op === 'place' ? selected() : null;
    if (op === 'place' && !block) return;
    // A liquid's top block is built into, never dug.
    if (op === 'dig' && pointed.liquid) return;
    const slot = pointedSlot;
    // A block placed on a plant, or on a part-block all but flat, takes its place.
    const replacing = op === 'place' && replaceableAt(slot, pointed.block);
    const pos: Vec3 = op === 'dig' || replacing ? pointed.block : pointed.place;
    // Nothing is placed into a whole block, whatever face the drawn surface named.
    if (op === 'place' && !replacing && solidAt(slot, pos) && !partialAt(slot, pos)) return;
    const expect = op === 'dig' || replacing ? pointed.name : nameAt(slot, pos) ?? 'air';
    const { eye } = eyeInArea(node);
    // A block is never placed where the visitor stands, as a Luanti client never places one into its player.
    if (op === 'place' && Math.abs(pos[0] - eye[0]) < 0.5 + BODY_HALF && Math.abs(pos[2] - eye[2]) < 0.5 + BODY_HALF && pos[1] + 0.5 > eye[1] - BODY_BELOW && pos[1] - 0.5 < eye[1] + BODY_ABOVE) return;
    // The guess, shown this frame.
    const g: Guess = { op, slot, pos, corner: cornerOf(pos), at: Date.now(), sent: true, node: op === 'dig' ? 'air' : block!, ...(op === 'dig' ? { dug: expect, part: partialAt(slot, pos) && !solidAt(slot, [pos[0], pos[1] + 1, pos[2]]) } : {}) };
    if (op === 'place') {
      // A hair over the block's faces: the chunk drawn with the block in does not show through it before it goes.
      const m = box('planet-edit-place', 1.002, 1.002, 1.002);
      m.parent = node;
      m.position.set(pos[0], pos[1], pos[2]);
      dress(m, slot, block!);
      m.isPickable = false;
      g.mesh = m;
    } else {
      // The hole, as it will be drawn: the chunks draw no face between two whole blocks, so the cut alone shows a black
      // gap until the chunk is drawn again. A wall for each whole block about it, in that block's look, shows it now.
      const hole = box('planet-edit-hole', 1, 1, 1);
      hole.isVisible = false;
      hole.isPickable = false;
      hole.parent = node;
      hole.position.set(pos[0], pos[1], pos[2]);
      // A part-block's too: the chunks draw no top on the block under one.
      for (const d of SIDES) {
        const n: Vec3 = [pos[0] + d[0], pos[1] + d[1], pos[2] + d[2]];
        const against = wallAgainst(slot, n);
        if (against === undefined) continue;
        const w = box('planet-edit-wall', d[0] ? 0.002 : 1, d[1] ? 0.002 : 1, d[2] ? 0.002 : 1);
        w.parent = hole;
        w.position.set(d[0] * 0.499, d[1] * 0.499, d[2] * 0.499);
        // Against a part-block beside: only as high as it is drawn, from the floor, not a wall over it.
        if (d[1] === 0 && against !== null && partialAt(slot, n)) {
          const high = drawnHeight(slot, n);
          w.scaling.y = high;
          w.position.y = -0.5 + high / 2;
        }
        dress(w, slot, against ?? undefined);
        w.isPickable = false;
      }
      g.mesh = hole;
    }
    guesses.push(g);
    // Built on top of a part-block of the ground: the planet makes it whole, so it shows whole now, in its own look, a
    // hair over the part-block's faces so they do not show through. Only on top: a block put against a ramp's side
    // leaves the ramp as it is, as a wall built against a slope does.
    const under = pointed.block;
    const onTop = pointed.face[0] === 0 && pointed.face[1] === 1 && pointed.face[2] === 0;
    const builtOn = op === 'place' && !replacing && onTop && partialAt(slot, under) ? pointed.name : null;
    let fill: Guess | undefined;
    if (builtOn) {
      fill = { op: 'place', slot, pos: under, corner: cornerOf(under), at: Date.now(), sent: true, node: builtOn, gone: builtOn };
      const m = box('planet-edit-fill', 1.004, 1.004, 1.004);
      m.parent = node;
      m.position.set(under[0], under[1], under[2]);
      dress(m, slot, builtOn);
      m.isPickable = false;
      fill.mesh = m;
      guesses.push(fill);
    }
    syncCuts();
    let expecting = expect;
    const made = async (): Promise<void> => {
        // What the edits before this one at the block left there, now they are answered; else as the planet has it.
        const left = nameBefore(g);
        if (left !== undefined) {
          expecting = left;
          if (op === 'dig') g.dug = left;
        }
        // A place whose block, now the edits before it are answered (a dig refused), is a whole block: not sent.
        const now = plainAt(slot, pos);
        if (op === 'place' && !olderAt(g) && now && now.solid && !now.partial && !now.replaceable) {
          if (fill) drop(fill);
          drop(g);
          return;
        }
        const send = () => sendEdit(o.fetchImpl, {
          url: area.node(pos[0], pos[1], pos[2]),
          writeOrigin,
          token,
          op,
          expect: expecting,
          ...(op === 'place' ? { node: block!, variant: 0 } : {}),
          ...(builtOn ? { on: { at: under, node: builtOn } } : {}),
          from: [Math.round(eye[0] * 100) / 100, Math.round(eye[1] * 100) / 100, Math.round(eye[2] * 100) / 100],
        });
        // A part of the planet asleep is woken by the edit: it is asked again while it starts, the change still shown.
        const waking = o.wake ?? { retryMs: WAKE_RETRY_MS, giveUpMs: WAKE_GIVE_UP_MS };
        const began = Date.now();
        let out = await send();
        while (!disposed && out.result === 'refused' && out.reason === 'region-not-running' && Date.now() - began < waking.giveUpMs) {
          if (Date.now() - began < waking.retryMs * 1.5) say(WAKING);
          await new Promise((done) => setTimeout(done, waking.retryMs));
          if (!disposed) out = await send();
        }
        if (disposed) return;
        // A place where a liquid has come in meanwhile (into a hole just dug under water): sent once more, expecting it.
        if (op === 'place' && out.result === 'refused' && out.reason === 'changed' && out.node && out.node !== expecting) {
          await fetchNodes(slot, g.corner);
          const there = plainAt(slot, pos);
          if (!disposed && there && there.name === out.node && !there.solid) {
            expecting = out.node;
            out = await send();
          }
          if (disposed) return;
        }
        const name = op === 'dig' ? expect : block!;
        // A part-block the planet left as it was goes back to how it is drawn; one it made whole is that block now.
        if (fill && (out.result === 'refused' || (out.result === 'applied' && !out.filled))) drop(fill);
        else if (fill && out.result === 'applied' && out.filled) {
          fill.node = out.filled;
          fill.whole = true;
        }
        if (out.result === 'refused') {
          drop(g);
          say(REASONS[out.reason] ?? `Not done: ${out.reason}.`);
          outcome(g, op, name, { result: 'refused', reason: out.reason });
          // The planet has something else there: the visitor sees it, not the guess.
          if (out.reason === 'changed') void fetchNodes(slot, g.corner);
          return;
        }
        g.sent = false;
        outcome(g, op, name, { result: out.result, ...(out.result === 'applied' && out.filled ? { filled: out.filled } : {}) });
        // Where no room tells of the change, draw the chunks again until the region has saved it and they show it.
        const forgetMs = (o.confirm ?? { forgetMs: FORGET_MS }).forgetMs;
        for (const each of fill && guesses.includes(fill) ? [g, fill] : [g]) {
          each.sent = false;
          each.forgetAt = Date.now() + forgetMs;
          confirm(slot, each.corner);
        }
    };
    // An edit at a block another is still under way at goes after it: sent expecting what that one left, not while
    // the planet still has what was there before (a place into a hole whose dig waits on a region waking).
    // A place that would make the part-block under it whole is under way at that block too.
    const ats = [`${slot}|${key3(pos)}`, ...(builtOn ? [`${slot}|${key3(under)}`] : [])];
    const before = ats.map((at) => underway.get(at)).filter((p): p is Promise<void> => !!p);
    let finished!: () => void;
    const mine = new Promise<void>((done) => (finished = done));
    for (const at of ats) underway.set(at, mine);
    void track(
      (async () => {
        try {
          await Promise.all(before);
          await made();
        } finally {
          finished();
          for (const at of ats) if (underway.get(at) === mine) underway.delete(at);
        }
      })(),
    );
  };

  // ---- input ----
  const BUTTONS = ['mouse-left', 'mouse-middle', 'mouse-right'];
  const held = () => !!doc && !!o.canvas && doc.pointerLockElement === o.canvas;
  const onDown = (e: MouseEvent) => {
    if (!held()) return;
    const b = BUTTONS[e.button];
    if (b === ask.keys.dig) act('dig');
    else if (b === ask.keys.place) act('place');
  };
  const onMenu = (e: Event) => {
    if (ask.place || ask.dig) e.preventDefault();
  };
  const onKey = (e: KeyboardEvent) => {
    if (disposed || e.repeat || (e.target instanceof HTMLInputElement && e.key !== 'Escape')) return;
    const k = e.key.toLowerCase();
    if (menuEl && (k === 'escape' || k === ask.keys.menu)) return closeMenu();
    if (!(ask.dig || ask.place)) return;
    if (k === ask.keys.menu && ask.menu && ask.place && pointedSlot) return openMenu(ask, pointedSlot ?? o.area()?.slot ?? '');
    if (/^[1-9]$/.test(k) && ask.bar) {
      slotIndex = Number(k) - 1;
      return;
    }
    if (!held()) return;
    if (k === ask.keys.dig) act('dig');
    else if (k === ask.keys.place) act('place');
  };
  const onWheel = (e: WheelEvent) => {
    if (!held() || !ask.bar || !ask.place || o.hint('planet.zoom') === 'on') return;
    slotIndex = (slotIndex + (e.deltaY > 0 ? 1 : BAR - 1)) % BAR;
  };
  o.canvas?.addEventListener('mousedown', onDown);
  o.canvas?.addEventListener('contextmenu', onMenu);
  o.canvas?.addEventListener('wheel', onWheel, { passive: true });
  doc?.addEventListener('keydown', onKey);

  // ---- the planet's room ----
  let socket: EditSocket | undefined;
  let closedRoom = false;
  let wait = 1000;
  // Per chunk: the newest version told, whether it is being drawn, and whether a newer one came meanwhile.
  const told = new Map<string, { version: number; drawing: boolean; again: boolean }>();
  // The things that move on the area about the visitor, which the room tells too.
  const moving = createMovingThings({
    scene: o.scene,
    ...(o.things ? { look: o.things } : {}),
    area: () => {
      const area = o.area();
      const region = area ? edit.areas.get(area.slot)?.region : undefined;
      return area && region ? { node: area.node, region } : null;
    },
  });
  const changedAt = (path: string, intent: unknown) => {
    if (moving.told(path, intent)) return;
    const c = changeOf(path, intent);
    const area = o.area();
    if (!c || !area) return;
    // Only a change to the region drawn about the visitor is drawn.
    if (edit.areas.get(area.slot)?.region !== c.region) return;
    const slot = area.slot;
    const corner: Vec3 = [c.chunk[0] * MB, c.chunk[1] * MB, c.chunk[2] * MB];
    const key = `${slot}|${key3(corner)}`;
    const t = told.get(key) ?? { version: -Infinity, drawing: false, again: false };
    if (c.version <= t.version) return;
    t.version = c.version;
    told.set(key, t);
    if (t.drawing) {
      t.again = true;
      return;
    }
    const draw = async (): Promise<void> => {
      t.drawing = true;
      try {
        await redraw(slot, corner);
      } finally {
        t.drawing = false;
      }
      if (t.again && !disposed) {
        t.again = false;
        await draw();
      }
    };
    void track(draw());
  };
  const joinRoom = () => {
    if (!edit.changes || closedRoom) return;
    const client = createClient({ credential: 'public', tag: 'planet changes' });
    let s: EditSocket;
    try {
      s = (o.openSocket ?? ((u: string) => new WebSocket(u) as unknown as EditSocket))(edit.changes.address);
    } catch {
      return;
    }
    socket = s;
    s.addEventListener('open', () => s.send(client.hello()));
    s.addEventListener('message', (e) => {
      for (const ev of client.receive(String(e.data))) {
        if (ev.kind === 'welcomed') wait = 1000;
        else if (ev.kind === 'applied') changedAt(ev.path, ev.intent);
      }
    });
    s.addEventListener('close', () => {
      if (socket !== s || closedRoom) return;
      socket = undefined;
      setTimeout(joinRoom, wait);
      wait = Math.min(wait * 2, 30_000);
    });
  };
  joinRoom();

  return {
    tick() {
      if (disposed) return;
      attachCuts();
      dressUp();
      moving.tick();
      const area = o.area();
      const token = o.token();
      ask = editAskOf(o.hint, { policy: edit.policy, reach: edit.reach, blocks: offered, signedIn: token !== null && vouched });
      const editing = ask.dig || ask.place;
      // No pass, or one that has lapsed: ask for one while the visitor is signed in upstream, without asking them.
      const signedInUpstream = token === null && upstream() !== null && used();
      if (signedInUpstream) exchange();
      if (area && token !== null && vouched) wakeOnArrival(area.slot, token);
      if (notice) {
        const could = token === null && editAskOf(o.hint, { policy: edit.policy, reach: edit.reach, blocks: offered, signedIn: true });
        notice.style.display = could && (could.dig || could.place) && area ? 'block' : 'none';
        // Gone once signed in, here or upstream, or where the write origin does not vouch for this planet; back if both lapse.
        if (token !== null || signedInUpstream || !vouched) notice.remove();
        else if (!notice.isConnected) doc?.body.appendChild(notice);
      }
      if (bar.length === 0 && ask.blocks.length > 0) bar = ask.blocks.slice(0, BAR);
      if (crosshair) crosshair.style.display = editing && area ? 'block' : 'none';
      if (barEl) barEl.style.display = editing && ask.place && ask.bar && area ? 'flex' : 'none';
      if (!area || !editing || !edit.areas.has(area.slot)) {
        pointed = null;
        pointedSlot = undefined;
        outline.setEnabled(false);
        return;
      }
      const { eye, dir, inverse } = eyeInArea(area.node);
      cuts.toArea = inverse;
      // The nodes about the eye, as far as the visitor reaches; none beyond the map's edge, where an eye in orbit is.
      const r = Math.ceil(ask.reach) + 1;
      for (let x = Math.floor((eye[0] - r) / MB) * MB; x <= eye[0] + r; x += MB)
        for (let y = Math.floor((eye[1] - r) / MB) * MB; y <= eye[1] + r; y += MB)
          for (let z = Math.floor((eye[2] - r) / MB) * MB; z <= eye[2] + r; z += MB)
          {
            if (Math.abs(x) > MAP_EDGE || Math.abs(y) > MAP_EDGE || Math.abs(z) > MAP_EDGE) continue;
            const held = nodes.get(`${area.slot}|${x}_${y}_${z}`);
            if (!held || ((held.state === 'failed' || held.stale) && Date.now() - (held.at ?? 0) > RETRY_NODES_MS)) void fetchNodes(area.slot, [x, y, z]);
          }
      const slot = area.slot;
      // A liquid: a block the pointer passes through that is not air.
      const liquidAt = (p: Vec3) => {
        const name = nameAt(slot, p);
        return name !== undefined && name !== 'air' && name !== 'ignore' && !solidAt(slot, p);
      };
      const eyeBlock: Vec3 = [Math.floor(eye[0] + 0.5), Math.floor(eye[1] + 0.5), Math.floor(eye[2] + 0.5)];
      const eyeInLiquid = liquidAt(eyeBlock);
      // The first liquid block the ray enters from outside a liquid: the water's top, seen from over it.
      let surface: Picked | undefined;
      let throughLiquid = eyeInLiquid;
      let lastLiquid = eyeInLiquid;
      const walked = pickBlock(
        {
          solid: (x, y, z) => solidAt(slot, [x, y, z]),
          known: (x, y, z) => nodes.get(`${slot}|${key3(cornerOf([x, y, z]))}`)?.state === 'ready',
          passed: (x, y, z, face) => {
            const wet = liquidAt([x, y, z]);
            if (wet) throughLiquid = true;
            if (wet && !lastLiquid && !surface) surface = { block: [x, y, z], face, place: [x, y, z], liquid: true };
            lastLiquid = wet;
          },
        },
        eye,
        dir,
        ask.reach,
      );
      // The water's top is pointed at only where a block can be built into it: there is nothing to dig there.
      const hit = drawnPick(slot, eye, inverse, walked) ?? (ask.place ? surface : undefined) ?? null;
      pointed = hit ? { ...hit, name: nameAt(slot, hit.block) ?? 'air' } : null;
      pointedSlot = hit ? slot : undefined;
      if (hit) {
        // The looks a dig here would draw its walls in, made now: their pictures load while the visitor aims.
        if (key3(hit.block) !== warmedAt) {
          warmedAt = key3(hit.block);
          for (const d of SIDES) {
            const n: Vec3 = [hit.block[0] + d[0], hit.block[1] + d[1], hit.block[2] + d[2]];
            wallAgainst(slot, n);
          }
        }
        if (outline.parent !== area.node) outline.parent = area.node;
        if (hit.liquid) surfaceMarkAt(hit.block);
        else outlineAt(hit.block, partialAt(slot, hit.block) && !shownAt(slot, hit.block) ? drawnHeight(slot, hit.block) : 1);
      }
      // Seen through water, black does not show and the water's surface, which keeps its depth, hides it: light, and
      // not tested against what is in front (the ray reached it through nothing but liquid). The outline is drawn among
      // the see-through, after the water, in the scene's own group: another group's depth clearing would let what is
      // drawn after it show through the ground.
      const wet = throughLiquid || !!hit?.liquid;
      outlineLook.emissiveColor = wet ? OUTLINE_UNDER_WATER : OUTLINE_IN_AIR;
      // Over the rest only where a water's surface stands between: from the air, into or through the water. Under
      // the water there is no surface between, and the outline is tested against what is in front of it as ever.
      outlineLook.depthFunction = wet && !eyeInLiquid ? ALWAYS : 0;
      outline.setEnabled(!!hit);
      drawBar(ask, slot);
    },
    changed: changedAt,
    async idle() {
      await idleNodes();
    },
    state() {
      return { pointed, selected: selected(), pending: guesses.length };
    },
    dispose() {
      disposed = true;
      closedRoom = true;
      socket?.close();
      o.canvas?.removeEventListener('mousedown', onDown);
      o.canvas?.removeEventListener('contextmenu', onMenu);
      o.canvas?.removeEventListener('wheel', onWheel);
      doc?.removeEventListener('keydown', onKey);
      closeMenu();
      toast?.remove();
      crosshair?.remove();
      barEl?.remove();
      notice?.remove();
      if (notice) globalThis.removeEventListener?.('message', onMessage);
      for (const g of [...guesses]) drop(g);
      moving.dispose();
      arrivals.dispose();
      for (const p of cutPlugins) p.plugin.isEnabled = false;
      warm.dispose();
      plain.dispose();
      for (const e of pictured.values()) e.look.dispose(true, true);
      outline.dispose();
    },
  };
}
