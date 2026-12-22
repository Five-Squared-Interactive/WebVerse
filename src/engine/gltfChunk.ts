// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * glTF loader chunk — SECONDARY shader-import manifest.
 *
 * This module is a REGISTERED MANIFEST MODULE (see MANIFEST_MODULES in
 * tooling/check-shader-imports.mjs) and the ONLY legal import site for
 * `@babylonjs/loaders/...` specifiers and the PBR shader side-effects. It is
 * loaded EXCLUSIVELY via dynamic `import()` (lint rule 3: a static import of
 * this module from anywhere would silently pull the glTF loader + PBR stack
 * into the main bundle and blow its budget) — only when a world actually contains
 * mesh entities with external resources. Worlds of pure primitives never
 * fetch this chunk (e2e asserts both directions).
 *
 * Same invariant as src/engine/shaderImports.ts: the
 * glTF loader materializes PBRMaterial instances, and tree-shaken Babylon
 * does NOT bundle their shaders — without the side-effect imports below the
 * failure is the blank-screen / `.vite/deps/*.fragment-*.js` 404 class,
 * which e2e CANNOT red-green (headless passes by luck via warm caches).
 * Every shader/loader specifier here is mirrored in `optimizeDeps.include`
 * in vite.config.ts; `npm run lint` fails when they drift.
 */

// PBR material — GLSL (WebGL2 path; the loader default-materializes PBR).
import '@babylonjs/core/Shaders/pbr.vertex';
import '@babylonjs/core/Shaders/pbr.fragment';

// glTF scene-loader plugin registration (side-effect) + the 2.0 loader with
// its KHR/EXT extensions (side-effect). Scoped imports only — the
// `@babylonjs/loaders` barrel drags OBJ/STL/splat and is banned by lint.
import '@babylonjs/loaders/glTF/glTFFileLoader';
import '@babylonjs/loaders/glTF/2.0';

import { registerGLTFExtension } from '@babylonjs/loaders/glTF/2.0/glTFLoaderExtensionRegistry';
import type { GLTFLoader } from '@babylonjs/loaders/glTF/2.0/glTFLoader';
import type { IGLTFLoaderExtension } from '@babylonjs/loaders/glTF/2.0/glTFLoaderExtension';
import { loadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import { shownEmission } from './emissionShown';
import { exemptUnlit, toneOf } from '../scene/environment/toneCurve';
import type { AssetContainer } from '@babylonjs/core/assetContainer';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import type { Material } from '@babylonjs/core/Materials/material';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Geometry } from '@babylonjs/core/Meshes/geometry';
import { Buffer } from '@babylonjs/core/Buffers/buffer';
import type { Scene } from '@babylonjs/core/scene';
import { WORLD_SKY, worldAccessOf } from '../net/worldRequests';
import type { PagedLevel } from '../scene/pagedGeometry/settings';
import type { PagedWorker } from '../scene/pagedGeometry/remote';

/**
 * PBR — WGSL (WebGPU path). Capability-gated exactly like
 * `loadWebGPUShaders` in shaderImports.ts: WGSL is dead weight for the
 * WebGL2 floor, so it stays a nested dynamic import awaited only when the
 * session's engine is WebGPU.
 */
export async function loadWebGPUPbrShaders(): Promise<void> {
  await Promise.all([
    import('@babylonjs/core/ShadersWGSL/pbr.vertex'),
    import('@babylonjs/core/ShadersWGSL/pbr.fragment'),
  ]);
}

/**
 * Load a glb from bytes already fetched by v4 (src/scene/loadProgress.ts
 * owns byte progress and failure semantics — the loader never sees a URL).
 * Returns the AssetContainer; the caller adds it to the scene and registers
 * ownership of its meshes/materials/textures with the EntityRegistry.
 */
/** Per-load behavior switches (the VEML 4.0 lighting profile). */
export interface LoadGlbOptions {
  /**
   * When true (the world declared `<profile>lighting</profile>`, §10 /
   * specs/veml/profiles/lighting.md), the glb's KHR_lights_punctual lights are
   * KEPT — `container.lights` survives and addAllToScene delivers them. The
   * embedded-IBL rejection below is NOT conditional: the profile is bounded to
   * punctual lights, so EXT_lights_image_based stays stripped either way.
   */
  honorEmbeddedLights?: boolean;
  /**
   * Receives the parsed glTF JSON, so the caller can read extensions
   * the loader does not act on (KHR_audio_emitter, src/scene/gltfAudio.ts).
   */
  onGltfJson?: (json: unknown) => void;
  /**
   * The URL the bytes were fetched from. The glb's images and buffers linked
   * by a relative uri are fetched from beside it, resolved to absolute URLs
   * first: the loader refuses a uri with `..` in it, and keys a picture's
   * texture by its URL, so the same picture linked from two folders is one
   * texture rather than two.
   */
  baseUrl?: string;
  /**
   * Where the glb's linked pictures are fetched from, shared by every load
   * given the same one, so a picture many glbs link is fetched once.
   */
  pictures?: LinkedPictures;
  /**
   * Present, a primitive that carries paged geometry is drawn from its pages
   * once enough of them have come. `level` is the visitor's quality level and
   * `detailError` what the world asks through `view.detail-error`, both read
   * as they are needed, since either may change; each mesh that stands in for
   * the glb's own is handed to `onMesh`. Absent, the glb's own geometry is
   * all that is drawn. Needs `baseUrl`. `worker` makes the worker the
   * choosing is done on, in place of the shell's own.
   */
  paged?: { level(): PagedLevel; detailError?(): string | null | undefined; onMesh?: (mesh: AbstractMesh) => void; worker?: () => Promise<PagedWorker> };
  /**
   * True for a planet's terrain: a primitive's horizon attributes
   * (`_HORIZON_0` and on, planet profile, "Horizon data") are read into
   * vertex data of their own. Elsewhere they are left unread.
   */
  horizon?: boolean;
}

/**
 * A session's linked pictures, by absolute URL: each one fetched once and its
 * bytes kept for the session. The texture is already shared without this —
 * the loader names a linked picture's texture by its URL and Babylon's engine
 * reuses a loaded texture of the same name, counting its users — but the
 * loader still fetched the bytes again for every glb that links them.
 * Keeping the bytes, not the texture, leaves texture lifetime to that count:
 * a picture's texture goes when the last glb using it is disposed, and comes
 * back from the kept bytes if a later glb links it again. A world links few
 * pictures, and pictures are small, so the bytes stay bounded.
 */
export interface LinkedPictures {
  get(url: string): Promise<Uint8Array>;
}

/** Linked pictures fetched by `fetchBytes`; a fetch that fails is forgotten, so the next glb asks again. */
export function createLinkedPictures(fetchBytes: (url: string) => Promise<Uint8Array>): LinkedPictures {
  const byUrl = new Map<string, Promise<Uint8Array>>();
  return {
    get(url) {
      let bytes = byUrl.get(url);
      if (!bytes) {
        bytes = fetchBytes(url);
        byUrl.set(url, bytes);
        bytes.catch(() => byUrl.delete(url));
      }
      // A copy each time: a texture decoder may take the buffer it is given (a
      // worker transfer detaches it), and the kept bytes must outlive that.
      return bytes.then((b) => b.slice());
    },
  };
}

/**
 * The loader extension that fetches every file a glb links (a picture, a
 * buffer). Left to itself the loader asks the browser for them, and the
 * browser attaches the page's cookies; here each is asked for as the scene's
 * world may ask (src/net/worldRequests.ts), and a load's linked images are
 * served from its `pictures` when it has them. A `data:` uri is the glb's own
 * bytes and stays the loader's.
 */
const LINKED_PICTURES = 'webverse_linked_pictures';

registerGLTFExtension(LINKED_PICTURES, false, (loader: GLTFLoader): IGLTFLoaderExtension => {
  const options = (loader.parent.extensionOptions as Record<string, { pictures?: LinkedPictures } | undefined>)[LINKED_PICTURES];
  const pictures = options?.pictures;
  const linked = async (uri: string): Promise<Uint8Array> => {
    const response = await worldAccessOf(loader.babylonScene).fetch(uri);
    if (!response.ok) throw new Error(`${uri}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  return {
    name: LINKED_PICTURES,
    enabled: true,
    dispose: () => {},
    _loadUriAsync: (context, _property, uri) =>
      uri.startsWith('data:') ? null : pictures && context.startsWith('/images/') ? pictures.get(uri) : linked(uri),
  };
});

/**
 * Baked light. A glb material may name, in its extras, a picture of the
 * light that falls on it:
 *
 *   "extras": { "veml_lightmap": "lounge_light.png", "veml_lightmap_intensity": 4 }
 *
 * `veml_lightmap` is a PNG, JPEG or WebP beside the glb, addressed like any
 * picture a glb links, and laid out on the material's second UV set
 * (TEXCOORD_1). It holds light only, with no surface colour in it, stored as a
 * colour picture is (sRGB). `veml_lightmap_intensity` multiplies it, so an
 * 8-bit picture can hold light brighter than 1; it is 1 when absent or not a
 * positive number. The names follow the other marks an exporter leaves on a
 * material (`veml_glazing`), which are the custom properties it keeps.
 *
 * The surface's own colour answers to that light exactly as it answers to a
 * lamp's diffuse light: sharp detail comes from the material's own pictures,
 * soft light from this one. Lamps in the scene still add on top, and
 * reflections are untouched. An unlit material takes none.
 */
export interface BakedLightUse {
  /** Index of the glTF texture holding the light. */
  texture: number;
  intensity: number;
}

interface BakedLightJson {
  images?: { uri?: string }[];
  textures?: { source?: number }[];
  materials?: { extras?: Record<string, unknown>; extensions?: Record<string, unknown> }[];
}

/**
 * Writes the pictures `veml_lightmap` extras name into a glTF's own lists, so the
 * loader fetches and keeps them as it does every other picture the glb links:
 * one image per file, one texture per file and strength. Returns, by material
 * index, the texture each such material uses.
 */
export function declareBakedLight(json: unknown): Map<number, BakedLightUse> {
  const gltf = json as BakedLightJson;
  const uses = new Map<number, BakedLightUse>();
  const imageOf = new Map<string, number>();
  const textureOf = new Map<string, number>();
  (gltf.materials ?? []).forEach((material, index) => {
    const uri = material.extras?.['veml_lightmap'];
    if (typeof uri !== 'string' || uri === '' || material.extensions?.['KHR_materials_unlit']) return;
    const stated = material.extras?.['veml_lightmap_intensity'];
    const intensity = typeof stated === 'number' && Number.isFinite(stated) && stated > 0 ? stated : 1;
    let image = imageOf.get(uri);
    if (image === undefined) {
      const images = (gltf.images ??= []);
      image = images.push({ uri }) - 1;
      imageOf.set(uri, image);
    }
    const key = `${image}@${intensity}`;
    let texture = textureOf.get(key);
    if (texture === undefined) {
      const textures = (gltf.textures ??= []);
      texture = textures.push({ source: image }) - 1;
      textureOf.set(key, texture);
    }
    uses.set(index, { texture, intensity });
  });
  return uses;
}

/**
 * Makes a material's lightmap mean "light falling on the surface". The engine
 * offers two readings and neither is that: one multiplies everything the
 * material draws, reflections included, and the other adds the picture to the
 * finished colour without the surface's own colour. Here the light, times the
 * surface colour, joins the diffuse light, and the engine's own addition is
 * given nothing to add.
 */
class BakedLightPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, 'BakedLight', 200);
    this._enable(true);
  }
  override getClassName(): string {
    return 'BakedLightPlugin';
  }
  override isCompatible(): boolean {
    return true;
  }
  override getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): Record<string, string> | null {
    if (shaderType !== 'fragment') return null;
    const zero = shaderLanguage === ShaderLanguage.WGSL ? 'vec4f(0.)' : 'vec4(0.)';
    return {
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
#if defined(LIGHTMAP) && !defined(USELIGHTMAPASSHADOWMAP) && !defined(UNLIT)
finalDiffuse += surfaceAlbedo.rgb * lightmapColor.rgb;
lightmapColor = ${zero};
#endif
`,
    };
  }
}

const BAKED_LIGHT = 'webverse_baked_light';

registerGLTFExtension(BAKED_LIGHT, false, (loader: GLTFLoader): IGLTFLoaderExtension => {
  const options = (loader.parent.extensionOptions as Record<string, { uses?: Map<number, BakedLightUse> } | undefined>)[BAKED_LIGHT];
  const uses = options?.uses;
  // One texture per glTF texture for the whole load, so materials sharing a picture share it.
  const loaded = new Map<number, Promise<BaseTexture | null>>();
  const textureFor = (use: BakedLightUse): Promise<BaseTexture | null> => {
    let pending = loaded.get(use.texture);
    if (!pending) {
      let made: BaseTexture | null = null;
      pending = loader
        .loadTextureInfoAsync(`/textures/${use.texture}`, { index: use.texture, texCoord: 1 }, (texture) => {
          made = texture;
        })
        .then((texture) => {
          texture.level = use.intensity;
          return texture as BaseTexture;
        })
        .catch((error: unknown) => {
          // The model is worth having without its baked light.
          console.warn(`[webverse] baked light not loaded: ${error instanceof Error ? error.message : String(error)}`);
          made?.dispose();
          return null;
        });
      loaded.set(use.texture, pending);
    }
    return pending;
  };
  return {
    name: BAKED_LIGHT,
    enabled: true,
    dispose: () => loaded.clear(),
    loadMaterialPropertiesAsync: (context, material, babylonMaterial) => {
      const use = uses?.get((material as { index: number }).index);
      if (!use || babylonMaterial.getClassName() !== 'PBRMaterial') return null;
      const lit = babylonMaterial as unknown as { lightmapTexture: BaseTexture | null; useLightmapAsShadowmap: boolean };
      return Promise.all([
        loader.loadMaterialPropertiesAsync(context, material, babylonMaterial),
        textureFor(use).then((texture) => {
          if (!texture) return;
          lit.lightmapTexture = texture;
          lit.useLightmapAsShadowmap = false;
          if (!babylonMaterial.pluginManager?.getPlugin('BakedLight')) new BakedLightPlugin(babylonMaterial);
        }),
      ]).then(() => undefined);
    },
  };
});

/** A glTF's relative image and buffer uris as absolute URLs against `base`; data URIs, and a base that is not a URL, left as they are. */
function resolveLinkedUris(json: unknown, base: string): void {
  let root: URL;
  try {
    root = new URL(base, globalThis.location?.href);
  } catch {
    return;
  }
  const gltf = json as { images?: { uri?: string }[]; buffers?: { uri?: string }[] };
  for (const item of [...(gltf.images ?? []), ...(gltf.buffers ?? [])]) {
    if (!item.uri || item.uri.startsWith('data:')) continue;
    item.uri = new URL(item.uri, root).href;
  }
}

/**
 * Photometric normalization for honored KHR_lights_punctual point/spot
 * lights. The glTF spec carries them in CANDELA (Blender's exporter:
 * watts × 683lm/W ÷ 4π sr — a 400 W bulb ≈ 21,700 cd); Babylon's loader
 * applies that value RAW with FALLOFF_GLTF (KHR_lights_punctual.pure.js) and
 * the shell has no camera exposure/tone mapping, so real-world bulbs blow the
 * frame to white. 1/683 (the luminous-efficacy constant) recovers watt-scale
 * numbers; the extra ×2 is EMPIRICAL, tuned on the living-room corpus scene
 * against its Blender reference — 1/683 read a stop too dim, 2/683 matches.
 * Revisit when the shell grows a real exposure/tone-mapping pipeline.
 */
export const PUNCTUAL_CANDELA_TO_BABYLON = 2 / 683;

/**
 * The same normalization for honored DIRECTIONAL lights, which were left raw
 * on the belief that lux values are already small. They are not: Blender's
 * exporter writes a sun's strength in LUX as strength × 683, so an ordinary
 * sun at 3.5 arrives as 2390.5 and saturates every surface facing it. A
 * published outdoor scene rendered pure white at sun 3.5, at 1.2 and still at
 * 0.3, with correct shading only on the faces turned away.
 *
 * 1/683 is the luminous-efficacy constant alone, which recovers the strength
 * the scene was authored at. No empirical factor rides along, and this is a
 * SEPARATE constant from the point/spot one deliberately: candela carries a
 * 4π solid angle that lux does not, so the two cannot share a divisor even
 * though both start from 683.
 */
export const DIRECTIONAL_LUX_TO_BABYLON = 1 / 683;

/** Whether a glb lists KHR_texture_basisu (KTX2 textures) among the extensions it uses. */
export function usesBasisu(bytes: ArrayBuffer): boolean {
  try {
    const dv = new DataView(bytes);
    if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) return false;
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, dv.getUint32(12, true)))) as { extensionsUsed?: unknown };
    return Array.isArray(json.extensionsUsed) && json.extensionsUsed.includes('KHR_texture_basisu');
  } catch {
    return false;
  }
}

export async function loadGlbContainer(
  bytes: ArrayBuffer,
  scene: Scene,
  name: string,
  engineKind?: string,
  options?: LoadGlbOptions,
): Promise<AssetContainer> {
  if (engineKind === 'webgpu') {
    await loadWebGPUPbrShaders();
  }
  // KTX2 (Basis) textures are decoded from this app's own files, never a third party's: a model that uses them
  // points the decoder there first (ktx2Local.ts), and no other model fetches any of it.
  if (usesBasisu(bytes)) await import('./ktx2Local');
  // Conformance E.9: the WORLD owns lighting — a glb's embedded lights
  // (KHR_lights_punctual) and environment/IBL extensions (EXT_lights_image_based)
  // are IGNORED on import. The `@babylonjs/loaders/glTF/2.0` side-effect import
  // above registers ALL 2.0 extensions, so Babylon would otherwise materialize an
  // embedded light into `AssetContainer.lights` (added to the scene by the
  // caller's `container.addAllToScene()`) and an embedded IBL into
  // `scene.environmentTexture`. The shell strips both so the world's declared
  // environment (neutral/panorama IBL + the default lighting profile) stays
  // the ONLY light source. Other glTF importers commonly bring
  // KHR_lights_punctual in as scene lights; this is a deliberate difference.
  // EXCEPTION: a world that declared the VEML 4.0 `lighting` profile has
  // opted in — its punctual lights are the point, so the light strip is skipped.
  const priorEnvironmentTexture = scene.environmentTexture;
  // Filled when the glb is parsed, read as its materials load.
  const bakedLight = new Map<number, BakedLightUse>();
  // Filled as the glb's primitives load: the ones that carry paged geometry.
  const pagedFound: PagedPrimitive[] = [];
  const container = await loadAssetContainerAsync(new Uint8Array(bytes), scene, {
    pluginExtension: '.glb',
    name,
    pluginOptions: {
      gltf: {
        extensionOptions: {
          [BAKED_LIGHT]: { uses: bakedLight },
          [PAGED_GEOMETRY]: { found: pagedFound },
          ...(options?.horizon ? { [PLANET_HORIZON]: { on: true } } : {}),
          ...(options?.pictures ? { [LINKED_PICTURES]: { pictures: options.pictures } } : {}),
        },
        onParsed: (data: { json: unknown }) => {
          // Before the uris are resolved, so a baked light's picture is found beside the glb too.
          for (const [material, use] of declareBakedLight(data.json)) bakedLight.set(material, use);
          if (options?.baseUrl) resolveLinkedUris(data.json, options.baseUrl);
          options?.onGltfJson?.(data.json);
        },
      },
    },
  });
  // (i) Reject embedded lights (unless the lighting profile honored them):
  // dispose + empty so addAllToScene cannot add them to the scene. They never
  // entered the scene or the EntityRegistry, so there is no churn/disposal
  // impact — the container's meshes/materials/textures are untouched and
  // register/dispose exactly as before.
  if (!options?.honorEmbeddedLights) {
    for (const light of container.lights) {
      light.dispose();
    }
    container.lights.length = 0;
  } else {
    // Photometric → Babylon scale: candela for point/spot, lux for a sun.
    // Two divisors because the units differ; see both constants.
    for (const light of container.lights) {
      const typeName = light.getClassName();
      if (typeName === 'PointLight' || typeName === 'SpotLight') {
        light.intensity *= PUNCTUAL_CANDELA_TO_BABYLON;
      } else if (typeName === 'DirectionalLight') {
        light.intensity *= DIRECTIONAL_LUX_TO_BABYLON;
      }
    }
  }
  // (ii) Reject an embedded environment/IBL: if the loader replaced the scene's
  // environment texture (an EXT_lights_image_based glb), dispose the loader's
  // texture and restore the world's IBL — the world's environment must remain the
  // only environment texture. The world's own sky can arrive while a glb loads
  // (its picture is fetched behind the world); that one is marked and stays.
  if (scene.environmentTexture !== priorEnvironmentTexture && !scene.environmentTexture?.metadata?.[WORLD_SKY]) {
    scene.environmentTexture?.dispose();
    scene.environmentTexture = priorEnvironmentTexture;
  }
  // A material the loader marked unlit shows its picture as painted: it is drawn through no tone curve.
  exemptUnlit(scene, container.materials);
  // A glow stronger than the screen's white is brought to the top with its colour kept (emissionShown.ts), where
  // painted as it stands it would be cut off to flat white; under a tone curve the curve does it.
  const toned = toneOf(scene) !== 'none';
  for (const material of container.materials) {
    const glow = material as unknown as { emissiveColor?: { r: number; g: number; b: number; set(r: number, g: number, b: number): unknown }; emissiveIntensity?: number };
    if (!glow.emissiveColor || typeof glow.emissiveIntensity !== 'number') continue;
    const shown = shownEmission(glow.emissiveColor, glow.emissiveIntensity, toned);
    if (shown.intensity === glow.emissiveIntensity) continue;
    glow.emissiveColor.set(shown.color.r, shown.color.g, shown.color.b);
    glow.emissiveIntensity = shown.intensity;
  }
  if (pagedFound.length > 0 && options?.paged && options.baseUrl) startPagedGeometry(scene, pagedFound, options.baseUrl, options.paged);
  for (const mesh of container.meshes) if (!madeOfTriangles(mesh)) holdNotSolid(mesh);
  return container;
}

/** As much of a mesh as says what it is made of. */
interface DrawnMesh {
  material?: { fillMode?: number } | null;
  subMeshes?: ReadonlyArray<{ indexCount: number }> | null;
}

/**
 * Whether a mesh is made of triangles, which is what walking collides with. A primitive drawn as points or
 * lines is not (the engine's fill modes 2 to 6: points, a point list, a line list, a line loop, a line strip),
 * and neither is a mesh any part of which has an index count that is not a multiple of three. A mesh with
 * nothing to draw is left as one that is.
 */
export function madeOfTriangles(mesh: DrawnMesh): boolean {
  const fill = mesh.material?.fillMode;
  if (typeof fill === 'number' && fill >= 2 && fill <= 6) return false;
  return !mesh.subMeshes?.some((part) => part.indexCount % 3 !== 0);
}

/**
 * Makes a mesh one that cannot be made solid. The walking collider reads every solid mesh three indices at a
 * time; given lines or points it reads an index that is not there and throws inside the frame, which stops the
 * picture. Everything that makes an entity's meshes solid (the document, a script, a level coming back into
 * use) sets the engine's own flag on the mesh, so the flag is held here, on the mesh itself, where every one of
 * them meets it.
 */
function holdNotSolid(mesh: object): void {
  Object.defineProperty(mesh, 'checkCollisions', { configurable: true, get: () => false, set: () => {} });
}

/**
 * A planet's horizon data (specs/veml/profiles/planet.md, "Horizon data"). A
 * terrain tile's primitive may carry `_HORIZON_0`, `_HORIZON_1` and on: four
 * compass directions a set, in two, four or eight sets, each a VEC4 of
 * floats or of normalized unsigned bytes or shorts, one for every vertex.
 * The loader reads no attribute it does not know, so they are read here,
 * as numbers from 0 to 1, into one buffer the mesh draws from under the
 * names `horizon0`, `horizon1` and on. Sets that are not as the profile has
 * them are left unread, with a warning, and the tile loads as any other.
 */
const PLANET_HORIZON = 'webverse_planet_horizon';
const HORIZON_ATTRIBUTE = /^_HORIZON_(\d+)$/;

interface HorizonAccessor {
  index: number;
  type?: string;
  componentType?: number;
  normalized?: boolean;
  count?: number;
}

/** The accessors of a primitive's horizon sets, in order; null where they are not as the profile has them. */
function horizonSets(accessors: readonly HorizonAccessor[] | undefined, attributes: Record<string, number>): HorizonAccessor[] | null {
  const named = Object.keys(attributes).filter((name) => HORIZON_ATTRIBUTE.test(name));
  if (named.length !== 2 && named.length !== 4 && named.length !== 8) return null;
  const vertices = accessors?.[attributes['POSITION'] ?? -1]?.count;
  const sets: HorizonAccessor[] = [];
  for (let k = 0; k < named.length; k++) {
    const a = accessors?.[attributes[`_HORIZON_${k}`] ?? -1];
    const whole = a?.componentType === 5126 || ((a?.componentType === 5121 || a?.componentType === 5123) && a.normalized === true);
    if (!a || a.type !== 'VEC4' || !whole || a.count !== vertices) return null;
    sets.push(a);
  }
  return sets;
}

registerGLTFExtension(PLANET_HORIZON, false, (loader: GLTFLoader): IGLTFLoaderExtension => {
  const on = (loader.parent.extensionOptions as Record<string, { on?: boolean } | undefined>)[PLANET_HORIZON]?.on === true;
  const inner = loader as unknown as { _loadVertexDataAsync(context: string, primitive: unknown, mesh: unknown): Promise<Geometry> };
  return {
    name: PLANET_HORIZON,
    enabled: on,
    dispose: () => {},
    _loadVertexDataAsync: (context, primitive, babylonMesh) => {
      const attributes = (primitive.attributes ?? {}) as Record<string, number>;
      if (!Object.keys(attributes).some((name) => HORIZON_ATTRIBUTE.test(name))) return null;
      // The loader's own reading of the primitive; this extension is not asked again while it runs.
      const geometry = inner._loadVertexDataAsync(context, primitive, babylonMesh);
      const sets = horizonSets(loader.gltf.accessors as HorizonAccessor[] | undefined, attributes);
      if (!sets) {
        console.warn(`[webverse] veml:planet:horizon-invalid: ${babylonMesh.name}`);
        return geometry;
      }
      return geometry.then(async (made) => {
        const read = await Promise.all(sets.map((a) => loader._loadFloatAccessorAsync(`/accessors/${a.index}`, a as Parameters<GLTFLoader['_loadFloatAccessorAsync']>[1])));
        const count = sets[0]!.count ?? 0;
        const width = 4 * sets.length;
        const all = new Float32Array(count * width);
        read.forEach((values, k) => {
          for (let i = 0; i < count; i++) for (let c = 0; c < 4; c++) all[i * width + k * 4 + c] = values[i * 4 + c]!;
        });
        // One buffer for every set: an engine draws a mesh from only so many buffers.
        const buffer = new Buffer(loader.babylonScene.getEngine(), all, false, width);
        sets.forEach((_, k) => made.setVerticesBuffer(buffer.createVertexBuffer(`horizon${k}`, k * 4, 4)));
        return made;
      });
    },
  };
});

/**
 * Paged geometry (specs/asset-pipeline/paged-geometry-v0.md). A primitive may
 * carry an extension saying that its geometry here is a reduced version and
 * where the pages holding the rest are. This extension only notes which mesh
 * the loader made for each such primitive; drawing from the pages is a chunk
 * of its own, fetched when a glb has one.
 */
const PAGED_GEOMETRY = 'VEML_paged_geometry';

interface PagedPrimitive {
  mesh: AbstractMesh;
  extension: unknown;
}

registerGLTFExtension(PAGED_GEOMETRY, true, (loader: GLTFLoader): IGLTFLoaderExtension => {
  const found = (loader.parent.extensionOptions as Record<string, { found?: PagedPrimitive[] } | undefined>)[PAGED_GEOMETRY]?.found;
  return {
    name: PAGED_GEOMETRY,
    enabled: true,
    dispose: () => {},
    _loadMeshPrimitiveAsync: (context, name, node, mesh, primitive, assign) => {
      const extension = (primitive.extensions as Record<string, unknown> | undefined)?.[PAGED_GEOMETRY];
      if (!found || extension === undefined) return null;
      return loader._loadMeshPrimitiveAsync(context, name, node, mesh, primitive, (babylonMesh) => {
        // A mesh drawn as an instance of another shares that one's geometry: it is left as the glb has it.
        if (babylonMesh.getClassName() === 'Mesh') found.push({ mesh: babylonMesh, extension });
        assign(babylonMesh);
      });
    },
  };
});

/**
 * Begins drawing each paged primitive from its pages. Nothing waits on it:
 * the glb's own geometry is on screen meanwhile, and stays if this fails.
 * It ends by itself when the glb's mesh is disposed.
 */
function startPagedGeometry(scene: Scene, found: PagedPrimitive[], baseUrl: string, paged: NonNullable<LoadGlbOptions['paged']>): void {
  void Promise.all([import('../scene/pagedGeometry/attach'), import('../scene/pagedGeometry/settings')])
    .then(async ([{ attachPagedGeometry }, { pagedSettings, askedDetailError }]) => {
      const access = worldAccessOf(scene);
      for (const { mesh, extension } of found) {
        await attachPagedGeometry(scene, mesh, extension, {
          baseUrl,
          fetch: (url) => access.fetch(url),
          // The world's word where it has one, the shell's default for the visitor's level where it has not.
          threshold: () => askedDetailError(paged.detailError?.()) ?? pagedSettings(paged.level()).threshold,
          limit: pagedSettings(paged.level()).limit,
          onMesh: paged.onMesh,
          // The choosing on a worker, so that it costs no frame. Where one cannot be made it is done here.
          worker: paged.worker ?? (() => import('../scene/pagedGeometry/spawn').then((m) => m.spawnPagedWorker())),
          warn: (message) => console.warn(`[webverse] ${message}`),
        });
      }
    })
    .catch((err: unknown) => console.warn(`[webverse] paged geometry left alone: ${err instanceof Error ? err.message : String(err)}`));
}

/** The module shape buildWorld consumes (injectable for unit tests). */
export type GltfChunkModule = {
  loadGlbContainer: typeof loadGlbContainer;
  /** Optional so a test's stand-in chunk need not provide it; without it every glb fetches its own pictures. */
  createLinkedPictures?: typeof createLinkedPictures;
};
