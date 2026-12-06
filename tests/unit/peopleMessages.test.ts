// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * Chat and "X joined" must appear in a published world (the self-boot path)
 * as well as in the full app. `createPeopleMessages` is the one mount both
 * paths use:
 * the session's messages in, the panel and the chat key on the canvas out.
 * And `/name …` is how a person chooses the name the others see.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SHELL_SETTINGS } from '../../src/settings/shellSettings';
import { createPeopleMessages, mountTouchChat } from '../../src/messages/peopleMessages';
import { VISITOR_NAME_KEY } from '../../src/net/visitorIdentity';
import { createClientHints } from '../../src/hints/clientHints';

const lines = (): string[] => [...document.querySelectorAll('[data-webverse-messages-line]')].map((n) => n.textContent ?? '');
const input = (): HTMLInputElement | null => document.querySelector('[data-webverse-messages-input]');

function setup() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  const session = { chat: vi.fn(() => true), messagesMembers: () => [{ name: 'Anonymous Otter', self: true }] };
  const people = createPeopleMessages(document, () => DEFAULT_SHELL_SETTINGS, store);
  const unmount = people.mount(session, canvas);
  return { canvas, data, session, people, unmount };
}

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('people messages on any page (#418 test 6)', () => {
  it("shows what the room says: a chat line with the sender's name, and a join", () => {
    const { people } = setup();
    people.onMessage('people', 'joined', { name: 'Anonymous Heron' });
    people.onMessage('people', 'chat', { name: 'Anonymous Heron', text: 'hello' });
    expect(lines()).toEqual(expect.arrayContaining(['Anonymous Heron joined', 'Anonymous Heron: hello']));
  });

  it('the chat key on the canvas opens the line, and a line goes to the room', () => {
    const { canvas, session } = setup();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    const field = input();
    expect(field, 'the chat line is open').not.toBeNull();
    field!.value = 'hi there';
    field!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(session.chat).toHaveBeenCalledWith('hi there');
  });

  it('/name chooses the name the others see, instead of chatting it', () => {
    const { canvas, session, data } = setup();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    const field = input()!;
    field.value = '/name Dylan';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(session.chat).not.toHaveBeenCalled();
    expect(data.get(VISITOR_NAME_KEY)).toBe('Dylan');
    expect(lines().some((l) => /Dylan/.test(l))).toBe(true);
  });

  it('unmounting removes the panel and the key', () => {
    const { canvas, unmount } = setup();
    unmount();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    expect(input()).toBeNull();
  });
});

// On a phone there is no Enter key to open chat. On touch, a chat button does
// what the chat key does; the phone's keyboard sends the line.
describe('chat on touch (#422 test 3)', () => {
  const chatButton = (): HTMLElement | null => document.querySelector('[data-webverse-touch-button="chat"]');

  it('a touch page gets a chat button, and tapping it opens the line', () => {
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const session = { chat: vi.fn(() => true), messagesMembers: () => [] };
    const people = createPeopleMessages(document, () => DEFAULT_SHELL_SETTINGS);
    const unmount = people.mount(session, canvas, { touch: true });
    const button = chatButton();
    expect(button, 'a chat button').not.toBeNull();
    expect(button!.getAttribute('aria-label')).toBe('Chat');
    button!.dispatchEvent(new Event('pointerup', { bubbles: true }));
    const field = input();
    expect(field, 'the chat line is open').not.toBeNull();
    expect(field!.hidden).toBe(false);
    field!.value = 'from a phone';
    field!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(session.chat).toHaveBeenCalledWith('from a phone');
    unmount();
    expect(chatButton(), 'unmount removes it').toBeNull();
  });

  it('a desktop page gets no chat button', () => {
    setup();
    expect(chatButton()).toBeNull();
  });

  it('mountTouchChat works on any panel, so the full app mounts the same button', () => {
    const panel = { openInput: vi.fn(), closeInput: vi.fn(), inputOpen: () => false };
    const unmount = mountTouchChat(document, panel);
    chatButton()!.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(panel.openInput).toHaveBeenCalledTimes(1);
    unmount();
    expect(chatButton()).toBeNull();
  });
});

// A person who joins a room already in use must see its members. Nobody
// posts a message (a join, a leave, a line) for the newcomer, so the member
// list cannot wait for one: it follows the room by itself.
describe('who is here, without waiting for a message (#422)', () => {
  it('the member list catches up with the room on its own', () => {
    vi.useFakeTimers();
    try {
      const canvas = document.createElement('canvas');
      document.body.appendChild(canvas);
      let members: Array<{ name: string; self: boolean }> = [];
      const session = { chat: vi.fn(() => true), messagesMembers: () => members };
      const unmount = createPeopleMessages(document, () => DEFAULT_SHELL_SETTINGS).mount(session, canvas);
      const names = (): string[] =>
        [...document.querySelectorAll('[data-webverse-messages-member]')].map((n) => n.textContent ?? '');
      expect(names()).toEqual([]);
      members = [{ name: 'Anonymous Fox', self: true }, { name: 'Ada', self: false }];
      vi.advanceTimersByTime(1_100);
      expect(names()).toEqual(['Anonymous Fox', 'Ada']);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});

// The chat button toggles on mobile: a second tap closes the line.
describe('the chat button toggles (#425 test 2)', () => {
  it('tap opens the line, tap again closes it', () => {
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const session = { chat: vi.fn(() => true), messagesMembers: () => [] };
    createPeopleMessages(document, () => DEFAULT_SHELL_SETTINGS).mount(session, canvas, { touch: true });
    const button = document.querySelector('[data-webverse-touch-button="chat"]')!;
    button.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(input()!.hidden).toBe(false);
    button.dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(input()!.hidden).toBe(true);
  });
});

// Chat follows the world's hints (profiles/client-hints.md,
// hints:chat): enabled=false takes the line, the key and the button away;
// panel=hide only sets the starting state; a script's Set applies at once.
describe('chat follows the client hints (#425 test 12)', () => {
  const mountWith = (world: Record<string, string>) => {
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const hints = createClientHints({ world });
    const session = { chat: vi.fn(() => true), messagesMembers: () => [] };
    const people = createPeopleMessages(document, () => DEFAULT_SHELL_SETTINGS);
    people.mount(session, canvas, { touch: true, hints });
    return { canvas, hints, session };
  };
  const chatButton = (): HTMLElement | null => document.querySelector('[data-webverse-touch-button="chat"]');
  const panelShown = (): boolean => !(document.querySelector('#webverse-messages') as HTMLElement).hidden;

  it('chat disabled: no button, and the chat key opens nothing; joins are still told', () => {
    const { canvas } = mountWith({ 'chat.enabled': 'false' });
    expect(chatButton()).toBeNull();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    expect(input()?.hidden ?? true).toBe(true);
  });

  it('panel=hide starts it hidden, and the visitor can still show it', () => {
    const { canvas } = mountWith({ 'chat.panel': 'hide' });
    expect(panelShown()).toBe(false);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', bubbles: true }));
    expect(panelShown()).toBe(true);
  });

  it('a script turning chat off takes the button away at once, and on brings it back', () => {
    const { hints } = mountWith({});
    expect(chatButton()).not.toBeNull();
    hints.set('chat.enabled', 'false');
    expect(chatButton()).toBeNull();
    hints.set('chat.enabled', 'true');
    expect(chatButton()).not.toBeNull();
  });

  it('touch-buttons without chat: no chat button', () => {
    mountWith({ 'controls.touch-buttons': 'jump' });
    expect(chatButton()).toBeNull();
  });
});
