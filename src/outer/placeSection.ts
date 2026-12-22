// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The "Make it a place" section of the card for a world made from the
 * visitor's own file: sky and light, ground to stand on, where visitors
 * start, and doors. Each change is sent to the file's frame, which builds
 * the world again from the same files with the converter option for it and
 * opens it again (placeChoices.ts). What comes back replaces the world the
 * card saves and hands over, so every choice lives in the world's own
 * document and nowhere in this page.
 *
 * Fetched the first time a file's card shows, never with the page's first
 * paint. On a phone it starts folded, so the card stays short.
 */
import { PLACE_STRINGS as S } from './placeStrings';
import './placeSection.css';
import { readImportHandoff, readImportModels, type HandoffFile, type ImportHandoff, type ModelFile } from '../import/importHandoff';
import { AS_MADE, askPose, changePlace, placeOptions, placeRequest, readPoseAnswer, type PlaceChange, type PlaceChoices, type PlaceRefusal } from '../import/placeChoices';

/** What the world was made from: the files off the visitor's computer, or for a `.blend` what Blender wrote. */
export type PlaceSource = { models: ModelFile[] } | { name: string; blender: HandoffFile[] };

export interface PlaceSectionHost {
  /** A phone: the section starts folded. */
  touch: boolean;
  source: PlaceSource;
  /** The name in the card's Name field now, which the rebuilt world goes under. */
  name(): string;
  /** Send a message to the file's frame on its port. The page keeps a rebuild as what a fresh frame is handed. */
  send(message: Record<string, unknown>): void;
}

export interface PlaceSection {
  /**
   * Something the frame sent on its port once the world was in hand: the
   * rebuilt world, which is returned for the card to keep, or the
   * visitor's place, which this section uses. Null for anything else.
   */
  heard(data: unknown): ImportHandoff | null;
  /** The frame said how a world went. True when it was this section's rebuild, which the card must not treat as a new file. */
  settled(state: 'opened' | 'failed'): boolean;
  /** Whether `handoff` is what this section last sent, or was made from: a fresh frame handed it keeps the section. */
  owns(handoff: unknown): boolean;
  dispose(): void;
}

const REFUSED: Record<PlaceRefusal, string> = {
  'sky-kind': S.skyKind,
  'sky-size': S.skySize,
  'door-address': S.doorAddress,
  'doors-full': S.doorsFull,
  pose: S.notInside,
};

export function mountPlaceSection(box: HTMLElement, doc: Document, host: PlaceSectionHost, first: unknown): PlaceSection {
  let choices: PlaceChoices = AS_MADE;
  // The choices the world in hand was last made with: what a failed rebuild goes back to.
  let made: PlaceChoices = AS_MADE;
  let sent: unknown = first;
  // A rebuild is done when both its world and the frame's word on it are in, in whichever order they come.
  let awaitingWorld = false;
  let awaitingWord = false;
  let askedPose = false;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element, text = '', id = ''): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (text !== '') node.textContent = text;
    if (id !== '') node.id = id;
    parent.appendChild(node);
    return node;
  };
  const button = (parent: Element, text: string, run: () => void): HTMLButtonElement => {
    const b = el('button', parent, text);
    b.type = 'button';
    b.className = 'outer-quiet';
    b.addEventListener('click', run);
    return b;
  };

  box.replaceChildren();
  const section = el('details', box, '', 'outer-make');
  section.open = !host.touch;
  el('summary', section, S.heading);

  const lightRow = el('div', section, '', 'outer-make-light');
  lightRow.setAttribute('role', 'group');
  el('p', lightRow, S.light).className = 'outer-make-label';
  const lightButtons = el('div', lightRow);
  lightButtons.className = 'outer-make-choices';
  const skyFile = el('input', lightRow, '', 'outer-make-sky-file');
  skyFile.type = 'file';
  skyFile.accept = '.png,.jpg,.jpeg,image/png,image/jpeg';
  skyFile.hidden = true;
  const asMade = button(lightButtons, S.asMade, () => change({ kind: 'light', light: 'as-made' }));
  const daylight = button(lightButtons, S.daylight, () => change({ kind: 'light', light: 'daylight' }));
  const ownSky = button(lightButtons, S.ownSky, () => skyFile.click());

  const groundLabel = el('label', section);
  groundLabel.className = 'outer-make-tick';
  const ground = el('input', groundLabel, '', 'outer-make-ground');
  ground.type = 'checkbox';
  el('span', groundLabel, S.ground);

  const startRow = el('div', section);
  el('p', startRow, S.start).className = 'outer-make-label';
  const startButtons = el('div', startRow);
  startButtons.className = 'outer-make-choices';
  const startHere = button(startButtons, S.startHere, () => {
    askedPose = true;
    host.send(askPose());
  });
  const reset = button(startButtons, S.reset, () => change({ kind: 'reset' }));
  const startLine = el('p', startRow, S.startLine);
  startLine.className = 'outer-make-line';

  const doorRow = el('div', section);
  el('p', doorRow, S.doors).className = 'outer-make-label';
  const doorList = el('ul', doorRow, '', 'outer-make-doors');
  const doorForm = el('form', doorRow, '', 'outer-make-door-form');
  const doorUrl = el('input', doorForm, '', 'outer-make-door-url');
  doorUrl.type = 'text';
  doorUrl.placeholder = 'https://';
  doorUrl.autocomplete = 'off';
  doorUrl.spellcheck = false;
  doorUrl.setAttribute('aria-label', S.doorUrl);
  const doorLabel = el('input', doorForm, '', 'outer-make-door-label');
  doorLabel.type = 'text';
  doorLabel.placeholder = S.doorLabel;
  doorLabel.autocomplete = 'off';
  doorLabel.setAttribute('aria-label', S.doorLabel);
  const addDoor = el('button', doorForm, S.addDoor);
  addDoor.type = 'submit';
  addDoor.className = 'outer-quiet';

  const note = el('p', section, '', 'outer-make-note');
  note.setAttribute('role', 'status');
  const say = (text: string): void => {
    note.textContent = text;
    note.hidden = text === '';
  };
  say('');

  /** The section as the choices stand. */
  const render = (): void => {
    for (const [b, on] of [
      [asMade, choices.light === 'as-made'],
      [daylight, choices.light === 'daylight'],
      [ownSky, choices.light === 'sky'],
    ] as const) {
      b.setAttribute('aria-pressed', String(on));
    }
    ground.checked = choices.ground;
    reset.disabled = choices.start === undefined;
    startLine.textContent = choices.start === undefined ? S.startLine : S.startSet;
    doorList.replaceChildren();
    choices.doors.forEach((door, i) => {
      const item = el('li', doorList);
      el('span', item, door.label ?? door.url).title = door.url;
      const remove = button(item, S.remove, () => change({ kind: 'remove-door', index: i }));
      remove.className = 'outer-linklike';
      remove.setAttribute('aria-label', S.removeDoor(door.label ?? door.url));
    });
    addDoor.disabled = false;
  };

  /** Make one change: refused in words and nothing sent, or kept and the world built again with it. */
  const change = (what: PlaceChange): void => {
    const next = changePlace(choices, what);
    if ('refused' in next) {
      say(REFUSED[next.refused]);
      render();
      return;
    }
    choices = next;
    render();
    const name = host.name();
    // Start here and Reset change only where visitors start: the world is made again to be saved, and the view stays.
    const keepView = what.kind === 'start' || what.kind === 'reset';
    const message =
      'models' in host.source
        ? placeRequest(host.source.models, placeOptions(choices), name, undefined, keepView)
        : placeRequest([{ name: host.source.name, bytes: new Uint8Array(0) }], placeOptions(choices), name, host.source.blender, keepView);
    sent = message;
    awaitingWorld = true;
    awaitingWord = true;
    say(S.making);
    host.send(message);
  };

  const done = (): void => {
    if (awaitingWorld || awaitingWord) return;
    made = choices;
    say(S.made);
  };

  ground.addEventListener('change', () => change({ kind: 'ground', on: ground.checked }));
  skyFile.addEventListener('change', () => {
    const picked = skyFile.files?.[0];
    skyFile.value = '';
    if (!picked) return;
    void picked.arrayBuffer().then(
      (buffer) => change({ kind: 'sky', image: { name: picked.name, bytes: new Uint8Array(buffer) } }),
      () => say(S.skyKind),
    );
  });
  doorForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const label = doorLabel.value.trim();
    const before = choices.doors.length;
    change({ kind: 'add-door', url: doorUrl.value.trim(), ...(label !== '' ? { label } : {}) });
    if (choices.doors.length > before) {
      doorUrl.value = '';
      doorLabel.value = '';
    }
  });
  render();

  return {
    heard: (data) => {
      const pose = readPoseAnswer(data);
      if (pose !== undefined) {
        if (!askedPose) return null;
        askedPose = false;
        if (pose === null) say(S.notInside);
        else change({ kind: 'start', pose });
        return null;
      }
      if (!awaitingWorld) return null;
      const world = readImportHandoff(data);
      if (world === null) return null;
      awaitingWorld = false;
      done();
      return world;
    },
    settled: (state) => {
      if (!awaitingWord) return false;
      awaitingWord = false;
      if (state === 'failed') {
        // Nothing came of it: the card keeps the world it had, shows the choices that world was made with, and says so.
        awaitingWorld = false;
        choices = made;
        render();
        say(S.makeFailed);
        return true;
      }
      done();
      return true;
    },
    owns: (handoff) => handoff === sent || handoff === first,
    dispose: () => box.replaceChildren(),
  };
}

/** What a file's world was made from, if it can be made again: its model files, or Blender's output. */
export function placeSourceOf(handoff: unknown, world: ImportHandoff | null, name: string): PlaceSource | null {
  if (world?.blender) return { name, blender: world.blender };
  const models = readImportModels(handoff);
  return models === null ? null : { models };
}
