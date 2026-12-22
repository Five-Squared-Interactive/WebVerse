// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The terrain's horizon shadows (horizonShadows.ts) as a material plugin —
 * CODE-SPLIT.
 *
 * A REGISTERED CHUNK MANIFEST MODULE (MANIFEST_MODULES and ALLOWLIST in
 * tooling/check-shader-imports.mjs): the import site of `MaterialPluginBase`
 * for the horizon, loaded only by dynamic `import()` from the planet view,
 * and only for a planet whose description names horizon data.
 *
 * It goes on every material the view marks as a tile's. A mesh is drawn
 * with it only where its vertices carry every set of directions the planet
 * names; any other is drawn exactly as it was. Each time a mesh is drawn it
 * is handed where its own coordinates lie in the planet's frame and where
 * the sun is there, read from the sun's own light, so the shadow follows
 * whatever turns the planet or moves the sun.
 */
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { Engine } from '@babylonjs/core/Engines/engine';
import type { Scene } from '@babylonjs/core/scene';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { HORIZON_KINDS, HORIZON_SUN_SINE, selectHorizonCode, type HorizonShadowsHandle } from './horizonShadows';
import { materialArrivals } from './materialArrivals';

const PLUGIN_NAME = 'HorizonShadows';
/** The lights a material's shader may hold, each with a place for its colour. */
const LIGHTS = 8;
/** The most vertex attributes a mesh is drawn with on every engine. */
const MOST_ATTRIBUTES = 16;

interface Shared {
  root: TransformNode;
  directions: number;
  warn: (name: string) => void;
  warned: boolean;
}

class HorizonShadowsPlugin extends MaterialPluginBase {
  private _isEnabled = true;
  private readonly fromScene = new Matrix();
  private readonly toPlanet = new Matrix();
  private readonly sun = new Vector3();
  private readonly sunOnPlanet = new Vector3();

  constructor(
    material: ConstructorParameters<typeof MaterialPluginBase>[0],
    private readonly shared: Shared,
  ) {
    super(material, PLUGIN_NAME, 345, { HORIZON: false, HORIZON16: false, HORIZON32: false }, true, true);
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
    return 'HorizonShadowsPlugin';
  }

  override isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL || shaderLanguage === ShaderLanguage.WGSL;
  }

  /** Whether a mesh carries the planet's directions, all of them and no more, and has room for them. */
  private carries(mesh: AbstractMesh | undefined): boolean {
    if (!this._isEnabled || !mesh) return false;
    const sets = HORIZON_KINDS.filter((kind) => mesh.isVerticesDataPresent(kind)).length;
    if (sets === 0) return false;
    const wanted = this.shared.directions / 4;
    const whole = sets === wanted && HORIZON_KINDS.slice(0, wanted).every((kind) => mesh.isVerticesDataPresent(kind));
    const kinds = (mesh as AbstractMesh & { getVerticesDataKinds?: () => string[] }).getVerticesDataKinds?.().length ?? 0;
    if (!whole || kinds > MOST_ATTRIBUTES) {
      if (!this.shared.warned) this.shared.warn('veml:planet:horizon-invalid');
      this.shared.warned = true;
      return false;
    }
    return true;
  }

  override prepareDefines(defines: Parameters<MaterialPluginBase['prepareDefines']>[0], _scene: Scene, mesh: AbstractMesh): void {
    const d = defines as unknown as Record<string, boolean>;
    const on = this.carries(mesh);
    d['HORIZON'] = on;
    d['HORIZON16'] = on && this.shared.directions >= 16;
    d['HORIZON32'] = on && this.shared.directions === 32;
  }

  override getAttributes(attributes: string[], _scene: Scene, mesh: AbstractMesh): void {
    if (!this.carries(mesh)) return;
    for (const kind of HORIZON_KINDS.slice(0, this.shared.directions / 4)) if (!attributes.includes(kind)) attributes.push(kind);
  }

  override getUniforms(shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL) {
    const code = selectHorizonCode(shaderLanguage === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2');
    return {
      ubo: [
        { name: 'horizonToPlanet', size: 16, type: 'mat4' },
        { name: 'horizonSun', size: 3, type: 'vec3' },
        { name: 'horizonSunScene', size: 3, type: 'vec3' },
        { name: 'horizonSoft', size: 1, type: 'float' },
      ],
      vertex: code.uniforms,
      fragment: code.uniforms,
    };
  }

  override bindForSubMesh(ubo: UniformBuffer, scene: Scene, _engine: Engine, subMesh: SubMesh): void {
    if (!this._isEnabled) return;
    // From the scene to the planet's frame, and from the mesh's own coordinates there. Both are worked out in the
    // matrices' own precision before anything is cut to single: the planet's centre may be far from the scene's origin.
    this.shared.root.getWorldMatrix().invertToRef(this.fromScene);
    subMesh.getMesh().getWorldMatrix().multiplyToRef(this.fromScene, this.toPlanet);
    ubo.updateMatrix('horizonToPlanet', this.toPlanet);
    // The sun is where the sun's light comes from: the scene's first directional light, which the planet's day turns.
    const light = scene.lights.find((l) => l.getClassName() === 'DirectionalLight') as DirectionalLight | undefined;
    if (light) this.sun.copyFrom(light.direction).scaleInPlace(-1).normalize();
    else this.sun.set(0, 1, 0);
    Vector3.TransformNormalToRef(this.sun, this.fromScene, this.sunOnPlanet);
    this.sunOnPlanet.normalize();
    ubo.updateFloat3('horizonSun', this.sunOnPlanet.x, this.sunOnPlanet.y, this.sunOnPlanet.z);
    ubo.updateFloat3('horizonSunScene', this.sun.x, this.sun.y, this.sun.z);
    ubo.updateFloat('horizonSoft', HORIZON_SUN_SINE);
  }

  override getCustomCode(shaderType: string, shaderLanguage: ShaderLanguage = ShaderLanguage.GLSL): { [pointName: string]: string } | null {
    const code = selectHorizonCode(shaderLanguage === ShaderLanguage.WGSL ? 'webgpu' : 'webgl2');
    if (shaderType === 'vertex') return { CUSTOM_VERTEX_DEFINITIONS: code.vertexDefinitions, CUSTOM_VERTEX_MAIN_END: code.vertex };
    const points: { [pointName: string]: string } = { CUSTOM_FRAGMENT_DEFINITIONS: code.fragmentDefinitions };
    for (let x = 0; x < LIGHTS; x++) points[`CUSTOM_LIGHT${x}_COLOR`] = code.light(x);
    return points;
  }
}

export function createHorizonShadowsOn(
  scene: Scene,
  o: { isTileMaterial: (m: object) => boolean; root: TransformNode; directions: number; warn: (name: string) => void },
): HorizonShadowsHandle {
  const shared: Shared = { root: o.root, directions: o.directions, warn: o.warn, warned: false };
  const plugins: HorizonShadowsPlugin[] = [];
  const arrivals = materialArrivals(scene);
  const attach = () =>
    arrivals.take((m) => {
      if (!o.isTileMaterial(m) || m.pluginManager?.getPlugin(PLUGIN_NAME)) return;
      const kind = m.getClassName();
      if (kind !== 'StandardMaterial' && kind !== 'PBRMaterial') return;
      plugins.push(new HorizonShadowsPlugin(m, shared));
    });
  attach();
  return {
    update: attach,
    dispose() {
      arrivals.dispose();
      for (const p of plugins) p.isEnabled = false;
      plugins.length = 0;
    },
  };
}
