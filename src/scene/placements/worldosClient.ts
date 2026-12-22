// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * A world's scripts asking the programs its store runs (script interface
 * §11; client-hints profile, The store's plugins).
 *
 * A script gives names, never an address. Every address here is built from
 * the `plugins` address of the world's own placements description and two
 * names held to lower-case letters, digits and `-`, so nothing a script
 * says can point a request, or the visitor's pass, anywhere else.
 *
 * Nothing is sent until the store vouches, and for three things at once:
 * the description, the plugins address the description gives, and this
 * world's own document. A description is a public file, and any document
 * anywhere can name it; were the description alone enough, a hostile world
 * could name an honest world's description and spend its visitors' standing
 * at that world's plugins, with no click. So the store lists the documents
 * a description's plugins are for, and a world not listed sends nothing.
 *
 * A request carries the visitor's pass when they hold one, to that address
 * only, with redirects refused: a store that answered with a redirect would
 * otherwise send the pass on. A topic read carries no pass.
 *
 * Everything read from the store is read within a time and a size
 * (net/vouching.ts), the vouching file included: a store that never answers
 * holds none of the world's few places for longer than that.
 *
 * A notice in the changes room is only a reason to read. What a script's
 * callback is given is what the store answered, so a notice anyone in the
 * room made up costs one read and tells the world nothing.
 *
 * A listener may ask for a topic faster than the usual pace, up to
 * FAST_RATE_MAX tellings a second. Nothing else about the topic changes: it
 * is still read from the store on a notice. The reads made sooner than the
 * usual pace come out of one budget the whole world shares, and take a
 * smaller answer, so a store that tells a great deal, or someone in the
 * room making notices up, costs a bounded number of small reads a second.
 *
 * A send is a request no script is given the answer to, for steering many
 * times a second. It goes to the same address under the same vouching and
 * with the same pass, marked `Prefer: return=minimal`, within its own rate
 * and a small size. One that is refused, here or by the store, or that
 * never arrives, is counted, and the count is the script's to read.
 *
 * A plugin's data is bytes the shell reads to fill something a script named
 * (a grid), and never hands to the script. It is read from the same address
 * under the same vouching and with the same pass as a request, with a plain
 * GET. Only an answer that is the data, of exactly the length asked for, is
 * taken; no more than that length is ever read. A few reads are under way
 * at once and the rest wait their turn in the order they were asked: a world
 * that fills several grids on one telling asks for them all together. One
 * told to stop while it waits is never sent.
 */

// One rule says which documents an entry admits, for edits and for plugins alike.
import { admits, readJsonWithin, VOUCHING_MAX_BYTES, VOUCHING_WAIT_MS } from '../../net/vouching';

/** A plugin, a verb or a topic. */
const NAME = /^[a-z0-9-]{1,32}$/;
/** The largest request body, as JSON: what the store takes. */
export const MAX_REQUEST_BYTES = 64 * 1024;
/** The largest answer handed to a script, as JSON text. */
export const MAX_ANSWER_BYTES = 256 * 1024;
/** Requests one world may have unanswered at once. */
export const MAX_IN_FLIGHT = 4;
/** Requests one world may make a minute. */
export const REQUESTS_PER_MINUTE = 60;
/** Topics one world may listen to at once. */
export const MAX_SUBSCRIPTIONS = 16;
/** The least time between two reads of the store's vouching file, after one that failed. */
export const VOUCH_RETRY_MS = 2000;
/**
 * How long an answer may take, from the asking to the last byte of its body. A store that never answers, or
 * sends the head and stops, would otherwise hold one of the world's few places for as long as it liked.
 */
export const ANSWER_WAIT_MS = 10_000;
/** The least time between two reads of one topic, however many notices arrive, for a listener who asks no rate. */
export const READ_SPACING_MS = 500;
/** The most tellings a second a listener may ask a topic be read at. */
export const FAST_RATE_MAX = 30;
/** Reads a second, across every topic of the world, made sooner than the usual pace. */
export const FAST_READS_PER_SECOND = 60;
/** The largest answer a read sooner than the usual pace takes. A larger telling is read at the usual pace. */
export const FAST_MAX_ANSWER_BYTES = 16 * 1024;
/** Sends one world may make a second. */
export const SENDS_PER_SECOND = 30;
/** The largest send body, as JSON. */
export const MAX_SEND_BYTES = 4096;
/** Sends one world may have unanswered at once: a store slow to take them is sent no more. */
export const MAX_SENDS_IN_FLIGHT = 8;
/** How long the store has to take a send. */
export const SEND_WAIT_MS = 2000;
/** Data reads one world may have under way at once. */
export const MAX_DATA_IN_FLIGHT = 4;
/** Data reads that may wait for one of those places; one asked past that is refused at once. */
export const MAX_DATA_WAITING = 32;
/** Data reads one world may make a minute. */
export const DATA_READS_PER_MINUTE = 240;
/** How long a plugin's data may take, from the asking to its last byte. */
export const DATA_WAIT_MS = 30_000;
/** The type a plugin's data is answered as. */
const DATA_TYPE = 'application/octet-stream';
/** The most that is read of the store's answer to a send, which no script is given. */
const SEND_ANSWER_BYTES = 1024;

export interface WorldosAnswer {
  status: number;
  body: unknown;
}

export interface WorldosClient {
  /** Asks a plugin a verb. Null where nothing was sent, or nothing usable came back. */
  request(plugin: string, verb: string, body: unknown): Promise<WorldosAnswer | null>;
  /** Listens to a topic: `cb(body, n)` for what the store holds now, and for each later telling. Null past the bound, or for a bad name. */
  subscribe(plugin: string, topic: string, cb: (body: unknown, n: number) => void, rate?: number): number | null;
  unsubscribe(id: number): boolean;
  /** Sends a plugin a verb and hands no answer on. False where it was refused at once; one refused later is counted. */
  send(plugin: string, verb: string, body: unknown): boolean;
  /** Sends the store took, and sends that were refused or did not arrive, since the world opened. */
  sendCounts(): { sent: number; dropped: number };
  /**
   * Reads a plugin's data of a name, which must be exactly `bytes` long, in its turn. Null where nothing was sent,
   * where the store answered anything but that data, and when `stop` says the read is no longer wanted.
   */
  data(plugin: string, name: string, bytes: number, stop?: AbortSignal): Promise<Uint8Array | null>;
  /** A notice at the changes room's path `plugins`, already known to name this world. */
  onNotice(intent: { plugin?: unknown; plugin_topic?: unknown; n?: unknown } | null): void;
  dispose(): void;
}

interface Topic {
  plugin: string;
  topic: string;
  /** The highest `n` handed to the callbacks, and the body that came with it. */
  seen: number;
  latest: unknown;
  subscribers: Map<number, (body: unknown, n: number) => void>;
  /** The rate each listener who asked one asked, in tellings a second. */
  rates: Map<number, number>;
  /** The least time between two reads: that of the fastest listener. */
  spacing: number;
  /** A read sooner than the usual pace failed, perhaps on its size: the usual pace until a small answer is read. */
  slowed: boolean;
  reading: boolean;
  /** A notice came while a read was under way or too soon after the last: read once more. */
  again: boolean;
  lastRead: number;
  timer?: ReturnType<typeof setTimeout>;
}

export function createWorldosClient(o: {
  /** The description's `plugins` address, already held to the store's write origin; undefined where it gives none. */
  plugins: string | undefined;
  writeOrigin: string;
  /** The description's own address, which the store's vouching file must list. */
  descriptionUrl: string;
  /** The address of the world's own document: the store must list it among those the description's plugins are for. */
  documentUrl: string;
  fetchImpl: typeof fetch;
  /** The visitor's pass for this store, when they hold one. */
  pass: () => string | null;
  now?: () => number;
}): WorldosClient {
  const now = o.now ?? (() => Date.now());
  const base = o.plugins?.replace(/\/+$/, '');
  let disposed = false;

  // Asked the first time a script needs it: a world whose scripts never ask costs the store nothing. What the
  // store answered is kept for the visit. A read that failed is not an answer: it vouches for nothing now, and
  // is asked again, no sooner than VOUCH_RETRY_MS later, so a dropped connection does not silence the world's
  // plugins until the visitor leaves and comes back.
  let vouching: Promise<boolean | undefined> | undefined;
  let vouchFailedAt = -Infinity;
  const readVouching = async (): Promise<boolean | undefined> => {
    try {
      const r = await readJsonWithin(o.fetchImpl, `${o.writeOrigin}/.well-known/placement-writes.json`, { headers: { accept: 'application/json' } }, VOUCHING_WAIT_MS, VOUCHING_MAX_BYTES);
      if (!r?.ok) return undefined;
      const j = r.body as { descriptions?: unknown; plugins?: unknown } | null;
      if (j === null || typeof j !== 'object') return false;
      if (!Array.isArray(j.descriptions) || !j.descriptions.includes(o.descriptionUrl)) return false;
      const map = j.plugins !== null && typeof j.plugins === 'object' ? (j.plugins as Record<string, unknown>) : {};
      const mine = Object.hasOwn(map, o.descriptionUrl) ? (map[o.descriptionUrl] as { address?: unknown; documents?: unknown } | null) : null;
      // The address the store says this description's plugins are at, and no other on its origin.
      if (!mine || typeof mine.address !== 'string' || mine.address.replace(/\/+$/, '') !== base) return false;
      return Array.isArray(mine.documents) && mine.documents.some((d) => typeof d === 'string' && admits(d, o.documentUrl));
    } catch {
      return undefined;
    }
  };
  const vouched = async (): Promise<boolean> => {
    if (base === undefined) return false;
    if (!vouching) {
      if (now() - vouchFailedAt < VOUCH_RETRY_MS) return false;
      vouching = readVouching();
    }
    const asked = vouching;
    const answer = await asked;
    if (answer !== undefined) return answer;
    if (vouching === asked) {
      vouching = undefined;
      vouchFailedAt = now();
    }
    return false;
  };

  let inFlight = 0;
  let tokens = REQUESTS_PER_MINUTE;
  let refilled = now();
  const take = (): boolean => {
    const t = now();
    tokens = Math.min(REQUESTS_PER_MINUTE, tokens + ((t - refilled) * REQUESTS_PER_MINUTE) / 60_000);
    refilled = t;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };

  /** One listener throwing does not cost the others their turn. */
  const call = (cb: (body: unknown, n: number) => void, body: unknown, n: number): void => {
    try {
      cb(body, n);
    } catch {
      // The world's own callback failed: its subscription stands.
    }
  };

  let fastTokens = FAST_READS_PER_SECOND;
  let fastRefilled = now();
  const takeFast = (): boolean => {
    const t = now();
    fastTokens = Math.min(FAST_READS_PER_SECOND, fastTokens + ((t - fastRefilled) * FAST_READS_PER_SECOND) / 1000);
    fastRefilled = t;
    if (fastTokens < 1) return false;
    fastTokens -= 1;
    return true;
  };
  /** The least time between two reads of a topic: the fastest its listeners asked, the usual pace for one who asked none. */
  const spacingOf = (t: Topic): number => {
    let spacing = t.rates.size < t.subscribers.size ? READ_SPACING_MS : Infinity;
    for (const rate of t.rates.values()) spacing = Math.min(spacing, 1000 / rate);
    return spacing;
  };

  let sendTokens = SENDS_PER_SECOND;
  let sendRefilled = now();
  let sendsInFlight = 0;
  let sent = 0;
  let dropped = 0;
  const takeSend = (): boolean => {
    const t = now();
    sendTokens = Math.min(SENDS_PER_SECOND, sendTokens + ((t - sendRefilled) * SENDS_PER_SECOND) / 1000);
    sendRefilled = t;
    if (sendTokens < 1) return false;
    sendTokens -= 1;
    return true;
  };

  let dataInFlight = 0;
  /** The reads waiting for a place, oldest first: each is called with whether it now has one. */
  const dataWaiting: Array<(placed: boolean) => void> = [];
  /** A place among the reads under way: at once, in its turn, or never when `stop` fires or too many wait already. */
  const dataPlace = (stop: AbortSignal | undefined): Promise<boolean> => {
    if (dataInFlight < MAX_DATA_IN_FLIGHT) {
      dataInFlight += 1;
      return Promise.resolve(true);
    }
    if (dataWaiting.length >= MAX_DATA_WAITING) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const turn = (placed: boolean): void => {
        stop?.removeEventListener('abort', gone);
        resolve(placed);
      };
      const gone = (): void => {
        const at = dataWaiting.indexOf(turn);
        if (at >= 0) dataWaiting.splice(at, 1);
        turn(false);
      };
      stop?.addEventListener('abort', gone, { once: true });
      dataWaiting.push(turn);
    });
  };
  /** Gives up a place, to the read that has waited longest when one waits. */
  const dataDone = (): void => {
    const next = dataWaiting.shift();
    if (next) next(true);
    else dataInFlight -= 1;
  };
  let dataTokens = DATA_READS_PER_MINUTE;
  let dataRefilled = now();
  const takeData = (): boolean => {
    const t = now();
    dataTokens = Math.min(DATA_READS_PER_MINUTE, dataTokens + ((t - dataRefilled) * DATA_READS_PER_MINUTE) / 60_000);
    dataRefilled = t;
    if (dataTokens < 1) return false;
    dataTokens -= 1;
    return true;
  };
  /**
   * The body of `GET url` when it is a 200 of the data type and exactly `bytes` long; null for anything else, for
   * one that takes too long, and once `stop` fires. A body that runs past `bytes` is dropped unread.
   */
  const readData = async (url: string, bytes: number, pass: string | null, stop: AbortSignal | undefined): Promise<Uint8Array | null> => {
    const end = new AbortController();
    const ended = new Promise<null>((resolve) => end.signal.addEventListener('abort', () => resolve(null), { once: true }));
    const timer = setTimeout(() => end.abort(), DATA_WAIT_MS);
    const onStop = (): void => end.abort();
    if (stop?.aborted) end.abort();
    else stop?.addEventListener('abort', onStop, { once: true });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const sent = o.fetchImpl(url, {
        method: 'GET',
        headers: { accept: DATA_TYPE, ...(pass ? { authorization: `Bearer ${pass}` } : {}) },
        redirect: 'error',
        credentials: 'omit',
        signal: end.signal,
      });
      // Told to stop, the request fails some time after this has already answered: that failure is nobody's.
      sent.catch(() => {});
      const r = await Promise.race([sent, ended]);
      if (!r) return null;
      const type = (r.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      // The length is judged by the body as it is read, never by the header: a body sent compressed is announced
      // at its compressed length.
      if (r.status !== 200 || type !== DATA_TYPE) return null;
      reader = r.body?.getReader();
      if (!reader) return null;
      const out = new Uint8Array(bytes);
      let at = 0;
      for (;;) {
        const next = await Promise.race([reader.read(), ended]);
        if (!next) return null;
        if (next.done) break;
        if (at + next.value.length > bytes) return null;
        out.set(next.value, at);
        at += next.value.length;
      }
      return at === bytes ? out : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      stop?.removeEventListener('abort', onStop);
      end.abort();
      void reader?.cancel().catch(() => {});
    }
  };

  const topics = new Map<string, Topic>();
  let nextId = 1;
  const owner = new Map<number, Topic>();

  const read = (t: Topic): void => {
    if (disposed || t.subscribers.size === 0) return;
    if (t.reading) {
      t.again = true;
      return;
    }
    const since = now() - t.lastRead;
    let wait = (t.slowed ? READ_SPACING_MS : t.spacing) - since;
    // Sooner than the usual pace is paid for from the world's budget, or waits for the usual pace.
    let quick = false;
    if (wait <= 0 && since < READ_SPACING_MS) {
      if (takeFast()) quick = true;
      else wait = READ_SPACING_MS - since;
    }
    if (wait > 0) {
      t.timer ??= setTimeout(() => {
        t.timer = undefined;
        read(t);
      }, Math.ceil(wait));
      return;
    }
    t.reading = true;
    t.again = false;
    t.lastRead = now();
    void (async () => {
      let got: { n?: unknown; body?: unknown } | undefined;
      try {
        if (await vouched()) {
          const r = await readJsonWithin(o.fetchImpl, `${base}/${t.plugin}/topics/${t.topic}`, { headers: { accept: 'application/json' }, redirect: 'error', credentials: 'omit' }, ANSWER_WAIT_MS, quick ? FAST_MAX_ANSWER_BYTES : MAX_ANSWER_BYTES);
          if (r?.ok) got = r.body as typeof got;
          else if (r === undefined && quick) {
            // Too large for a quick read, or lost: read it once more at the usual pace, whole.
            t.slowed = true;
            t.again = true;
          }
        }
      } catch {
        got = undefined;
      }
      t.reading = false;
      if (disposed) return;
      if (t.slowed && !quick && got !== undefined && JSON.stringify(got).length <= FAST_MAX_ANSWER_BYTES) t.slowed = false;
      const n = got?.n;
      if (typeof n === 'number' && Number.isFinite(n) && n > t.seen) {
        t.seen = n;
        t.latest = got!.body ?? null;
        for (const cb of [...t.subscribers.values()]) call(cb, t.latest, n);
      }
      if (t.again) read(t);
    })();
  };

  return {
    async request(plugin, verb, body) {
      if (disposed || base === undefined || !NAME.test(plugin) || !NAME.test(verb)) return null;
      let payload: string;
      try {
        payload = JSON.stringify(body ?? null);
      } catch {
        return null;
      }
      if (payload === undefined || new TextEncoder().encode(payload).length > MAX_REQUEST_BYTES) return null;
      if (inFlight >= MAX_IN_FLIGHT || !take()) return null;
      inFlight += 1;
      try {
        if (!(await vouched()) || disposed) return null;
        const pass = o.pass();
        const r = await readJsonWithin(
          o.fetchImpl,
          `${base}/${plugin}/${verb}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json', ...(pass ? { authorization: `Bearer ${pass}` } : {}) },
            body: payload,
            redirect: 'error',
            credentials: 'omit',
          },
          ANSWER_WAIT_MS,
          MAX_ANSWER_BYTES,
        );
        if (r === undefined || disposed) return null;
        return { status: r.status, body: r.body };
      } catch {
        return null;
      } finally {
        inFlight -= 1;
      }
    },

    subscribe(plugin, topic, cb, rate) {
      if (disposed || base === undefined || !NAME.test(plugin) || !NAME.test(topic) || owner.size >= MAX_SUBSCRIPTIONS) return null;
      const key = `${plugin}/${topic}`;
      let t = topics.get(key);
      if (!t) {
        t = { plugin, topic, seen: 0, latest: null, subscribers: new Map(), rates: new Map(), spacing: READ_SPACING_MS, slowed: false, reading: false, again: false, lastRead: -Infinity };
        topics.set(key, t);
      }
      const id = nextId++;
      t.subscribers.set(id, cb);
      if (typeof rate === 'number' && Number.isFinite(rate)) t.rates.set(id, Math.min(FAST_RATE_MAX, Math.max(1, rate)));
      t.spacing = spacingOf(t);
      owner.set(id, t);
      // What the store holds now: someone who arrives late hears the latest, not nothing.
      if (t.subscribers.size === 1) read(t);
      else if (t.seen > 0) {
        const heard = t;
        void Promise.resolve().then(() => {
          if (!disposed && heard.subscribers.get(id) === cb) call(cb, heard.latest, heard.seen);
        });
      }
      return id;
    },

    unsubscribe(id) {
      const t = owner.get(id);
      if (!t) return false;
      owner.delete(id);
      t.subscribers.delete(id);
      t.rates.delete(id);
      if (t.subscribers.size === 0) {
        if (t.timer) clearTimeout(t.timer);
        topics.delete(`${t.plugin}/${t.topic}`);
      } else t.spacing = spacingOf(t);
      return true;
    },

    send(plugin, verb, body) {
      if (disposed) return false;
      const drop = (): boolean => {
        dropped += 1;
        return false;
      };
      if (base === undefined || !NAME.test(plugin) || !NAME.test(verb)) return drop();
      let payload: string;
      try {
        payload = JSON.stringify(body ?? null);
      } catch {
        return drop();
      }
      if (payload === undefined || new TextEncoder().encode(payload).length > MAX_SEND_BYTES) return drop();
      if (sendsInFlight >= MAX_SENDS_IN_FLIGHT || !takeSend()) return drop();
      sendsInFlight += 1;
      void (async () => {
        let taken = false;
        try {
          if ((await vouched()) && !disposed) {
            const pass = o.pass();
            const r = await readJsonWithin(
              o.fetchImpl,
              `${base}/${plugin}/${verb}`,
              {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json', prefer: 'return=minimal', ...(pass ? { authorization: `Bearer ${pass}` } : {}) },
                body: payload,
                redirect: 'error',
                credentials: 'omit',
              },
              SEND_WAIT_MS,
              SEND_ANSWER_BYTES,
            );
            taken = r !== undefined && r.status >= 200 && r.status < 300;
          }
        } catch {
          taken = false;
        }
        sendsInFlight -= 1;
        if (taken) sent += 1;
        else dropped += 1;
      })();
      return true;
    },

    sendCounts: () => ({ sent, dropped }),

    async data(plugin, name, bytes, stop) {
      if (disposed || base === undefined || !NAME.test(plugin) || !NAME.test(name) || !Number.isInteger(bytes) || bytes <= 0 || stop?.aborted) return null;
      if (!(await dataPlace(stop))) return null;
      try {
        // Looked at again now that its turn has come: the world may have closed, or a newer fill overtaken this one.
        if (disposed || stop?.aborted || !(await vouched()) || disposed || stop?.aborted || !takeData()) return null;
        const got = await readData(`${base}/${plugin}/data/${name}`, bytes, o.pass(), stop);
        return disposed ? null : got;
      } finally {
        dataDone();
      }
    },

    onNotice(intent) {
      if (disposed || !intent || typeof intent.plugin !== 'string' || typeof intent.plugin_topic !== 'string' || typeof intent.n !== 'number') return;
      const t = topics.get(`${intent.plugin}/${intent.plugin_topic}`);
      // The notice's number only says whether to look: what is handed on is the store's own.
      if (t && intent.n > t.seen) read(t);
    },

    dispose() {
      disposed = true;
      for (const waiting of dataWaiting.splice(0)) waiting(false);
      for (const t of topics.values()) if (t.timer) clearTimeout(t.timer);
      topics.clear();
      owner.clear();
    },
  };
}
