// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Messages: the PANEL. Shell chrome, DOM only, wired by the default
 * page and nothing else. Renders from the stream and the settings; owns the
 * one line a person types into; never eats world input while closed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SHELL_SETTINGS, type ShellMessagesSettings } from '../../src/settings/shellSettings';
import { createMessageStream, type MessageStream } from '../../src/messages/messageStream';
import { createMessagesPanel, MESSAGES_CONTAINER_ID, type MessagesPanel } from '../../src/messages/messagesPanel';

const settings = (over: Partial<ShellMessagesSettings> = {}): ShellMessagesSettings => ({
  ...DEFAULT_SHELL_SETTINGS.messages,
  ...over,
  channels: { ...DEFAULT_SHELL_SETTINGS.messages.channels, ...(over.channels ?? {}) },
  templates: { ...DEFAULT_SHELL_SETTINGS.messages.templates, ...(over.templates ?? {}) },
});

let current: ShellMessagesSettings;
let now: number;
let stream: MessageStream;
let panel: MessagesPanel;
let sent: string[];
let members: Array<{ name: string; self: boolean }>;

const lines = (): string[] => [...document.querySelectorAll('[data-webverse-messages-line]')].map((n) => n.textContent ?? '');
const roster = (): string[] => [...document.querySelectorAll('[data-webverse-messages-member]')].map((n) => n.textContent ?? '');
const input = (): HTMLInputElement => document.querySelector('[data-webverse-messages-input]') as HTMLInputElement;
const root = (): HTMLElement => document.getElementById(MESSAGES_CONTAINER_ID) as HTMLElement;

beforeEach(() => {
  document.body.innerHTML = '';
  current = settings();
  now = 10_000;
  sent = [];
  members = [];
  stream = createMessageStream({ settings: () => current, now: () => now });
  panel = createMessagesPanel(document, {
    stream,
    settings: () => current,
    members: () => members,
    send: (text) => {
      sent.push(text);
      return true;
    },
  });
});
afterEach(() => panel.dispose());

describe('rendering from the stream', () => {
  it('shows each visible line with its channel, newest last, and escapes markup', () => {
    stream.post('shell', 'note', { text: 'entered' });
    stream.post('people', 'chat', { name: '<b>Bob</b>', text: 'hi & bye' });
    expect(lines()).toEqual(['entered', '<b>Bob</b>: hi & bye']);
    expect(root().querySelector('b')).toBeNull();
    const channels = [...document.querySelectorAll('[data-webverse-messages-line]')].map((n) => n.getAttribute('data-webverse-messages-line'));
    expect(channels).toEqual(['shell', 'people']);
  });

  it('a faded line disappears on refresh', () => {
    current = settings({ fadeMs: 1_000, templates: { note: '{text}' } });
    stream.post('shell', 'note', { text: 'old' });
    now += 1_500;
    panel.refresh();
    expect(lines()).toEqual([]);
  });

  it('a hidden channel is not drawn', () => {
    current = settings({ channels: { shell: true, people: false, world: true } });
    stream.post('people', 'chat', { name: 'Bob', text: 'hidden' });
    expect(lines()).toEqual([]);
    current = settings({ channels: { shell: true, people: true, world: true } });
    panel.refresh();
    expect(lines()).toEqual(['Bob: hidden']);
  });

  it('who is here: the members by name, the viewer marked, refreshed on demand', () => {
    members = [
      { name: 'Alice', self: true },
      { name: 'Bob', self: false },
    ];
    panel.refresh();
    expect(roster()).toEqual(['Alice', 'Bob']);
    expect(document.querySelector('[data-webverse-messages-member="self"]')?.textContent).toBe('Alice');
    members = [{ name: 'Alice', self: true }];
    panel.refresh();
    expect(roster()).toEqual(['Alice']);
  });
});

describe('every default is a setting', () => {
  it('visible false hides the whole panel; the corner is a data attribute the theme reads', () => {
    expect(root().hidden).toBe(false);
    expect(root().getAttribute('data-webverse-messages-corner')).toBe('bottom-left');
    current = settings({ visible: false, corner: 'top-right' });
    panel.applySettings();
    expect(root().hidden).toBe(true);
    expect(root().getAttribute('data-webverse-messages-corner')).toBe('top-right');
  });

  it('the panel has no user-facing string of its own: the words are the settings templates', () => {
    // Override every visible word; the DOM shows exactly what settings say,
    // so nothing user-facing is baked into the panel's code.
    current = settings({ templates: { joined: 'ARRIVED {name}', note: '{text}' } });
    stream.post('people', 'joined', { name: 'Bob' });
    stream.post('shell', 'note', { text: 'plain' });
    expect(lines()).toEqual(['ARRIVED Bob', 'plain']);
  });
});

describe('the line a person types into', () => {
  it('is closed by default and takes no focus; opening focuses it', () => {
    expect(panel.inputOpen()).toBe(false);
    expect(input().hidden).toBe(true);
    panel.openInput();
    expect(panel.inputOpen()).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it('Enter sends the trimmed line and closes; an empty line sends nothing', () => {
    panel.openInput();
    input().value = '  hello  ';
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    expect(sent).toEqual(['hello']);
    expect(panel.inputOpen()).toBe(false);
    panel.openInput();
    input().value = '   ';
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    expect(sent).toEqual(['hello']);
    expect(panel.inputOpen()).toBe(false);
  });

  it('Escape closes without sending, keeping nothing', () => {
    panel.openInput();
    input().value = 'draft';
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    expect(sent).toEqual([]);
    expect(panel.inputOpen()).toBe(false);
    panel.openInput();
    expect(input().value).toBe('');
  });

  it('keys typed into the line never reach the world: a movement key inside the input does not bubble out', () => {
    let reached = 0;
    document.body.addEventListener('keydown', () => (reached += 1));
    panel.openInput();
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
    expect(reached).toBe(0);
  });

  it('a send the session refuses (not attached) leaves the line open with its text', () => {
    panel.dispose();
    panel = createMessagesPanel(document, {
      stream,
      settings: () => current,
      members: () => members,
      send: () => false,
    });
    panel.openInput();
    input().value = 'nobody hears';
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    expect(panel.inputOpen()).toBe(true);
    expect(input().value).toBe('nobody hears');
  });

  it('toggle hides and shows the panel; dispose removes it from the page', () => {
    panel.toggle();
    expect(root().hidden).toBe(true);
    panel.toggle();
    expect(root().hidden).toBe(false);
    panel.dispose();
    expect(document.getElementById(MESSAGES_CONTAINER_ID)).toBeNull();
  });
});

// Zero cost at rest. main.ts calls refresh() every render tick, so
// a hidden panel must do NO DOM work: no replaceChildren, no re-derived rosters
// or lines. And the gate must not lose anything — the first refresh after the
// panel is shown draws everything that arrived while it was hidden.
describe('zero cost at rest', () => {
  it('while hidden, refresh() rebuilds nothing; the first refresh after showing draws it all', () => {
    current = settings({ visible: false });
    members = [{ name: 'Bob', self: false }];
    stream.post('shell', 'note', { text: 'while hidden' });
    const spy = vi.spyOn(Element.prototype, 'replaceChildren');
    panel.refresh();
    panel.refresh();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(root().hidden).toBe(true);

    current = settings({ visible: true });
    panel.refresh();
    expect(root().hidden).toBe(false);
    expect(lines()).toEqual(['while hidden']);
    expect(roster().some((t) => t.includes('Bob'))).toBe(true);
  });
});

// With the chat line open, the panel is a history: the last
// lines, faded or not, scrollable; shut, it is the unfaded view again.
describe('history while the chat line is open (#424)', () => {
  it('open shows faded lines too, in a scrollable list; shut shows only the unfaded', () => {
    current = settings({ fadeMs: 1000, maxLines: 3 });
    for (let i = 1; i <= 6; i += 1) stream.post('people', 'chat', { name: 'A', text: `l${i}` });
    now += 5000; // every line has faded
    panel.refresh();
    expect(lines()).toEqual([]);
    panel.openInput();
    expect(lines()).toEqual(['A: l1', 'A: l2', 'A: l3', 'A: l4', 'A: l5', 'A: l6']);
    const list = document.querySelector('[data-webverse-messages-lines]') as HTMLElement;
    expect(list.getAttribute('data-webverse-messages-history')).toBe('true');
    panel.closeInput();
    expect(lines()).toEqual([]);
    expect(list.hasAttribute('data-webverse-messages-history')).toBe(false);
  });
});

// What the headset panel shows: the same lines the flat panel would,
// and nothing while the panel is hidden (hints:chat panel=hide, or M).
describe('the lines for the headset (#429)', () => {
  it('shownLines is the unfaded text while shown, and empty while hidden', () => {
    stream.post('people', 'joined', { name: 'Bo' });
    panel.refresh();
    expect(panel.shownLines()).toEqual(['Bo joined']);
    panel.toggle();
    expect(panel.shownLines()).toEqual([]);
  });
});
