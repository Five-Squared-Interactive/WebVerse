// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Capabilities as groups of script commands (VEML 4.0 §9).
 *
 *  1  Each command in a group is known by its call: physics, sound, taking over
 *     the visitor's view, and the shell's tools. Basic commands are in none,
 *     and setting an entity Static or Hidden is basic while Physical or
 *     Placing is physics.
 *  2  A group the world did not list still works, and says so once per group,
 *     not once per call. A listed group says nothing.
 *  3  A group this client lacks answers each call with nothing (null, or false
 *     for a command that changes something), and a world that lists it is
 *     told once, when its script starts.
 *  4  The client says what it supports: its groups, the capabilities it can
 *     ask the visitor for, and the profiles it implements; nothing else.
 *  5  Listing a group asks the visitor nothing: the consent plan marks it
 *     listed, beside the names that are asked about.
 */
import { describe, expect, it } from 'vitest';
import { CAPABILITY_GROUPS, listedGroups, supportsName, SUPPORTED_PROFILES } from '../../src/capabilities/capabilityGroups';
import { createGroupRule, groupOfCall } from '../../src/capabilities/capabilityRule';
import { createConsentLedger, planConsent } from '../../src/capabilities/consent';

describe('the groups (test 1)', () => {
  it('know each command by its call, and basic commands are in none', () => {
    expect([...CAPABILITY_GROUPS]).toEqual(['physics', 'sound', 'view-control', 'shell-tools', 'world-server', 'files']);
    expect(groupOfCall('__worldosRequest', ['desk', 'echo', null, 1])).toEqual({ group: 'world-server', answer: false });
    expect(groupOfCall('__worldosSubscribe', ['desk', 'progress', 1])).toEqual({ group: 'world-server', answer: null });
    expect(groupOfCall('__worldosUnsubscribe', [1])).toEqual({ group: 'world-server', answer: false });
    expect(groupOfCall('__entitySetInteractionState', ['e1', 'physical'])?.group).toBe('physics');
    expect(groupOfCall('__entitySetInteractionState', ['e1', 'placing'])?.group).toBe('physics');
    expect(groupOfCall('__entitySetInteractionState', ['e1', 'static'])).toBeNull();
    expect(groupOfCall('__entitySetInteractionState', ['e1', 'hidden'])).toBeNull();
    expect(groupOfCall('__characterSetPhysicalProperties', ['e1', {}])?.group).toBe('physics');
    expect(groupOfCall('__soundPlayFile', ['a.mp3', null, false, 1])?.group).toBe('sound');
    expect(groupOfCall('__entityPlaySound', ['e1', null])?.group).toBe('sound');
    expect(groupOfCall('__cameraSetPosition', [{}, false])?.group).toBe('view-control');
    expect(groupOfCall('__entityPlaceCameraOn', ['e1'])?.group).toBe('view-control');
    expect(groupOfCall('__dockAdd', ['n', null, 1])?.group).toBe('shell-tools');
    expect(groupOfCall('__chatPost', ['hi'])?.group).toBe('shell-tools');
    for (const call of ['__fileLimits', '__fileSaveText', '__fileSaveBytes', '__fileSavePicture', '__fileOpen', '__fileTake', '__worldCameraCapture', '__pictureRelease']) {
      expect(groupOfCall(call, [])?.group, call).toBe('files');
    }
    for (const basic of ['__entitySetPosition', '__entitySetVisibility', '__cameraGetPosition', '__worldLoadWorld', '__actionsFire', '__hintsSet', '__inputGetKeyValue']) {
      expect(groupOfCall(basic, []), basic).toBeNull();
    }
  });
});

describe('a group the world did not list (test 2)', () => {
  it('works, and says so once per group', () => {
    const said: string[] = [];
    const rule = createGroupRule({ listed: new Set(['sound']), supported: new Set(CAPABILITY_GROUPS), warn: (m) => said.push(m) });
    expect(rule('__entitySetInteractionState', ['e1', 'physical'])).toBeNull();
    expect(rule('__characterSetPhysicalProperties', ['e1', {}])).toBeNull();
    expect(rule('__dockAdd', ['n', null, 1])).toBeNull();
    expect(rule('__soundPlayFile', ['a.mp3', null, false, 1])).toBeNull();
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/'physics'/);
    expect(said[0]).toMatch(/<capability>physics<\/capability>/);
    expect(said[1]).toMatch(/'shell-tools'/);
  });
});

describe('a group this client lacks (test 3)', () => {
  it('answers with nothing, and a world that lists it is told once', () => {
    const said: string[] = [];
    const rule = createGroupRule({ listed: new Set(['sound']), supported: new Set(['physics']), warn: (m) => said.push(m) });
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/veml:9:unsupported-capability/);
    expect(said[0]).toMatch(/'sound'/);
    expect(rule('__soundPlayFile', ['a.mp3', null, false, 1])).toEqual({ answer: null });
    expect(rule('__entityPlaySound', ['e1', null])).toEqual({ answer: false });
    expect(rule('__entityGetSoundNames', ['e1'])).toEqual({ answer: null });
    expect(rule('__dockAdd', ['n', null, 1])).toEqual({ answer: null });
    expect(rule('__chatPost', ['hi'])).toEqual({ answer: false });
    // The physics group is here: it is not refused.
    expect(rule('__entitySetInteractionState', ['e1', 'physical'])).toBeNull();
  });
});

describe('what the client supports (test 4)', () => {
  it('its groups, the capabilities it can ask for, and its profiles', () => {
    for (const g of CAPABILITY_GROUPS) expect(supportsName(g), g).toBe(true);
    expect(supportsName('position-reporting')).toBe(true);
    expect(supportsName('persistent-storage')).toBe(true);
    expect(supportsName('microphone')).toBe(false);
    for (const p of ['lighting', 'sky', 'environment', 'fog', 'water', 'vehicles', 'planet', 'client-hints']) {
      expect(SUPPORTED_PROFILES.has(p), p).toBe(true);
      expect(supportsName(p), p).toBe(true);
    }
    expect(supportsName('terrain')).toBe(false);
    expect(supportsName('voxel')).toBe(false);
    expect(supportsName('teleporters')).toBe(false);
    expect(supportsName('')).toBe(false);
  });

  it('a world’s listing is its groups, and nothing else it declares', () => {
    expect([...listedGroups(['physics', 'position-reporting', 'sound', 'nonsense', 'physics'])]).toEqual(['physics', 'sound']);
  });
});

describe('listing asks nothing (test 5)', () => {
  it('a listed group is planned as listed; the asked names are as before', () => {
    const plan = planConsent(['physics', 'view-control', 'position-reporting', 'microphone', 'nonsense'], 'https://w.example/a/', createConsentLedger(undefined));
    expect(plan).toEqual([
      { capability: 'physics', recognized: true, decision: 'listed' },
      { capability: 'view-control', recognized: true, decision: 'listed' },
      { capability: 'position-reporting', recognized: true, decision: 'pending' },
      { capability: 'microphone', recognized: true, decision: 'unsupported' },
      { capability: 'nonsense', recognized: false, decision: 'unknown' },
    ]);
  });
});
