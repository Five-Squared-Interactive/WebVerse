// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Which group each of a script's host calls is in (VEML 4.0 §9), and the rule
 * a world's script calls pass. Only the script engine asks, so this loads
 * with it and is no part of first paint; the groups' names and what the
 * client supports are in `capabilityGroups.ts`.
 */
import type { CapabilityGroup } from './capabilityGroups';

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
  // The world's own cameras, beside the visitor's view.
  __worldCameraCreate: { group: 'view-control', answer: null },
  __worldCameraAll: { group: 'view-control', answer: null },
  __worldCameraCall: { group: 'view-control', answer: false },
  // The shell's tools: the world's buttons in the bar, and chat.
  __dockAdd: { group: 'shell-tools', answer: null },
  __dockRemove: { group: 'shell-tools', answer: false },
  __dockClear: { group: 'shell-tools', answer: null },
  __chatPost: { group: 'shell-tools', answer: false },
  __chatOnMessage: { group: 'shell-tools', answer: false },
  // The programs the world's store runs: asking them, and hearing what they tell visitors.
  __worldosRequest: { group: 'world-server', answer: false },
  __worldosSubscribe: { group: 'world-server', answer: null },
  __worldosUnsubscribe: { group: 'world-server', answer: false },
  __worldosSend: { group: 'world-server', answer: false },
  __worldosSendCounts: { group: 'world-server', answer: null },
  // A grid filled from a plugin's data, which the shell reads from the store.
  __gridFillFrom: { group: 'world-server', answer: false },
  // Files: offering the visitor a file, asking for one, and a camera's picture to save.
  __fileLimits: { group: 'files', answer: null },
  __fileSaveText: { group: 'files', answer: false },
  __fileSaveBytes: { group: 'files', answer: false },
  __fileSavePicture: { group: 'files', answer: false },
  __fileOpen: { group: 'files', answer: null },
  __fileTake: { group: 'files', answer: null },
  __worldCameraCapture: { group: 'files', answer: null },
  __pictureRelease: { group: 'files', answer: false },
};

/** The group a host call is in, and its answer where the group is missing; null for a basic command. */
export function groupOfCall(bridge: string, args: readonly unknown[]): { group: CapabilityGroup; answer: null | false } | null {
  const m = MEMBERS[bridge];
  if (!m || (m.when && !m.when(args))) return null;
  return { group: m.group, answer: m.answer };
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
