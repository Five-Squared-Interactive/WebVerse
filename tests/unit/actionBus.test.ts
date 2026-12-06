// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The action bus (VEML 4.0 §8.1), as pure logic.
 *
 * What §8.1 is emphatic about, each pinned here: a name is any non-empty
 * whitespace-free string, no registration; firing with nobody listening is a
 * legal no-op that warns; the `veml.*` built-ins may be fired ONLY by an input
 * binding — from every other source they are ignored with a warning, so that
 * content never steers the user; a handler that throws is dropped, the other
 * handlers still run.
 */
import { describe, expect, it } from 'vitest';
import { BUILT_IN_ACTIONS, createActionBus, isValidActionName } from '../../src/actions/actionBus';

function makeBus() {
  const warnings: string[] = [];
  const bus = createActionBus({ warn: (m) => warnings.push(m) });
  return { bus, warnings };
}

describe('action names (§8.1)', () => {
  it('any non-empty string without whitespace is a name; nothing is registered first', () => {
    expect(isValidActionName('lever.pulled')).toBe(true);
    expect(isValidActionName('x')).toBe(true);
    expect(isValidActionName('myGame.fireWeapon')).toBe(true);
    expect(isValidActionName('')).toBe(false);
    expect(isValidActionName('has space')).toBe(false);
    expect(isValidActionName('tab\there')).toBe(false);
    expect(isValidActionName('new\nline')).toBe(false);
  });

  it('the three initial built-ins are reserved under veml.*', () => {
    expect([...BUILT_IN_ACTIONS]).toEqual(['veml.character.move', 'veml.character.look', 'veml.interact']);
  });
});

describe('firing and handling', () => {
  it('delivers data to every handler for the name, in registration order', () => {
    const { bus } = makeBus();
    const seen: string[] = [];
    bus.on('door.open', (data) => seen.push(`a:${JSON.stringify(data)}`));
    bus.on('door.open', (data) => seen.push(`b:${JSON.stringify(data)}`));
    expect(bus.fire('door.open', { id: 'd1' }, 'script')).toBe(true);
    expect(seen).toEqual(['a:{"id":"d1"}', 'b:{"id":"d1"}']);
  });

  it('firing an action nobody handles is a legal no-op that warns, once per name', () => {
    const { bus, warnings } = makeBus();
    expect(bus.fire('nobody.home', null, 'script')).toBe(false);
    expect(bus.fire('nobody.home', null, 'script')).toBe(false);
    expect(warnings.filter((w) => w.includes('nobody.home'))).toHaveLength(1);
  });

  it('an invalid name is refused with a warning', () => {
    const { bus, warnings } = makeBus();
    expect(bus.fire('', null, 'script')).toBe(false);
    expect(bus.fire('bad name', null, 'script')).toBe(false);
    expect(warnings).toHaveLength(2);
    expect(() => bus.on('bad name', () => {})).toThrowError(/action name/);
  });

  it('off() removes one handler and leaves the others', () => {
    const { bus } = makeBus();
    const seen: string[] = [];
    const off = bus.on('x', () => seen.push('a'));
    bus.on('x', () => seen.push('b'));
    off();
    bus.fire('x', null, 'script');
    expect(seen).toEqual(['b']);
    expect(bus.hasHandler('x')).toBe(true);
  });

  it('a throwing handler is dropped and reported; the rest still run', () => {
    const { bus, warnings } = makeBus();
    const seen: string[] = [];
    bus.on('x', () => {
      throw new Error('boom');
    });
    bus.on('x', () => seen.push('after'));
    expect(bus.fire('x', 1, 'script')).toBe(true);
    expect(seen).toEqual(['after']);
    expect(warnings.some((w) => w.includes('boom'))).toBe(true);
  });
});

describe('the veml.* reservation (§8.1: "content never steers the user")', () => {
  it('an input binding may fire a built-in', () => {
    const { bus, warnings } = makeBus();
    const seen: unknown[] = [];
    bus.on('veml.interact', (d) => seen.push(d));
    expect(bus.fire('veml.interact', { entity: 'e1' }, 'input-binding')).toBe(true);
    expect(seen).toEqual([{ entity: 'e1' }]);
    expect(warnings).toEqual([]);
  });

  it.each(['script', 'on-load', 'on-message', 'on-click'] as const)(
    'a %s source firing veml.* is ignored with a warning, and no handler runs',
    (source) => {
      const { bus, warnings } = makeBus();
      let ran = false;
      bus.on('veml.character.move', () => {
        ran = true;
      });
      expect(bus.fire('veml.character.move', { x: 1, y: 0 }, source)).toBe(false);
      expect(ran).toBe(false);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(/veml\.character\.move/);
      expect(warnings[0]).toMatch(new RegExp(source));
    },
  );

  it('any veml.* name is reserved, not only the three initial built-ins', () => {
    const { bus } = makeBus();
    expect(bus.fire('veml.future.thing', null, 'script')).toBe(false);
  });
});

describe('disposal', () => {
  it('a disposed bus drops handlers and ignores fires', () => {
    const { bus } = makeBus();
    let ran = false;
    bus.on('x', () => {
      ran = true;
    });
    bus.dispose();
    expect(bus.fire('x', null, 'script')).toBe(false);
    expect(ran).toBe(false);
    expect(bus.hasHandler('x')).toBe(false);
  });
});
