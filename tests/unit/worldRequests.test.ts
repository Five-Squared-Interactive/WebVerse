// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Which worlds a page opens, and what a world's requests carry.
 *
 * The page here is https://client.example, the one a visitor is signed in
 * to. https://evil.example is a stranger, https://friend.example a site the
 * host page lists.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANY_ORIGIN,
  OWN_ORIGIN_REFUSED,
  WORLD_ORIGINS_META,
  createWorldRules,
  fetchedUrl,
  isAnotherOrigin,
  pageOriginOf,
  pageWorldRules,
  readWorldOrigins,
  setWorldAccess,
  worldAccessOf,
} from '../../src/net/worldRequests';

const PAGE = 'https://client.example';
const EVIL = 'https://evil.example/w/world.veml';
const FRIEND = 'https://friend.example/w/world.veml';

/** A fetch that records each call's address and credentials mode. */
function recordingFetch(body = 'ok', status = 200) {
  const calls: Array<{ url: string; credentials: RequestCredentials | undefined; init: RequestInit | undefined }> = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: input instanceof Request ? input.url : String(input), credentials: init?.credentials, init });
    return new Response(body, { status });
  }) as typeof fetch;
  return { impl, calls };
}

/** A document whose head carries (or does not carry) the world-origins meta. */
function docWith(content: string | null) {
  return {
    querySelector: (selector: string) =>
      content !== null && selector === `meta[name="${WORLD_ORIGINS_META}"]`
        ? { getAttribute: (name: string) => (name === 'content' ? content : null) }
        : null,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('which worlds a page opens', () => {
  it('by default only worlds on its own origin, and the refusal names the address and the reason', () => {
    const rules = createWorldRules({ pageOrigin: PAGE });
    expect(rules.refusal(`${PAGE}/w/mine.veml`)).toBeNull();
    const why = rules.refusal(EVIL);
    expect(why).not.toBeNull();
    expect(why).toContain(EVIL);
    expect(why).toContain('https://evil.example');
    expect(why).toContain(PAGE);
  });

  it('a relative address is the page\'s own', () => {
    const rules = createWorldRules({ pageOrigin: PAGE });
    expect(rules.refusal('/fixtures/world.veml')).toBeNull();
    expect(rules.refusal('fixtures/world.veml')).toBeNull();
  });

  it('an address written to look like the page is judged by its real origin', () => {
    const rules = createWorldRules({ pageOrigin: PAGE });
    expect(rules.refusal('https://client.example.evil.example/w.veml')).not.toBeNull();
    expect(rules.refusal('https://client.example@evil.example/w.veml')).not.toBeNull();
    expect(rules.refusal('//evil.example/w.veml')).not.toBeNull();
    expect(rules.refusal('http://client.example/w.veml')).not.toBeNull();
    expect(rules.refusal('https://client.example:8443/w.veml')).not.toBeNull();
  });

  it('a world carried in the link itself belongs to no site and is refused', () => {
    const rules = createWorldRules({ pageOrigin: PAGE });
    expect(rules.refusal('data:application/xml,<veml/>')).not.toBeNull();
  });

  it('the host page\'s list replaces the default, exactly', () => {
    const rules = createWorldRules({ pageOrigin: PAGE, worldOrigins: [PAGE, 'https://friend.example'] });
    expect(rules.refusal(FRIEND)).toBeNull();
    expect(rules.refusal(`${PAGE}/w.veml`)).toBeNull();
    expect(rules.refusal(EVIL)).not.toBeNull();
    // A list without the page's own origin does not open the page's own worlds.
    expect(createWorldRules({ pageOrigin: PAGE, worldOrigins: ['https://friend.example'] }).refusal(`${PAGE}/w.veml`)).not.toBeNull();
  });

  it('the any-origin entry opens every world', () => {
    const rules = createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] });
    expect(rules.refusal(EVIL)).toBeNull();
    expect(rules.refusal('data:application/xml,<veml/>')).toBeNull();
  });

  it('a page with no origin of its own opens any world', () => {
    expect(createWorldRules().refusal(EVIL)).toBeNull();
    expect(pageOriginOf({ origin: 'null' })).toBeUndefined();
    expect(pageOriginOf(undefined)).toBeUndefined();
    expect(pageOriginOf({ origin: PAGE })).toBe(PAGE);
  });
});

describe('the host page\'s list', () => {
  it('is absent when the page has no such meta', () => {
    expect(readWorldOrigins(docWith(null))).toBeUndefined();
    expect(readWorldOrigins(undefined)).toBeUndefined();
  });

  it('reads origins separated by spaces or commas, each reduced to its origin', () => {
    expect(readWorldOrigins(docWith('https://a.example  https://b.example:8443/some/path,http://127.0.0.1:4173'))).toEqual([
      'https://a.example',
      'https://b.example:8443',
      'http://127.0.0.1:4173',
    ]);
  });

  it('keeps the any-origin entry and drops what is not an origin, so a mistyped list opens less', () => {
    expect(readWorldOrigins(docWith('*'))).toEqual([ANY_ORIGIN]);
    expect(readWorldOrigins(docWith('friend.example data:text/plain,x https://ok.example'))).toEqual(['https://ok.example']);
    expect(readWorldOrigins(docWith(''))).toEqual([]);
  });

  it('an empty list opens nothing', () => {
    expect(createWorldRules({ pageOrigin: PAGE, worldOrigins: [] }).refusal(`${PAGE}/w.veml`)).not.toBeNull();
  });
});

describe('what a page says about worlds, as the two boot paths read it', () => {
  it('a page that lists nothing opens its own origin only', () => {
    const rules = createWorldRules(pageWorldRules({ origin: PAGE }, docWith(null)));
    expect(rules.refusal(`${PAGE}/w.veml`)).toBeNull();
    expect(rules.refusal(EVIL)).not.toBeNull();
  });

  it('a page\'s list is what it opens', () => {
    const rules = createWorldRules(pageWorldRules({ origin: PAGE }, docWith(`${PAGE} https://friend.example`)));
    expect(rules.refusal(FRIEND)).toBeNull();
    expect(rules.refusal(EVIL)).not.toBeNull();
    expect(createWorldRules(pageWorldRules({ origin: PAGE }, docWith('*'))).refusal(EVIL)).toBeNull();
  });

  it('the world a page\'s own markup points at opens whatever the list says, and nothing else on that account', () => {
    const home = 'https://cdn.example/worlds/home.veml';
    const byDefault = createWorldRules(pageWorldRules({ origin: PAGE }, docWith(null), home));
    expect(byDefault.refusal(home)).toBeNull();
    expect(byDefault.refusal(`${PAGE}/w.veml`)).toBeNull();
    expect(byDefault.refusal(EVIL)).not.toBeNull();
    const listed = createWorldRules(pageWorldRules({ origin: PAGE }, docWith('https://friend.example'), 'world.veml'));
    expect(listed.refusal(`${PAGE}/world.veml`)).toBeNull();
    expect(listed.refusal(FRIEND)).toBeNull();
    expect(listed.refusal(EVIL)).not.toBeNull();
  });

  it('a page with no origin of its own stays open to any world, with or without a world of its own', () => {
    expect(createWorldRules(pageWorldRules({ origin: 'null' }, docWith(null))).refusal(EVIL)).toBeNull();
    expect(createWorldRules(pageWorldRules({ origin: 'null' }, docWith(null), 'https://cdn.example/home.veml')).refusal(EVIL)).toBeNull();
    expect(createWorldRules(pageWorldRules(undefined, undefined)).refusal(EVIL)).toBeNull();
  });
});

describe('both pages the client boots on give the session the page\'s rules', () => {
  // Neither boot path runs outside a browser, so what is pinned here is that each hands its session what its page says.
  const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

  it('the app page, or as a world frame the frame\'s rule in their place', () => {
    // A hosted StraightFour has no origin of its own ("null"): its rules are for the address it was loaded from.
    expect(source('src/main.ts')).toMatch(
      /createWorldSession\(\{[\s\S]{0,800}?\.\.\.\(frame\?\.rules \?\? pageWorldRules\(startMode\.mode === 'hosted' \? \{ origin: new URL\(window\.location\.href\)\.origin \} : window\.location, document\)\)/,
    );
  });

  it('a world\'s own page, with the world it points at', () => {
    expect(source('src/boot/selfBootCore.ts')).toMatch(
      /createWorldSession\(\{[\s\S]{0,400}?\.\.\.pageWorldRules\(win\.location, doc, worldSource\.kind === 'referenced' \? worldSource\.url : undefined\)/,
    );
  });

  it('the session hands nothing a world asks for the bare fetch: the given fetch reaches only the rules, and every part gets the world\'s', () => {
    const session = source('src/scene/worldSession.ts');
    // The one use of the fetch the session was given: inside the world's rules.
    expect(session.match(/options\.fetchImpl/g)).toHaveLength(1);
    expect(session).toMatch(/rules\.accessFor\(worldUrl, options\.fetchImpl,/);
    // The look of the view (its colour grade's table) is fetched as the rest of the world is.
    expect(session).toMatch(/createViewLook\(\{[\s\S]{0,600}?fetchImpl: \(u: string\) => worldFetch\(u\)/);
  });
});

describe('the client\'s own files', () => {
  it('a file the client itself names is not refused to a world from elsewhere, and still carries no cookies', async () => {
    const { impl, calls } = recordingFetch();
    const avatar = `${PAGE}/avatars/default.glb`;
    const access = createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] }).accessFor(EVIL, impl, [avatar]);
    await access.fetch(avatar);
    expect(calls).toEqual([{ url: avatar, credentials: 'omit', init: { credentials: 'omit' } }]);
    await expect(access.fetch(`${PAGE}/avatars/../account`)).rejects.toThrow(OWN_ORIGIN_REFUSED);
    // Only its fetch: it still may not be framed, which the client never does with its own files.
    expect(access.refuses(avatar)).toBe(true);
  });
});

describe('what a world\'s requests carry', () => {
  it('a world from another origin: no cookies on any request, and its own options kept', async () => {
    const { impl, calls } = recordingFetch();
    const access = createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] }).accessFor(EVIL, impl);
    await access.fetch('https://evil.example/model.glb');
    await access.fetch('https://cdn.example/picture.png', { method: 'HEAD', headers: { accept: 'image/png' }, credentials: 'include' });
    await access.fetch(new URL('https://evil.example/script.js'));
    expect(calls.map((c) => c.credentials)).toEqual(['omit', 'omit', 'omit']);
    expect(calls[1]!.init?.method).toBe('HEAD');
    expect(calls[1]!.init?.headers).toEqual({ accept: 'image/png' });
  });

  it('a world from another origin may not ask for anything on the page\'s origin: nothing is sent', async () => {
    const { impl, calls } = recordingFetch();
    const access = createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] }).accessFor(EVIL, impl);
    for (const target of [`${PAGE}/account`, '/account', 'account.json', new URL(`${PAGE}/account`), new Request(`${PAGE}/account`)]) {
      await expect(access.fetch(target)).rejects.toThrow(OWN_ORIGIN_REFUSED);
    }
    expect(calls).toEqual([]);
    expect(access.refuses(`${PAGE}/account`)).toBe(true);
    expect(access.refuses('/account')).toBe(true);
    expect(access.refuses('https://evil.example/page.html')).toBe(false);
    expect(access.refuses('https://third.example/page.html')).toBe(false);
  });

  it('a world on the page\'s own origin keeps the page\'s cookies for that origin and for no other', async () => {
    const { impl, calls } = recordingFetch();
    const access = createWorldRules({ pageOrigin: PAGE }).accessFor(`${PAGE}/w/private/world.veml`, impl);
    await access.fetch(`${PAGE}/w/private/model.glb`);
    await access.fetch('https://cdn.example/picture.png');
    // `same-origin` is the mode in which the browser itself withholds cookies from another origin.
    expect(calls.map((c) => c.credentials)).toEqual(['same-origin', 'same-origin']);
    expect(access.refuses(`${PAGE}/account`)).toBe(false);
  });

  it('with no page origin every request still goes out without cookies', async () => {
    const { impl, calls } = recordingFetch();
    await createWorldRules().accessFor(EVIL, impl).fetch('https://evil.example/model.glb');
    expect(calls[0]!.credentials).toBe('omit');
  });

  it('uses the browser\'s fetch as it stands when the request is made', async () => {
    const access = createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] }).accessFor(EVIL);
    const { impl, calls } = recordingFetch();
    vi.stubGlobal('fetch', impl);
    await access.fetch('https://evil.example/late.glb');
    expect(calls).toEqual([{ url: 'https://evil.example/late.glb', credentials: 'omit', init: { credentials: 'omit' } }]);
  });
});

describe('a scene\'s world', () => {
  it('a scene nobody gave an access fetches without cookies and refuses nothing', async () => {
    const { impl, calls } = recordingFetch();
    vi.stubGlobal('fetch', impl);
    const scene = {};
    await worldAccessOf(scene).fetch('https://anywhere.example/a.png');
    expect(calls[0]!.credentials).toBe('omit');
    expect(worldAccessOf(scene).refuses(`${PAGE}/account`)).toBe(false);
  });

  it('a scene has the access it was given', () => {
    const scene = {};
    const access = createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] }).accessFor(EVIL);
    setWorldAccess(scene, access);
    expect(worldAccessOf(scene)).toBe(access);
    expect(worldAccessOf({})).not.toBe(access);
  });

  it('a picture is fetched as the scene\'s world fetches and handed over as an address of the page\'s own', async () => {
    const { impl, calls } = recordingFetch('picture-bytes');
    const scene = {};
    setWorldAccess(scene, createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] }).accessFor(EVIL, impl));
    const held = await fetchedUrl(scene, 'https://evil.example/sky.jpg');
    expect(held.startsWith('blob:')).toBe(true);
    expect(calls).toEqual([{ url: 'https://evil.example/sky.jpg', credentials: 'omit', init: { credentials: 'omit' } }]);
    expect(await (await fetch(held)).text()).toBe('picture-bytes');
    URL.revokeObjectURL(held);
  });

  it('bytes the page already holds are not fetched again', async () => {
    const { impl, calls } = recordingFetch();
    const scene = {};
    setWorldAccess(scene, createWorldRules({ pageOrigin: PAGE }).accessFor(EVIL, impl));
    expect(await fetchedUrl(scene, 'data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(await fetchedUrl(scene, 'blob:https://client.example/1234')).toBe('blob:https://client.example/1234');
    expect(calls).toEqual([]);
  });

  it('a picture the world may not name, or that is not there, fails and leaves nothing held', async () => {
    const scene = {};
    setWorldAccess(scene, createWorldRules({ pageOrigin: PAGE, worldOrigins: [ANY_ORIGIN] }).accessFor(EVIL, recordingFetch('gone', 404).impl));
    await expect(fetchedUrl(scene, `${PAGE}/account/avatar.png`)).rejects.toThrow(OWN_ORIGIN_REFUSED);
    await expect(fetchedUrl(scene, 'https://evil.example/missing.png')).rejects.toThrow('HTTP 404');
  });
});

describe('a page that opens worlds by a rule of its own', () => {
  const onlyFriend = (origin: string): boolean => origin === 'https://friend.example';

  it('opens what the rule opens and refuses the rest, naming the address', () => {
    const rules = createWorldRules({ pageOrigin: PAGE, opens: onlyFriend });
    expect(rules.refusal(FRIEND)).toBeNull();
    expect(rules.refusal(EVIL)).toContain(EVIL);
    // Its own origin is not special: the rule decides.
    expect(rules.refusal(`${PAGE}/w/mine.veml`)).not.toBeNull();
  });

  it('is not widened by a list, even one that opens anything', () => {
    const rules = createWorldRules({ pageOrigin: PAGE, opens: onlyFriend, worldOrigins: [ANY_ORIGIN, 'https://evil.example'] });
    expect(rules.refusal(EVIL)).not.toBeNull();
    expect(rules.refusal(FRIEND)).toBeNull();
  });

  it('holds on a page with no origin of its own, where a list would open everything', () => {
    const rules = createWorldRules({ opens: onlyFriend });
    expect(rules.refusal(EVIL)).not.toBeNull();
    expect(rules.refusal(FRIEND)).toBeNull();
  });

  it('is asked about the origin, once per address', () => {
    const asked: string[] = [];
    const rules = createWorldRules({ pageOrigin: PAGE, opens: (origin) => (asked.push(origin), true) });
    rules.refusal('https://a.example:8443/deep/world.veml?x=1#y');
    expect(asked).toEqual(['https://a.example:8443']);
  });
});

describe('where a script may send the visitor', () => {
  const HERE = 'https://friend.example/w/world.veml';

  it('to another world of its own origin, named in full or beside its own document', () => {
    expect(isAnotherOrigin('https://friend.example/other/world.veml', HERE, `${PAGE}/`)).toBe(false);
    expect(isAnotherOrigin('next.veml', HERE, `${PAGE}/`)).toBe(false);
    expect(isAnotherOrigin('/top.veml', HERE, `${PAGE}/`)).toBe(false);
  });

  it('nowhere else: another host, another port, another scheme', () => {
    expect(isAnotherOrigin(EVIL, HERE, `${PAGE}/`)).toBe(true);
    expect(isAnotherOrigin('https://friend.example:8443/w/world.veml', HERE, `${PAGE}/`)).toBe(true);
    expect(isAnotherOrigin('http://friend.example/w/world.veml', HERE, `${PAGE}/`)).toBe(true);
    // The page's own origin is another origin to a world from elsewhere.
    expect(isAnotherOrigin(`${PAGE}/w/mine.veml`, HERE, `${PAGE}/`)).toBe(true);
  });

  it('and to nothing that is not a web address of that origin', () => {
    for (const address of ['javascript:alert(1)', 'data:text/html,hello', 'about:blank', 'http://']) {
      expect(isAnotherOrigin(address, HERE, `${PAGE}/`), address).toBe(true);
    }
  });

  it("reads a document address written beside the page against the page's own", () => {
    expect(isAnotherOrigin('worlds/b.veml', 'worlds/a.veml', `${PAGE}/app/`)).toBe(false);
    expect(isAnotherOrigin(EVIL, 'worlds/a.veml', `${PAGE}/app/`)).toBe(true);
    // No document known: the page's address stands in for it.
    expect(isAnotherOrigin(EVIL, undefined, `${PAGE}/`)).toBe(true);
    expect(isAnotherOrigin('worlds/a.veml', undefined, `${PAGE}/`)).toBe(false);
  });
});
