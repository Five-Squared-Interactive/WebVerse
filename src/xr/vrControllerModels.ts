// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The controller a visitor holds in a headset, drawn as the controller it is.
 *
 * A headset says what each controller is with a list of profile names, the
 * most particular first and the most general last. The first of them there
 * is a model for is the one drawn. Its file is fetched when a hand first
 * reports it, never before and never twice; until it has arrived, and
 * wherever there is no model or it cannot be fetched, the caller draws its
 * plain shape instead.
 *
 * The models are the Immersive Web input-profiles assets, held beside this
 * file (controllers/SOURCE.md) and served by the app itself. Reading a model
 * into the scene is the loader's (vrControllerLoader.ts); this module only
 * decides which, when, and where it is held, and imports nothing of the
 * engine.
 */
import type { PoseQuat, PoseVec } from './xrPose';
import { partStates, type ControllerInput, type PartState } from './vrControllerParts';

export type ControllerHand = 'left' | 'right';

/** The profiles there are models for. */
export const CONTROLLER_PROFILES = ['meta-quest-touch-plus', 'oculus-touch-v3', 'meta-quest-touch-pro', 'generic-trigger-squeeze-thumbstick'] as const;
export type ControllerProfile = (typeof CONTROLLER_PROFILES)[number];

const FILES: Record<ControllerProfile, Record<ControllerHand, URL>> = {
  'meta-quest-touch-plus': {
    left: new URL('./controllers/meta-quest-touch-plus/left.glb', import.meta.url),
    right: new URL('./controllers/meta-quest-touch-plus/right.glb', import.meta.url),
  },
  'oculus-touch-v3': {
    left: new URL('./controllers/oculus-touch-v3/left.glb', import.meta.url),
    right: new URL('./controllers/oculus-touch-v3/right.glb', import.meta.url),
  },
  'meta-quest-touch-pro': {
    left: new URL('./controllers/meta-quest-touch-pro/left.glb', import.meta.url),
    right: new URL('./controllers/meta-quest-touch-pro/right.glb', import.meta.url),
  },
  'generic-trigger-squeeze-thumbstick': {
    left: new URL('./controllers/generic-trigger-squeeze-thumbstick/left.glb', import.meta.url),
    right: new URL('./controllers/generic-trigger-squeeze-thumbstick/right.glb', import.meta.url),
  },
};

/** The first profile a controller reports that there is a model for, or null. */
export function chooseControllerProfile(profiles: readonly string[] | undefined | null): ControllerProfile | null {
  if (!profiles) return null;
  for (const name of profiles) {
    if ((CONTROLLER_PROFILES as readonly string[]).includes(name)) return name as ControllerProfile;
  }
  return null;
}

/** Where a profile's model for a hand is fetched from: one of this app's own files. */
export function controllerModelUrl(profile: ControllerProfile, hand: ControllerHand): string {
  return FILES[profile][hand].href;
}

/** A model in the scene: put where the hand holds it, shown or not, and let go. */
export interface ControllerModelNode {
  /** Where the grip is and how it is turned, both in the scene's coordinates. */
  place(origin: PoseVec, rotation: PoseQuat): void;
  setEnabled(on: boolean): void;
  dispose(): void;
  /** Moves each part to where the gamepad says it is, and lights the ones a finger rests on. */
  setInput?(parts: Record<string, PartState>): void;
  /** The moving parts this model has, by the name their nodes share. */
  parts?(): string[];
}

/** Where a hand holds its controller, in the scene. */
export interface ControllerGrip {
  origin: PoseVec;
  rotation: PoseQuat;
}

export interface ControllerModels {
  /**
   * Draws the hand's controller where it is held, and says whether it did. False means the caller draws its
   * plain shape: the model has not arrived, could not be fetched, there is none for this controller, or the
   * headset reports no grip to hold it at. `input` is the hand's gamepad: the model's parts move with it.
   */
  show(hand: ControllerHand, profiles: readonly string[] | undefined | null, grip: ControllerGrip | undefined | null, input?: ControllerInput | null): boolean;
  /** The hand has gone: its model is out of sight. */
  hide(hand: ControllerHand): void;
  dispose(): void;
}

interface Held {
  profile: ControllerProfile | null;
  node: ControllerModelNode | null;
}

/** `load`: reads the model at an address into the scene (vrControllerLoader.ts). */
export function createControllerModels(deps: { load(url: string, hand: ControllerHand): Promise<ControllerModelNode> }): ControllerModels {
  const held: Record<ControllerHand, Held> = { left: { profile: null, node: null }, right: { profile: null, node: null } };
  let disposed = false;

  const ask = (hand: ControllerHand, profile: ControllerProfile): void => {
    const h = held[hand];
    h.node?.dispose();
    h.node = null;
    h.profile = profile;
    let asked: Promise<ControllerModelNode>;
    try {
      asked = deps.load(controllerModelUrl(profile, hand), hand);
    } catch {
      return;
    }
    asked.then(
      (node) => {
        // Arrived after the visitor left, or after the hand took up a different controller: not wanted.
        if (disposed || h.profile !== profile) {
          node.dispose();
          return;
        }
        node.setEnabled(false);
        h.node = node;
      },
      // It could not be fetched or read: the plain shape stays, and it is not asked for again.
      () => undefined,
    );
  };

  return {
    show(hand, profiles, grip, input): boolean {
      if (disposed) return false;
      const h = held[hand];
      const profile = chooseControllerProfile(profiles);
      if (profile !== null && profile !== h.profile) ask(hand, profile);
      if (profile === null || h.node === null || h.profile !== profile || !grip) {
        h.node?.setEnabled(false);
        return false;
      }
      h.node.place(grip.origin, grip.rotation);
      // Its trigger, buttons and stick, where the hand has them; a headset that gives no gamepad leaves them at rest.
      if (input) h.node.setInput?.(partStates(hand, input));
      h.node.setEnabled(true);
      return true;
    },
    hide(hand): void {
      held[hand].node?.setEnabled(false);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const hand of ['left', 'right'] as const) {
        held[hand].node?.dispose();
        held[hand].node = null;
      }
    },
  };
}
