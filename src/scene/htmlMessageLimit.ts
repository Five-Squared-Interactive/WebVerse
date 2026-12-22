// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The bound on an embedded page's message channel. Every message a page
 * posts becomes an action on the world's bus, so a page that posts without
 * end keeps the client's main thread busy forever. Each page gets a count,
 * a byte budget, and a budget of time spent reading its messages, per
 * second; a page that goes over any of them is cut off for good, because
 * ignoring its messages still leaves the browser delivering every one of
 * them.
 *
 * The limits are far above what a page used as a world's interface sends:
 * one message per frame at 60 frames a second is half the count, and the
 * byte budget allows a few megabyte-sized messages a second.
 *
 * The time budget is what holds on a slow device. Reading a large message
 * takes long enough there that fewer than the count arrive in a second, and
 * a flood would then be read one message after another without end, with
 * no turn left for anything else on the page. One read counts for so much
 * and no more: a busy machine can stall anywhere, a read included, and a
 * page is not cut off for a stall or two.
 */
export const HTML_MESSAGES_PER_SECOND = 120;
export const HTML_MESSAGE_BYTES_PER_SECOND = 4 * 1024 * 1024;
export const HTML_MESSAGE_READ_MS_PER_SECOND = 200;
/** The most one read counts for against the time budget. */
export const HTML_MESSAGE_READ_MS_COUNTED = 25;
/**
 * The most one message may hold, either way, in characters: a string's
 * length, or the length of any other value's JSON form. A message over it is
 * not passed on. It still counts against the sender's budgets above, so a
 * flood of large messages is cut off as any other flood is.
 */
export const HTML_MESSAGE_MAX_CHARS = 65_536;

export interface MessageLimiter {
  /** Count one message at `now` (ms). False once the page is over a limit. */
  admit(now: number): boolean;
  /** Charge the admitted message's size, and the time reading it took (ms). False once the page is over a limit. */
  spend(bytes: number, readMs?: number): boolean;
}

export function messageLimiter(
  perSecond = HTML_MESSAGES_PER_SECOND,
  bytesPerSecond = HTML_MESSAGE_BYTES_PER_SECOND,
  readMsPerSecond = HTML_MESSAGE_READ_MS_PER_SECOND,
): MessageLimiter {
  let start = -Infinity;
  let count = 0;
  let bytes = 0;
  let reading = 0;
  let over = false;
  return {
    admit(now) {
      if (now - start >= 1000) {
        start = now;
        count = 0;
        bytes = 0;
        reading = 0;
      }
      return !(over ||= ++count > perSecond);
    },
    spend(n, readMs = 0) {
      bytes += n;
      reading += Math.min(readMs, HTML_MESSAGE_READ_MS_COUNTED);
      return !(over ||= bytes > bytesPerSecond || reading > readMsPerSecond);
    },
  };
}

/**
 * The same bound the other way, on what a world sends one page: as many
 * messages and bytes a second. A world over it has its messages refused for
 * the rest of that second rather than for good: the world is the sender, so
 * it can slow down, and a page it is its own interface to stays usable.
 */
export interface OutgoingLimiter {
  /** Count one message of `bytes` at `now` (ms); false, and not counted, when it would pass a limit this second. */
  admit(now: number, bytes: number): boolean;
}

export function outgoingLimiter(perSecond = HTML_MESSAGES_PER_SECOND, bytesPerSecond = HTML_MESSAGE_BYTES_PER_SECOND): OutgoingLimiter {
  let start = -Infinity;
  let count = 0;
  let bytes = 0;
  return {
    admit(now, n) {
      if (now - start >= 1000) {
        start = now;
        count = 0;
        bytes = 0;
      }
      if (count + 1 > perSecond || bytes + n > bytesPerSecond) return false;
      count += 1;
      bytes += n;
      return true;
    },
  };
}

/** A message's size: a string's length, or the length of its JSON text; 0 for data JSON cannot write. */
export function messageBytes(data: unknown): number {
  try {
    return typeof data === 'string' ? data.length : (JSON.stringify(data)?.length ?? 0);
  } catch {
    return 0;
  }
}
