// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the card says when Blender does not finish a file. Blender stopping itself (an abort inside its own
 * code) is nothing the visitor can act on line by line: the card says in a sentence that the Blender in the
 * browser could not do this file and where to take it, and the detail goes to whoever keeps the account. An error
 * the export script reports is still shown as it came.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CONVERT_ELSEWHERE, blenderFailure } from '../../src/import/blendFailure';

const OUTPUT = ['one', 'two', 'three', 'four', 'five', 'six', 'seven: the last thing Blender said'].join('\n');

describe('when Blender stops itself', () => {
  for (const message of [
    'Blender aborted: native code called abort()',
    'Blender aborted: OOM',
    'RuntimeError: memory access out of bounds',
    'RuntimeError: unreachable',
    'Aborted(native code called abort())',
  ]) {
    it(`"${message}" is said in a plain sentence, with where to convert the file instead`, () => {
      const { lines, why } = blenderFailure(message, OUTPUT);
      expect(lines).toEqual(['Blender stopped partway through this file. The Blender that runs in the browser cannot do everything Blender on a computer can.', CONVERT_ELSEWHERE]);
      expect(lines.join(' ')).not.toMatch(/abort|RuntimeError|OOM|unreachable/);
      // The account keeps what happened: the message and the last lines Blender said.
      expect(why).toContain(message);
      expect(why).toContain('seven: the last thing Blender said');
      expect(why).not.toContain('one');
    });
  }

  it('names the add-on and the command-line tool', () => {
    expect(CONVERT_ELSEWHERE).toBe("Convert the .blend with Blender's add-on (Save and Publish) or with veml-ingest on a computer with Blender.");
  });
});

describe('when the export script reports an error', () => {
  it('the card shows the error and the last lines, as it did', () => {
    const { lines, why } = blenderFailure("KeyError: 'Base Color'", OUTPUT);
    expect(lines).toEqual(["KeyError: 'Base Color'", 'two', 'three', 'four', 'five', 'six', 'seven: the last thing Blender said']);
    expect(why).toBe(lines.join(' '));
  });

  it('with no output, only the error', () => {
    expect(blenderFailure('Blender worker failed', undefined).lines).toEqual(['Blender worker failed']);
  });
});

describe('the page converting a file', () => {
  it('words a failed run this way, and keeps the detail for the account', () => {
    const source = readFileSync(new URL('../../src/import/blendImport.ts', import.meta.url), 'utf8');
    expect(source).toContain('const { lines, why } = blenderFailure(e.message, e.output);');
    expect(source).toContain('return failed(`Blender could not convert ${model.name}`, lines, why);');
  });
});
