// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Messages: the STREAM behind the panel. Sans-DOM: what is said, on
 * which channel, rendered through the templates in settings, kept to the
 * configured length, faded by age, filtered by channel visibility.
 *
 * Every user-facing string comes from settings — the stream has none of its
 * own, so the defaults are easy and always customizable. This is pinned at
 * the seam where it matters most.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_SETTINGS, type ShellMessagesSettings } from '../../src/settings/shellSettings';
import {
  HISTORY_LIMIT,
  createMessageStream,
  renderTemplate,
  shellMessageForLifecycle,
  worldMessageReachesPanel,
  channelForSessionMessage,
  routeSessionMessage,
  capabilityMessages,
} from '../../src/messages/messageStream';

const settings = (over: Partial<ShellMessagesSettings> = {}): ShellMessagesSettings => ({
  ...DEFAULT_SHELL_SETTINGS.messages,
  ...over,
  channels: { ...DEFAULT_SHELL_SETTINGS.messages.channels, ...(over.channels ?? {}) },
  templates: { ...DEFAULT_SHELL_SETTINGS.messages.templates, ...(over.templates ?? {}) },
});

function harness(over: Partial<ShellMessagesSettings> = {}) {
  let current = settings(over);
  let now = 1_000;
  const stream = createMessageStream({ settings: () => current, now: () => now });
  return {
    stream,
    set: (o: Partial<ShellMessagesSettings>) => (current = settings(o)),
    tick: (ms: number) => (now += ms),
  };
}

describe('templates are data', () => {
  it('fills {placeholders} from the fields and leaves an unknown one empty', () => {
    expect(renderTemplate('{name}: {text}', { name: 'Bob', text: 'hi' })).toBe('Bob: hi');
    expect(renderTemplate('{name} joined {room}', { name: 'Bob' })).toBe('Bob joined ');
  });

  it('a kind with no template renders its text field, or nothing', () => {
    const { stream } = harness();
    expect(stream.post('shell', 'some-new-kind', { text: 'plain' })?.text).toBe('plain');
    expect(stream.post('shell', 'some-new-kind', {})).toBeNull();
  });

  it('the defaults say what happened, in words a person reads', () => {
    const { stream } = harness();
    expect(stream.post('people', 'joined', { name: 'Bob' })?.text).toBe('Bob joined');
    expect(stream.post('people', 'left', { name: 'Bob' })?.text).toBe('Bob left');
    expect(stream.post('people', 'chat', { name: 'Bob', text: 'hello' })?.text).toBe('Bob: hello');
    expect(stream.post('shell', 'reconnecting', { attempt: '2' })?.text).toContain('2');
  });

  it('a changed template is used on the next message, live', () => {
    const h = harness();
    h.set({ templates: { joined: '→ {name}' } });
    expect(h.stream.post('people', 'joined', { name: 'Bob' })?.text).toBe('→ Bob');
  });

  it('a field is text, never markup: the stream passes it through untouched and the panel escapes', () => {
    const { stream } = harness();
    expect(stream.post('people', 'chat', { name: '<b>', text: '&' })?.text).toBe('<b>: &');
  });
});

describe('what is kept and what is shown', () => {
  it('keeps the newest maxLines, oldest dropped', () => {
    const h = harness({ maxLines: 3 });
    for (let i = 1; i <= 5; i += 1) h.stream.post('shell', 'note', { text: `m${i}` });
    expect(h.stream.visible().map((m) => m.text)).toEqual(['m3', 'm4', 'm5']);
  });

  it('a hidden channel is not shown but is still kept: turning it back on shows what was said', () => {
    const h = harness();
    h.stream.post('world', 'note', { text: 'from the world' });
    h.stream.post('people', 'chat', { name: 'Bob', text: 'hi' });
    h.set({ channels: { shell: true, people: true, world: false } });
    expect(h.stream.visible().map((m) => m.channel)).toEqual(['people']);
    h.set({ channels: { shell: true, people: true, world: true } });
    expect(h.stream.visible().map((m) => m.channel)).toEqual(['world', 'people']);
  });

  it('a line older than fadeMs is no longer visible; fadeMs 0 never fades', () => {
    const h = harness({ fadeMs: 5_000 });
    h.stream.post('shell', 'note', { text: 'old' });
    h.tick(4_999);
    expect(h.stream.visible()).toHaveLength(1);
    h.tick(2);
    expect(h.stream.visible()).toHaveLength(0);
    h.set({ fadeMs: 0 });
    expect(h.stream.visible()).toHaveLength(1);
  });

  it('every message carries its channel, kind, text and time', () => {
    const h = harness();
    const m = h.stream.post('people', 'joined', { name: 'Bob' });
    expect(m).toEqual({ channel: 'people', kind: 'joined', text: 'Bob joined', at: 1_000 });
  });
});

describe('listeners', () => {
  it('a subscriber hears each message once, and not after unsubscribing', () => {
    const { stream } = harness();
    const heard: string[] = [];
    const off = stream.subscribe((m) => heard.push(m.text));
    stream.post('shell', 'note', { text: 'one' });
    off();
    stream.post('shell', 'note', { text: 'two' });
    expect(heard).toEqual(['one']);
  });

  it('a throwing subscriber is contained: the message is still kept and the others still hear it', () => {
    const { stream } = harness();
    const heard: string[] = [];
    stream.subscribe(() => {
      throw new Error('bad listener');
    });
    stream.subscribe((m) => heard.push(m.text));
    expect(() => stream.post('shell', 'note', { text: 'one' })).not.toThrow();
    expect(heard).toEqual(['one']);
    expect(stream.visible()).toHaveLength(1);
  });
});

describe('the shell channel mapping is a function, not a literal in main.ts', () => {
  it('world-entered -> entered {title}; load-failed -> load-failed {url}; nothing else speaks', () => {
    expect(shellMessageForLifecycle({ kind: 'world-entered', title: 'Look' })).toEqual({ kind: 'entered', fields: { title: 'Look' } });
    expect(shellMessageForLifecycle({ kind: 'world-entered', title: null })).toEqual({ kind: 'entered', fields: { title: '' } });
    expect(shellMessageForLifecycle({ kind: 'load-failed', url: 'http://x/w.veml' })).toEqual({ kind: 'load-failed', fields: { url: 'http://x/w.veml' } });
    expect(shellMessageForLifecycle({ kind: 'load-started', url: 'http://x/w.veml' })).toBeNull();
    expect(shellMessageForLifecycle({ kind: 'unloaded' })).toBeNull();
    expect(shellMessageForLifecycle({ kind: 'document-parsed', title: 'Look' })).toBeNull();
  });
});

describe('the world channel takes the default level only', () => {
  it('default reaches the panel; debug, warning and error do not', () => {
    expect(worldMessageReachesPanel('default')).toBe(true);
    expect(worldMessageReachesPanel('debug')).toBe(false);
    expect(worldMessageReachesPanel('warning')).toBe(false);
    expect(worldMessageReachesPanel('error')).toBe(false);
  });
});

// The session says seven kinds through ONE `say`.
// Joins, leaves and chat are the PEOPLE channel; the connection story —
// reconnecting, back, refused, ended — is the SHELL's own notice. Routing is a
// function, tested here, not a literal in worldSession.ts.
describe('which channel a session message belongs to', () => {
  it('joined / left / chat are people; reconnecting / back / refused / ended are shell', () => {
    for (const kind of ['joined', 'left', 'chat']) expect(channelForSessionMessage(kind), kind).toBe('people');
    for (const kind of ['reconnecting', 'back', 'refused', 'ended']) expect(channelForSessionMessage(kind), kind).toBe('shell');
  });

  it('routeSessionMessage forwards (channel, kind, fields) with the channel decided per kind', () => {
    const heard: Array<[string, string, Record<string, string>]> = [];
    const say = routeSessionMessage((channel, kind, fields) => heard.push([channel, kind, fields]));
    say('joined', { name: 'Bob' });
    say('reconnecting', { attempt: '2' });
    say('refused', { code: '4001' });
    expect(heard).toEqual([
      ['people', 'joined', { name: 'Bob' }],
      ['shell', 'reconnecting', { attempt: '2' }],
      ['shell', 'refused', { code: '4001' }],
    ]);
  });
});

// A capability gap is a shell-channel line. The default
// settings ship the `capability` template; this is the mapping from the
// capability report to those lines, so the template is not dead configuration.
describe('capability gaps become shell lines', () => {
  it('one line per gap, feature×count and the reason; none when there are no gaps', () => {
    const report = {
      gaps: [
        { feature: 'terrain', kind: 'degraded', count: 2, tags: ['t1', 't2'], reason: "this browser doesn't support yet" },
        { feature: 'weird', kind: 'unknown', count: 1, tags: ['w'], reason: 'unknown entity type' },
      ],
      degradedCount: 2,
      unknownCount: 1,
    };
    expect(capabilityMessages(report as never)).toEqual([
      { kind: 'capability', fields: { text: "terrain×2: this browser doesn't support yet" } },
      { kind: 'capability', fields: { text: 'weird×1: unknown entity type' } },
    ]);
    expect(capabilityMessages({ gaps: [], degradedCount: 0, unknownCount: 0 } as never)).toEqual([]);
  });
});

// Chat history: beyond the `maxLines` on display, the stream keeps a
// history (HISTORY_LIMIT) so a faded line is not lost, and `history(n)`
// reads it back, faded or not.
describe('chat history (#424 test 1)', () => {
  it('keeps lines past maxLines, and history(n) reads the last n, faded or not', () => {
    let t = 0;
    const s = createMessageStream({ settings: () => settings({ maxLines: 3, fadeMs: 1000 }), now: () => t });
    for (let i = 1; i <= 10; i += 1) s.post('people', 'chat', { name: 'A', text: `line ${i}` });
    expect(s.visible().map((m) => m.text)).toEqual(['A: line 8', 'A: line 9', 'A: line 10']);
    t = 5000;
    expect(s.visible()).toEqual([]);
    expect(s.history(4).map((m) => m.text)).toEqual(['A: line 7', 'A: line 8', 'A: line 9', 'A: line 10']);
  });

  it('history keeps to the shown channels, and is bounded', () => {
    const s = createMessageStream({
      settings: () => settings({ channels: { shell: false, people: true, world: true } }),
    });
    s.post('shell', 'capability', { text: 'hidden' });
    for (let i = 0; i < HISTORY_LIMIT + 20; i += 1) s.post('people', 'chat', { name: 'A', text: String(i) });
    const all = s.history(HISTORY_LIMIT + 100);
    expect(all).toHaveLength(HISTORY_LIMIT);
    expect(all.some((m) => m.channel === 'shell')).toBe(false);
  });
});

describe('history never draws fewer than maxLines asks for (#431 review)', () => {
  it('maxLines above HISTORY_LIMIT is still honoured', () => {
    const want = HISTORY_LIMIT + 50;
    const s = createMessageStream({ settings: () => settings({ maxLines: want, fadeMs: 0 }) });
    for (let i = 0; i < want + 10; i += 1) s.post('people', 'chat', { name: 'A', text: String(i) });
    expect(s.visible()).toHaveLength(want);
  });
});

// A visitor whose network cannot reach the others hears it in plain words,
// as the shell's own notice, not a spinner.
describe('the unreachable notice', () => {
  it('is a shell kind with a template that says what happened', () => {
    expect(channelForSessionMessage('unreachable')).toBe('shell');
    expect(DEFAULT_SHELL_SETTINGS.messages.templates['unreachable']).toMatch(/could not reach the other visitors from this network/);
  });
});
