// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The world API reference is checked against the code.
 *
 * Documentation handed to someone outside — or to an assistant building a
 * world — is only worth having if it is true. The failure mode is not a typo,
 * it is rot: the Blender add-on shipped a format reference for VEML 3.0 for
 * over a year after it stopped emitting 3.0, publicly, and nothing noticed
 * because nothing was checking.
 *
 * So this asserts both directions. Every global the prelude installs is
 * documented, so a world author is never missing a capability they have; and
 * nothing documented is absent from the prelude, so an assistant is never
 * handed a function that does not exist. The second direction is the one that
 * matters for generated code: a plausible call to a missing global fails
 * inside a sandbox, where the error is hardest to read.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  OVERRIDES,
  TYPES,
  generate,
  key,
  paramType,
  signatures,
} from '../../tools/world-api-dts.mjs';
import {
  compare,
  documentedGlobals,
  installedGlobals,
} from '../../tools/world-api-surface.mjs';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const reference = readFileSync(join(appRoot, 'docs', 'WORLD-API.md'), 'utf8');

describe('docs/WORLD-API.md against the sandbox prelude', () => {
  it('documents every global a world script can see', () => {
    const { undocumented } = compare(installedGlobals(), documentedGlobals(reference));
    expect(
      undocumented,
      `${undocumented.length} global(s) a world can call are not in the reference: ` +
        `${undocumented.join(', ')}. Add a "### Name" section, or rename it with a ` +
        `leading underscore if it is host scaffolding rather than API.`,
    ).toEqual([]);
  });

  it('describes nothing the sandbox does not install', () => {
    const { invented } = compare(installedGlobals(), documentedGlobals(reference));
    expect(
      invented,
      `${invented.length} name(s) are documented but do not exist: ${invented.join(', ')}. ` +
        `Generated code calling these fails inside the sandbox.`,
    ).toEqual([]);
  });

  it('finds a real surface at all, rather than passing on an empty read', () => {
    // Calibration. Both assertions above are satisfied by two empty lists, so
    // a prelude that stopped matching would look like perfect documentation.
    const installed = installedGlobals();
    expect(installed.length).toBeGreaterThan(20);
    expect(installed).toContain('MeshEntity');
    expect(installed).toContain('Entity');
  });

  it('excludes host scaffolding by the underscore rule', () => {
    const installed = installedGlobals();
    expect(installed).not.toContain('__log');
    expect(installed).not.toContain('INTERNAL_CONTEXTS_');
    // And the rule is doing work rather than matching nothing: the prelude
    // really does install those names.
    const source = readFileSync(join(appRoot, 'src', 'sandbox', 'worldApiPrelude.ts'), 'utf8');
    expect(source).toContain('G.__log =');
  });

  it('ships type declarations that match the sandbox exactly', () => {
    // The generated .d.ts is what an editor and an assistant consume, so a
    // stale one is worse than none: tooling believes it. Regenerating and
    // comparing is the whole check.
    const fresh = generate();
    const onDisk = readFileSync(join(appRoot, 'docs', 'world-api.d.ts'), 'utf8');
    expect(
      onDisk,
      'docs/world-api.d.ts is stale — run `node tools/world-api-dts.mjs --write`',
    ).toBe(`${fresh}\n`);
  });

  it('ships declarations that typecheck on their own', () => {
    // An editor loads this file alone. The first generated version named
    // `Color` in twenty-three signatures and `EntityPhysicalProperties` in
    // two, and declared neither — value types with no methods were skipped,
    // and no class had a constructor — so every `new Color(…)` a world writes
    // was an error in the very file meant to help write it.
    const file = join(appRoot, 'docs', 'world-api.d.ts');
    const program = ts.createProgram([file], {
      noEmit: true,
      lib: ['lib.es2020.d.ts'],
      types: [],
    });
    const problems = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(problems).toEqual([]);
    // And the check can see: the file declares what a world constructs.
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('declare class Color {');
    expect(text).toContain('constructor(r: number, g: number, b: number, a: number);');
    expect(text).toContain('static readonly zero: Vector3;');
  });

  it('types nothing by a name that says nothing about its type', () => {
    // `amount` is a number for Jump and a Vector3 for Move; `a` and `b` are
    // vectors in Vector3.GetDistance and quaternions in Quaternion.Combine. A
    // table keyed on the bare name typed all of them `number`, and a wrong type
    // in a declaration file fails silently — NaN arithmetic deep in a world —
    // which is the failure the file exists to prevent. Such names are typed per
    // member, in OVERRIDES, or generation refuses.
    const vague = Object.keys(TYPES).filter((k) => /^[a-f]$|^[oqt]$|^(amount|value)$/.test(k));
    expect(vague).toEqual([]);
  });

  it('never types an operand the body reads vector fields from as a primitive', () => {
    // Read from the code, not the table: a parameter whose body does `a.x` is a
    // vector or a quaternion, whatever the table says. This is the check that
    // would have caught the first generated file.
    const offenders: string[] = [];
    for (const row of signatures()) {
      if (OVERRIDES[key(row)]?.overloads) continue;
      for (const p of row.params) {
        if (!new RegExp(`\\b${p}\\.(x|y|z|w|magnitude)\\b`).test(row.body ?? '')) continue;
        const t = paramType(row, p)?.type ?? 'unmapped';
        if (/^(number|string|boolean|unknown|unmapped)$/.test(t)) {
          offenders.push(`${key(row)}(${p}: ${t})`);
        }
      }
    }
    expect(offenders).toEqual([]);
    // And the check can see bodies at all.
    expect(signatures().find((r) => key(r) === 'Vector3.GetDistance')?.body).toMatch(/a\.x - b\.x/);
  });

  it('declares every global the sandbox installs', () => {
    // The extractor sees functions. `LightType` and `InteractionState` are
    // frozen enum objects, installed and documented and used in the prose's own
    // examples — and absent from the first generated file, because nothing
    // compared the two lists. `console` is the one deliberate exception: the
    // standard library declares it.
    const text = generate();
    const declared = new Set(
      [...text.matchAll(/^declare (?:class|namespace|const|function|interface) (\w+)/gm)].map((m) => m[1]),
    );
    const missing = installedGlobals().filter((g) => g !== 'console' && !declared.has(g));
    expect(missing).toEqual([]);
    expect(text).toContain("declare const LightType: { readonly Directional: 'directional'; readonly Spot: 'spot'; readonly Point: 'point' };");
  });

  it("typechecks the documents' own JavaScript examples against the declarations", () => {
    // The file alone typechecking proves little if the code we tell people to
    // write does not typecheck against it. Every ```js fence in the two
    // documents an author reads is compiled, each in its own async function
    // (top-level await, and the fences reuse names), against the generated
    // declarations and nothing else.
    const fences: string[] = [];
    for (const doc of ['WORLD-API.md', 'BUILDING-WORLDS.md']) {
      const md = readFileSync(join(appRoot, 'docs', doc), 'utf8');
      for (const m of md.matchAll(/^```js\n([\s\S]*?)^```/gm)) fences.push(m[1] ?? '');
    }
    expect(fences.length).toBeGreaterThan(1);
    const examples = fences.map((f, i) => `async function example${i}() {\n${f}\n}`).join('\n');
    const files: Record<string, string> = {
      '/world-api.d.ts': generate(),
      '/examples.ts': examples,
    };
    const host = ts.createCompilerHost({});
    const readFile = host.readFile.bind(host);
    host.readFile = (f) => files[f.replace(/\\/g, '/')] ?? readFile(f);
    host.fileExists = (f) => f.replace(/\\/g, '/') in files || ts.sys.fileExists(f);
    const program = ts.createProgram(Object.keys(files), {
      noEmit: true,
      strict: true,
      lib: ['lib.es2020.d.ts'],
      types: [],
      allowJs: true,
    }, host);
    const problems = ts
      .getPreEmitDiagnostics(program)
      .map((d) => {
        const where = d.file && d.start !== undefined ? `${d.file.fileName}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}` : '';
        return `${where} ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`;
      });
    expect(problems).toEqual([]);
  });

  it('declares the members a name-keyed table got wrong, right', () => {
    const text = generate();
    expect(text).toContain('Move(amount: Vector3): boolean;');
    expect(text).toContain('Jump(amount: number, discardIfFalling?: boolean): boolean;');
    expect(text).toContain('static GetDistance(a: Vector3, b: Vector3): number;');
    expect(text).toContain('static GetCrossProduct(a: Vector3, b: Vector3): Vector3;');
    expect(text).toContain('static Combine(a: Quaternion, b: Quaternion): Quaternion;');
    expect(text).toContain('AreEqual(o: Vector3): boolean;');
    expect(text).toContain('SetLightProperties(props: LightProperties): boolean;');
    expect(text).toContain(
      'SetLightProperties(range: number, innerSpotAngle: number, outerSpotAngle: number, color: Color, temperature: number, intensity: number): boolean;',
    );
    expect(text).toContain('declare interface LightProperties {');
    // Enum-taking members take the enum's values, not any string.
    expect(text).toContain('SetLightType(type: LightTypeValue): boolean;');
    expect(text).toContain('SetInteractionState(state: InteractionStateValue): boolean;');
  });

  it('refuses to type a parameter name nobody has decided about', () => {
    // The forcing function: a new prelude function cannot slip in as
    // `unknown`. Generation throws until someone types its parameters.
    const invented = signatures().concat([
      { owner: 'World', member: 'DoSomething', params: ['wibble'], kind: 'namespace', body: undefined },
    ]);
    expect(() => generate(invented)).toThrowError(/no type for parameter name\(s\): wibble/);
  });

  it('covers the members assigned from a factory, not just function literals', () => {
    // Twenty-two primitive factories are written
    // `MeshEntity.CreateCube = primFactory('cubemesh')`. An extractor matching
    // only `= function (` missed every one while the prose documented them.
    const names = signatures()
      .filter((r) => r.owner === 'MeshEntity')
      .map((r) => r.member);
    expect(names).toContain('CreateCube');
    expect(names).toContain('CreateCubeAsync');
    expect(names).toContain('CreateTorusAsync');
    // And with their real parameters, which is how the prose's examples were
    // found to be passing a position where the colour goes.
    const cube = signatures().find((r) => r.owner === 'MeshEntity' && r.member === 'CreateCube');
    expect(cube?.params).toEqual(['parent', 'color', 'position', 'rotation', 'id', 'onLoaded']);
  });
});
