// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The stand-in for a service a world is handed to, in the two steps of the
 * hand-over's version 2 (docs/HANDOFF.md): asking with no files, which a
 * signed-in visitor is answered at once with a ticket, and then the form,
 * taken only with that ticket first. An e2e spec drives the outer page
 * against it; these hold the stand-in itself to the contract, so a spec that
 * fails against it has found something in the page.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { request, type IncomingHttpHeaders } from 'node:http';
import { SESSION_COOKIE, TICKET_COOKIE, startStandInService, type StandInService } from '../e2e/support/standInService';

const PAGE = 'http://localhost:4175/app-with-service.html';
const PAGE_ORIGIN = 'http://localhost:4175';
const STATE = 'abcdefghijklmnop0123';

const running: StandInService[] = [];
afterEach(async () => {
  for (const one of running.splice(0)) await one.close();
});

async function service(options: Parameters<typeof startStandInService>[0] = { listed: [PAGE_ORIGIN] }): Promise<StandInService> {
  const started = await startStandInService(options);
  running.push(started);
  return started;
}

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function send(url: string, options: { method?: string; headers?: Record<string, string>; body?: Buffer } = {}): Promise<Answer> {
  const at = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request(
      { host: at.hostname, port: at.port, path: at.pathname + at.search, method: options.method ?? 'GET', headers: options.headers ?? {} },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

/** The cookies an answer set, as a `Cookie` header a browser would send back. */
const cookiesOf = (answer: Answer): string => (answer.headers['set-cookie'] ?? []).map((line) => line.split(';')[0]!).join('; ');

const askUrl = (svc: StandInService, returnTo = PAGE, state = STATE): string =>
  `${svc.handoffUrl}?return_to=${encodeURIComponent(returnTo)}&state=${encodeURIComponent(state)}`;

/** A multipart form with `fields` in order; a field given as bytes is a file part. */
function form(fields: ReadonlyArray<[string, string | Buffer]>): { headers: Record<string, string>; body: Buffer } {
  const boundary = '----standInBoundary7MA4YWxk';
  const parts: Buffer[] = [];
  for (const [name, value] of fields) {
    const head =
      typeof value === 'string'
        ? `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n`
        : `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="blob"\r\nContent-Type: application/octet-stream\r\n\r\n`;
    parts.push(Buffer.from(head, 'utf8'), typeof value === 'string' ? Buffer.from(value, 'utf8') : value, Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body: Buffer.concat(parts) };
}

const MANIFEST = JSON.stringify({ files: [{ path: 'index.veml', bytes: 7 }] });
const worldFields = (ticket: string): Array<[string, string | Buffer]> => [
  ['ticket', ticket],
  ['version', '2'],
  ['return_to', PAGE],
  ['state', STATE],
  ['name', 'truck'],
  ['visibility', 'public'],
  ['manifest', MANIFEST],
  ['file', Buffer.from('<veml/>')],
];

/** Step 1 as a signed-in visitor: the ticket, and the cookies to send the form with. */
async function ready(svc: StandInService): Promise<{ ticket: string; cookies: string }> {
  const asked = await send(askUrl(svc), { headers: { Cookie: `${SESSION_COOKIE}=${svc.session}` } });
  const fragment = new URLSearchParams(new URL(asked.headers.location!).hash.slice(1));
  return { ticket: fragment.get('ticket')!, cookies: cookiesOf(asked) };
}

const post = (svc: StandInService, fields: ReadonlyArray<[string, string | Buffer]>, cookies: string, origin = PAGE_ORIGIN): Promise<Answer> => {
  const made = form(fields);
  return send(svc.handoffUrl, { method: 'POST', headers: { ...made.headers, Origin: origin, Cookie: cookies }, body: made.body });
};

describe('step 1: asking, with no files', () => {
  it('a page the service does not list gets a refusal and no way back', async () => {
    const svc = await service();
    const answer = await send(askUrl(svc, 'http://evil.example/app.html'), { headers: { Cookie: `${SESSION_COOKIE}=${svc.session}` } });
    expect(answer.status).toBe(403);
    expect(answer.headers.location).toBeUndefined();
    expect(answer.body).not.toContain('evil.example/app.html#');
    expect(svc.asked).toEqual([{ returnTo: 'http://evil.example/app.html', state: STATE, outcome: 'not-listed' }]);
  });

  it('nobody signed in: its own page names the site that asks, offers sign-in, and a way back as one who chose not to', async () => {
    const svc = await service();
    const answer = await send(askUrl(svc));
    expect(answer.status).toBe(200);
    expect(answer.headers.location).toBeUndefined();
    expect(answer.body).toContain('localhost:4175');
    expect(answer.body).toContain('id="sign-in"');
    expect(answer.body).toContain(`${PAGE}#handoff=back&amp;state=${STATE}`);
    expect(answer.body).not.toContain('ticket');
    expect(svc.asked.at(-1)!.outcome).toBe('sign-in-offered');
  });

  it('signing in comes back to the same asking address, now answered', async () => {
    const svc = await service();
    const page = await send(askUrl(svc));
    const link = /id="sign-in" href="([^"]+)"/.exec(page.body)![1]!.replace(/&amp;/g, '&');
    const signedIn = await send(new URL(link, svc.origin).href);
    expect(signedIn.status).toBe(303);
    expect(new URL(signedIn.headers.location!, svc.origin).href).toBe(askUrl(svc));
    const again = await send(askUrl(svc), { headers: { Cookie: cookiesOf(signedIn) } });
    expect(again.status).toBe(303);
    expect(again.headers.location).toContain('#handoff=ready&');
  });

  it('signed in: answered at once, 303 to the page with ready, the state unchanged and a ticket', async () => {
    const svc = await service();
    const answer = await send(askUrl(svc), { headers: { Cookie: `${SESSION_COOKIE}=${svc.session}` } });
    expect(answer.status).toBe(303);
    const back = new URL(answer.headers.location!);
    expect(back.origin + back.pathname).toBe(PAGE);
    expect(back.search).toBe('');
    const fragment = new URLSearchParams(back.hash.slice(1));
    expect([...fragment.keys()]).toEqual(['handoff', 'state', 'ticket']);
    expect(fragment.get('handoff')).toBe('ready');
    expect(fragment.get('state')).toBe(STATE);
    expect(fragment.get('ticket')).toMatch(/^[A-Za-z0-9_.-]{16,200}$/);
    // Beside the ticket, a second secret only this browser holds.
    expect(cookiesOf(answer)).toContain(`${TICKET_COOKIE}=`);
    expect((answer.headers['set-cookie'] ?? []).join('\n')).toMatch(/HttpOnly/i);
    expect(svc.asked.at(-1)!.outcome).toBe('ready');
  });

  it('a state that is not one a client makes, or no return address, is refused', async () => {
    const svc = await service();
    const signedIn = { headers: { Cookie: `${SESSION_COOKIE}=${svc.session}` } };
    expect((await send(askUrl(svc, PAGE, 'short'), signedIn)).status).toBe(400);
    expect((await send(`${svc.handoffUrl}?state=${STATE}`, signedIn)).status).toBe(400);
    expect((await send(askUrl(svc, `${PAGE}#already=a-fragment`), signedIn)).status).toBe(400);
  });

  it('started with the visitor signed in or not, as the spec chooses, and a spec can sign them out', async () => {
    const svc = await service({ listed: [PAGE_ORIGIN] });
    expect(svc.sessionCookie).toEqual({ name: SESSION_COOKIE, value: svc.session, url: `${svc.origin}/` });
    svc.signOutEveryone();
    expect((await send(askUrl(svc), { headers: { Cookie: `${SESSION_COOKIE}=${svc.session}` } })).status).toBe(200);
  });
});

describe('steps 2 and 3: the form, with the ticket', () => {
  it('takes the form with the ticket first and version 2, and answers with its own page, not a redirect', async () => {
    const svc = await service();
    const { ticket, cookies } = await ready(svc);
    const answer = await post(svc, worldFields(ticket), cookies);
    expect(answer.status).toBe(200);
    expect(answer.headers.location).toBeUndefined();
    expect(answer.body).toContain('id="post-it"');
    expect(answer.body).toContain('id="go-back"');
    expect(answer.body).toContain('localhost:4175');
    expect(svc.handed).toHaveLength(1);
    expect(svc.handed[0]).toMatchObject({
      origin: PAGE_ORIGIN,
      fields: ['ticket', 'version', 'return_to', 'state', 'name', 'visibility', 'manifest', 'file'],
      name: 'truck',
      visibility: 'public',
      manifest: MANIFEST,
      files: [7],
      ticketCookieCame: true,
    });
    expect(svc.refused).toEqual([]);
  });

  it('Go back returns the visitor as one who chose not to post; Post it as posted, with the world address', async () => {
    const svc = await service();
    const first = await ready(svc);
    const page = await post(svc, worldFields(first.ticket), first.cookies);
    const hrefOf = (id: string, body: string): string => new URL(new RegExp(`id="${id}" href="([^"]+)"`).exec(body)![1]!.replace(/&amp;/g, '&'), svc.origin).href;
    const back = await send(hrefOf('go-back', page.body));
    expect(back.status).toBe(303);
    expect(back.headers.location).toBe(`${PAGE}#handoff=back&state=${STATE}`);

    const second = await ready(svc);
    const again = await post(svc, worldFields(second.ticket), second.cookies);
    const posted = await send(hrefOf('post-it', again.body));
    expect(posted.status).toBe(303);
    const fragment = new URLSearchParams(new URL(posted.headers.location!).hash.slice(1));
    expect(fragment.get('handoff')).toBe('posted');
    expect(fragment.get('state')).toBe(STATE);
    expect(fragment.get('visibility')).toBe('public');
    expect(fragment.get('world')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/worlds\/.+\/index\.veml$/);
  });

  it('a ticket is good for one hand-over', async () => {
    const svc = await service();
    const { ticket, cookies } = await ready(svc);
    expect((await post(svc, worldFields(ticket), cookies)).status).toBe(200);
    const again = await post(svc, worldFields(ticket), cookies);
    expect(again.status).toBe(400);
    expect(svc.refused.at(-1)).toBe('ticket');
    expect(svc.handed).toHaveLength(1);
  });

  const refusals: Array<[string, string, (fields: Array<[string, string | Buffer]>) => Array<[string, string | Buffer]>]> = [
    ['no ticket at all (a version 1 form)', 'version', (f) => [['version', '1'], ...f.slice(2)]],
    ['a ticket the service never made', 'ticket', (f) => [['ticket', 'A'.repeat(40)], ...f.slice(1)]],
    ['the ticket not first', 'order', (f) => [f[1]!, f[0]!, ...f.slice(2)]],
    ['version 1 with a ticket', 'version', (f) => [f[0]!, ['version', '1'], ...f.slice(2)]],
    ['another return address than the one it was made for', 'return_to', (f) => f.map(([k, v]) => (k === 'return_to' ? [k, 'http://localhost:4175/other.html'] : [k, v]))],
    ['another state than the one it was made for', 'state', (f) => f.map(([k, v]) => (k === 'state' ? [k, 'zzzzzzzzzzzzzzzzzzzz'] : [k, v]))],
  ];
  for (const [what, why, change] of refusals) {
    it(`refuses ${what}, says why in a sentence, and keeps nothing`, async () => {
      const svc = await service();
      const { ticket, cookies } = await ready(svc);
      const answer = await post(svc, change(worldFields(ticket)), cookies);
      expect(answer.status).toBe(400);
      expect(answer.body).toMatch(/\.\s*</);
      expect(svc.refused).toEqual([why]);
      expect(svc.handed).toEqual([]);
    });
  }

  it('refuses a form from another site than the page the ticket was made for', async () => {
    const svc = await service();
    const { ticket, cookies } = await ready(svc);
    expect((await post(svc, worldFields(ticket), cookies, 'http://evil.example')).status).toBe(400);
    expect(svc.refused).toEqual(['origin']);
  });

  it("refuses a ticket that comes without its cookie, or with another browser's, as the real service does", async () => {
    const svc = await service();
    const one = await ready(svc);
    expect((await post(svc, worldFields(one.ticket), '')).status).toBe(400);
    expect(svc.refused).toEqual(['cookie']);
    expect(svc.handed).toEqual([]);
    // The ticket was not spent on the refusal: with its cookie it is still taken.
    const other = await ready(svc);
    expect((await post(svc, worldFields(one.ticket), other.cookies)).status).toBe(400);
    expect((await post(svc, worldFields(one.ticket), one.cookies)).status).toBe(200);
    expect(svc.handed[0]!.ticketCookieCame).toBe(true);
  });

  it('takes a ticket without its cookie only when a test says so in as many words, and records that it did not come', async () => {
    const lenient = await service({ listed: [PAGE_ORIGIN], requireTicketCookie: false });
    const one = await ready(lenient);
    expect((await post(lenient, worldFields(one.ticket), '')).status).toBe(200);
    expect(lenient.handed[0]!.ticketCookieCame).toBe(false);
  });

  it('a ticket older than five minutes is dead', async () => {
    let now = 1_000_000;
    const svc = await service({ listed: [PAGE_ORIGIN], now: () => now });
    const { ticket, cookies } = await ready(svc);
    now += 5 * 60 * 1000 + 1;
    expect((await post(svc, worldFields(ticket), cookies)).status).toBe(400);
    expect(svc.refused).toEqual(['ticket']);
  });

  it('never answers a form it takes with a redirect: a browser holds the page that sent the form to its own policy, which lets the form go to the service and nowhere else', async () => {
    const svc = await service({ listed: [PAGE_ORIGIN] });
    const { ticket, cookies } = await ready(svc);
    const answer = await post(svc, worldFields(ticket), cookies);
    expect(answer.status).toBe(200);
    expect(answer.headers.location).toBeUndefined();
  });
});
