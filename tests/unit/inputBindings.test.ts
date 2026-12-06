// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Input bindings (VEML 4.0 §8.2), resolved as pure logic.
 *
 * §8.2's rules, each pinned: the core vocabulary is move/look/interact/use;
 * defaults are PER INPUT — declaring one binding never forfeits the others;
 * `use` has no default; a document suppresses a default by binding the input
 * to an action nothing handles (so a bound input simply carries its action);
 * an input name outside the vocabulary is a shell extension this client does
 * not have, and follows §2 (warn, ignore).
 */
import { describe, expect, it } from 'vitest';
import {
  CORE_INPUTS,
  DEFAULT_BINDINGS,
  isBuiltInAction,
  resolveInputBindings,
} from '../../src/actions/inputBindings';

function resolve(declared: Array<{ input: string; action: string }>) {
  const warnings: string[] = [];
  const bindings = resolveInputBindings(declared, (m) => warnings.push(m));
  return { bindings, warnings };
}

describe('the core vocabulary and its defaults', () => {
  it('four core inputs; three defaults; use has none', () => {
    expect([...CORE_INPUTS]).toEqual(['move', 'look', 'interact', 'use']);
    expect(DEFAULT_BINDINGS).toEqual({
      move: 'veml.character.move',
      look: 'veml.character.look',
      interact: 'veml.interact',
    });
  });

  it('a binding-free document gets every default and no use binding', () => {
    const { bindings, warnings } = resolve([]);
    expect(bindings.get('move')).toBe('veml.character.move');
    expect(bindings.get('look')).toBe('veml.character.look');
    expect(bindings.get('interact')).toBe('veml.interact');
    expect(bindings.get('use')).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('declaring one binding never forfeits the others (defaults are per input)', () => {
    const { bindings } = resolve([{ input: 'use', action: 'myGame.fireWeapon' }]);
    expect(bindings.get('use')).toBe('myGame.fireWeapon');
    expect(bindings.get('move')).toBe('veml.character.move');
    expect(bindings.get('look')).toBe('veml.character.look');
    expect(bindings.get('interact')).toBe('veml.interact');
  });

  it('a document rebinds a defaulted input to its own action', () => {
    const { bindings } = resolve([{ input: 'interact', action: 'game.poke' }]);
    expect(bindings.get('interact')).toBe('game.poke');
    expect(isBuiltInAction(bindings.get('interact')!)).toBe(false);
    expect(isBuiltInAction('veml.interact')).toBe(true);
  });

  it('the last declaration for an input wins, with a warning', () => {
    const { bindings, warnings } = resolve([
      { input: 'use', action: 'a' },
      { input: 'use', action: 'b' },
    ]);
    expect(bindings.get('use')).toBe('b');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/use/);
  });

  it('an input outside the vocabulary is ignored with a warning (§2); an invalid action likewise', () => {
    const { bindings, warnings } = resolve([
      { input: 'key.w', action: 'x' },
      { input: 'use', action: 'bad name' },
    ]);
    expect((bindings as Map<string, string>).get('key.w')).toBeUndefined();
    expect(bindings.get('use')).toBeUndefined();
    expect(warnings).toHaveLength(2);
  });

  it('input names are case-insensitive, like the 3.x inputevent names', () => {
    const { bindings } = resolve([{ input: 'Use', action: 'x' }]);
    expect(bindings.get('use')).toBe('x');
  });
});
