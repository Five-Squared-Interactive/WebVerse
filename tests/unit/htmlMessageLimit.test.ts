// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The bound on an embedded page's message channel: how many messages, and
// how many bytes, a page may send its embedder in a second before the shell
// stops listening to it for good.
import { describe, expect, it } from 'vitest';
import {
  HTML_MESSAGES_PER_SECOND,
  HTML_MESSAGE_BYTES_PER_SECOND,
  HTML_MESSAGE_READ_MS_COUNTED,
  HTML_MESSAGE_READ_MS_PER_SECOND,
  messageBytes,
  messageLimiter,
} from '../../src/scene/htmlMessageLimit';

describe('messageLimiter: the count', () => {
  it('admits a page that posts once a frame for ten seconds', () => {
    const limit = messageLimiter();
    for (let frame = 0; frame < 600; frame += 1) {
      expect(limit.admit(frame * (1000 / 60))).toBe(true);
    }
  });

  it('admits the per-second limit within one second, and refuses the next message', () => {
    const limit = messageLimiter(5, 1000);
    for (let i = 0; i < 5; i += 1) expect(limit.admit(i)).toBe(true);
    expect(limit.admit(10)).toBe(false);
  });

  it('starts the count again each second for a page that stayed under it', () => {
    const limit = messageLimiter(5, 1000);
    for (let i = 0; i < 5; i += 1) expect(limit.admit(i)).toBe(true);
    for (let i = 0; i < 5; i += 1) expect(limit.admit(1000 + i)).toBe(true);
  });

  it('once over, refuses for good: the page is cut off, not slowed down', () => {
    const limit = messageLimiter(5, 1000);
    for (let i = 0; i < 6; i += 1) limit.admit(i);
    expect(limit.admit(60_000)).toBe(false);
    expect(limit.spend(0)).toBe(false);
  });

  it('a flood like the one a hostile page sends is refused within its first second', () => {
    const limit = messageLimiter();
    let admitted = 0;
    for (let i = 0; i < 1000; i += 1) if (limit.admit(0)) admitted += 1;
    expect(admitted).toBe(HTML_MESSAGES_PER_SECOND);
  });
});

describe('messageLimiter: the bytes', () => {
  it('admits bytes up to the per-second budget, and refuses past it', () => {
    const limit = messageLimiter(100, 1000);
    limit.admit(0);
    expect(limit.spend(600)).toBe(true);
    limit.admit(1);
    expect(limit.spend(400)).toBe(true);
    limit.admit(2);
    expect(limit.spend(1)).toBe(false);
    expect(limit.admit(5000)).toBe(false);
  });

  it('starts the byte budget again each second', () => {
    const limit = messageLimiter(100, 1000);
    limit.admit(0);
    expect(limit.spend(1000)).toBe(true);
    limit.admit(1000);
    expect(limit.spend(1000)).toBe(true);
  });

  it('the default budget lets a page send a few large messages a second', () => {
    const limit = messageLimiter();
    for (let i = 0; i < 3; i += 1) {
      limit.admit(i);
      expect(limit.spend(1024 * 1024)).toBe(true);
    }
    expect(HTML_MESSAGE_BYTES_PER_SECOND).toBeGreaterThanOrEqual(3 * 1024 * 1024);
  });
});

// A slow device reads fewer messages in a second than the count allows, and
// a flood then never reaches the count: every message is read, one after
// another, and nothing else on the page gets a turn. The time spent reading
// is bounded too, and that bound is reached however slow the device is.
describe('messageLimiter: the time spent reading', () => {
  it('cuts off a flood on a device too slow to reach the count', () => {
    const limit = messageLimiter();
    // 16 ms to read each message: sixty in a second, half the count, a quarter of the bytes.
    let admitted = 0;
    for (let i = 0; i < 60; i += 1) {
      if (limit.admit(i * 16) && limit.spend(16 * 1024, 16)) admitted += 1;
    }
    expect(admitted).toBeLessThanOrEqual(Math.ceil(HTML_MESSAGE_READ_MS_PER_SECOND / 16));
    expect(limit.admit(60_000)).toBe(false);
  });

  it('a slower device is cut off after fewer messages, not more', () => {
    const limit = messageLimiter();
    let admitted = 0;
    for (let i = 0; i < 20; i += 1) {
      if (limit.admit(i * 50) && limit.spend(16 * 1024, 50)) admitted += 1;
    }
    // Each of these reads counts for the most one read may.
    expect(admitted).toBeLessThanOrEqual(Math.ceil(HTML_MESSAGE_READ_MS_PER_SECOND / HTML_MESSAGE_READ_MS_COUNTED));
    expect(admitted).toBeLessThan(Math.ceil(HTML_MESSAGE_READ_MS_PER_SECOND / 16));
  });

  it('starts the time again each second for a page that stayed under it', () => {
    const limit = messageLimiter(100, 1_000_000, 100);
    for (let second = 0; second < 5; second += 1) {
      limit.admit(second * 1000);
      expect(limit.spend(10, 90)).toBe(true);
    }
  });

  it('never counts against a page that posts once a frame and is read at once', () => {
    const limit = messageLimiter();
    for (let frame = 0; frame < 600; frame += 1) {
      expect(limit.admit(frame * (1000 / 60))).toBe(true);
      expect(limit.spend(200, 0.05)).toBe(true);
    }
  });

  it('does not cut a page off for one stalled read, or a few: a busy machine stalls where it likes', () => {
    const limit = messageLimiter();
    for (let i = 0; i < 3; i += 1) {
      expect(limit.admit(i * 10)).toBe(true);
      expect(limit.spend(200, 5000)).toBe(true);
    }
    expect(HTML_MESSAGE_READ_MS_COUNTED * 3).toBeLessThan(HTML_MESSAGE_READ_MS_PER_SECOND);
  });

  it('still cuts off a flood whose every read is slower than the most one read counts for', () => {
    const limit = messageLimiter();
    let admitted = 0;
    for (let i = 0; i < 40; i += 1) {
      if (limit.admit(i * 20) && limit.spend(16 * 1024, 400)) admitted += 1;
    }
    expect(admitted).toBeLessThan(40);
    expect(admitted).toBeLessThanOrEqual(Math.ceil(HTML_MESSAGE_READ_MS_PER_SECOND / HTML_MESSAGE_READ_MS_COUNTED));
  });

  it('leaves most of every second to the rest of the page', () => {
    expect(HTML_MESSAGE_READ_MS_PER_SECOND).toBeLessThanOrEqual(250);
    expect(HTML_MESSAGE_READ_MS_PER_SECOND).toBeGreaterThanOrEqual(100);
  });
});

describe('messageBytes', () => {
  it('measures a string by its length', () => {
    expect(messageBytes('x'.repeat(16 * 1024))).toBe(16 * 1024);
  });

  it('measures other data by its JSON text', () => {
    expect(messageBytes({ n: 1, pad: 'xxxx' })).toBe(JSON.stringify({ n: 1, pad: 'xxxx' }).length);
  });

  it('does not throw on data JSON cannot write', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(() => messageBytes(cyclic)).not.toThrow();
    expect(() => messageBytes(10n)).not.toThrow();
    expect(messageBytes(undefined)).toBe(0);
  });
});
