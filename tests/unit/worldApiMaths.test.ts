// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The World API's Vector3 and Quaternion maths that the prelude had deferred,
 * checked against an independent implementation: Babylon.js (which shares
 * the left-handed, +y-up frame) where it has the function, and plain formulas
 * elsewhere. The conventions are the legacy API's engine's, as
 * `tests/fixtures/oracle/README.md` states them: degrees, Euler z-x-y about
 * the world axes (`Qy * Qx * Qz`), the shorter slerp path, the identity's
 * axis (1, 0, 0).
 *
 * Tables of at least twenty inputs per member, with the degenerate cases
 * named in the issue: zero vectors, parallel and antiparallel pairs, 180°
 * rotations and the Euler poles.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, TestQuickJSWASMModule, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { Quaternion as BQuat, Vector3 as BVec3 } from '@babylonjs/core/Maths/math.vector';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { Sandbox } from '../../src/sandbox/sandboxTypes';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

async function withSandbox(body: (sandbox: Sandbox) => void): Promise<void> {
  const testModule = new TestQuickJSWASMModule(baseModule);
  const sandbox = createSandboxFromModule(testModule, {});
  try {
    body(sandbox);
  } finally {
    sandbox.dispose();
  }
  testModule.disposeAll();
  testModule.assertNoMemoryAllocated();
}

type V = { x: number; y: number; z: number };
type Q = { x: number; y: number; z: number; w: number };
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** A deterministic sequence, so a failing row is reproducible. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function vec(r: () => number, scale = 10): V {
  return { x: (r() - 0.5) * scale, y: (r() - 0.5) * scale, z: (r() - 0.5) * scale };
}
const v3 = (v: V): string => `new Vector3(${v.x}, ${v.y}, ${v.z})`;
const q4 = (q: Q): string => `new Quaternion(${q.x}, ${q.y}, ${q.z}, ${q.w})`;
const bv = (v: V): BVec3 => new BVec3(v.x, v.y, v.z);
const bq = (q: Q): BQuat => new BQuat(q.x, q.y, q.z, q.w);

function evalV(sandbox: Sandbox, expr: string): V {
  const r = sandbox.evaluate(`(function(){ var r = ${expr}; return [r.x, r.y, r.z]; })()`);
  if (!r.ok) throw new Error(`sandbox: ${JSON.stringify(r)}`);
  const [x, y, z] = r.value as number[];
  return { x: x!, y: y!, z: z! };
}
function evalQ(sandbox: Sandbox, expr: string): Q {
  const r = sandbox.evaluate(`(function(){ var r = ${expr}; return [r.x, r.y, r.z, r.w]; })()`);
  if (!r.ok) throw new Error(`sandbox: ${JSON.stringify(r)}`);
  const [x, y, z, w] = r.value as number[];
  return { x: x!, y: y!, z: z!, w: w! };
}
function evalN(sandbox: Sandbox, expr: string): number {
  const r = sandbox.evaluate(expr);
  if (!r.ok) throw new Error(`sandbox: ${JSON.stringify(r)}`);
  return r.value as number;
}
function closeV(actual: V, expected: V, digits = 6): void {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
  expect(actual.z).toBeCloseTo(expected.z, digits);
}
/** q and -q are one rotation. */
function closeRotation(actual: Q, expected: Q, digits = 5): void {
  const dot = actual.x * expected.x + actual.y * expected.y + actual.z * expected.z + actual.w * expected.w;
  const s = dot < 0 ? -1 : 1;
  expect(actual.x * s).toBeCloseTo(expected.x, digits);
  expect(actual.y * s).toBeCloseTo(expected.y, digits);
  expect(actual.z * s).toBeCloseTo(expected.z, digits);
  expect(actual.w * s).toBeCloseTo(expected.w, digits);
}
function rotate(q: Q, v: V): V {
  const out = BVec3.Zero();
  bv(v).rotateByQuaternionToRef(bq(q), out);
  return { x: out.x, y: out.y, z: out.z };
}

// ---- reference formulas (the engine's documented definitions) ----
const dot = (a: V, b: V): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V, b: V): V => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale = (a: V, s: number): V => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const mag = (a: V): number => Math.sqrt(dot(a, a));
const FLOAT_EPSILON = 1.17549435e-38;
function refProject(v: V, n: V): V {
  const sqr = dot(n, n);
  return sqr < FLOAT_EPSILON ? { x: 0, y: 0, z: 0 } : scale(n, dot(v, n) / sqr);
}
function refProjectOnPlane(v: V, n: V): V {
  const sqr = dot(n, n);
  return sqr < FLOAT_EPSILON ? v : sub(v, scale(n, dot(v, n) / sqr));
}
function refAngle(a: V, b: V): number {
  const d = Math.sqrt(dot(a, a) * dot(b, b));
  if (d < 1e-15) return 0;
  const c = Math.min(1, Math.max(-1, dot(a, b) / d));
  return Math.acos(c) * RAD;
}
function refSignedAngle(a: V, b: V, axis: V): number {
  const sign = dot(axis, cross(a, b)) >= 0 ? 1 : -1;
  return refAngle(a, b) * sign;
}
function refClamp(v: V, max: number): V {
  const sqr = dot(v, v);
  if (sqr > max * max) {
    const m = Math.sqrt(sqr);
    return scale(v, max / m);
  }
  return v;
}
function refMoveTowards(a: V, b: V, maxDelta: number): V {
  const to = sub(b, a);
  const sq = dot(to, to);
  if (sq === 0 || (maxDelta >= 0 && sq <= maxDelta * maxDelta)) return b;
  const d = Math.sqrt(sq);
  return { x: a.x + (to.x / d) * maxDelta, y: a.y + (to.y / d) * maxDelta, z: a.z + (to.z / d) * maxDelta };
}
function refOrthoNormalize(a: V, b: V): [V, V] {
  const m = mag(a);
  const n = m > 1e-6 ? scale(a, 1 / m) : { x: 1, y: 0, z: 0 };
  let t = sub(b, scale(n, dot(b, n)));
  const tm = mag(t);
  if (tm > 1e-6) t = scale(t, 1 / tm);
  else {
    // any unit vector perpendicular to n
    if (Math.abs(n.z) > Math.SQRT1_2) {
      const k = 1 / Math.sqrt(n.y * n.y + n.z * n.z);
      t = { x: 0, y: -n.z * k, z: n.y * k };
    } else {
      const k = 1 / Math.sqrt(n.x * n.x + n.y * n.y);
      t = { x: -n.y * k, y: n.x * k, z: 0 };
    }
  }
  return [n, t];
}

describe('Vector3 — the deferred members against the reference (20+ rows each)', () => {
  const r = lcg(7);
  const rows: Array<[V, V]> = [];
  for (let i = 0; i < 20; i += 1) rows.push([vec(r), vec(r)]);
  rows.push([{ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3 }]); // zero vector
  rows.push([{ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0 }]); // zero normal
  rows.push([{ x: 1, y: 2, z: 3 }, { x: 2, y: 4, z: 6 }]); // parallel
  rows.push([{ x: 1, y: 2, z: 3 }, { x: -1, y: -2, z: -3 }]); // antiparallel

  it('Project / ProjectOnPlane / GetReflectedVector', async () => {
    await withSandbox((s) => {
      for (const [v, n] of rows) {
        closeV(evalV(s, `Vector3.Project(${v3(v)}, ${v3(n)})`), refProject(v, n));
        closeV(evalV(s, `Vector3.ProjectOnPlane(${v3(v)}, ${v3(n)})`), refProjectOnPlane(v, n));
        const reflected = BVec3.Reflect(bv(v), bv(n));
        closeV(evalV(s, `Vector3.GetReflectedVector(${v3(v)}, ${v3(n)})`), { x: reflected.x, y: reflected.y, z: reflected.z });
      }
    });
  });

  it('GetSignedAngle (degrees, signed by the axis) and GetAngle agree with the reference', async () => {
    await withSandbox((s) => {
      const axes: V[] = [{ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }];
      rows.forEach(([a, b], i) => {
        const axis = axes[i % axes.length]!;
        expect(evalN(s, `Vector3.GetSignedAngle(${v3(a)}, ${v3(b)}, ${v3(axis)})`)).toBeCloseTo(refSignedAngle(a, b, axis), 4);
      });
      // A right angle each way about +y, and the straight line.
      expect(evalN(s, 'Vector3.GetSignedAngle(Vector3.forward, Vector3.right, Vector3.up)')).toBeCloseTo(90, 5);
      expect(evalN(s, 'Vector3.GetSignedAngle(Vector3.right, Vector3.forward, Vector3.up)')).toBeCloseTo(-90, 5);
      expect(evalN(s, 'Vector3.GetSignedAngle(Vector3.forward, Vector3.back, Vector3.up)')).toBeCloseTo(180, 5);
    });
  });

  it('GetMin / GetMax / GetClampedVector3', async () => {
    await withSandbox((s) => {
      rows.forEach(([a, b], i) => {
        const mn = BVec3.Minimize(bv(a), bv(b));
        const mx = BVec3.Maximize(bv(a), bv(b));
        closeV(evalV(s, `Vector3.GetMin(${v3(a)}, ${v3(b)})`), { x: mn.x, y: mn.y, z: mn.z });
        closeV(evalV(s, `Vector3.GetMax(${v3(a)}, ${v3(b)})`), { x: mx.x, y: mx.y, z: mx.z });
        const max = [0, 0.5, 2, 100][i % 4]!;
        closeV(evalV(s, `Vector3.GetClampedVector3(${v3(a)}, ${max})`), refClamp(a, max));
      });
    });
  });

  it('LinearlyInterpolate (toward, by at most a distance) and LinearlyInterpolatePercentUnclamped', async () => {
    await withSandbox((s) => {
      rows.forEach(([a, b], i) => {
        const d = [0, 0.1, 1, 50, -1][i % 5]!;
        closeV(evalV(s, `Vector3.LinearlyInterpolate(${v3(a)}, ${v3(b)}, ${d})`), refMoveTowards(a, b, d));
        const t = [-0.5, 0, 0.25, 1, 1.5][i % 5]!;
        const l = BVec3.Lerp(bv(a), bv(b), t); // Babylon's Lerp does not clamp
        closeV(evalV(s, `Vector3.LinearlyInterpolatePercentUnclamped(${v3(a)}, ${v3(b)}, ${t})`), { x: l.x, y: l.y, z: l.z });
      });
      // The clamped percent form stays clamped.
      closeV(evalV(s, 'Vector3.LinearlyInterpolatePercent(Vector3.zero, Vector3.one, 2)'), { x: 1, y: 1, z: 1 });
    });
  });

  it('GetNormalizedAndOrthagonal: a unit first vector and a unit second one perpendicular to it (Item1, Item2)', async () => {
    await withSandbox((s) => {
      for (const [a, b] of rows) {
        const [n, t] = refOrthoNormalize(a, b);
        const got = s.evaluate(
          `(function(){ var r = new Vector3().GetNormalizedAndOrthagonal(${v3(a)}, ${v3(b)}); return [r.Item1.x, r.Item1.y, r.Item1.z, r.Item2.x, r.Item2.y, r.Item2.z]; })()`,
        );
        if (!got.ok) throw new Error(JSON.stringify(got));
        const [nx, ny, nz, tx, ty, tz] = got.value as number[];
        closeV({ x: nx!, y: ny!, z: nz! }, n);
        // The second is unit and perpendicular; for the degenerate rows any such vector is right.
        expect(Math.hypot(tx!, ty!, tz!)).toBeCloseTo(1, 6);
        expect(nx! * tx! + ny! * ty! + nz! * tz!).toBeCloseTo(0, 6);
        if (mag(cross(a, b)) > 1e-6) closeV({ x: tx!, y: ty!, z: tz! }, t);
      }
    });
  });
});

describe('Quaternion — the deferred members against the reference', () => {
  const r = lcg(11);
  const eulers: V[] = [];
  for (let i = 0; i < 20; i += 1) eulers.push({ x: (r() - 0.5) * 170, y: r() * 360, z: (r() - 0.5) * 360 });
  const named: V[] = [
    { x: 0, y: 0, z: 0 },
    { x: 90, y: 0, z: 0 },
    { x: 0, y: 90, z: 0 },
    { x: 0, y: 0, z: 90 },
    { x: 30, y: 45, z: 60 },
    { x: 180, y: 0, z: 0 },
    { x: 0, y: 180, z: 0 },
    { x: -45, y: 270, z: 10 },
  ];

  it('FromEulerAngles(x, y, z) is z about z, then x about x, then y about y (Qy·Qx·Qz)', async () => {
    await withSandbox((s) => {
      for (const e of [...eulers, ...named]) {
        const expected = BQuat.RotationYawPitchRoll(e.y * DEG, e.x * DEG, e.z * DEG);
        closeRotation(evalQ(s, `Quaternion.FromEulerAngles(${e.x}, ${e.y}, ${e.z})`), expected);
      }
      // Hand-known: a quarter turn about each axis.
      closeRotation(evalQ(s, 'Quaternion.FromEulerAngles(90, 0, 0)'), { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 });
      closeRotation(evalQ(s, 'Quaternion.FromEulerAngles(0, 90, 0)'), { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 });
      closeRotation(evalQ(s, 'Quaternion.FromEulerAngles(0, 0, 90)'), { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 });
    });
  });

  it('GetEulerAngles inverts FromEulerAngles away from the poles, in [0, 360)', async () => {
    await withSandbox((s) => {
      for (const e of [...eulers, { x: 30, y: 45, z: 60 }, { x: -45, y: 270, z: 10 }]) {
        const got = evalV(s, `Quaternion.FromEulerAngles(${e.x}, ${e.y}, ${e.z}).GetEulerAngles()`);
        const wrap = (d: number): number => ((d % 360) + 360) % 360;
        expect(got.x).toBeGreaterThanOrEqual(0);
        expect(got.x).toBeLessThan(360);
        expect(got.y).toBeGreaterThanOrEqual(0);
        expect(got.z).toBeGreaterThanOrEqual(0);
        // The same rotation back: compare as quaternions, since (x, y, z) has two spellings.
        const back = evalQ(s, `Quaternion.FromEulerAngles(${got.x}, ${got.y}, ${got.z})`);
        closeRotation(back, BQuat.RotationYawPitchRoll(e.y * DEG, e.x * DEG, e.z * DEG), 4);
        // Away from the poles the spelling is the input's.
        if (Math.abs(e.x) < 85) {
          expect(wrap(got.x)).toBeCloseTo(wrap(e.x), 3);
          expect(wrap(got.y)).toBeCloseTo(wrap(e.y), 3);
          expect(wrap(got.z)).toBeCloseTo(wrap(e.z), 3);
        }
      }
    });
  });

  it('at the poles (x = ±90°) z reads 0 and y carries the rest, and the rotation still round-trips', async () => {
    await withSandbox((s) => {
      for (const [x, y, z] of [
        [90, 20, 0],
        [90, 0, 30],
        [-90, 40, 0],
        [-90, 10, 50],
      ] as const) {
        const got = evalV(s, `Quaternion.FromEulerAngles(${x}, ${y}, ${z}).GetEulerAngles()`);
        expect(got.z).toBeCloseTo(0, 3);
        expect(got.x).toBeCloseTo(x === 90 ? 90 : 270, 3);
        const back = evalQ(s, `Quaternion.FromEulerAngles(${got.x}, ${got.y}, ${got.z})`);
        closeRotation(back, BQuat.RotationYawPitchRoll(y * DEG, x * DEG, z * DEG), 4);
      }
    });
  });

  it('CreateLookRotation(forward, up) looks down forward with up as near up as it can; degenerate inputs give the identity', async () => {
    await withSandbox((s) => {
      const r2 = lcg(13);
      const rows: Array<[V, V]> = [];
      for (let i = 0; i < 20; i += 1) rows.push([vec(r2), vec(r2)]);
      rows.push([{ x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 }]);
      rows.push([{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }]);
      rows.push([{ x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }]);
      // The reference is the definition itself: the rotation takes +z onto
      // forward and +y onto up with its forward component removed (the
      // nearest up that leaves forward where it is). Babylon's look helper is
      // a view rotation (it sends +z to −forward), so it is not used here.
      for (const [f, u] of rows) {
        if (mag(cross(f, u)) < 1e-6) continue;
        const got = evalQ(s, `Quaternion.CreateLookRotation(${v3(f)}, ${v3(u)})`);
        expect(Math.hypot(got.x, got.y, got.z, got.w)).toBeCloseTo(1, 6);
        const fn = scale(f, 1 / mag(f));
        closeV(rotate(got, { x: 0, y: 0, z: 1 }), fn, 4);
        const upPerp = sub(u, scale(fn, dot(u, fn)));
        closeV(rotate(got, { x: 0, y: 1, z: 0 }), scale(upPerp, 1 / mag(upPerp)), 4);
      }
      // One argument: up defaults to +y.
      const oneArg = evalQ(s, 'Quaternion.CreateLookRotation(Vector3.right)');
      closeV(rotate(oneArg, { x: 0, y: 0, z: 1 }), { x: 1, y: 0, z: 0 }, 5);
      closeV(rotate(oneArg, { x: 0, y: 1, z: 0 }), { x: 0, y: 1, z: 0 }, 5);
      // A quarter turn about +y, as the hand-derived value.
      closeRotation(oneArg, { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, 5);
      // Zero forward, or up along forward: the identity, never NaN.
      closeRotation(evalQ(s, 'Quaternion.CreateLookRotation(Vector3.zero, Vector3.up)'), { x: 0, y: 0, z: 0, w: 1 });
      closeRotation(evalQ(s, 'Quaternion.CreateLookRotation(Vector3.up, Vector3.up)'), { x: 0, y: 0, z: 0, w: 1 });
      closeRotation(evalQ(s, 'Quaternion.CreateLookRotation(Vector3.up, Vector3.down)'), { x: 0, y: 0, z: 0, w: 1 });
    });
  });

  it('GetInverse, GetAngle, the Lerp family and SphericallyInterpolate agree with the reference', async () => {
    await withSandbox((s) => {
      const r2 = lcg(17);
      for (let i = 0; i < 22; i += 1) {
        const a = BQuat.RotationYawPitchRoll(r2() * 6.28, (r2() - 0.5) * 3, (r2() - 0.5) * 6.28);
        const b = i === 20 ? a.clone() : i === 21 ? a.scale(-1) : BQuat.RotationYawPitchRoll(r2() * 6.28, (r2() - 0.5) * 3, (r2() - 0.5) * 6.28);
        const qa = { x: a.x, y: a.y, z: a.z, w: a.w };
        const qb = { x: b.x, y: b.y, z: b.z, w: b.w };
        const inv = BQuat.Inverse(a);
        closeRotation(evalQ(s, `Quaternion.GetInverse(${q4(qa)})`), { x: inv.x, y: inv.y, z: inv.z, w: inv.w });
        const d = Math.min(1, Math.abs(BQuat.Dot(a, b)));
        const angle = d > 1 - 1e-6 ? 0 : Math.acos(d) * 2 * RAD;
        expect(evalN(s, `Quaternion.GetAngle(${q4(qa)}, ${q4(qb)})`)).toBeCloseTo(angle, 3);
        const t = [0, 0.3, 0.5, 1][i % 4]!;
        const sl = BQuat.Slerp(a, b, t);
        closeRotation(evalQ(s, `Quaternion.SphericallyInterpolate(${q4(qa)}, ${q4(qb)}, ${t})`), { x: sl.x, y: sl.y, z: sl.z, w: sl.w }, 4);
        // Unclamped slerp at 1.5 continues past the target; at t in [0,1] it is the slerp.
        closeRotation(evalQ(s, `Quaternion.SphericallyInterpolateUnclamped(${q4(qa)}, ${q4(qb)}, ${t})`), { x: sl.x, y: sl.y, z: sl.z, w: sl.w }, 4);
        // Lerp: normalised linear blend toward the nearer spelling of b.
        const sign = BQuat.Dot(a, b) < 0 ? -1 : 1;
        const lerp = new BQuat(
          a.x + (b.x * sign - a.x) * t,
          a.y + (b.y * sign - a.y) * t,
          a.z + (b.z * sign - a.z) * t,
          a.w + (b.w * sign - a.w) * t,
        ).normalize();
        closeRotation(evalQ(s, `Quaternion.LinearlyInterpolatePercent(${q4(qa)}, ${q4(qb)}, ${t})`), { x: lerp.x, y: lerp.y, z: lerp.z, w: lerp.w }, 4);
        // Interpolate (rotate toward by at most maxDegrees): never overshoots, reaches the target when allowed.
        const maxDeg = [0, 10, 1000][i % 3]!;
        const stepped = evalQ(s, `Quaternion.Interpolate(${q4(qa)}, ${q4(qb)}, ${maxDeg})`);
        const moved = evalN(s, `Quaternion.GetAngle(${q4(qa)}, ${q4(stepped)})`);
        expect(moved).toBeLessThanOrEqual(Math.min(maxDeg, angle) + 1e-3);
        if (maxDeg >= angle) closeRotation(stepped, qb, 4);
      }
      // Percent lerp clamps; the unclamped one does not.
      closeRotation(evalQ(s, 'Quaternion.LinearlyInterpolatePercent(Quaternion.identity, Quaternion.FromEulerAngles(0, 90, 0), 2)'), BQuat.RotationYawPitchRoll(Math.PI / 2, 0, 0), 4);
      const over = evalQ(s, 'Quaternion.LinearlyInterpolatePercentUnclamped(Quaternion.identity, Quaternion.FromEulerAngles(0, 90, 0), 2)');
      expect(Math.abs(over.y)).toBeGreaterThan(Math.SQRT1_2 + 1e-3);
    });
  });

  it('GetRotationFromToVector3s turns from onto to by the shortest arc; antiparallel is a half turn about a perpendicular; zero is the identity', async () => {
    await withSandbox((s) => {
      const r2 = lcg(19);
      const rows: Array<[V, V]> = [];
      for (let i = 0; i < 20; i += 1) rows.push([vec(r2), vec(r2)]);
      rows.push([{ x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }]); // antiparallel
      rows.push([{ x: 3, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }]); // antiparallel, unequal lengths
      rows.push([{ x: 1, y: 2, z: 3 }, { x: 2, y: 4, z: 6 }]); // parallel: identity
      for (const [f, t] of rows) {
        const got = evalQ(s, `Quaternion.GetRotationFromToVector3s(${v3(f)}, ${v3(t)})`);
        expect(Math.hypot(got.x, got.y, got.z, got.w)).toBeCloseTo(1, 5);
        const turned = rotate(got, scale(f, 1 / mag(f)));
        closeV(turned, scale(t, 1 / mag(t)), 4);
        if (dot(f, t) < -0.999 * mag(f) * mag(t)) {
          expect(got.w).toBeCloseTo(0, 5); // 180°
          expect(dot({ x: got.x, y: got.y, z: got.z }, f)).toBeCloseTo(0, 5); // about a perpendicular
        }
      }
      closeRotation(evalQ(s, 'Quaternion.GetRotationFromToVector3s(Vector3.zero, Vector3.up)'), { x: 0, y: 0, z: 0, w: 1 });
      closeRotation(evalQ(s, 'Quaternion.GetRotationFromToVector3s(Vector3.up, Vector3.up)'), { x: 0, y: 0, z: 0, w: 1 });
    });
  });

  it('the (angle, axis) constructor and GetAngleAxis are inverses; the identity reports axis (1, 0, 0)', async () => {
    await withSandbox((s) => {
      const r2 = lcg(23);
      for (let i = 0; i < 20; i += 1) {
        const axis = vec(r2);
        const angle = r2() * 350 + 1;
        const expected = BQuat.RotationAxis(bv(axis).normalize(), angle * DEG);
        const got = evalQ(s, `new Quaternion(${angle}, ${v3(axis)})`);
        closeRotation(got, { x: expected.x, y: expected.y, z: expected.z, w: expected.w }, 5);
        const back = s.evaluate(`(function(){ var r = ${q4(got)}.GetAngleAxis(); return [r.Item1, r.Item2.x, r.Item2.y, r.Item2.z]; })()`);
        if (!back.ok) throw new Error(JSON.stringify(back));
        const [a, x, y, z] = back.value as number[];
        expect(a).toBeCloseTo(angle, 3);
        const unit = scale(axis, 1 / mag(axis));
        closeV({ x: x!, y: y!, z: z! }, unit, 4);
      }
      const id = s.evaluate('(function(){ var r = Quaternion.identity.GetAngleAxis(); return [r.Item1, r.Item2.x, r.Item2.y, r.Item2.z]; })()');
      expect(id).toEqual({ ok: true, value: [0, 1, 0, 0] });
      // A zero axis builds the identity, never NaN.
      closeRotation(evalQ(s, 'new Quaternion(45, Vector3.zero)'), { x: 0, y: 0, z: 0, w: 1 });
      // The four-number constructor is untouched.
      expect(s.evaluate('var q = new Quaternion(1, 2, 3, 4); [q.x, q.y, q.z, q.w]')).toEqual({ ok: true, value: [1, 2, 3, 4] });
    });
  });

  it('the DEFERRED notes are gone from the prelude and every member is installed', async () => {
    const { WORLD_API_PRELUDE } = await import('../../src/sandbox/worldApiPrelude');
    expect(WORLD_API_PRELUDE).not.toMatch(/DEFERRED \(need the legacy API/);
    await withSandbox((s) => {
      for (const m of [
        'Vector3.Project',
        'Vector3.ProjectOnPlane',
        'Vector3.GetReflectedVector',
        'Vector3.GetSignedAngle',
        'Vector3.GetMin',
        'Vector3.GetMax',
        'Vector3.GetClampedVector3',
        'Vector3.LinearlyInterpolate',
        'Vector3.LinearlyInterpolatePercentUnclamped',
        'Vector3.prototype.GetNormalizedAndOrthagonal',
        'Quaternion.FromEulerAngles',
        'Quaternion.prototype.GetEulerAngles',
        'Quaternion.CreateLookRotation',
        'Quaternion.GetInverse',
        'Quaternion.GetAngle',
        'Quaternion.LinearlyInterpolatePercent',
        'Quaternion.LinearlyInterpolate',
        'Quaternion.LinearlyInterpolatePercentUnclamped',
        'Quaternion.SphericallyInterpolate',
        'Quaternion.SphericallyInterpolateUnclamped',
        'Quaternion.Interpolate',
        'Quaternion.GetRotationFromToVector3s',
        'Quaternion.prototype.GetAngleAxis',
      ]) {
        expect(s.evaluate(`typeof ${m}`)).toEqual({ ok: true, value: 'function' });
      }
    });
  });
});
