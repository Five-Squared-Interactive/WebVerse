// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The page an issuer sends a visitor back to after signing in: it hands the
 * code and state to the shell tab that opened it, on this origin only, and
 * closes. It carries nothing else.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = readFileSync(join(process.cwd(), 'public', 'signin-done.js'), 'utf8');
const page = readFileSync(join(process.cwd(), 'public', 'signin-done.html'), 'utf8');

function run(search: string, opener: { postMessage: (m: unknown, o: string) => void } | null) {
  const closed: boolean[] = [];
  const fakeWindow = { location: { search, origin: 'https://shell.example' }, opener, close: () => void closed.push(true) };
  const body = { textContent: '' };
  new Function('window', 'document', script)(fakeWindow, { body });
  return { closed, body };
}

describe('the sign-in return page', () => {
  it('loads only its own script', () => {
    expect(page).toMatch(/<script src="signin-done\.js"><\/script>/);
    expect(page).not.toMatch(/<script>(?!<\/script>)/);
  });

  it('hands the code and state to the tab that opened it, on this origin, and closes', () => {
    const sent: Array<[unknown, string]> = [];
    const r = run('?code=c1&state=s1', { postMessage: (m, o) => void sent.push([m, o]) });
    expect(sent).toEqual([[{ type: 'sign-in:return', code: 'c1', state: 's1', error: null }, 'https://shell.example']]);
    expect(r.closed).toEqual([true]);
  });

  it('passes on a refusal the same way', () => {
    const sent: Array<[unknown, string]> = [];
    run('?error=access_denied&state=s1', { postMessage: (m, o) => void sent.push([m, o]) });
    expect(sent[0]![0]).toEqual({ type: 'sign-in:return', code: null, state: 's1', error: 'access_denied' });
  });

  it('with no opener, after a sign-in this tab started in place, keeps what came back for that page and goes back to it', () => {
    const kept = new Map<string, string>([['webverse:sign-in-return-to', 'https://shell.example/w/w_1']]);
    const sessionStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    const went: string[] = [];
    const fakeWindow = { location: { search: '?code=c1&state=s1', origin: 'https://shell.example', replace: (u: string) => void went.push(u) }, opener: null, sessionStorage, close: () => {} };
    new Function('window', 'document', script)(fakeWindow, { body: { textContent: '' } });
    expect(went).toEqual(['https://shell.example/w/w_1']);
    expect(JSON.parse(kept.get('webverse:sign-in-returned')!)).toEqual({ type: 'sign-in:return', code: 'c1', state: 's1', error: null });
    expect(kept.has('webverse:sign-in-return-to')).toBe(false);
  });

  it('never goes back to a page on another origin', () => {
    const kept = new Map<string, string>([['webverse:sign-in-return-to', 'https://elsewhere.example/w/w_1']]);
    const sessionStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    const went: string[] = [];
    const body = { textContent: '' };
    const fakeWindow = { location: { search: '?code=c1&state=s1', origin: 'https://shell.example', replace: (u: string) => void went.push(u) }, opener: null, sessionStorage, close: () => {} };
    new Function('window', 'document', script)(fakeWindow, { body });
    expect(went).toEqual([]);
    expect(kept.has('webverse:sign-in-returned')).toBe(false);
    expect(body.textContent).toMatch(/close this window/i);
  });

  it('says what to do when nothing opened it', () => {
    const r = run('?code=c1&state=s1', null);
    expect(r.body.textContent).toMatch(/close this window/i);
  });
});
