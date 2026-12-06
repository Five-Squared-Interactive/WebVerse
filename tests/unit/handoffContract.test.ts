// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The hand-over contract (docs/HANDOFF.md) is for whoever builds a service
 * or a client page, from the file alone: it names nothing an outside
 * implementer cannot read. No person, no decision's date, no issue, no
 * other internal document, and none of this client's own file paths or
 * function names.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const contract = readFileSync(join(__dirname, '../../docs/HANDOFF.md'), 'utf8');

describe('the hand-over contract stands on its own', () => {
  it('names no person, date of a decision, issue or internal document', () => {
    for (const ref of [/founder/i, /ARCHITECTURE/, /§\s?\d/, /#\d+/, /2026-/]) expect(contract, String(ref)).not.toMatch(ref);
  });

  it('names none of this client\'s own files or functions', () => {
    for (const ref of [/src\//, /tooling\//, /app\.html/, /\baskAddress\b/, /\bbuildHandover\b/, /\bsubmitHandover\b/, /\breadReturn\b/]) {
      expect(contract, String(ref)).not.toMatch(ref);
    }
  });

  it('gives a build setting only as an example implementation\'s, never as something a deployment must use', () => {
    expect(contract).not.toMatch(/Build the page with one value, `WEBVERSE_HANDOFF/);
    for (const line of contract.split('\n').filter((l) => l.includes('WEBVERSE_'))) expect(line).toMatch(/example implementation/);
  });

  it('gives anything named for this client (a webverse- markup name, a WEBVERSE_ setting) only in a passage marked informative', () => {
    // A passage is a quoted block; an informative one opens with "*Informative:*".
    const lines = contract.split('\n');
    const named = lines.map((line, at) => ({ line, at })).filter(({ line }) => /webverse[-_]/i.test(line));
    expect(named.length).toBeGreaterThan(0);
    for (const { line, at } of named) {
      expect(line, `line ${at + 1} is not in a quoted passage`).toMatch(/^\s*>/);
      let start = at;
      while (start > 0 && /^\s*>/.test(lines[start - 1]!)) start -= 1;
      expect(lines[start], `the passage holding line ${at + 1} is not marked informative`).toMatch(/^\s*>\s*\*Informative:\*/);
    }
  });

  it('states the sign-in rule as the contract\'s own', () => {
    expect(contract).toContain("A visitor's files do not reach a service before the visitor has signed in there.");
  });
});
