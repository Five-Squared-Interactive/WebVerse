// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Capabilities as groups of script commands (VEML 4.0 §9).
 *
 * A world's script commands are sorted into groups. Basic commands are in
 * none: finding, moving, showing and hiding the world's own things, shapes,
 * lights, sky, the action bus, timers, storage for the visit, input, and going
 * to another world. The rest are in one of four groups, which a world lists
 * with `<capability>` and the visitor is not asked about: physics, sound,
 * taking over the visitor's view, and the shell's own tools (the bar and
 * chat). A call into a group the world did not list still works and is said
 * once; a call into a group this client lacks answers nothing.
 *
 * The same word covers what the client supports: its groups, the capabilities
 * it can ask the visitor for, and the profiles it implements, which a world
 * asks about with `world.supports(name)`.
 */
import { GATED_CAPABILITIES } from './consent';

export const CAPABILITY_GROUPS = ['physics', 'sound', 'view-control', 'shell-tools'] as const;
export type CapabilityGroup = (typeof CAPABILITY_GROUPS)[number];

const GROUP_NAMES: ReadonlySet<string> = new Set(CAPABILITY_GROUPS);

export function isCapabilityGroup(name: string): name is CapabilityGroup {
  return GROUP_NAMES.has(name);
}

/** The profiles this client implements (VEML 4.0 §10). */
export const SUPPORTED_PROFILES: ReadonlySet<string> = new Set(['lighting', 'sky', 'environment', 'fog', 'water', 'vehicles', 'planet', 'client-hints']);

/** A command's group, and what it answers where the client lacks the group: null, or false for one that changes something. */
interface Member {
  group: CapabilityGroup;
  answer: null | false;
  /** For a command that is in the group only for some of its arguments. */
  when?: (args: readonly unknown[]) => boolean;
}

const MEMBERS: Readonly<Record<string, Member>> = {
  // Physics: giving an entity a body (Physical, or Placing while it is carried), and its physical properties.
  __entitySetInteractionState: { group: 'physics', answer: false, when: (a) => a[1] === 'physical' || a[1] === 'placing' },
  __characterSetPhysicalProperties: { group: 'physics', answer: false },
  __characterGetPhysicalProperties: { group: 'physics', answer: null },
  // Sound: an entity's own sounds, and sounds from files.
  __entityGetSoundNames: { group: 'sound', answer: null },
  __entityPlaySound: { group: 'sound', answer: false },
  __entityStopSound: { group: 'sound', answer: false },
  __entitySetSoundVolume: { group: 'sound', answer: false },
  __soundPlayFile: { group: 'sound', answer: null },
  __soundStop: { group: 'sound', answer: false },
  __soundSetVolume: { group: 'sound', answer: false },
  // Taking over the visitor's view. Reading where it is stays behind position-reporting.
  __cameraSetPosition: { group: 'view-control', answer: false },
  __cameraSetRotation: { group: 'view-control', answer: false },
  __cameraAttachToEntity: { group: 'view-control', answer: false },
  __entityPlaceCameraOn: { group: 'view-control', answer: false },
  // The shell's tools: the world's buttons in the bar, and chat.
  __dockAdd: { group: 'shell-tools', answer: null },
  __dockRemove: { group: 'shell-tools', answer: false },
  __dockClear: { group: 'shell-tools', answer: null },
  __chatPost: { group: 'shell-tools', answer: false },
  __chatOnMessage: { group: 'shell-tools', answer: false },
};

/** The group a host call is in, and its answer where the group is missing; null for a basic command. */
export function groupOfCall(bridge: string, args: readonly unknown[]): { group: CapabilityGroup; answer: null | false } | null {
  const m = MEMBERS[bridge];
  if (!m || (m.when && !m.when(args))) return null;
  return { group: m.group, answer: m.answer };
}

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

/**
 * The rule a world's script calls pass: null lets a call through; `{ answer }` is what a call into a group this client
 * lacks returns instead. A group the world did not list is said once; a listed group this client lacks is said once,
 * now.
 */
export function createGroupRule(o: {
  listed: ReadonlySet<string>;
  supported: ReadonlySet<string>;
  warn: (message: string) => void;
}): (bridge: string, args: readonly unknown[]) => { answer: null | false } | null {
  for (const g of o.listed) {
    if (!o.supported.has(g)) {
      o.warn(`[webverse] veml:9:unsupported-capability: this world lists '${g}', which this client does not have; its calls answer nothing`);
    }
  }
  const said = new Set<string>();
  return (bridge, args) => {
    const m = groupOfCall(bridge, args);
    if (!m) return null;
    if (!o.supported.has(m.group)) return { answer: m.answer };
    if (!o.listed.has(m.group) && !said.has(m.group)) {
      said.add(m.group);
      o.warn(
        `[webverse] capability: this world's script uses '${m.group}' without listing it; it works for now. ` +
          `Add <capability>${m.group}</capability> to the world's metadata (§9)`,
      );
    }
    return null;
  };
}
