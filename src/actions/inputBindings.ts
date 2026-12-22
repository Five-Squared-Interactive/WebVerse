// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Input bindings — VEML 4.0 §8.2.
 *
 * The core input vocabulary is four names: `move` and `look` (two axes each),
 * `interact` (primary activation) and `use` (secondary). A document binds an
 * input to an action; the defaults are PER INPUT, so declaring one binding
 * never forfeits the others, and a binding-free world is walkable. `use` has
 * no default: unbound, it fires nothing on the bus. A document suppresses a
 * default by binding that input to an action nothing handles.
 *
 * §8.2 also defines two optional inputs, `zoom` (the wheel) and `drag` (the
 * pointer moved with a button held while the cursor is free). Neither has a
 * default: unbound, they fire nothing, and the client does not even queue
 * them.
 *
 * Any other input name would be a client extension this client does not
 * have; §2 says warn and ignore. Bindings are read from the ROOT document
 * only (an included document's are inert) — the composition layer enforces
 * that; this module only resolves what it is given.
 */
import { BUILT_IN_ACTIONS, isValidActionName } from './actionBus';

export const CORE_INPUTS = ['move', 'look', 'interact', 'use'] as const;
export type CoreInput = (typeof CORE_INPUTS)[number];

/** §8.2's optional inputs: offered where the device has them, never bound by default. */
export const OPTIONAL_INPUTS = ['zoom', 'drag'] as const;
export type OptionalInput = (typeof OPTIONAL_INPUTS)[number];

/** Every input a document may bind. */
export type BindableInput = CoreInput | OptionalInput;

export const DEFAULT_BINDINGS: Readonly<Partial<Record<CoreInput, string>>> = Object.freeze({
  move: 'veml.character.move',
  look: 'veml.character.look',
  interact: 'veml.interact',
});

export function isCoreInput(name: string): name is CoreInput {
  return (CORE_INPUTS as ReadonlyArray<string>).includes(name);
}

export function isBindableInput(name: string): name is BindableInput {
  return isCoreInput(name) || (OPTIONAL_INPUTS as ReadonlyArray<string>).includes(name);
}

export function isBuiltInAction(action: string): boolean {
  return BUILT_IN_ACTIONS.includes(action);
}

export interface DeclaredBinding {
  input: string;
  action: string;
}

/**
 * The effective input → action map: the defaults, overlaid by the document's
 * declarations. Later declarations win, with a warning.
 */
export function resolveInputBindings(
  declared: ReadonlyArray<DeclaredBinding>,
  warn: (message: string) => void = (m) => console.warn(m),
): Map<BindableInput, string> {
  const bindings = new Map<BindableInput, string>();
  for (const input of CORE_INPUTS) {
    const action = DEFAULT_BINDINGS[input];
    if (action !== undefined) bindings.set(input, action);
  }
  const declaredInputs = new Set<BindableInput>();
  for (const b of declared) {
    const input = typeof b.input === 'string' ? b.input.toLowerCase() : '';
    if (!isBindableInput(input)) {
      warn(`[webverse] input-binding: '${b.input}' is not an input this client has (move, look, interact, use, zoom, drag) — ignored`);
      continue;
    }
    if (!isValidActionName(b.action)) {
      warn(`[webverse] input-binding: '${input}' names an invalid action ${JSON.stringify(b.action)} — ignored`);
      continue;
    }
    if (declaredInputs.has(input)) {
      warn(`[webverse] input-binding: '${input}' is bound more than once — the last declaration wins`);
    }
    declaredInputs.add(input);
    bindings.set(input, b.action);
  }
  return bindings;
}
