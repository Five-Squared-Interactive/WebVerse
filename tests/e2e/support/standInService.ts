// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// A stand-in for a service a world is handed to, for specs that drive the
// outer page's Get a link without the real service. It is a real server on
// 127.0.0.1, another site than the outer page, and it does the service's
// side of the hand-over's version 2 (docs/HANDOFF.md, "Version 2"):
//
//   GET  /handoff?return_to=..&state=..
//        A page it does not list: its refusal, 403, no way back.
//        Nobody signed in: its own page, which names the site that asks,
//        with a link to sign in (#sign-in) and a link back (#not-now) to
//        return_to#handoff=back&state=..  Signing in returns to this same
//        address.
//        Signed in: a ticket, and 303 to
//        return_to#handoff=ready&state=..&ticket=..  at once.
//   POST /handoff   the form. Taken only with `ticket` as its first field
//        and `version` = 2 as its second, a ticket that is live (made here,
//        not yet used, under five minutes old), the `return_to` and `state`
//        the ticket was made for, and an `Origin` that is that page's. It
//        answers with its own page (200, not a redirect), which has Post it
//        (#post-it) and Go back (#go-back); each returns the visitor to
//        return_to with `posted` or `back` in the fragment. A form it does
//        not take is answered 400 with why in a sentence.
//
// A spec uses it like this:
//
//   const service = await startStandInService({ listed: [OUTER] });
//   // the outer page built to name it: withHandoffService(html, service.handoffUrl)
//   await context.addCookies([service.sessionCookie]);   // a signed-in visitor; leave out for one who is not
//   ... press Get a link ...
//   expect(service.asked).toEqual([{ returnTo, state, outcome: 'ready' }]);
//   expect(service.handed[0].fields.slice(0, 2)).toEqual(['ticket', 'version']);
//
// It keeps a record of everything it was asked (`asked`), took (`handed`)
// and refused (`refused`), and nothing of the files but their sizes.
//
// Beside the ticket it sets a cookie holding a second secret, as the
// reference service does, and takes a ticket only with that cookie: a form
// whose ticket comes without it is refused, as the real service refuses it.
// A stand-in that took such a form let a real fault through once (the
// cookie not sent with a form from another site). A test that is about
// something else and cannot have the cookie says so in as many words,
// `requireTicketCookie: false`; the record then shows it did not come
// (`ticketCookieCame`).
//
// Pure Node: no Playwright imports, so a unit test holds it to the contract.
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** The stand-in's sign-in cookie. */
export const SESSION_COOKIE = 'standin_session';
/** The cookie that ties a ticket to the browser it was made for. */
export const TICKET_COOKIE = 'standin_ticket';
/** How long a ticket is good for, in ms. */
export const TICKET_FOR_MS = 5 * 60 * 1000;

const STATE = /^[A-Za-z0-9_-]{16,128}$/;
/** The most a form may weigh: far more than a test world, a bound and not a limit. */
const FORM_LIMIT = 64 * 1024 * 1024;

export interface StandInOptions {
  /** The origins of the client pages this service lists. A hand-over from any other is refused. */
  listed: readonly string[];
  /** False: take a form whose ticket comes without its cookie, and record that it did not come. Default: refuse it, as the real service does. */
  requireTicketCookie?: boolean;
  /** The clock, for a test of a ticket's age. */
  now?: () => number;
}

/** One time the service was asked (step 1), and what it answered. */
export interface Asked {
  returnTo: string;
  state: string;
  outcome: 'not-listed' | 'malformed' | 'sign-in-offered' | 'ready';
}

/** One form the service took. */
export interface Handed {
  /** The form's `Origin` header. */
  origin: string | undefined;
  /** The names of the form's parts, in the order they came. */
  fields: string[];
  returnTo: string;
  state: string;
  name: string | undefined;
  visibility: string | undefined;
  manifest: string | undefined;
  /** The size of each file part, in bytes, in order. */
  files: number[];
  /** Whether the ticket's own cookie came with the form. */
  ticketCookieCame: boolean;
}

/** Why a form was refused. */
export type Refusal = 'order' | 'version' | 'ticket' | 'return_to' | 'state' | 'origin' | 'cookie' | 'malformed';

export interface StandInService {
  /** The service's origin, `http://127.0.0.1:<port>`. */
  origin: string;
  /** The hand-over address a client page names. */
  handoffUrl: string;
  /** A sign-in that is good from the start. */
  session: string;
  /** That sign-in as a cookie for a browser context: add it for a visitor who is signed in. */
  sessionCookie: { name: string; value: string; url: string };
  /** End every sign-in, the one above among them. */
  signOutEveryone(): void;
  asked: Asked[];
  handed: Handed[];
  refused: Refusal[];
  close(): Promise<void>;
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const secret = (): string => randomBytes(24).toString('base64url');

function cookieOf(req: IncomingMessage, name: string): string | undefined {
  for (const pair of (req.headers.cookie ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return undefined;
}

/** A page's address with no fragment, when `value` is one; else null. */
function pageAddress(value: string | null | undefined): URL | null {
  try {
    if (!value) return null;
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hash === '' && !value.includes('#') ? url : null;
  } catch {
    return null;
  }
}

interface Part {
  name: string;
  file: boolean;
  bytes: Buffer;
}

/** The parts of a multipart form, in order; null when `body` is not one. */
function readForm(contentType: string | undefined, body: Buffer): Part[] | null {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? '');
  if (!/^multipart\/form-data/i.test(contentType ?? '') || boundary === null) return null;
  const mark = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  const parts: Part[] = [];
  let at = body.indexOf(mark);
  while (at !== -1) {
    const start = at + mark.length;
    // The closing mark is followed by two hyphens.
    if (body[start] === 0x2d && body[start + 1] === 0x2d) return parts;
    const next = body.indexOf(mark, start);
    if (next === -1) return null;
    const headEnd = body.indexOf('\r\n\r\n', start);
    if (headEnd === -1 || headEnd > next) return null;
    const head = body.subarray(start, headEnd).toString('utf8');
    const name = /name="([^"]*)"/i.exec(head);
    if (name === null) return null;
    // A part's bytes end before the line break that precedes the next mark.
    parts.push({ name: name[1]!, file: /filename="/i.test(head), bytes: body.subarray(headEnd + 4, next - 2) });
    at = next;
  }
  return null;
}

function readBody(req: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= FORM_LIMIT) chunks.push(chunk);
    });
    req.on('end', () => resolve(size <= FORM_LIMIT ? Buffer.concat(chunks) : null));
    req.on('error', () => resolve(null));
  });
}

interface Ticket {
  cookie: string;
  returnTo: string;
  state: string;
  at: number;
}

interface Waiting {
  returnTo: string;
  state: string;
  visibility: string;
}

/** Start the stand-in on a free port of 127.0.0.1. */
export async function startStandInService(options: StandInOptions): Promise<StandInService> {
  const now = options.now ?? (() => Date.now());
  const first = secret();
  const sessions = new Set<string>([first]);
  const tickets = new Map<string, Ticket>();
  const waiting = new Map<string, Waiting>();
  const asked: Asked[] = [];
  const handed: Handed[] = [];
  const refused: Refusal[] = [];
  let origin = '';

  const page = (res: ServerResponse, status: number, body: string): void => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stand-in service</title></head><body>${body}</body></html>`);
  };
  const goTo = (res: ServerResponse, location: string, cookies: string[] = []): void => {
    res.writeHead(303, { Location: location, 'Cache-Control': 'no-store', ...(cookies.length > 0 ? { 'Set-Cookie': cookies } : {}) });
    res.end();
  };

  /** Step 1. */
  const ask = (req: IncomingMessage, res: ServerResponse, url: URL): void => {
    const returnTo = url.searchParams.get('return_to') ?? '';
    const state = url.searchParams.get('state') ?? '';
    const to = pageAddress(returnTo);
    if (to === null || !STATE.test(state)) {
      asked.push({ returnTo, state, outcome: 'malformed' });
      page(res, 400, '<p>This is not a request this service understands.</p>');
      return;
    }
    if (!options.listed.includes(to.origin)) {
      asked.push({ returnTo, state, outcome: 'not-listed' });
      page(res, 403, `<p>This service does not take places from ${escapeHtml(to.host)}.</p>`);
      return;
    }
    const session = cookieOf(req, SESSION_COOKIE);
    if (session === undefined || !sessions.has(session)) {
      asked.push({ returnTo, state, outcome: 'sign-in-offered' });
      const here = `${url.pathname}${url.search}`;
      page(
        res,
        200,
        `<h1>${escapeHtml(to.host)} wants to send a place here.</h1><p>Sign in first. Nothing has been sent yet.</p>` +
          `<p><a id="sign-in" href="/sign-in?next=${escapeHtml(encodeURIComponent(here))}">Sign in</a> ` +
          `<a id="not-now" href="${escapeHtml(`${returnTo}#handoff=back&state=${state}`)}">Go back</a></p>`,
      );
      return;
    }
    const ticket = secret();
    const cookie = secret();
    tickets.set(ticket, { cookie, returnTo, state, at: now() });
    asked.push({ returnTo, state, outcome: 'ready' });
    goTo(res, `${returnTo}#handoff=ready&state=${state}&ticket=${ticket}`, [`${TICKET_COOKIE}=${cookie}; Path=/; HttpOnly; Secure; SameSite=None`]);
  };

  /** Steps 2 and 3. */
  const take = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const refuse = (why: Refusal, sentence: string): void => {
      refused.push(why);
      page(res, 400, `<p>${escapeHtml(sentence)}</p>`);
    };
    const body = await readBody(req);
    const parts = body === null ? null : readForm(req.headers['content-type'], body);
    if (parts === null) return refuse('malformed', 'This is not a form this service understands.');
    const text = (name: string): string | undefined => parts.find((part) => part.name === name && !part.file)?.bytes.toString('utf8');
    if (text('ticket') === undefined) return refuse('version', 'Sign in here before sending a place: this form came without a ticket.');
    if (parts[0]!.name !== 'ticket') return refuse('order', 'The ticket has to be the first thing in the form.');
    if (parts[1]?.name !== 'version' || text('version') !== '2') return refuse('version', 'This service takes version 2 of the hand-over only.');
    const ticket = text('ticket')!;
    const made = tickets.get(ticket);
    if (made === undefined || now() - made.at > TICKET_FOR_MS) return refuse('ticket', 'That ticket is not one this service can take. Start again.');
    if (text('return_to') !== made.returnTo) return refuse('return_to', 'The ticket was made for another page.');
    if (text('state') !== made.state) return refuse('state', 'The ticket was made for another hand-over.');
    if (req.headers.origin !== new URL(made.returnTo).origin) return refuse('origin', 'The form did not come from the page the ticket was made for.');
    const ticketCookieCame = cookieOf(req, TICKET_COOKIE) === made.cookie;
    if (options.requireTicketCookie !== false && !ticketCookieCame) return refuse('cookie', 'The ticket was made for another browser.');

    // Spent now, before anything is done with the files.
    tickets.delete(ticket);
    const visibility = text('visibility') ?? 'public';
    handed.push({
      origin: req.headers.origin,
      fields: parts.map((part) => part.name),
      returnTo: made.returnTo,
      state: made.state,
      name: text('name'),
      visibility: text('visibility'),
      manifest: text('manifest'),
      files: parts.filter((part) => part.file).map((part) => part.bytes.length),
      ticketCookieCame,
    });
    // Its own page, never a redirect to the page that sent the form: a browser holds that page's form to its
    // policy through every redirect, and the policy names the service alone.
    const id = secret();
    waiting.set(id, { returnTo: made.returnTo, state: made.state, visibility });
    page(
      res,
      200,
      `<h1>${escapeHtml(new URL(made.returnTo).host)} sent a place.</h1><p>It is waiting here, and nobody else can see it.</p>` +
        `<p><a id="post-it" href="/handoff/post?id=${id}">Post it</a> <a id="go-back" href="/handoff/back?id=${id}">Go back</a></p>`,
    );
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', origin);
      if (url.pathname === '/handoff' && req.method === 'GET') return ask(req, res, url);
      if (url.pathname === '/handoff' && req.method === 'POST') return take(req, res);
      if (url.pathname === '/sign-in') {
        // Back to the asking address it came from, and to nowhere else.
        const next = url.searchParams.get('next') ?? '';
        if (!next.startsWith('/handoff?')) return page(res, 400, '<p>Nothing to sign in for.</p>');
        const session = secret();
        sessions.add(session);
        return goTo(res, next, [`${SESSION_COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax`]);
      }
      if (url.pathname === '/handoff/post' || url.pathname === '/handoff/back') {
        const id = url.searchParams.get('id') ?? '';
        const place = waiting.get(id);
        if (place === undefined) return page(res, 404, '<p>Nothing is waiting under that name.</p>');
        waiting.delete(id);
        if (url.pathname === '/handoff/back') return goTo(res, `${place.returnTo}#handoff=back&state=${place.state}`);
        const world = encodeURIComponent(`${origin}/worlds/${id}/index.veml`);
        return goTo(res, `${place.returnTo}#handoff=posted&state=${place.state}&world=${world}&visibility=${place.visibility}`);
      }
      page(res, 404, '<p>Not found.</p>');
    })().catch(() => {
      if (!res.headersSent) page(res, 500, '<p>The stand-in failed.</p>');
      else res.destroy();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    handoffUrl: `${origin}/handoff`,
    session: first,
    sessionCookie: { name: SESSION_COOKIE, value: first, url: `${origin}/` },
    signOutEveryone: () => sessions.clear(),
    asked,
    handed,
    refused,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
