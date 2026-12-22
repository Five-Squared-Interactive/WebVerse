// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Capabilities as groups of script commands (VEML 4.0 §9).
 *
 * A world's script commands are sorted into groups. Basic commands are in
 * none: finding, moving, showing and hiding the world's own things, shapes,
 * lights, sky, the action bus, timers, storage for the visit, input, and going
 * to another world. The rest are in one of six groups, which a world lists
 * with `<capability>` and the visitor is not asked about: physics, sound,
 * taking over the visitor's view, the shell's own tools (the bar and chat),
 * asking the programs the world's own store runs, and files (each dialog
 * follows the visitor's own press, so nothing stands to be asked). A call into
 * a group the world did not list still works and is said
 * once; a call into a group this client lacks answers nothing.
 *
 * The same word covers what the client supports: its groups, the capabilities
 * it can ask the visitor for, and the profiles it implements, which a world
 * asks about with `world.supports(name)`.
 */
import { GATED_CAPABILITIES } from './consent';

export const CAPABILITY_GROUPS = ['physics', 'sound', 'view-control', 'shell-tools', 'world-server', 'files'] as const;
export type CapabilityGroup = (typeof CAPABILITY_GROUPS)[number];

const GROUP_NAMES: ReadonlySet<string> = new Set(CAPABILITY_GROUPS);

export function isCapabilityGroup(name: string): name is CapabilityGroup {
  return GROUP_NAMES.has(name);
}

/** The profiles this client implements (VEML 4.0 §10). */
export const SUPPORTED_PROFILES: ReadonlySet<string> = new Set(['lighting', 'sky', 'environment', 'fog', 'water', 'vehicles', 'planet', 'client-hints', 'marks']);

/** The groups among a world's declared capabilities, in the order first declared. */
export function listedGroups(declared: readonly string[]): Set<CapabilityGroup> {
  const out = new Set<CapabilityGroup>();
  for (const d of declared) if (isCapabilityGroup(d)) out.add(d);
  return out;
}

/** Whether this client has a group, a capability it can ask the visitor for, or a profile, by name. */
export function supportsName(name: string): boolean {
  return GROUP_NAMES.has(name) || GATED_CAPABILITIES.has(name) || SUPPORTED_PROFILES.has(name);
}
