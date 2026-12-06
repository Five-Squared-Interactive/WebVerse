// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// Unit: the client-hints profile's script surface
// (specs/veml/profiles/client-hints.md, "Script surface"): ClientHints.Get/Set,
// Chat.Post (a line to this visitor only) and Chat.OnMessage, in the script
// API's existing shape — PascalCase methods on a global object, callbacks as
// a function or a function's name. Real QuickJS, as the other world-API
// suites run it.
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { PeopleScriptHost, Sandbox } from '../../src/sandbox/sandboxTypes';
import { createClientHints } from '../../src/hints/clientHints';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function makeHost() {
  const hints = createClientHints({ world: { 'people.labels': 'hide' } });
  const posted: string[] = [];
  let listener: ((name: string, text: string) => void) | undefined;
  const host: PeopleScriptHost = {
    hintsGet: (name) => hints.get(name),
    hintsSet: (name, value) => hints.set(name, value),
    chatPost: (text) => {
      posted.push(text);
      return true;
    },
    onChat: (cb) => {
      listener = cb;
      return () => (listener = undefined);
    },
  };
  return { host, hints, posted, say: (name: string, text: string) => listener?.(name, text) };
}

function makeSandbox(host?: PeopleScriptHost): Sandbox {
  return createSandboxFromModule(baseModule, { ...(host ? { peopleHost: host } : {}), onLog: () => undefined });
}

describe('ClientHints and Chat in the script API (#425 test 13)', () => {
  it('ClientHints.Get reads what is in force; an unknown name is null', () => {
    const { host } = makeHost();
    const sb = makeSandbox(host);
    expect(sb.evaluate("ClientHints.Get('people.labels')")).toEqual({ ok: true, value: 'hide' });
    expect(sb.evaluate("ClientHints.Get('chat.enabled')")).toEqual({ ok: true, value: 'true' });
    expect(sb.evaluate("ClientHints.Get('people.hats')")).toEqual({ ok: true, value: null });
    sb.dispose();
  });

  it('ClientHints.Set applies a valid value and refuses a bad one', () => {
    const { host, hints } = makeHost();
    const sb = makeSandbox(host);
    expect(sb.evaluate("ClientHints.Set('chat.panel', 'hide')")).toEqual({ ok: true, value: true });
    expect(hints.get('chat.panel')).toBe('hide');
    expect(sb.evaluate("ClientHints.Set('chat.panel', 'sideways')")).toEqual({ ok: true, value: false });
    expect(hints.get('chat.panel')).toBe('hide');
    sb.dispose();
  });

  it('Chat.Post shows a line from the world to this visitor', () => {
    const { host, posted } = makeHost();
    const sb = makeSandbox(host);
    expect(sb.evaluate("Chat.Post('welcome to the gallery')")).toEqual({ ok: true, value: true });
    expect(posted).toEqual(['welcome to the gallery']);
    sb.dispose();
  });

  it('Chat.OnMessage hears each chat line, as (name, text), on the next tick', () => {
    const { host, say } = makeHost();
    const sb = makeSandbox(host);
    sb.runScript(
      "globalThis.heard = [];" + "Chat.OnMessage(function (name, text) { globalThis.heard.push(name + ': ' + text); });",
      'chat.js',
    );
    say('Ada', 'hello');
    sb.tick(16);
    expect(sb.evaluate('globalThis.heard.join("|")')).toEqual({ ok: true, value: 'Ada: hello' });
    sb.dispose();
  });

  it("the callback may be a function's name (the script API's convention)", () => {
    const { host, say } = makeHost();
    const sb = makeSandbox(host);
    sb.runScript("globalThis.last = ''; function onChat(n, t) { globalThis.last = n + '>' + t; } Chat.OnMessage('onChat');", 'named.js');
    say('Bo', 'hi');
    sb.tick(16);
    expect(sb.evaluate('globalThis.last')).toEqual({ ok: true, value: 'Bo>hi' });
    sb.dispose();
  });

  it('no host (a shell without the feature): Get is null, Set and Post are false, never a throw', () => {
    const sb = makeSandbox();
    expect(sb.evaluate("ClientHints.Get('people.labels')")).toEqual({ ok: true, value: null });
    expect(sb.evaluate("ClientHints.Set('people.labels', 'hide')")).toEqual({ ok: true, value: false });
    expect(sb.evaluate("Chat.Post('x')")).toEqual({ ok: true, value: false });
    sb.dispose();
  });
});
