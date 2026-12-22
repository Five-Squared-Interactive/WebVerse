// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The marks profile's rules (specs/veml/profiles/marks.md; script-interface
 * §10), with no engine:
 *
 *  - a document that declares the profile has its marks:line, marks:points
 *    and marks:label kept as written, on entities and in environment, with
 *    no unknown-element warning; one that does not keeps none and is warned;
 *  - each element's attributes are read with the profile's defaults, ranges
 *    and warnings;
 *  - a script makes each kind from plain options, changes it, and removes
 *    it; what it cannot read answers null or false and changes nothing;
 *  - a script's mark is carried only by its own document's entities;
 *  - a script may ask for a set of points to be soft and for any mark to be
 *    additive, both off until it does;
 *  - a set of points is read from a file when it arrives, and a failed file
 *    draws nothing, with a warning;
 *  - the drawing code is asked for with the first mark and never before;
 *  - a world fetches a file of points from the addresses an asset may have,
 *    checks its integrity, and takes only its own loaded entities as carriers.
 */
import { describe, expect, it, vi } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';
import type { VemlEntity } from '../../src/veml/documentModel';
import {
  createWorldMarks,
  createWorldMarksFor,
  LABEL_TEXT_MAX,
  MARK_LIMITS,
  type LabelState,
  type LineState,
  type MarkState,
  type PointsState,
  type WorldMarksDeps,
} from '../../src/scene/marks/marks';
import type { PointsFile } from '../../src/scene/marks/pointsFile';
import { supportsName } from '../../src/capabilities/capabilityGroups';
import { pointsGlb } from '../helpers/pointsGlb';

const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const MARKS = 'http://www.fivesqd.com/schemas/veml/4.0/profiles/marks';

function parse(body: string, declared = true) {
  const r = parseWorld40Xml(
    `<veml xmlns="${NS}" xmlns:marks="${MARKS}" version="4.0"><metadata><title>t</title>${declared ? '<profile>marks</profile>' : ''}</metadata><environment>${body}</environment></veml>`,
    'https://host/world.veml',
  );
  if (!r.ok) throw new Error('fixture parse failed');
  return { doc: r.document, ids: r.report.warnings.map((w) => w.name) };
}

const byTag = (entities: readonly VemlEntity[], tag: string): VemlEntity | undefined => {
  for (const e of entities) {
    if (e.tag === tag) return e;
    const found = byTag(e.children, tag);
    if (found) return found;
  }
  return undefined;
};

const BODY = `
  <marks:points at-infinity="true" points="0 1 0"/>
  <entity tag="boundary">
    <marks:line points="0 0 0 1 0 0" width="2"/>
    <marks:label text="Corner" point="1 0 0"/>
  </entity>`;

describe('the marks profile as a document declares it', () => {
  it('keeps each element as written, on the entity that carries it and in environment', () => {
    const { doc, ids } = parse(BODY);
    expect(ids).not.toContain('veml:2:unknown-element');
    expect(ids).not.toContain('veml:10:unsupported-profile');
    expect(doc.environment.marks).toEqual([{ kind: 'points', attributes: { 'at-infinity': 'true', points: '0 1 0' } }]);
    expect(byTag(doc.environment.entities, 'boundary')!.marks).toEqual([
      { kind: 'line', attributes: { points: '0 0 0 1 0 0', width: '2' } },
      { kind: 'label', attributes: { text: 'Corner', point: '1 0 0' } },
    ]);
  });

  it('keeps nothing for a document that does not declare the profile, and warns once for each element', () => {
    const { doc, ids } = parse(BODY, false);
    expect(doc.environment.marks).toBeUndefined();
    expect(byTag(doc.environment.entities, 'boundary')!.marks).toBeUndefined();
    expect(ids.filter((id) => id === 'veml:2:unknown-element')).toHaveLength(3);
  });

  it('still warns for an element the profile does not have', () => {
    const { ids } = parse('<marks:arrow points="0 0 0 1 0 0"/>');
    expect(ids.filter((id) => id === 'veml:2:unknown-element')).toHaveLength(1);
  });

  it('is a profile this client says it supports', () => {
    expect(supportsName('marks')).toBe(true);
  });
});

function rules(over: Partial<WorldMarksDeps> = {}) {
  const warnings: string[] = [];
  const load = vi.fn(async () => ({ dispose: vi.fn() }));
  const marks = createWorldMarks({
    ownsEntity: (id) => id === 'mine',
    load,
    fetchPoints: async () => ({ refused: 'no file in this test' }),
    warn: (m) => warnings.push(m),
    ...over,
  });
  const only = <T extends MarkState>(): T => marks.states()[marks.states().length - 1] as T;
  return { marks, warnings, load, only };
}

describe('marks:line', () => {
  it('reads its points, colour, width, dashes and whether nearer content hides it', () => {
    const { marks, only, warnings } = rules();
    marks.declare('line', { points: '0 0 0, 10 0 0 ,10,0,10', closed: 'true', color: '#ff8000ff', width: '3', dash: '8', gap: '4', occluded: 'false' }, null);
    const line = only<LineState>();
    expect([...line.points]).toEqual([0, 0, 0, 10, 0, 0, 10, 0, 10]);
    expect(line).toMatchObject({ kind: 'line', closed: true, width: 3, dash: 8, gap: 4, occluded: false, visible: true, carrier: { kind: 'world' } });
    expect(line.color[0]).toBeCloseTo(1, 6);
    expect(line.color[1]).toBeCloseTo(128 / 255, 6);
    expect(warnings).toEqual([]);
  });

  it('is white, one pixel wide, solid, open and occluded when it says nothing', () => {
    const { marks, only } = rules();
    marks.declare('line', { points: '0 0 0 1 0 0' }, null);
    expect(only<LineState>()).toMatchObject({ color: [1, 1, 1, 1], width: 1, dash: 0, gap: 0, closed: false, occluded: true });
  });

  it('has a gap as long as its dash unless it gives one', () => {
    const { marks, only } = rules();
    marks.declare('line', { points: '0 0 0 1 0 0', dash: '6' }, null);
    expect(only<LineState>()).toMatchObject({ dash: 6, gap: 6 });
  });

  it('clamps a width and a dash outside their ranges, with one warning for each attribute', () => {
    const { marks, warnings } = rules();
    marks.declare('line', { points: '0 0 0 1 0 0', width: '400', dash: '0.2' }, null);
    marks.declare('line', { points: '0 0 0 1 0 0', width: '0.1' }, null);
    const [a, b] = marks.states() as LineState[];
    expect(a!.width).toBe(32);
    expect(a!.dash).toBe(1);
    expect(b!.width).toBe(0.5);
    expect(warnings.filter((w) => w.includes('veml:marks:out-of-range'))).toHaveLength(2);
  });

  it('keeps the whole points of a list with numbers left over, or with something that is not a number', () => {
    const { marks, warnings } = rules();
    marks.declare('line', { points: '0 0 0 1 0 0 2 2' }, null);
    marks.declare('line', { points: '0 0 0 1 0 0 east 0 0 5 5 5' }, null);
    const [a, b] = marks.states() as LineState[];
    expect([...a!.points]).toEqual([0, 0, 0, 1, 0, 0]);
    expect([...b!.points]).toEqual([0, 0, 0, 1, 0, 0]);
    expect(warnings.filter((w) => w.includes('veml:marks:points-invalid'))).toHaveLength(1);
  });

  it('takes its default for a boolean that is neither true nor false', () => {
    const { marks, only, warnings } = rules();
    marks.declare('line', { points: '0 0 0 1 0 0', occluded: 'no', closed: '1' }, null);
    expect(only<LineState>()).toMatchObject({ occluded: true, closed: false });
    expect(warnings.filter((w) => w.includes('veml:marks:out-of-range'))).toHaveLength(2);
  });
});

describe('marks:points', () => {
  it('reads its points with each one\'s colour and size, and the set\'s own', () => {
    const { marks, only } = rules();
    marks.declare('points', { points: '0 0 0 1 1 1 2 2 2', colors: '#ff0000 blue', sizes: '4 6', color: '#00ff00ff', size: '3', 'at-infinity': 'true' }, null);
    const set = only<PointsState>();
    expect(set).toMatchObject({ kind: 'points', size: 3, atInfinity: true, occluded: true, color: [0, 1, 0, 1] });
    expect([...set.colors!.slice(0, 8)]).toEqual([1, 0, 0, 1, 0, 0, 1, 1]);
    // The third point has no colour or size of its own.
    expect(set.colors![11]).toBe(-1);
    expect([...set.sizes!]).toEqual([4, 6, 0]);
  });

  it('is two pixels across, white, and not at infinity when it says nothing', () => {
    const { marks, only } = rules();
    marks.declare('points', { points: '0 0 0' }, null);
    expect(only<PointsState>()).toMatchObject({ size: 2, color: [1, 1, 1, 1], atInfinity: false, colors: null, sizes: null });
  });

  it('reads a file in place of its own points, and draws them when the file arrives', async () => {
    const file: PointsFile = { positions: Float64Array.of(1, 2, 3, 4, 5, 6), colors: null, sizes: Float32Array.of(2, 0) };
    const fetchPoints = vi.fn(async () => file);
    const { marks, only } = rules({ fetchPoints });
    marks.declare('points', { src: 'stars.glb', integrity: 'sha256-abc', points: '9 9 9' }, null);
    const set = only<PointsState>();
    expect(set.points).toHaveLength(0);
    expect(fetchPoints).toHaveBeenCalledWith('stars.glb', 'sha256-abc', MARK_LIMITS.setPoints);
    const before = set.shape;
    await vi.waitFor(() => expect(set.points).toHaveLength(6));
    expect([...set.sizes!]).toEqual([2, 0]);
    expect(set.shape).toBeGreaterThan(before);
  });

  it('draws nothing for a file that fails, and says so', async () => {
    const { marks, only, warnings } = rules({ fetchPoints: async () => ({ refused: 'HTTP 404' }) });
    marks.declare('points', { src: 'missing.glb' }, null);
    await vi.waitFor(() => expect(warnings.some((w) => w.includes('veml:marks:src-failed') && w.includes('HTTP 404'))).toBe(true));
    expect(only<PointsState>().points).toHaveLength(0);
  });

  it('draws nothing, with the same warning, for a fetch that throws', async () => {
    const { marks, warnings } = rules({ fetchPoints: async () => Promise.reject(new Error('offline')) });
    marks.declare('points', { src: 'far.glb' }, null);
    await vi.waitFor(() => expect(warnings.some((w) => w.includes('veml:marks:src-failed') && w.includes('offline'))).toBe(true));
  });
});

describe('marks:label', () => {
  it('reads its text, point, colour, size and anchor', () => {
    const { marks, only } = rules();
    marks.declare('label', { text: 'North corner', point: '10 0 10', color: '#ffff00ff', size: '20', anchor: 'right', occluded: 'false' }, null);
    expect(only<LabelState>()).toMatchObject({ kind: 'label', text: 'North corner', point: [10, 0, 10], size: 20, anchor: 'right', occluded: false, color: [1, 1, 0, 1] });
  });

  it('is at its carrier\'s origin, 14 pixels tall, white and above its point when it says nothing', () => {
    const { marks, only } = rules();
    marks.declare('label', { text: 'Post' }, null);
    expect(only<LabelState>()).toMatchObject({ point: [0, 0, 0], size: 14, anchor: 'above', color: [1, 1, 1, 1], occluded: true });
  });

  it('is above for an anchor outside the five, and keeps only its first 256 characters', () => {
    const { marks, only, warnings } = rules();
    marks.declare('label', { text: 'x'.repeat(400), anchor: 'beside' }, null);
    expect(only<LabelState>().anchor).toBe('above');
    expect(only<LabelState>().text).toHaveLength(LABEL_TEXT_MAX);
    expect(warnings.some((w) => w.includes('veml:marks:out-of-range'))).toBe(true);
  });
});

describe('a mark from a script', () => {
  it('is made from plain options, in the world\'s coordinates or carried by one of the document\'s own entities', () => {
    const { marks, only } = rules();
    const id = marks.create('line', { points: [0, 0, 0, 5, 0, 0], color: { r: 1, g: 0.5, b: 0, a: 0.8 }, width: 4, dash: 10, gap: 5, closed: true, entity: 'mine', occluded: false });
    expect(typeof id).toBe('string');
    const line = only<LineState>();
    expect(line).toMatchObject({ id, kind: 'line', width: 4, dash: 10, gap: 5, closed: true, occluded: false, carrier: { kind: 'entity', id: 'mine' }, color: [1, 0.5, 0, 0.8] });
    expect([...line.points]).toEqual([0, 0, 0, 5, 0, 0]);
    expect(marks.create('label', { text: 'Here', point: { x: 1, y: 2, z: 3 }, size: 18, anchor: 'below' })).not.toBeNull();
    expect(only<LabelState>()).toMatchObject({ text: 'Here', point: [1, 2, 3], size: 18, anchor: 'below', carrier: { kind: 'world' } });
    expect(marks.create('points', { points: [0, 0, 1], colors: [1, 0, 0, 1], sizes: [5], size: 3, atInfinity: true })).not.toBeNull();
    expect(only<PointsState>()).toMatchObject({ size: 3, atInfinity: true });
  });

  it('answers null for an entity of another document, a kind it does not have, and options it cannot read', () => {
    const { marks } = rules();
    expect(marks.create('line', { entity: 'theirs' })).toBeNull();
    expect(marks.create('arrow', {})).toBeNull();
    expect(marks.create('line', { points: [0, 0, 0, 1] })).toBeNull();
    expect(marks.create('line', { points: 'a b c' })).toBeNull();
    expect(marks.create('line', { width: 'wide' })).toBeNull();
    expect(marks.create('points', { colors: [1, 0, 0] })).toBeNull();
    expect(marks.create('label', { anchor: 'beside' })).toBeNull();
    expect(marks.create('label', { point: { x: 1 } })).toBeNull();
    expect(marks.create('label', { occluded: 'yes' })).toBeNull();
    expect(marks.states()).toHaveLength(0);
  });

  it('changes what it set, and every change is there the next time the marks are read', () => {
    const { marks, only } = rules();
    const id = marks.create('line', { points: [0, 0, 0, 1, 0, 0] })!;
    const line = only<LineState>();
    const shape = line.shape;
    expect(marks.call(id, 'setPoints', [[0, 0, 0, 2, 0, 0, 2, 0, 2]])).toBe(true);
    expect([...line.points]).toEqual([0, 0, 0, 2, 0, 0, 2, 0, 2]);
    expect(line.shape).toBeGreaterThan(shape);
    expect(marks.call(id, 'setWidth', [6])).toBe(true);
    expect(marks.call(id, 'setDash', [8, null])).toBe(true);
    expect(marks.call(id, 'setColor', [{ r: 0, g: 1, b: 0, a: 1 }])).toBe(true);
    expect(marks.call(id, 'setOccluded', [false])).toBe(true);
    expect(marks.call(id, 'setVisible', [false])).toBe(true);
    expect(marks.call(id, 'setEntity', ['mine'])).toBe(true);
    expect(line).toMatchObject({ width: 6, dash: 8, gap: 8, color: [0, 1, 0, 1], occluded: false, visible: false, carrier: { kind: 'entity', id: 'mine' } });
    expect(marks.call(id, 'setDash', [0])).toBe(true);
    expect(line).toMatchObject({ dash: 0, gap: 0 });
    expect(marks.call(id, 'setEntity', [null])).toBe(true);
    expect(line.carrier).toEqual({ kind: 'world' });
  });

  it('clamps a number outside its range, as an element\'s is', () => {
    const { marks, only, warnings } = rules();
    const id = marks.create('line', { points: [0, 0, 0, 1, 0, 0], width: 900 })!;
    expect(only<LineState>().width).toBe(32);
    expect(marks.call(id, 'setWidth', [0])).toBe(true);
    expect(only<LineState>().width).toBe(0.5);
    expect(warnings.some((w) => w.includes('veml:marks:out-of-range'))).toBe(true);
  });

  it('answers false and changes nothing for what it cannot read, and for a call of another kind', () => {
    const { marks, only } = rules();
    const line = marks.create('line', { points: [0, 0, 0, 1, 0, 0] })!;
    const label = marks.create('label', { text: 'A' })!;
    expect(marks.call(line, 'setPoints', [[1, 2]])).toBe(false);
    expect(marks.call(line, 'setWidth', ['wide'])).toBe(false);
    expect(marks.call(line, 'setColor', [{ r: 1 }])).toBe(false);
    expect(marks.call(line, 'setVisible', ['no'])).toBe(false);
    expect(marks.call(line, 'setEntity', ['theirs'])).toBe(false);
    expect(marks.call(line, 'setText', ['x'])).toBe(false);
    expect(marks.call(line, 'setSize', [5])).toBe(false);
    expect(marks.call(label, 'setPoints', [[0, 0, 0]])).toBe(false);
    expect(marks.call(label, 'setWidth', [2])).toBe(false);
    expect(marks.call(label, 'constructor', [])).toBe(false);
    expect(marks.call('mark-999', 'setVisible', [true])).toBe(false);
    expect((marks.states()[0] as LineState).width).toBe(1);
    expect(only<LabelState>().text).toBe('A');
  });

  it('gives a set of points each point\'s colour and size, and takes them away again', () => {
    const { marks, only } = rules();
    const id = marks.create('points', { points: [0, 0, 0] })!;
    expect(marks.call(id, 'setPoints', [[0, 0, 0, 1, 1, 1], [1, 0, 0, 1, 0, 0, 1, 1], [3, 9]])).toBe(true);
    const set = only<PointsState>();
    expect([...set.colors!]).toEqual([1, 0, 0, 1, 0, 0, 1, 1]);
    expect([...set.sizes!]).toEqual([3, 9]);
    expect(marks.call(id, 'setPoints', [[5, 5, 5], null, null])).toBe(true);
    expect(set.colors).toBeNull();
    expect(set.sizes).toBeNull();
    expect(marks.call(id, 'setSize', [10])).toBe(true);
    expect(set.size).toBe(10);
  });

  it('changes a label\'s text, point and size', () => {
    const { marks, only } = rules();
    const id = marks.create('label', { text: 'A' })!;
    const label = only<LabelState>();
    const shape = label.shape;
    expect(marks.call(id, 'setText', ['Station 4'])).toBe(true);
    expect(label.shape).toBeGreaterThan(shape);
    expect(marks.call(id, 'setPoint', [{ x: 7_000_000.5, y: 2, z: 3 }])).toBe(true);
    expect(marks.call(id, 'setSize', [22])).toBe(true);
    expect(label).toMatchObject({ text: 'Station 4', point: [7_000_000.5, 2, 3], size: 22 });
    const moved = label.shape;
    // The same text again draws nothing new.
    expect(marks.call(id, 'setText', ['Station 4'])).toBe(true);
    expect(label.shape).toBe(moved);
  });

  it('is removed, and every later call on it answers false', () => {
    const { marks } = rules();
    const id = marks.create('label', { text: 'A' })!;
    expect(marks.call(id, 'remove', [])).toBe(true);
    expect(marks.states()).toHaveLength(0);
    expect(marks.call(id, 'setText', ['B'])).toBe(false);
    expect(marks.call(id, 'remove', [])).toBe(false);
  });

  it('reads a file of points, as an element does', async () => {
    const fetchPoints = vi.fn(async (): Promise<PointsFile> => ({ positions: Float64Array.of(1, 2, 3), colors: null, sizes: null }));
    const { marks, only } = rules({ fetchPoints });
    marks.create('points', { src: 'sky.glb' });
    expect(fetchPoints).toHaveBeenCalledWith('sky.glb', undefined, MARK_LIMITS.setPoints);
    await vi.waitFor(() => expect(only<PointsState>().points).toHaveLength(3));
  });
});

describe('the marks of a world', () => {
  it('ask for the drawing code with the first mark, once, and never before', () => {
    const { marks, load } = rules();
    expect(marks.loaded()).toBe(false);
    expect(load).not.toHaveBeenCalled();
    marks.create('line', { entity: 'theirs' });
    expect(load).not.toHaveBeenCalled();
    marks.declare('label', { text: 'A' }, null);
    marks.create('line', {});
    expect(load).toHaveBeenCalledTimes(1);
    expect(marks.loaded()).toBe(true);
  });

  it('hold at most the bound, and say so once', () => {
    const { marks, warnings } = rules();
    for (let i = 0; i < MARK_LIMITS.marks + 3; i++) marks.declare('label', { text: 'A' }, null);
    expect(marks.states()).toHaveLength(MARK_LIMITS.marks);
    expect(marks.create('label', { text: 'B' })).toBeNull();
    expect(warnings.filter((w) => w.includes('veml:marks:limit'))).toHaveLength(1);
  });

  it('keep the first points of a line longer than the bound', () => {
    const { marks, only, warnings } = rules();
    const points = new Array((MARK_LIMITS.linePoints + 10) * 3).fill(1);
    marks.create('line', { points });
    expect(only<LineState>().points).toHaveLength(MARK_LIMITS.linePoints * 3);
    expect(warnings.filter((w) => w.includes('veml:marks:limit'))).toHaveLength(1);
  });

  it('lose a mark whose carrier is gone, and everything when the world is left', async () => {
    const dispose = vi.fn();
    const { marks } = rules({ load: async () => ({ dispose }) });
    const a = marks.create('label', { text: 'A' })!;
    marks.create('label', { text: 'B' });
    marks.drop(a);
    expect(marks.states().map((s) => (s as LabelState).text)).toEqual(['B']);
    marks.dispose();
    expect(marks.states()).toHaveLength(0);
    expect(marks.create('label', { text: 'C' })).toBeNull();
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledTimes(1));
  });

  it('say once that the drawing code did not load, and keep answering', async () => {
    const { marks, warnings } = rules({ load: async () => Promise.reject(new Error('offline')) });
    const id = marks.create('label', { text: 'A' })!;
    await vi.waitFor(() => expect(warnings.some((w) => w.includes('failed to load'))).toBe(true));
    expect(marks.call(id, 'setText', ['B'])).toBe(true);
  });
});

describe('a file of points, as a world fetches it', () => {
  const bytes = pointsGlb({ positions: [1, 2, 3], sizes: [4] });
  const body = (): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  function fetching(o: { status?: number; integrityFailure?: (integrity: string, bytes: ArrayBuffer) => Promise<string | null> } = {}) {
    const asked: string[] = [];
    const warnings: string[] = [];
    const checked: string[] = [];
    const marks = createWorldMarksFor({
      registry: { get: () => undefined },
      scene: {} as never,
      camera: {} as never,
      worldUrl: 'https://w.example/worlds/hall/index.veml',
      fetchImpl: (async (url: RequestInfo | URL) => {
        asked.push(String(url));
        return new Response(body(), { status: o.status ?? 200 });
      }) as typeof fetch,
      integrityFailure:
        o.integrityFailure ??
        (async (integrity) => {
          checked.push(integrity);
          return null;
        }),
      warn: (m) => warnings.push(m),
      chunkLoader: async () => ({ createMarksRealizer: () => ({ dispose: () => undefined, update: () => undefined, meshOf: () => null }) }) as never,
    });
    const set = (): PointsState => marks.states()[marks.states().length - 1] as PointsState;
    return { marks, asked, warnings, checked, set };
  }

  it('resolves the address against the world document, reads the file, and mirrors it as an asset is', async () => {
    const f = fetching();
    f.marks.declare('points', { src: 'sky/stars.glb' }, null);
    await vi.waitFor(() => expect(f.set().points).toHaveLength(3));
    expect(f.asked).toEqual(['https://w.example/worlds/hall/sky/stars.glb']);
    expect([...f.set().points]).toEqual([-1, 2, 3]);
    expect([...f.set().sizes!]).toEqual([4]);
    expect(f.checked).toEqual([]);
    expect(f.warnings).toEqual([]);
  });

  it('checks the file against its integrity, and draws nothing where it does not match', async () => {
    const ok = fetching();
    ok.marks.declare('points', { src: 'stars.glb', integrity: 'sha256-abc' }, null);
    await vi.waitFor(() => expect(ok.set().points).toHaveLength(3));
    expect(ok.checked).toEqual(['sha256-abc']);
    const bad = fetching({ integrityFailure: async () => 'mismatch' });
    bad.marks.declare('points', { src: 'stars.glb', integrity: 'sha256-abc' }, null);
    await vi.waitFor(() => expect(bad.warnings.some((w) => w.includes('veml:marks:src-failed') && w.includes('integrity mismatch'))).toBe(true));
    expect(bad.set().points).toHaveLength(0);
  });

  it('fetches from nowhere an asset could not come from', async () => {
    for (const src of ['file:///C:/secrets.glb', 'data:model/gltf-binary;base64,AAAA', 'javascript:void(0)']) {
      const f = fetching();
      f.marks.declare('points', { src }, null);
      await vi.waitFor(() => expect(f.warnings.some((w) => w.includes('veml:marks:src-failed') && w.includes('is not fetched'))).toBe(true));
      expect(f.asked).toEqual([]);
    }
  });

  it('draws nothing for a file the host does not have', async () => {
    const f = fetching({ status: 404 });
    f.marks.declare('points', { src: 'stars.glb' }, null);
    await vi.waitFor(() => expect(f.warnings.some((w) => w.includes('veml:marks:src-failed') && w.includes('HTTP 404'))).toBe(true));
    expect(f.set().points).toHaveLength(0);
  });

  it('takes an entity for the document\'s own only when it is loaded and no include brought it', () => {
    const entities: Record<string, { status: string; included?: boolean; isDisposed(): boolean }> = {
      mine: { status: 'loaded', isDisposed: () => false },
      loading: { status: 'loading', isDisposed: () => false },
      theirs: { status: 'loaded', included: true, isDisposed: () => false },
      gone: { status: 'loaded', isDisposed: () => true },
    };
    const marks = createWorldMarksFor({
      registry: { get: (id: string) => entities[id] } as never,
      scene: {} as never,
      camera: {} as never,
      worldUrl: 'https://w.example/index.veml',
      fetchImpl: (async () => new Response('', { status: 404 })) as typeof fetch,
      integrityFailure: async () => null,
      warn: () => undefined,
      chunkLoader: async () => ({ createMarksRealizer: () => ({ dispose: () => undefined, update: () => undefined, meshOf: () => null }) }) as never,
    });
    expect(marks.create('label', { text: 'A', entity: 'mine' })).not.toBeNull();
    for (const id of ['loading', 'theirs', 'gone', 'nobody']) expect(marks.create('label', { text: 'A', entity: id })).toBeNull();
  });
});

describe('a mark\'s opacity', () => {
  it('is 1 until a script says otherwise, for a mark a document declares and one a script makes', () => {
    const { marks, only } = rules();
    marks.declare('line', { points: '0 0 0 1 0 0' }, null);
    expect(only<LineState>().opacity).toBe(1);
    marks.create('points', { points: [0, 0, 0] });
    expect(only<PointsState>().opacity).toBe(1);
  });

  it('is set as the mark is made and changed while the world runs, on every kind, and leaves the colour as it was', () => {
    const { marks, only } = rules();
    for (const kind of ['line', 'points', 'label']) {
      const id = marks.create(kind, { opacity: 0.25, color: { r: 1, g: 0.5, b: 0, a: 0.8 } })!;
      expect(only<MarkState>().opacity).toBe(0.25);
      expect(marks.call(id, 'setOpacity', [0.5])).toBe(true);
      expect(only<MarkState>()).toMatchObject({ opacity: 0.5, color: [1, 0.5, 0, 0.8] });
      expect(marks.call(id, 'setOpacity', [0])).toBe(true);
      expect(only<MarkState>().opacity).toBe(0);
    }
  });

  it('is clamped to 0 through 1 with the out-of-range warning', () => {
    const { marks, only, warnings } = rules();
    const id = marks.create('line', { opacity: 7 })!;
    expect(only<LineState>().opacity).toBe(1);
    expect(marks.call(id, 'setOpacity', [-3])).toBe(true);
    expect(only<LineState>().opacity).toBe(0);
    expect(warnings.some((w) => w.includes('veml:marks:out-of-range') && w.includes('opacity'))).toBe(true);
  });

  it('answers false, or null as the mark is made, for what is not a number, and changes nothing', () => {
    const { marks, only } = rules();
    expect(marks.create('line', { opacity: 'half' })).toBeNull();
    expect(marks.create('line', { opacity: Number.NaN })).toBeNull();
    const id = marks.create('line', { opacity: 0.5 })!;
    for (const bad of ['0.2', null, undefined, Number.NaN, Infinity, { a: 1 }]) expect(marks.call(id, 'setOpacity', [bad])).toBe(false);
    expect(only<LineState>().opacity).toBe(0.5);
  });

  it('does not lay the mark out again: only what is drawn from buffers does', () => {
    const { marks, only } = rules();
    const id = marks.create('points', { points: [0, 0, 0, 1, 1, 1] })!;
    const shape = only<PointsState>().shape;
    marks.call(id, 'setOpacity', [0.3]);
    expect(only<PointsState>().shape).toBe(shape);
  });
});

describe('soft points and additive marks', () => {
  it('are off until a script asks, for a mark a document declares and one a script makes', () => {
    const { marks, only } = rules();
    marks.declare('points', { points: '0 0 0' }, null);
    expect(only<PointsState>()).toMatchObject({ soft: false, additive: false });
    marks.declare('line', { points: '0 0 0 1 0 0' }, null);
    expect(only<LineState>().additive).toBe(false);
    marks.declare('label', { text: 'A' }, null);
    expect(only<LabelState>().additive).toBe(false);
    for (const kind of ['line', 'label', 'points']) {
      marks.create(kind, {});
      expect(only<MarkState>().additive).toBe(false);
    }
    expect(only<PointsState>().soft).toBe(false);
  });

  it('are set as the mark is made and changed while the world runs', () => {
    const { marks, only } = rules();
    const id = marks.create('points', { points: [0, 0, 0], soft: true, additive: true })!;
    expect(only<PointsState>()).toMatchObject({ soft: true, additive: true });
    expect(marks.call(id, 'setSoft', [false])).toBe(true);
    expect(only<PointsState>()).toMatchObject({ soft: false, additive: true });
    expect(marks.call(id, 'setAdditive', [false])).toBe(true);
    expect(only<PointsState>()).toMatchObject({ soft: false, additive: false });
    expect(marks.call(id, 'setSoft', [true])).toBe(true);
    expect(only<PointsState>()).toMatchObject({ soft: true, additive: false });
  });

  it('take additive on every kind, and each of the two on its own', () => {
    const { marks, only } = rules();
    for (const kind of ['line', 'points', 'label']) {
      const id = marks.create(kind, { additive: true })!;
      expect(only<MarkState>().additive).toBe(true);
      expect(marks.call(id, 'setAdditive', [false])).toBe(true);
      expect(only<MarkState>().additive).toBe(false);
    }
    marks.create('points', { soft: true });
    expect(only<PointsState>()).toMatchObject({ soft: true, additive: false });
    marks.create('points', { additive: true });
    expect(only<PointsState>()).toMatchObject({ soft: false, additive: true });
  });

  it('answer null as the mark is made, and false after, for what is not a boolean, and change nothing', () => {
    const { marks, only } = rules();
    for (const bad of [1, 0, 'true', null, { on: true }]) {
      expect(marks.create('points', { soft: bad })).toBeNull();
      expect(marks.create('points', { additive: bad })).toBeNull();
      expect(marks.create('line', { additive: bad })).toBeNull();
    }
    expect(marks.states()).toHaveLength(0);
    const id = marks.create('points', { soft: true, additive: true })!;
    for (const bad of [1, 0, 'false', null, undefined, { on: false }]) {
      expect(marks.call(id, 'setSoft', [bad])).toBe(false);
      expect(marks.call(id, 'setAdditive', [bad])).toBe(false);
    }
    expect(only<PointsState>()).toMatchObject({ soft: true, additive: true });
  });

  it('keep soft to a set of points: a line and a label answer false', () => {
    const { marks } = rules();
    const line = marks.create('line', { soft: true })!;
    const label = marks.create('label', { text: 'A', soft: true })!;
    expect(marks.call(line, 'setSoft', [true])).toBe(false);
    expect(marks.call(label, 'setSoft', [true])).toBe(false);
    expect(marks.states().map((s) => 'soft' in s)).toEqual([false, false]);
  });

  it('do not lay the mark out again, and leave its colour, size and opacity as they were', () => {
    const { marks, only } = rules();
    const id = marks.create('points', { points: [0, 0, 0, 1, 1, 1], size: 9, opacity: 0.5, color: { r: 1, g: 0.5, b: 0, a: 0.8 } })!;
    const shape = only<PointsState>().shape;
    marks.call(id, 'setSoft', [true]);
    marks.call(id, 'setAdditive', [true]);
    expect(only<PointsState>()).toMatchObject({ shape, size: 9, opacity: 0.5, color: [1, 0.5, 0, 0.8] });
  });
});
