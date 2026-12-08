// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the card says when Blender does not finish a file. Neither Blender
 * stopping itself (an abort inside its own code) nor the export script ending
 * in a Python error is anything a visitor can act on line by line: the card
 * says in a sentence what happened and where to take the file. What Blender
 * said is kept folded under "Details", and for whoever keeps the account.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CONVERT_ELSEWHERE, blenderFailure } from '../../src/import/blendFailure';

const OUTPUT = ['one', 'two', 'three', 'four', 'five', 'six', 'seven: the last thing Blender said'].join('\n');

const TRACEBACK = [
  'Traceback (most recent call last):',
  '  File "/job/main.py", line 3, in <module>',
  '  File "/in/blend_export.py", line 1553, in <module>',
  '    bpy.ops.export_scene.gltf(',
  "KeyError: 'material_identifiers'",
];

describe('when Blender stops itself', () => {
  for (const message of [
    'Blender aborted: native code called abort()',
    'Blender aborted: OOM',
    'RuntimeError: memory access out of bounds',
    'RuntimeError: unreachable',
    'Aborted(native code called abort())',
  ]) {
    it(`"${message}" is said in a plain sentence, with where to convert the file instead`, () => {
      const { lines, details, why } = blenderFailure(message, OUTPUT);
      expect(lines).toEqual(['The converter stopped partway through this file. It cannot do everything Blender on a computer can.', CONVERT_ELSEWHERE]);
      expect(lines.join(' ')).not.toMatch(/abort|RuntimeError|OOM|unreachable/);
      // The account keeps what happened: the message and the last lines Blender said.
      expect(why).toContain(message);
      expect(why).toContain('seven: the last thing Blender said');
      expect(why).not.toContain('one');
      expect(details[0]).toBe(message);
    });
  }

  it('names the add-on and the command-line tool', () => {
    expect(CONVERT_ELSEWHERE).toBe("Convert the .blend with Blender's add-on (Save and Publish) or with veml-ingest on a computer with Blender.");
  });
});

describe('when the export script ends in a Python error', () => {
  const { lines, details, why } = blenderFailure("KeyError: 'material_identifiers'", ['Info: read the file', ...TRACEBACK].join('\n'));

  it('the card says so in a plain sentence, with where to convert the file instead', () => {
    expect(lines).toEqual(['Something in this file is not handled here yet, so it could not be converted.', CONVERT_ELSEWHERE]);
  });

  it('no line of the card is a line of the traceback, or the error', () => {
    expect(lines.join('\n')).not.toMatch(/Traceback|KeyError|File "|line \d+|blend_export/);
  });

  it('the error and the traceback are kept for behind "Details", and for the account', () => {
    expect(details).toEqual(["KeyError: 'material_identifiers'", 'Info: read the file', ...TRACEBACK]);
    expect(why).toContain("KeyError: 'material_identifiers'");
    expect(why).toContain('blend_export.py", line 1553');
  });

  it('a long output is kept by its last lines only', () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    const kept = blenderFailure('ValueError: nope', long).details;
    expect(kept).toHaveLength(15);
    expect(kept.at(-1)).toBe('line 199');
  });

  it('with no output, the card still says it plainly and the message is kept', () => {
    const none = blenderFailure('Blender worker failed', undefined);
    expect(none.lines).toEqual(['Something in this file is not handled here yet, so it could not be converted.', CONVERT_ELSEWHERE]);
    expect(none.details).toEqual(['Blender worker failed']);
    expect(none.why).toBe('Blender worker failed');
  });
});

describe('the page converting a file', () => {
  it('words a failed run this way, folds what Blender said away, and keeps the detail for the account', () => {
    const source = readFileSync(new URL('../../src/import/blendImport.ts', import.meta.url), 'utf8');
    expect(source).toContain('const { lines, why, details } = blenderFailure(e.message, e.output);');
    expect(source).toContain('return failed(`The converter could not convert ${model.name}`, lines, why, details);');
    expect(source).toContain("showStage(doc, 'failed', heading, lines, [done], undefined, details);");
  });
});
