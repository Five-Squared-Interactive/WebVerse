# The World API maths oracle

The two C# files beside this note are the legacy World API's `Vector3` and
`Quaternion` value types, copied unchanged from the public WebVerse runtime:

- Repository: https://github.com/Five-Squared-Interactive/WebVerse-Runtime (MIT)
- Commit: `e2d225a0db81f14ebf997cac1d46fc52eb272059` (2026-06-06)
- Paths: `Assets/Runtime/Handlers/JavascriptHandler/APIs/WorldTypes/Scripts/Vector3.cs`
  and `.../Quaternion.cs`

They are the authority for which members exist, their names, their parameter
order, and what each returns. Every member they implement delegates to the
engine's own maths (`UnityEngine.Vector3`, `UnityEngine.Quaternion`), so the
formulas behind them are the engine's, which that engine documents:

- Handedness and axes: left-handed, +y up, +z forward; degrees throughout.
- Euler angles (`FromEulerAngles`, `GetEulerAngles`): a rotation of z degrees
  about z, then x about x, then y about y, each about the world axes. As a
  product of axis rotations that is `Qy * Qx * Qz`. `GetEulerAngles` returns
  each angle in `[0, 360)` (a value within 0.0001 rad below zero reads as
  zero); at the poles (x = ±90°) z is reported as 0 and y carries the rest.
- `CreateLookRotation(forward, up)`: the rotation whose +z is `forward` and
  whose +y is as close to `up` as that allows; a zero forward, or an up
  parallel to forward, yields the identity.
- `GetRotationFromToVector3s(from, to)`: the shortest arc; antiparallel inputs
  rotate 180° about an axis perpendicular to `from`.
- `SphericallyInterpolate` takes the shorter path (the second quaternion is
  negated when the dot product is negative); `Interpolate` is a slerp bounded
  by `maxDegrees`.
- `GetAngleAxis` reports the angle in degrees and a unit axis; the identity's
  axis is (1, 0, 0).
- `GetSignedAngle(a, b, axis)` is the unsigned angle signed by the axis'
  agreement with `a × b`; a zero cross product reads as positive.
- `GetNormalizedAndOrthagonal(a, b)` normalises `a` and makes `b` unit and
  perpendicular to it; a `b` parallel to `a` becomes an arbitrary unit
  perpendicular.
- `Project`, `ProjectOnPlane`, `GetReflectedVector`, `GetClampedVector3`,
  `GetMin`, `GetMax`, `LinearlyInterpolate` (move toward by at most a
  distance) and the percent interpolations are the usual definitions; a
  degenerate normal projects to zero (or leaves the vector, on a plane).

The unit tests in `tests/unit/worldApiMaths.test.ts` check the sandbox
implementation against an independent one (Babylon.js, which shares the
handedness and axes, and plain formulas) over tables of inputs that include
the degenerate cases.
