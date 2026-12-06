// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world that declares the vehicles profile needs, loaded only for such
 * a world: the cars, and the Get out control a driver can always reach, on a
 * phone as on a desktop.
 */
import type { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { readCar, startVehicles, type Vehicles, type VehiclesDeps } from './vehicles';

export { readCar, startVehicles, CAR_REACH_M } from './vehicles';
export type { CarSpec, VehicleCar, Vehicles, VehiclesDeps } from './vehicles';

/** The Get out control: a button over the view while someone drives, gone otherwise. */
export function getOutButton(doc: Document, onPress: () => void): { show(on: boolean): void; dispose(): void } {
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = 'Get out';
  button.className = 'webverse-get-out';
  button.setAttribute('aria-label', 'Get out of the car');
  Object.assign(button.style, {
    position: 'fixed',
    left: '50%',
    bottom: '24px',
    transform: 'translateX(-50%)',
    padding: '12px 22px',
    font: '600 16px system-ui, sans-serif',
    color: '#fff',
    background: 'rgba(20, 20, 24, 0.72)',
    border: '1px solid rgba(255, 255, 255, 0.35)',
    borderRadius: '8px',
    zIndex: '20',
    display: 'none',
    touchAction: 'manipulation',
  } satisfies Partial<CSSStyleDeclaration>);
  // A press on it is the control's, never a press in the world behind it.
  const press = (e: Event): void => {
    e.preventDefault();
    e.stopPropagation();
    onPress();
  };
  button.addEventListener('click', press);
  button.addEventListener('pointerdown', (e) => e.stopPropagation());
  doc.body.appendChild(button);
  return {
    show(on) {
      button.style.display = on ? 'block' : 'none';
    },
    dispose() {
      button.remove();
    },
  };
}

export type VehicleChunkModule = typeof import('./vehicleChunk');

/** What a world gives its cars: where they are, who drives, and the shared session's say in it. */
export interface WorldVehiclesDeps {
  /** The document's entities that carry a `car`, and how each is found in the world. */
  cars: ReadonlyArray<{ attributes: Record<string, string>; find: () => { id: string; tag: string; node: TransformNode } | undefined }>;
  scene: Scene;
  controller: VehiclesDeps['controller'];
  input: VehiclesDeps['input'];
  walkables: VehiclesDeps['walkables'];
  /** The node of an entity, by id: a press on any part of a car is a press on the car. */
  nodeOf: (entityId: string) => TransformNode | undefined;
  mayMove: (id: string) => boolean;
  claim: (id: string) => Promise<boolean>;
  hold: (id: string, on: boolean) => void;
  warn: (message: string) => void;
  /** Where the Get out control goes; absent, there is none (a test). */
  doc?: Document;
}

/** The world's cars, started: their driving, the Get out control, and which car a press landed on. */
export function startWorldVehicles(deps: WorldVehiclesDeps): Vehicles & { carOf(entityId: string): string | undefined } {
  const cars = deps.cars.flatMap((c) => {
    const found = c.find();
    return found ? [{ ...found, spec: readCar({ attributes: c.attributes }, deps.warn), meshes: () => found.node.getChildMeshes(false) }] : [];
  });
  const button = deps.doc ? getOutButton(deps.doc, () => void handle.getOut()) : undefined;
  const handle = startVehicles({
    scene: deps.scene,
    controller: deps.controller,
    input: deps.input,
    walkables: deps.walkables,
    cars,
    mayMove: deps.mayMove,
    claim: deps.claim,
    hold: deps.hold,
    onDriving: (car) => button?.show(car !== null),
  });
  return {
    ...handle,
    dispose: () => {
      handle.dispose();
      button?.dispose();
    },
    carOf: (entityId) => {
      const at = deps.nodeOf(entityId);
      if (!at) return undefined;
      return cars.find((c) => at === c.node || at.isDescendantOf(c.node))?.id;
    },
  };
}
