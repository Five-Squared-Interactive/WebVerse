// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Lines, points and labels from a script (script-interface §10), in real
 * QuickJS:
 *
 *  - Marks.CreateLine, CreatePoints and CreateLabel hand back a handle
 *    holding only an id, and their options cross as plain data, with lists
 *    of Vector3 and Color flattened to numbers;
 *  - every call on a handle crosses as plain data and answers a boolean;
 *  - a handle has exactly the calls the interface names;
 *  - a frame callback changes a mark before the frame is drawn;
 *  - where the document does not declare the profile each Create answers
 *    null, and the script is told why once.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, SandboxOptions, SerializableValue } from '../../src/sandbox/sandboxTypes';
import { createWorldMarks, type LineState } from '../../src/scene/marks/marks';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function makeHost(answer: (kind: string) => string | null | undefined = () => undefined) {
  const created: Array<{ kind: string; options: SerializableValue }> = [];
  const calls: Array<{ id: string; method: string; args: readonly SerializableValue[] }> = [];
  let n = 0;
  const host = {
    get: (id: string) => id,
    getByTag: (tag: string) => tag,
    markCreate: (kind: string, options: SerializableValue) => {
      created.push({ kind, options });
      const said = answer(kind);
      return said === undefined ? `mark-${++n}` : said;
    },
    markCall: (id: string, method: string, args: readonly SerializableValue[]) => {
      calls.push({ id, method, args });
      return method !== 'setWidth' || typeof args[0] === 'number';
    },
  } as unknown as EntityApiHost;
  return { host, created, calls };
}

const sandbox = (host: EntityApiHost | undefined, extra: Partial<SandboxOptions> = {}) =>
  createSandboxFromModule(baseModule, { ...(host ? { entityApi: host } : {}), onLog: () => undefined, ...extra });

describe('lines, points and labels, from a script', () => {
  it('makes a line from plain options, a list of Vector3 crossing as numbers', () => {
    const { host, created } = makeHost();
    const sb = sandbox(host);
    sb.runScript(
      `var line = Marks.CreateLine({ entity: Entity.Get('craft'), points: [new Vector3(1, 2, 3), new Vector3(4, 5, 6)], color: new Color(1, 0.5, 0, 1), width: 3, dash: 8, gap: 4, closed: true, occluded: false });`,
      'a.js',
    );
    expect(created).toEqual([{ kind: 'line', options: { entity: 'craft', points: [1, 2, 3, 4, 5, 6], color: { r: 1, g: 0.5, b: 0, a: 1 }, width: 3, dash: 8, gap: 4, closed: true, occluded: false } }]);
    expect(sb.evaluate('line instanceof Object && Object.keys(line).join()')).toEqual({ ok: true, value: '_id' });
    sb.dispose();
  });

  it('makes a set of points from flat lists or lists of values, and a label at a Vector3', () => {
    const { host, created } = makeHost();
    const sb = sandbox(host);
    sb.runScript(
      [
        `Marks.CreatePoints({ points: [0, 0, 1, 0, 1, 0], colors: [new Color(1, 0, 0, 1), new Color(0, 0, 1, 0.5)], sizes: [2, 5], size: 3, atInfinity: true, src: 'sky.glb' });`,
        `Marks.CreateLabel({ text: 'Station 4', point: new Vector3(7, 8, 9), size: 18, anchor: 'right' });`,
      ].join('\n'),
      'a.js',
    );
    expect(created[0]).toEqual({ kind: 'points', options: { points: [0, 0, 1, 0, 1, 0], colors: [1, 0, 0, 1, 0, 0, 1, 0.5], sizes: [2, 5], size: 3, atInfinity: true, src: 'sky.glb' } });
    expect(created[1]).toEqual({ kind: 'label', options: { text: 'Station 4', point: { x: 7, y: 8, z: 9 }, size: 18, anchor: 'right' } });
    sb.dispose();
  });

  it('makes a soft, additive set of points, the two options crossing as they were written', () => {
    const { host, created } = makeHost();
    const sb = sandbox(host);
    sb.runScript(`Marks.CreatePoints({ points: [0, 0, 1], size: 24, soft: true, additive: true });`, 'a.js');
    expect(created).toEqual([{ kind: 'points', options: { points: [0, 0, 1], size: 24, soft: true, additive: true } }]);
    sb.dispose();
  });

  it('sends every call on a mark as plain data and answers a boolean', () => {
    const { host, calls } = makeHost();
    const sb = sandbox(host);
    sb.runScript(`var m = Marks.CreateLine({}); var p = Marks.CreatePoints({}); var l = Marks.CreateLabel({});`, 'a.js');
    const run = (code: string): unknown => {
      const r = sb.evaluate(code);
      expect(r.ok, code).toBe(true);
      return (r as { value: unknown }).value;
    };
    expect(run('m.SetPoints([new Vector3(1, 2, 3), new Vector3(4, 5, 6)])')).toBe(true);
    expect(run('p.SetPoints([1, 2, 3], [new Color(1, 1, 0, 1)], [6])')).toBe(true);
    expect(run('m.SetColor(new Color(0, 1, 0, 0.5))')).toBe(true);
    expect(run('m.SetWidth(4)')).toBe(true);
    expect(run('m.SetWidth("wide")')).toBe(false);
    expect(run('m.SetDash(8)')).toBe(true);
    expect(run('m.SetDash(8, 3)')).toBe(true);
    expect(run('p.SetSize(5)')).toBe(true);
    expect(run('l.SetText("Here")')).toBe(true);
    expect(run('l.SetPoint(new Vector3(1, 2, 3))')).toBe(true);
    expect(run('m.SetOccluded(false)')).toBe(true);
    expect(run('m.SetVisible(false)')).toBe(true);
    expect(run('p.SetOpacity(0.25)')).toBe(true);
    expect(run('p.SetSoft(true)')).toBe(true);
    expect(run('p.SetAdditive(true)')).toBe(true);
    expect(run('m.SetEntity(Entity.Get("craft"))')).toBe(true);
    expect(run('m.SetEntity(null)')).toBe(true);
    expect(run('m.Remove()')).toBe(true);
    expect(calls).toEqual([
      { id: 'mark-1', method: 'setPoints', args: [[1, 2, 3, 4, 5, 6], null, null] },
      { id: 'mark-2', method: 'setPoints', args: [[1, 2, 3], [1, 1, 0, 1], [6]] },
      { id: 'mark-1', method: 'setColor', args: [{ r: 0, g: 1, b: 0, a: 0.5 }] },
      { id: 'mark-1', method: 'setWidth', args: [4] },
      { id: 'mark-1', method: 'setWidth', args: ['wide'] },
      { id: 'mark-1', method: 'setDash', args: [8, null] },
      { id: 'mark-1', method: 'setDash', args: [8, 3] },
      { id: 'mark-2', method: 'setSize', args: [5] },
      { id: 'mark-3', method: 'setText', args: ['Here'] },
      { id: 'mark-3', method: 'setPoint', args: [{ x: 1, y: 2, z: 3 }] },
      { id: 'mark-1', method: 'setOccluded', args: [false] },
      { id: 'mark-1', method: 'setVisible', args: [false] },
      { id: 'mark-2', method: 'setOpacity', args: [0.25] },
      { id: 'mark-2', method: 'setSoft', args: [true] },
      { id: 'mark-2', method: 'setAdditive', args: [true] },
      { id: 'mark-1', method: 'setEntity', args: ['craft'] },
      { id: 'mark-1', method: 'setEntity', args: [null] },
      { id: 'mark-1', method: 'remove', args: [] },
    ]);
    sb.dispose();
  });

  it('has exactly the calls the interface names, on the handle and on Marks', () => {
    const { host } = makeHost();
    const sb = sandbox(host);
    sb.runScript('var m = Marks.CreateLine({});', 'a.js');
    expect(sb.evaluate('Object.keys(Object.getPrototypeOf(m)).sort().join()')).toEqual({
      ok: true,
      value: 'Remove,SetAdditive,SetColor,SetDash,SetEntity,SetOccluded,SetOpacity,SetPoint,SetPoints,SetSize,SetSoft,SetText,SetVisible,SetWidth',
    });
    expect(sb.evaluate('Object.keys(Marks).sort().join()')).toEqual({ ok: true, value: 'CreateLabel,CreateLine,CreatePoints' });
    sb.dispose();
  });

  it('answers null where the host does, and false for a list that is not one', () => {
    const { host, calls } = makeHost(() => null);
    const sb = sandbox(host);
    expect(sb.evaluate('Marks.CreateLine({ points: [0, 0, 0, 1, 0, 0] })')).toEqual({ ok: true, value: null });
    sb.dispose();
    const ok = makeHost();
    const sb2 = sandbox(ok.host);
    sb2.runScript('var m = Marks.CreateLine({}); m.SetPoints("east");', 'a.js');
    expect(ok.calls).toEqual([{ id: 'mark-1', method: 'setPoints', args: [false, null, null] }]);
    expect(calls).toEqual([]);
    sb2.dispose();
  });

  it('answers null, and says why once, where the document does not declare the profile', () => {
    const logs: string[] = [];
    // A host with no marks: what the session gives a document that does not declare the profile.
    const host = { get: (id: string) => id, markCreate: () => undefined, markCall: () => false } as unknown as EntityApiHost;
    const sb = sandbox(host, { onLog: (m) => logs.push(m) });
    expect(sb.evaluate('Marks.CreateLine({})')).toEqual({ ok: true, value: null });
    expect(sb.evaluate('Marks.CreateLabel({ text: "A" })')).toEqual({ ok: true, value: null });
    expect(logs.filter((m) => m.includes('<profile>marks</profile>'))).toHaveLength(1);
    sb.dispose();
    const none = sandbox(undefined);
    expect(none.evaluate('Marks.CreatePoints({})')).toEqual({ ok: true, value: null });
    none.dispose();
  });

  it('changes a real line from a frame callback, before the frame is drawn', () => {
    const marks = createWorldMarks({ ownsEntity: () => true, load: async () => ({ dispose: () => undefined }), fetchPoints: async () => ({ refused: 'none' }), warn: () => undefined });
    const host = {
      get: (id: string) => id,
      markCreate: (kind: string, options: SerializableValue) => marks.create(kind, options),
      markCall: (id: string, method: string, args: readonly SerializableValue[]) => marks.call(id, method, args),
    } as unknown as EntityApiHost;
    const sb = sandbox(host);
    sb.runScript(
      [
        'var t = 0;',
        'var orbit = Marks.CreateLine({ points: [0, 0, 0, 1, 0, 0], dash: 6 });',
        'Time.OnFrame(function (seconds) { t += 1; orbit.SetPoints([new Vector3(0, 0, 0), new Vector3(t, 0, 0), new Vector3(t, t, 0)]); });',
      ].join('\n'),
      'a.js',
    );
    const line = marks.states()[0] as LineState;
    expect(line).toMatchObject({ kind: 'line', dash: 6, gap: 6 });
    sb.tick(16, true);
    expect([...line.points]).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0]);
    sb.tick(16, true);
    expect([...line.points]).toEqual([0, 0, 0, 2, 0, 0, 2, 2, 0]);
    sb.dispose();
  });
});
