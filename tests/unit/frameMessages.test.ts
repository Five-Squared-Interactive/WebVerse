// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What a world frame may say to the page around it: four kinds of message,
 * each read field by field. Anything else is not a message.
 */
import { describe, expect, it } from 'vitest';
import {
  FRAME_MESSAGE_TAG,
  FRAME_MESSAGE_VERSION,
  MAX_ADDRESS_LENGTH,
  MAX_TITLE_LENGTH,
  frameMessage,
  frameMessageSize,
  readFrameMessage,
  type FrameMessage,
} from '../../src/frame/frameMessages';

const tagged = (fields: Record<string, unknown>): Record<string, unknown> => ({ [FRAME_MESSAGE_TAG]: FRAME_MESSAGE_VERSION, ...fields });

describe('what the frame writes, the page reads', () => {
  const all: FrameMessage[] = [
    { type: 'ready' },
    { type: 'status', state: 'loading', url: 'https://worlds.example/a.veml' },
    { type: 'status', state: 'entered', url: 'https://worlds.example/a.veml' },
    { type: 'status', state: 'entered', url: 'https://worlds.example/a.veml', vr: true },
    { type: 'status', state: 'failed', url: 'https://worlds.example/a.veml' },
    { type: 'title', title: 'Harbor Town' },
    { type: 'open', url: 'https://other.example/b.veml', gesture: true },
    { type: 'open', url: 'https://other.example/b.veml', gesture: false },
  ];

  it('every message survives the trip unchanged', () => {
    for (const message of all) expect(readFrameMessage(structuredClone(frameMessage(message)))).toEqual(message);
  });

  it('a written message is a plain tagged object', () => {
    const written = frameMessage({ type: 'title', title: 'x' });
    expect(written).toEqual({ [FRAME_MESSAGE_TAG]: FRAME_MESSAGE_VERSION, type: 'title', title: 'x' });
  });

  it('that VR can be offered is one word on a status that the place was entered, and nothing else', () => {
    const at = 'https://worlds.example/a.veml';
    expect(readFrameMessage(tagged({ type: 'status', state: 'entered', url: at, vr: true }))).toEqual({ type: 'status', state: 'entered', url: at, vr: true });
    for (const vr of [false, 'true', 1, {}]) expect(readFrameMessage(tagged({ type: 'status', state: 'entered', url: at, vr }))).toEqual({ type: 'status', state: 'entered', url: at });
    expect(readFrameMessage(tagged({ type: 'status', state: 'loading', url: at, vr: true }))).toEqual({ type: 'status', state: 'loading', url: at });
  });

  it('that the world has taken the pointer is one word on a status that the place was entered, and nothing else', () => {
    const at = 'https://worlds.example/a.veml';
    expect(readFrameMessage(tagged({ type: 'status', state: 'entered', url: at, pointer: 'world' }))).toEqual({ type: 'status', state: 'entered', url: at, pointer: 'world' });
    expect(readFrameMessage(tagged({ type: 'status', state: 'entered', url: at, vr: true, pointer: 'world' }))).toEqual({ type: 'status', state: 'entered', url: at, vr: true, pointer: 'world' });
    for (const pointer of ['shell', true, 'World', {}]) expect(readFrameMessage(tagged({ type: 'status', state: 'entered', url: at, pointer }))).toEqual({ type: 'status', state: 'entered', url: at });
    expect(readFrameMessage(tagged({ type: 'status', state: 'loading', url: at, pointer: 'world' }))).toEqual({ type: 'status', state: 'loading', url: at });
  });

  it('a title too long for the bar is cut when written', () => {
    const written = frameMessage({ type: 'title', title: 'x'.repeat(MAX_TITLE_LENGTH + 50) });
    expect((written.title as string).length).toBe(MAX_TITLE_LENGTH);
    expect(readFrameMessage(written)).not.toBeNull();
  });
});

describe('what the page refuses to read', () => {
  it('anything that is not a tagged object', () => {
    for (const data of [null, undefined, 0, 1, true, 'open', '{"worldFrame":1,"type":"ready"}', [], [tagged({ type: 'ready' })], () => {}, Symbol('x'), new Map(), 10n]) {
      expect(readFrameMessage(data)).toBeNull();
    }
  });

  it('a missing or different tag or version', () => {
    expect(readFrameMessage({ type: 'ready' })).toBeNull();
    expect(readFrameMessage({ [FRAME_MESSAGE_TAG]: 2, type: 'ready' })).toBeNull();
    expect(readFrameMessage({ [FRAME_MESSAGE_TAG]: '1', type: 'ready' })).toBeNull();
    expect(readFrameMessage({ [FRAME_MESSAGE_TAG]: true, type: 'ready' })).toBeNull();
  });

  it('an unknown type, including names an object already has', () => {
    for (const type of ['navigate', 'token', 'eval', '', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 5, null, {}, ['ready']]) {
      expect(readFrameMessage(tagged({ type }))).toBeNull();
    }
  });

  it('a field of the wrong kind', () => {
    const bad: Array<Record<string, unknown>> = [
      { type: 'status', state: 'loading' },
      { type: 'status', state: 'loading', url: 5 },
      { type: 'status', state: 'done', url: 'https://a.example/' },
      { type: 'status', state: ['entered'], url: 'https://a.example/' },
      { type: 'status', url: 'https://a.example/' },
      { type: 'title' },
      { type: 'title', title: { toString: () => 'x' } },
      { type: 'title', title: ['x'] },
      { type: 'open', url: 'https://a.example/' },
      { type: 'open', url: 'https://a.example/', gesture: 'true' },
      { type: 'open', url: 'https://a.example/', gesture: 1 },
      { type: 'open', url: { href: 'https://a.example/' }, gesture: true },
      { type: 'open', url: ['https://a.example/'], gesture: true },
      { type: 'open', gesture: true },
    ];
    for (const fields of bad) expect(readFrameMessage(tagged(fields))).toBeNull();
  });

  it('a string longer than its limit', () => {
    expect(readFrameMessage(tagged({ type: 'open', url: `https://a.example/${'x'.repeat(MAX_ADDRESS_LENGTH)}`, gesture: true }))).toBeNull();
    expect(readFrameMessage(tagged({ type: 'status', state: 'entered', url: 'x'.repeat(MAX_ADDRESS_LENGTH + 1) }))).toBeNull();
    expect(readFrameMessage(tagged({ type: 'title', title: 'x'.repeat(MAX_TITLE_LENGTH + 1) }))).toBeNull();
    expect(readFrameMessage(tagged({ type: 'open', url: '', gesture: true }))).toBeNull();
  });

  it('a message whose fields throw when read, without throwing itself', () => {
    const trap = new Proxy(
      {},
      {
        get() {
          throw new Error('trap');
        },
        has() {
          throw new Error('trap');
        },
      },
    );
    expect(readFrameMessage(trap)).toBeNull();
    const getter = tagged({ type: 'open', gesture: true });
    Object.defineProperty(getter, 'url', {
      get() {
        throw new Error('trap');
      },
    });
    expect(readFrameMessage(getter)).toBeNull();
  });
});

describe('what the page keeps of a message', () => {
  it('only the fields the message is defined to have', () => {
    const read = readFrameMessage(tagged({ type: 'open', url: 'https://a.example/', gesture: true, token: 'secret', then: () => {}, __proto__: { x: 1 } }));
    expect(read).toEqual({ type: 'open', url: 'https://a.example/', gesture: true });
    expect(Object.keys(read ?? {}).sort()).toEqual(['gesture', 'type', 'url']);
  });

  it('counts a message by the text it carries', () => {
    expect(frameMessageSize({ type: 'ready' })).toBe(0);
    expect(frameMessageSize({ type: 'title', title: 'abcd' })).toBe(4);
    expect(frameMessageSize({ type: 'open', url: 'https://a.example/', gesture: true })).toBe(18);
  });
});

describe('asking to be made again', () => {
  it('is one word, with one more for VR and nothing else in it, and costs nothing to send', () => {
    expect(readFrameMessage(frameMessage({ type: 'again' }))).toEqual({ type: 'again' });
    expect(readFrameMessage(frameMessage({ type: 'again', vr: true }))).toEqual({ type: 'again', vr: true });
    expect(readFrameMessage({ ...frameMessage({ type: 'again' }), vr: 'yes', url: 'https://x.example/', engine: 'webgl2' })).toEqual({ type: 'again' });
    expect(frameMessageSize({ type: 'again', vr: true })).toBe(0);
  });
});

describe('asking to be made again in WebGL2', () => {
  it('is the same word with one more, and nothing else in it', () => {
    expect(readFrameMessage(frameMessage({ type: 'again', webgl2: true }))).toEqual({ type: 'again', webgl2: true });
    expect(readFrameMessage({ ...frameMessage({ type: 'again' }), webgl2: 'yes' })).toEqual({ type: 'again' });
  });
});

describe('a press on the bar drawn in a headset', () => {
  it('is one of four words and nothing else', () => {
    for (const action of ['back', 'forward', 'reload', 'home'] as const) {
      expect(readFrameMessage(frameMessage({ type: 'bar', action }))).toEqual({ type: 'bar', action });
    }
    expect(frameMessageSize({ type: 'bar', action: 'home' })).toBe(0);
  });

  it('any other word, or one with more on it, is no message or only the word', () => {
    for (const action of ['close', 'open', '', 'BACK', 'https://x.example/', 5, null]) {
      expect(readFrameMessage({ ...frameMessage({ type: 'ready' }), type: 'bar', action }), String(action)).toBeNull();
    }
    expect(readFrameMessage({ ...frameMessage({ type: 'bar', action: 'back' }), url: 'https://x.example/' })).toEqual({ type: 'bar', action: 'back' });
  });
});
