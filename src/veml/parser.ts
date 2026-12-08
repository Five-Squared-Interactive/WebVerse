// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * VEML 3.x parser (conformance clauses A.1–A.10).
 *
 * DOMParser + hand-written mapping into the typed document model.
 * One-way parse; zero Babylon imports; main-bundle code (written
 * size-consciously — the bundle budget has little headroom).
 *
 * Wire reality (conformance A.3): the dominant real-world document declares
 * NO xmlns at all yet still uses `xsi:type` — an undeclared prefix is a fatal
 * XML namespace error in DOMParser. So we scan the raw text for the root open
 * tag and inject `xmlns:xsi` if absent. Version classification then reads the
 * DOM root's namespaceURI:
 * 3.0 and 3.1 are accepted, no namespace is accepted as the current schema
 * ('none'), and any OTHER declared namespace is a load error naming the found
 * namespace and the supported ones.
 *
 * Leniency (A.7/A.8): existing 3.x worlds were written for a .NET
 * XmlSerializer reader, which neither enforces minOccurs nor rejects unknown
 * content, so the parser matches that leniency rather than the XSD.
 * Missing elements yield absent fields; unknown elements/attributes emit
 * capability warnings and parsing continues. The warnings are additive
 * reporting: the parse result is the same as if they were silently ignored.
 *
 * Note on absent optional fields: they are assigned `undefined` rather than
 * omitted (equivalent under this tsconfig; JSON/structured-clone drops them).
 */

import type {
  VemlBackground,
  VemlControlFlags,
  VemlDeclaredVersion,
  VemlDocument,
  VemlEntity,
  VemlEntityBase,
  VemlEnvironment,
  VemlLink,
  VemlLiteProceduralSky,
  VemlLocomotion,
  VemlMetadata,
  VemlPlacementSocket,
  VemlQuaternion,
  VemlResourceRef,
  VemlTransform,
  VemlVec2,
  VemlVec3,
} from './documentModel';
import {
  DEFAULT_POSITION,
  DEFAULT_POSITION_PERCENT,
  DEFAULT_ROTATION,
  DEFAULT_SCALE,
  DEFAULT_SIZE,
  DEFAULT_SIZE_PERCENT,
  VEML_ENTITY_TYPES,
} from './documentModel';
import { followableWorldUri, resolveWorldUri } from './uriResolve';

export const VEML_NAMESPACE_3_0 = 'http://www.fivesqd.com/schemas/veml/3.0';
export const VEML_NAMESPACE_3_1 = 'http://www.fivesqd.com/schemas/veml/3.1';
export const SUPPORTED_VEML_NAMESPACES = [VEML_NAMESPACE_3_0, VEML_NAMESPACE_3_1] as const;
const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';

// ---------------------------------------------------------------------------
// Parse report — the contract the capability registry and the error surface
// consume. Keep shapes stable.
// ---------------------------------------------------------------------------

export interface VemlParseError {
  kind: 'fetch' | 'malformed-xml' | 'not-veml' | 'unsupported-namespace' | 'served-html' | 'refused';
  message: string;
  url?: string;
  /**
   * `refused` is set by the session and never raised here: the page does not
   * open worlds from the address's origin. The message says which address and
   * which origins the page does open, in words for the visitor.
   */
  /**
   * `served-html` is set by loadWorld and never raised here, because only the
   * fetch layer sees a content-type. It means the address answered with a web
   * page rather than a world document — overwhelmingly a missing file behind
   * a dev server or a static host with SPA fallback, both of which reply 200
   * with their own shell.
   */
  /**
   * `fetch` kind only — set by loadWorld, never here:
   * `http` = the server answered with an error status; `network` = the fetch
   * rejected before a response existed (offline, DNS, or a cross-origin
   * server without CORS headers — the error card's CORS-hint signal).
   */
  phase?: 'network' | 'http' | 'integrity';
}

export interface VemlParseWarning {
  kind:
    | 'unknown-element'
    | 'unknown-attribute'
    | 'unknown-entity-type'
    | 'unknown-transform-type'
    | 'invalid-attribute-value'
    /** A veml:<section>:<slug> diagnostic surfaced by the 4.0
     *  path (packages/veml-parse), or a shell-local `veml:4.0-port:*` note
     *  for a 4.0 surface the shell defers. `name` carries the id, `path`
     *  the detail. */
    | 'diagnostic';
  /** The offending element/attribute/type name as found on the wire. */
  name: string;
  /** Locates the node, e.g. `environment > entity[2] > entity[0]`. */
  path: string;
}

export interface VemlParseReport {
  url: string;
  /** null when the document failed before/at version classification. */
  declaredVersion: VemlDeclaredVersion | null;
  errors: VemlParseError[];
  warnings: VemlParseWarning[];
}

export type VemlParseResult =
  | { ok: true; document: VemlDocument; report: VemlParseReport }
  | { ok: false; report: VemlParseReport };

// ---------------------------------------------------------------------------
// Root-tag scan + xmlns:xsi normalization (A.3).
// ---------------------------------------------------------------------------

/** Find the root element's open tag (start/end indices), skipping XML decl, comments, PIs, DOCTYPE. */
function scanRootTag(text: string): { start: number; end: number } | null {
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) return null;
    let skipTo: number;
    if (text.startsWith('<?', lt)) skipTo = text.indexOf('?>', lt) + 2;
    else if (text.startsWith('<!--', lt)) skipTo = text.indexOf('-->', lt) + 3;
    else if (text.startsWith('<!', lt)) skipTo = text.indexOf('>', lt) + 1;
    else {
      // Quote-aware end-of-tag scan: '>' is legal inside attribute values
      // (<veml note="a>b">) and must not terminate the open tag there.
      let quote: string | null = null;
      for (let j = lt + 1; j < text.length; j++) {
        const ch = text[j];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') return { start: lt, end: j };
      }
      return null;
    }
    if (skipTo < lt) return null; // unterminated construct
    i = skipTo;
  }
  return null;
}

/**
 * Inject `xmlns:xsi` into the root open tag when absent — the minimum needed
 * for `xsi:type` to parse. The tag is found by scanning rather than by a
 * literal `<veml>` replacement, so roots that carry attributes are handled
 * too.
 */
function normalizeRootTag(text: string): string {
  const scan = scanRootTag(text);
  if (!scan || /xmlns:xsi\s*=/.test(text.slice(scan.start, scan.end + 1))) return text;
  const selfClosing = text[scan.end - 1] === '/';
  const insertAt = scan.end - (selfClosing ? 1 : 0);
  return text.slice(0, insertAt) + ` xmlns:xsi="${XSI_NS}"` + text.slice(insertAt);
}

// ---------------------------------------------------------------------------
// DOM helpers — all matching is by localName so namespaced (qualified) and
// namespace-less documents share one code path.
// ---------------------------------------------------------------------------

function elementChildren(el: Element): Element[] {
  return Array.from(el.children);
}

function childrenNamed(el: Element, name: string): Element[] {
  return elementChildren(el).filter((c) => c.localName === name);
}

function childNamed(el: Element, name: string): Element | undefined {
  return childrenNamed(el, name)[0];
}

function text(el: Element | undefined): string | undefined {
  return el ? (el.textContent ?? '').trim() : undefined;
}

function attr(el: Element, name: string): string | undefined {
  return el.getAttribute(name) ?? undefined;
}

/** Read `xsi:type`, tolerating both proper-namespace and raw-attribute forms; strip any prefix. */
function readXsiType(el: Element): string | undefined {
  // .NET XmlSerializer trims QName whitespace; mirror it (oracle parity).
  const value = (el.getAttributeNS(XSI_NS, 'type') ?? el.getAttribute('xsi:type'))?.trim();
  if (!value) return undefined;
  const colon = value.indexOf(':');
  return colon >= 0 ? value.slice(colon + 1) : value;
}

function parseNumber(raw: string | null | undefined, fallback: number): number {
  if (raw === null || raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseBool(raw: string | null | undefined, fallback: boolean): boolean {
  const v = raw?.trim().toLowerCase();
  return v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : fallback;
}

function optNum(el: Element | undefined): number | undefined {
  const t = text(el);
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function numAttr(el: Element, name: string): number | undefined {
  const raw = el.getAttribute(name);
  return raw === null ? undefined : parseNumber(raw, 0);
}

function boolAttr(el: Element, name: string): boolean | undefined {
  const raw = el.getAttribute(name);
  return raw === null ? undefined : parseBool(raw, false);
}

function vec3(el: Element | undefined, defaults: Readonly<VemlVec3>): VemlVec3 {
  return {
    x: parseNumber(el?.getAttribute('x'), defaults.x),
    y: parseNumber(el?.getAttribute('y'), defaults.y),
    z: parseNumber(el?.getAttribute('z'), defaults.z),
  };
}

function quat(el: Element | undefined): VemlQuaternion {
  return {
    x: parseNumber(el?.getAttribute('x'), DEFAULT_ROTATION.x),
    y: parseNumber(el?.getAttribute('y'), DEFAULT_ROTATION.y),
    z: parseNumber(el?.getAttribute('z'), DEFAULT_ROTATION.z),
    w: parseNumber(el?.getAttribute('w'), DEFAULT_ROTATION.w),
  };
}

function vec2(el: Element | undefined, defaults: Readonly<VemlVec2>): VemlVec2 {
  return {
    x: parseNumber(el?.getAttribute('x'), defaults.x),
    y: parseNumber(el?.getAttribute('y'), defaults.y),
  };
}

// ---------------------------------------------------------------------------
// Unknown-content detection (A.8).
// ---------------------------------------------------------------------------

class WarningSink {
  readonly warnings: VemlParseWarning[] = [];

  add(kind: VemlParseWarning['kind'], name: string, path: string): void {
    this.warnings.push({ kind, name, path });
  }

  /** Warn on element children whose localName is not in `expected`. */
  checkChildren(el: Element, expected: readonly string[], path: string): void {
    for (const child of elementChildren(el)) {
      if (!expected.includes(child.localName)) {
        this.add('unknown-element', child.localName, path);
      }
    }
  }

  /** Warn on attributes not in `expected` (xmlns/xsi machinery is never unknown). */
  checkAttributes(el: Element, expected: readonly string[], path: string): void {
    for (const a of Array.from(el.attributes)) {
      const name = a.name;
      if (name === 'xmlns' || name.startsWith('xmlns:') || name.startsWith('xsi:')) continue;
      if (a.namespaceURI === XSI_NS) continue;
      if (!expected.includes(a.localName)) this.add('unknown-attribute', name, path);
    }
  }
}

// ---------------------------------------------------------------------------
// Transforms (A.5, A.6).
// ---------------------------------------------------------------------------

function parseTransform(
  el: Element,
  path: string,
  sink: WarningSink,
): VemlTransform | undefined {
  const kind = readXsiType(el);
  sink.checkAttributes(
    el,
    kind === 'canvastransform'
      ? ['align-horizontal', 'align-vertical', 'stretch-to-parent']
      : [],
    path,
  );
  if (kind === 'scaletransform' || kind === 'sizetransform') {
    const sizeName = kind === 'scaletransform' ? 'scale' : 'size';
    sink.checkChildren(el, ['position', 'rotation', sizeName], path);
    const position = vec3(childNamed(el, 'position'), DEFAULT_POSITION);
    const rotation = quat(childNamed(el, 'rotation'));
    return kind === 'scaletransform'
      ? { kind, position, rotation, scale: vec3(childNamed(el, 'scale'), DEFAULT_SCALE) }
      : { kind, position, rotation, size: vec3(childNamed(el, 'size'), DEFAULT_SIZE) };
  }
  if (kind === 'canvastransform') {
    sink.checkChildren(el, ['position-percent', 'size-percent'], path);
    const alignH = attr(el, 'align-horizontal');
    const alignV = attr(el, 'align-vertical');
    return {
      kind,
      positionPercent: vec2(childNamed(el, 'position-percent'), DEFAULT_POSITION_PERCENT),
      sizePercent: vec2(childNamed(el, 'size-percent'), DEFAULT_SIZE_PERCENT),
      alignHorizontal: alignH as 'center' | 'left' | 'right' | undefined,
      alignVertical: alignV as 'center' | 'top' | 'bottom' | undefined,
      stretchToParent: boolAttr(el, 'stretch-to-parent'),
    };
  }
  // Missing or unrecognized transform xsi:type — warn, transform absent
  // (the XSD's abstract basetransform REQUIRES xsi:type; real corpus docs
  // that omit it exist, so this must not hard-fail).
  sink.add('unknown-transform-type', kind ?? '(missing xsi:type)', path);
  return undefined;
}

// ---------------------------------------------------------------------------
// Entities (A.5) — base slots + per-subtype payloads.
//
// The payloads are TABLE-DRIVEN (bundle size: a per-type switch minified ~2 KB
// gzip heavier). Each subtype maps model keys to wire names + a field kind; the
// unknown-element/-attribute allowlists are DERIVED from the same
// tables so they cannot drift. Kinds:
//   s  element text (optional)         n  element number (optional)
//   be element bool w/ default         ne element number w/ default
//   r  element URI ref (resolved)      rs repeated element URI refs
//   v3 element vec3 (optional)         q  element quaternion (optional)
//   as attr string                     aD attr string w/ default
//   an attr number                     ab attr bool
//   ar attr URI ref (resolved)         L  nested element list w/ sub-spec
// ---------------------------------------------------------------------------

// Exported: the HTML dialect front-end
// (src/veml/htmlDialect.ts) reuses this SAME field catalog so the two input
// syntaxes cannot drift — the dialect reads each `wire` name as an ATTRIBUTE
// rather than a child element, but the [key, wire, kind, dflt] table is
// single-source here. No behavior change; these were module-private.
export type FieldKind =
  | 's' | 'n' | 'be' | 'ne' | 'r' | 'rs' | 'v3' | 'q'
  | 'as' | 'aD' | 'an' | 'ab' | 'ar' | 'L';
export type FieldSpec = ReadonlyArray<
  readonly [key: string, wire: string, kind: FieldKind, dflt?: unknown]
>;

export const ATTR_KINDS: readonly FieldKind[] = ['as', 'aD', 'an', 'ab', 'ar'];

const MESH_FIELDS: FieldSpec = [
  ['meshName', 'mesh-name', 's'],
  ['meshResources', 'mesh-resource', 'rs'],
];
const PRIMITIVE_FIELDS: FieldSpec = [['color', 'color', 's']];

export const SUBTYPE_FIELDS: Record<string, FieldSpec> = {
  container: [], canvas: [], voxel: [], input: [], waterblocker: [],
  // `light` is an EMPTY type in the XSD; these child elements are a forward
  // extension matching what the VEML Blender plugin emits. Data-only (zero
  // Babylon).
  light: [
    ['lightType', 'light-type', 's'],
    ['color', 'color', 's'],
    ['intensity', 'intensity', 'n'],
    ['range', 'range', 'n'],
    ['spotAngle', 'spot-angle', 'n'],
    ['castShadows', 'cast-shadows', 'be', false],
    ['temperature', 'temperature', 'n'],
  ],
  mesh: MESH_FIELDS,
  audio: [
    ['audioFile', 'audio-file', 'r'],
    ['autoPlay', 'auto-play', 'be', true],
    ['loop', 'loop', 'be', true],
    ['priority', 'priority', 'ne', 0],
    ['volume', 'volume', 'ne', 1],
    ['pitch', 'pitch', 'ne', 0],
    ['stereoPan', 'stereo-pan', 'ne', 0],
  ],
  image: [['imageFile', 'image-file', 'r']],
  text: [
    ['text', 'text', 'as'],
    ['fontSize', 'font-size', 'an'],
    ['font', 'font', 'as'],
    ['color', 'color', 'as'],
    ['bold', 'bold', 'ab'],
    ['italic', 'italic', 'ab'],
    ['underline', 'underline', 'ab'],
    ['strikethrough', 'strikethrough', 'ab'],
    ['textAlignHorizontal', 'text-align-horizontal', 'as'],
    ['textAlignVertical', 'text-align-vertical', 'as'],
    ['textWrap', 'text-wrap', 'as'],
  ],
  button: [
    ['onClickEvent', 'on-click-event', 'as'],
    ['color', 'color', 'as'],
  ],
  html: [
    ['url', 'url', 'ar'],
    ['onMessage', 'on-message', 'as'],
  ],
  character: [
    ...MESH_FIELDS,
    ['meshOffset', 'mesh-offset', 'v3'],
    ['meshRotation', 'mesh-rotation', 'q'],
    ['labelOffset', 'label-offset', 'v3'],
  ],
  terrain: [
    ['layers', 'layer', 'L', [
      ['diffuseTexture', 'diffuse-texture', 'r'],
      ['normalTexture', 'normal-texture', 'r'],
      ['maskTexture', 'mask-texture', 'r'],
      ['specular', 'specular', 's'],
      ['metallic', 'metallic', 'n'],
      ['smoothness', 'smoothness', 'n'],
    ] satisfies FieldSpec],
    ['layerMasks', 'layer-masks', 's'],
    ['length', 'length', 'an'],
    ['width', 'width', 'an'],
    ['height', 'height', 'an'],
    ['heights', 'heights', 'as'],
    ['terrainType', 'type', 'aD', 'heightmap'],
  ],
  water: [
    ['shallowColor', 'shallow-color', 's'],
    ['deepColor', 'deep-color', 's'],
    ['specularColor', 'specular-color', 's'],
    ['scatteringColor', 'scattering-color', 's'],
    ['deepStart', 'deep-start', 'n'],
    ['deepEnd', 'deep-end', 'n'],
    ['distortion', 'distortion', 'n'],
    ['smoothness', 'smoothness', 'n'],
    ['numWaves', 'num-waves', 'n'],
    ['waveAmplitude', 'wave-amplitude', 'n'],
    ['waveSteepness', 'wave-steepness', 'n'],
    ['waveSpeed', 'wave-speed', 'n'],
    ['waveLength', 'wave-length', 'n'],
    ['waveScale', 'wave-scale', 'n'],
    ['waveIntensity', 'wave-intensity', 'n'],
  ],
  automobile: [
    ...MESH_FIELDS,
    ['wheels', 'wheels', 'L', [
      ['wheelSubmesh', 'wheel-submesh', 's'],
      ['wheelRadius', 'wheel-radius', 'n'],
    ] satisfies FieldSpec],
    ['mass', 'mass', 'n'],
    ['automobileType', 'automobile-type', 's'],
  ],
  airplane: [...MESH_FIELDS, ['mass', 'mass', 'n']],
};
// The 11 primitives all carry a color element (XSD cubemesh…archmesh).
for (const t of VEML_ENTITY_TYPES) {
  if (!(t in SUBTYPE_FIELDS)) SUBTYPE_FIELDS[t] = PRIMITIVE_FIELDS;
}

const BASE_ENTITY_CHILDREN = ['transform', 'entity', 'synchronizer', 'placement-socket', 'link'];
const BASE_ENTITY_ATTRS = ['tag', 'id', 'on-load-event'];

/** Apply a field spec to an element, writing model keys into `out`. */
function applyFields(
  el: Element,
  spec: FieldSpec,
  out: Record<string, unknown>,
  worldDocUrl: string,
): void {
  const ref = (raw: string): VemlResourceRef => ({
    raw,
    resolved: resolveWorldUri(raw, worldDocUrl),
  });
  for (const [key, wire, kind, dflt] of spec) {
    const child = childNamed(el, wire);
    let value: unknown;
    switch (kind) {
      case 's': value = text(child); break;
      case 'n': value = optNum(child); break;
      case 'be': value = parseBool(text(child), dflt as boolean); break;
      case 'ne': value = parseNumber(text(child), dflt as number); break;
      case 'r': { const t = text(child); value = t ? ref(t) : undefined; break; }
      case 'rs':
        value = childrenNamed(el, wire)
          .map((r) => text(r) ?? '')
          .filter((r) => r !== '')
          .map(ref);
        break;
      case 'v3': value = child ? vec3(child, DEFAULT_POSITION) : undefined; break;
      case 'q': value = child ? quat(child) : undefined; break;
      case 'as': value = attr(el, wire); break;
      case 'aD': value = attr(el, wire) ?? dflt; break;
      case 'an': value = numAttr(el, wire); break;
      case 'ab': value = boolAttr(el, wire); break;
      // Empty string stays absent — ref('') would resolve to the document URL itself.
      case 'ar': { const v = attr(el, wire); value = v ? ref(v) : undefined; break; }
      case 'L':
        value = childrenNamed(el, wire).map((item) => {
          const nested: Record<string, unknown> = {};
          applyFields(item, dflt as FieldSpec, nested, worldDocUrl);
          return nested;
        });
        break;
    }
    out[key] = value;
  }
}

function parsePlacementSocket(el: Element): VemlPlacementSocket {
  return {
    position: vec3(childNamed(el, 'position'), DEFAULT_POSITION),
    rotation: quat(childNamed(el, 'rotation')),
    connectingOffset: vec3(childNamed(el, 'connecting-offset'), DEFAULT_POSITION),
  };
}

function parseEntity(
  el: Element,
  path: string,
  worldDocUrl: string,
  sink: WarningSink,
): VemlEntity {
  const declaredType = readXsiType(el);
  const type = declaredType ?? '';
  // Own-property lookup only: a wire-controlled xsi:type like "constructor"
  // or "toString" must not reach Object.prototype.
  const spec = Object.prototype.hasOwnProperty.call(SUBTYPE_FIELDS, type)
    ? SUBTYPE_FIELDS[type]
    : undefined;
  if (!spec) sink.add('unknown-entity-type', declaredType ?? '(missing xsi:type)', path);

  const fields = spec ?? [];
  sink.checkChildren(
    el,
    [...BASE_ENTITY_CHILDREN, ...fields.filter(([, , k]) => !ATTR_KINDS.includes(k)).map(([, w]) => w)],
    path,
  );
  sink.checkAttributes(
    el,
    [...BASE_ENTITY_ATTRS, ...fields.filter(([, , k]) => ATTR_KINDS.includes(k)).map(([, w]) => w)],
    path,
  );

  // Base slots (shared by every subtype).
  const transformEl = childNamed(el, 'transform');
  const linkEl = childNamed(el, 'link');
  let link: VemlLink | undefined;
  if (linkEl) {
    // VEML 3.1 — FIRST-CLASS, never a warning (A.10).
    const href = attr(linkEl, 'href') ?? '';
    // A link that does not resolve to http(s) is not a portal.
    const resolvedHref = href ? followableWorldUri(href, worldDocUrl) : '';
    link =
      resolvedHref === undefined
        ? undefined
        : { href, resolvedHref, label: (linkEl.textContent ?? '').trim() };
  }
  const base: VemlEntityBase & { known?: false } = {
    type,
    tag: attr(el, 'tag'),
    id: attr(el, 'id'),
    onLoadEvent: attr(el, 'on-load-event'),
    transform: transformEl ? parseTransform(transformEl, `${path} > transform`, sink) : undefined,
    children: childrenNamed(el, 'entity').map((child, i) =>
      parseEntity(child, `${path} > entity[${i}]`, worldDocUrl, sink),
    ),
    synchronizer: text(childNamed(el, 'synchronizer')),
    placementSockets: childrenNamed(el, 'placement-socket').map(parsePlacementSocket),
    link,
  };
  if (!spec) {
    base.known = false;
    return base as VemlEntity;
  }
  applyFields(el, spec, base as unknown as Record<string, unknown>, worldDocUrl);
  return base as VemlEntity;
}

// ---------------------------------------------------------------------------
// Metadata + environment.
// ---------------------------------------------------------------------------

export const CONTROL_FLAG_FIELDS: Array<[keyof VemlControlFlags, string, 'b' | 's']> = [
  ['leftVrPointer', 'left-vr-pointer', 's'],
  ['rightVrPointer', 'right-vr-pointer', 's'],
  ['leftVrPoker', 'left-vr-poker', 'b'],
  ['rightVrPoker', 'right-vr-poker', 'b'],
  ['leftHandInteraction', 'left-hand-interaction', 'b'],
  ['rightHandInteraction', 'right-hand-interaction', 'b'],
  ['turnLocomotion', 'turn-locomotion', 's'],
  ['joystickMotion', 'joystick-motion', 'b'],
  ['leftGrabMove', 'left-grab-move', 'b'],
  ['rightGrabMove', 'right-grab-move', 'b'],
  ['twoHandedGrabMove', 'two-handed-grab-move', 'b'],
];

/**
 * The metadata children the 3.x grammar carries. The HTML dialect reads the
 * same list, so a surface added here without a dialect handler is a type
 * error there, and the parity test holds both to one source.
 */
export const LEGACY_METADATA_CHILDREN = [
  'title',
  'capability',
  'script',
  'inputevent',
  'controlflags',
  'synchronizationservice',
] as const;
export type LegacyMetadataChild = (typeof LEGACY_METADATA_CHILDREN)[number];

function parseMetadata(
  el: Element | undefined,
  worldDocUrl: string,
  sink: WarningSink,
): VemlMetadata {
  const metadata: VemlMetadata = {
    capabilities: [],
    scripts: [],
    inputEvents: [],
    synchronizationServices: [],
  };
  if (!el) return metadata; // A.7 leniency — absent metadata is not fatal.
  sink.checkChildren(el, LEGACY_METADATA_CHILDREN, 'metadata');
  metadata.title = text(childNamed(el, 'title'));
  metadata.capabilities = childrenNamed(el, 'capability').map((c) => text(c) ?? '');
  metadata.scripts = childrenNamed(el, 'script')
    .map((s) => text(s) ?? '')
    .filter((s) => s !== '')
    .map((s) => ({ raw: s, resolved: resolveWorldUri(s, worldDocUrl) }));
  metadata.inputEvents = childrenNamed(el, 'inputevent').map((ie, i) => {
    sink.checkAttributes(ie, ['input', 'event'], `metadata > inputevent[${i}]`);
    return { input: attr(ie, 'input'), event: attr(ie, 'event') };
  });
  const flagsEl = childNamed(el, 'controlflags');
  if (flagsEl) {
    sink.checkChildren(
      flagsEl,
      CONTROL_FLAG_FIELDS.map(([, wire]) => wire),
      'metadata > controlflags',
    );
    const flags: Record<string, string | boolean> = {};
    for (const [key, wire, kind] of CONTROL_FLAG_FIELDS) {
      const raw = text(childNamed(flagsEl, wire));
      if (raw === undefined) continue;
      flags[key] = kind === 'b' ? parseBool(raw, false) : raw;
    }
    metadata.controlFlags = flags as VemlControlFlags;
  }
  // A 3.x document's own defaults for VR are 3.0's (no stick motion, no ray on the left hand), which are not
  // 4.0's: what it left unsaid is written in, so it behaves as it always did.
  metadata.controlFlags = { joystickMotion: false, leftVrPointer: 'none', ...(metadata.controlFlags ?? {}) };
  metadata.synchronizationServices = childrenNamed(el, 'synchronizationservice').map(
    (svc, i) => {
      sink.checkAttributes(
        svc,
        ['type', 'address', 'id', 'session'],
        `metadata > synchronizationservice[${i}]`,
      );
      return {
        type: attr(svc, 'type'),
        address: attr(svc, 'address'),
        id: attr(svc, 'id'),
        session: attr(svc, 'session'),
      };
    },
  );
  return metadata;
}

/**
 * Lite procedural sky attribute catalog (XSD lines 72–130): wire name →
 * default. The DEFAULT's runtime type selects the parse (boolean/number/
 * string); `undefined` marks the three `use="optional"` strings with no
 * default (sun-entity-tag, star-texture-uri, clouds-texture-uri).
 *
 * Exported: the HTML dialect front-end
 * (src/veml/htmlDialect.ts) reuses this SAME catalog for its `<veml-sky>`
 * lite-procedural-sky background element — reading each wire name as an
 * ATTRIBUTE (identical kebab→camel key + default-typed parse) so the XML
 * `<lite-procedural-sky>` and the dialect `<veml-sky>` cannot drift (proven
 * deep-equal, conformance G.11).
 */
export const SKY_ATTRS: Array<[string, string | number | boolean | undefined]> = [
  ['sun-entity-tag', undefined],
  ['day-night-cycle-enabled', true],
  ['ground-enabled', true],
  ['ground-color', '#07070700'],
  ['ground-height', -0.02],
  ['ground-fade-amount', 0.02],
  ['horizon-sky-blend', 0.579],
  ['day-horizon-color', '#448bc5ff'],
  ['day-sky-color', '#08124100'],
  ['night-horizon-color', '#07050d00'],
  ['night-sky-color', '03010300'],
  ['horizon-saturation-amount', 0.894],
  ['horizon-saturation-falloff', 4.45],
  ['sun-enabled', true],
  ['sun-diameter', 2],
  ['sun-horizon-color', 'color(155 72 33 0)'],
  ['sun-zenith-color', 'color(158 129 58 0)'],
  ['sun-sky-lighting-enabled', true],
  ['sky-lighting-falloff-amount', 10],
  ['sky-lighting-falloff-intensity', 1],
  ['sunset-intensity', 0.3],
  ['sunset-radial-falloff', 0.1],
  ['sunset-horizontal-falloff', 0.6],
  ['sunset-vertical-falloff', 0.5],
  ['moon-enabled', true],
  ['moon-diameter', 2],
  ['moon-color', '#abb9bf00'],
  ['moon-falloff-amount', 60],
  ['stars-enabled', true],
  ['stars-brightness', 0.85],
  ['stars-daytime-brightness', 0.1],
  ['stars-horizon-falloff', 0],
  ['stars-saturation', 0.3],
  ['procedural-stars-enabled', true],
  ['procedural-stars-sharpness', 1],
  ['procedural-stars-amount', 1],
  ['stars-texture-enabled', true],
  ['star-texture-uri', undefined],
  ['star-tint', '#ffffff00'],
  ['star-scale', 0.5],
  ['star-rotation-speed', 0.25],
  ['clouds-enabled', true],
  ['clouds-texture-uri', undefined],
  ['clouds-scale-x', 2],
  ['clouds-scale-y', 1],
  ['clouds-speed-x', 0.2],
  ['clouds-speed-y', 0.3],
  ['cloudiness', 0.279],
  ['clouds-opacity', 1],
  ['clouds-sharpness', 0.8],
  ['clouds-shading-intensity', 0.8],
  ['clouds-zenith-falloff', 0.339],
  ['clouds-iterations', 3],
  ['clouds-gain', 0.5],
  ['clouds-lacunarity', 2],
  ['clouds-day-color', '#d7dde7'],
  ['clouds-night-color', '#7d616f'],
];

function kebabToCamel(name: string): string {
  return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

function parseSky(el: Element, sink: WarningSink): VemlLiteProceduralSky {
  sink.checkAttributes(
    el,
    SKY_ATTRS.map(([wire]) => wire),
    'environment > background > lite-procedural-sky',
  );
  const sky: VemlLiteProceduralSky = {};
  for (const [wire, fallback] of SKY_ATTRS) {
    const raw = el.getAttribute(wire);
    const key = kebabToCamel(wire);
    if (raw === null) {
      if (fallback !== undefined) sky[key] = fallback;
    } else if (typeof fallback === 'boolean') {
      sky[key] = parseBool(raw, fallback);
    } else if (typeof fallback === 'number') {
      sky[key] = parseNumber(raw, fallback);
    } else {
      sky[key] = raw;
    }
  }
  return sky;
}

function parseEnvironment(
  el: Element | undefined,
  worldDocUrl: string,
  sink: WarningSink,
): VemlEnvironment {
  const environment: VemlEnvironment = { entities: [] };
  if (!el) return environment; // A.7 leniency.
  sink.checkChildren(el, ['background', 'effects', 'spawn', 'locomotion', 'entity'], 'environment');

  const backgroundEl = childNamed(el, 'background');
  if (backgroundEl) {
    sink.checkChildren(
      backgroundEl,
      ['color', 'panorama', 'lite-procedural-sky'],
      'environment > background',
    );
    const colorEl = childNamed(backgroundEl, 'color');
    const panoramaEl = childNamed(backgroundEl, 'panorama');
    const skyEl = childNamed(backgroundEl, 'lite-procedural-sky');
    let background: VemlBackground | undefined;
    if (colorEl) {
      background = { kind: 'color', color: text(colorEl) ?? '' };
    } else if (panoramaEl) {
      const raw = text(panoramaEl);
      if (raw) {
        background = {
          kind: 'panorama',
          panorama: { raw, resolved: resolveWorldUri(raw, worldDocUrl) },
        };
      }
    } else if (skyEl) {
      background = { kind: 'lite-procedural-sky', sky: parseSky(skyEl, sink) };
    }
    if (background) environment.background = background;
  }

  const effectsEl = childNamed(el, 'effects');
  if (effectsEl) {
    sink.checkChildren(effectsEl, ['lite-fog'], 'environment > effects');
    const fogEl = childNamed(effectsEl, 'lite-fog');
    if (fogEl) {
      sink.checkAttributes(
        fogEl,
        ['fog-enabled', 'color', 'density'],
        'environment > effects > lite-fog',
      );
      environment.liteFog = {
        fogEnabled: parseBool(fogEl.getAttribute('fog-enabled'), false),
        color: fogEl.getAttribute('color') ?? 'gray',
        density: parseNumber(fogEl.getAttribute('density'), 0.5),
      };
    }
  }

  // VEML 3.1 spawn — FIRST-CLASS, never a warning (A.10). Parsed only;
  // spawn RESOLUTION happens at scene build.
  const spawnEl = childNamed(el, 'spawn');
  if (spawnEl) {
    sink.checkChildren(spawnEl, ['position', 'rotation'], 'environment > spawn');
    environment.spawn = {
      position: vec3(childNamed(spawnEl, 'position'), DEFAULT_POSITION),
      rotation: quat(childNamed(spawnEl, 'rotation')),
    };
  }

  // VEML 4.0 §5.2 locomotion hints, read AHEAD of the 4.0 retarget: gravity
  // (m/s², positive magnitude) + jump-height (m, apex). An invalid value
  // (non-numeric, negative, non-finite) warns and only THAT attribute is
  // treated as absent — the §2 tolerance rule, matching the conformance
  // reference adapter's veml:5.2:locomotion-invalid recovery.
  const locomotionEl = childNamed(el, 'locomotion');
  if (locomotionEl) {
    sink.checkAttributes(locomotionEl, ['gravity', 'jump-height'], 'environment > locomotion');
    const hint = (attr: string): number | undefined => {
      const raw = locomotionEl.getAttribute(attr);
      if (raw === null) return undefined;
      const n = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(n) || n < 0) {
        sink.add('invalid-attribute-value', `${attr}="${raw}"`, 'environment > locomotion');
        return undefined;
      }
      return n;
    };
    const locomotion: VemlLocomotion = {};
    const gravity = hint('gravity');
    const jumpHeight = hint('jump-height');
    if (gravity !== undefined) locomotion.gravity = gravity;
    if (jumpHeight !== undefined) locomotion.jumpHeight = jumpHeight;
    environment.locomotion = locomotion;
  }

  environment.entities = childrenNamed(el, 'entity').map((child, i) =>
    parseEntity(child, `environment > entity[${i}]`, worldDocUrl, sink),
  );
  return environment;
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

function classifyNamespace(ns: string | null): VemlDeclaredVersion | 'unsupported' {
  if (!ns) return 'none';
  if (ns === VEML_NAMESPACE_3_0) return '3.0';
  if (ns === VEML_NAMESPACE_3_1) return '3.1';
  return 'unsupported';
}

/**
 * Parse VEML document text fetched from `worldDocUrl`.
 * Never throws; all failure modes land in the report.
 */
export function parseVeml(xmlText: string, worldDocUrl: string): VemlParseResult {
  const report: VemlParseReport = {
    url: worldDocUrl,
    declaredVersion: null,
    errors: [],
    warnings: [],
  };
  const fail = (kind: VemlParseError['kind'], message: string): VemlParseResult => {
    report.errors.push({ kind, message, url: worldDocUrl });
    return { ok: false, report };
  };

  // A.3 normalization: undeclared `xsi:` prefixes are fatal to DOMParser but
  // ubiquitous on the wire — inject xmlns:xsi at the root when absent.
  const dom = new DOMParser().parseFromString(normalizeRootTag(xmlText), 'text/xml');

  // A DOMParser failure signal is a <parsererror> that is either the root
  // element or in a browser error namespace (Chrome: XHTML; Firefox/jsdom:
  // mozilla). A document's OWN element named parsererror (null/veml
  // namespace, non-root) is ordinary unknown content per A.8, not a failure.
  const errorNamespaces = [
    'http://www.w3.org/1999/xhtml',
    'http://www.mozilla.org/newlayout/xml/parsererror.xml',
  ];
  const parserError = Array.from(dom.getElementsByTagName('parsererror')).find(
    (e) => e === dom.documentElement || errorNamespaces.includes(e.namespaceURI ?? ''),
  );
  if (parserError) {
    return fail(
      'malformed-xml',
      `Document at ${worldDocUrl} is not well-formed XML: ${
        parserError.textContent?.trim() ?? 'parse error'
      }`,
    );
  }

  const root = dom.documentElement;
  // A.1/A.3: root must be <veml>, case-insensitively, so <VEML> loads too.
  if (root.localName.toLowerCase() !== 'veml') {
    return fail(
      'not-veml',
      `Document at ${worldDocUrl} has root <${root.localName}>, expected <veml>`,
    );
  }

  const version = classifyNamespace(root.namespaceURI);
  if (version === 'unsupported') {
    // Name the found namespace AND the supported ones.
    return fail(
      'unsupported-namespace',
      `Unsupported VEML namespace "${root.namespaceURI}" in document at ${worldDocUrl}. ` +
        `Supported namespaces: "${VEML_NAMESPACE_3_0}" (VEML 3.0), ` +
        `"${VEML_NAMESPACE_3_1}" (VEML 3.1), or no namespace (parsed as VEML 3.1).`,
    );
  }
  report.declaredVersion = version;

  // The document build must uphold the never-throws contract even on
  // pathological input (e.g. entity nesting deep enough to overflow the
  // recursion stack) — convert any escape into a report error.
  try {
    const sink = new WarningSink();
    sink.checkChildren(root, ['metadata', 'environment'], 'veml');
    sink.checkAttributes(root, [], 'veml'); // xmlns/xsi machinery is skipped
    const document: VemlDocument = {
      declaredVersion: version,
      metadata: parseMetadata(childNamed(root, 'metadata'), worldDocUrl, sink),
      environment: parseEnvironment(childNamed(root, 'environment'), worldDocUrl, sink),
    };
    report.warnings.push(...sink.warnings);
    return { ok: true, document, report };
  } catch (err) {
    return fail(
      'malformed-xml',
      `Document at ${worldDocUrl} exceeded parser limits: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}
