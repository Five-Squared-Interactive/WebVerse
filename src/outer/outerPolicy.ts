// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The service a world is handed to, as the host page names it, and whether
 * this page could send a form there at all.
 *
 * Getting a link for a world means sending it, in a form, to a service's
 * own page (handoff.ts, docs/HANDOFF.md). Which service is the host page's
 * to say, in its markup, beside the frames domain:
 *
 *   <meta name="webverse-handoff" content="https://worlds.example/handoff">
 *
 * The client names none of its own. Markup and not a file fetched later,
 * because two more lines of the same page decide whether the form can
 * leave, and a page cannot change them from script: its content security
 * policy has to let a form go to that origin, and its referrer policy has
 * to let the service see which page the form came from. A deployment
 * writes all three from one value (tooling/outer-page.mjs).
 *
 * This is the page's own check of the same thing, made when it starts: a
 * service is offered only when this page's policy would really let the
 * form go to it. A page set up wrongly then shows no Get a link, which is
 * better than a button the browser silently stops.
 *
 * A page has more than one policy once it has narrowed itself
 * (narrowPolicy.ts), and a browser enforces all of them together. These
 * checks read all of them the same way.
 *
 * No storage, and no DOM beyond reading the page's own head.
 */
import { handoffTarget, type HandoffTarget } from './handoff';

/** The `<meta name>` the host page names its hand-over service under. */
export const HANDOFF_META = 'webverse-handoff';

/** A page's policies, as these checks take them: the one in its markup first, then any it added itself. */
export type Policies = string | null | undefined | readonly string[];

const listOf = (policies: Policies): readonly string[] => (typeof policies === 'string' ? [policies] : (policies ?? []));

/** A source that lets in more than one named origin: a whole scheme, or anything with a wildcard. */
const isWide = (source: string): boolean => /^[a-z][a-z0-9+.-]*:$/i.test(source) || source.includes('*');

const showsWhereFrom = (referrer: string | null | undefined): boolean => referrer !== null && referrer !== undefined && referrer.trim().toLowerCase() !== 'no-referrer';

/**
 * True when a visitor may add a service to this page at all. Two things
 * have to hold. The page's markup lets a form go to any https site, since
 * no page can widen its policy later. And the page has narrowed that
 * itself, with a policy of its own that names origins only
 * (narrowPolicy.ts): a page that has not would send a form wherever its
 * state said, with the browser checking nothing, and offers no way to add.
 */
export function mayAddServices(policies: Policies, referrer: string | null | undefined): boolean {
  const [markup, ...own] = listOf(policies);
  if (!(formActionOf(markup)?.includes('https:') ?? false)) return false;
  const narrowed = own.some((policy) => {
    const sources = formActionOf(policy);
    return sources !== null && !sources.some(isWide);
  });
  return narrowed && showsWhereFrom(referrer);
}

/**
 * True when one of the page's policies names `origin` itself as a place a
 * form may go, and not merely a scheme or a pattern that takes it in. The
 * policy in a page's markup names only the services it was built with;
 * one a visitor added is named only by the page's own narrowing.
 */
export function namedByPolicy(origin: string, policies: Policies): boolean {
  return listOf(policies).some((policy) => formActionOf(policy)?.includes(origin) ?? false);
}

/** The sources a policy gives for `directive`, or null when the policy does not say. */
function sourcesOf(policy: string | null | undefined, directive: string): string[] | null {
  const found = (policy ?? '')
    .split(';')
    .map((d) => d.trim().split(/\s+/))
    .find((d) => d[0]?.toLowerCase() === directive);
  return found ? found.slice(1) : null;
}

/** Where a policy lets a form go: the sources after `form-action`, or null when the policy does not say. */
export function formActionOf(policy: string | null | undefined): string[] | null {
  return sourcesOf(policy, 'form-action');
}

/**
 * True when one of `sources` lets `origin` in. The three kinds a build of
 * this page writes are read: the origin itself, a whole scheme (`https:`),
 * and a host on any port (`http://127.0.0.1:*`). Anything else lets
 * nothing in here: the browser may be more generous than this reading, and
 * then the page only offers less than it could.
 */
function letsIn(sources: readonly string[], origin: string): boolean {
  return sources.some((source) => {
    if (source === origin) return true;
    if (/^[a-z][a-z0-9+.-]*:$/i.test(source)) return origin.startsWith(`${source}//`);
    return source.endsWith(':*') && origin.startsWith(source.slice(0, -1)) && /^\d+$/.test(origin.slice(source.length - 1));
  });
}

/**
 * True when a page with these policies and `referrer` could hand a world
 * to `origin`: every policy that says where a form may go lets it go
 * there, as a browser enforces all of a page's policies together, and the
 * referrer policy does not hide the page's own origin from the service.
 * When no policy mentions forms it is read as letting none go: the pages
 * this client is built into always say, and one that does not was not set
 * up for a hand-over.
 */
export function mayHandTo(origin: string, policies: Policies, referrer: string | null | undefined): boolean {
  const said = listOf(policies)
    .map((policy) => formActionOf(policy))
    .filter((sources): sources is string[] => sources !== null);
  if (said.length === 0 || !said.every((sources) => letsIn(sources, origin))) return false;
  return showsWhereFrom(referrer);
}

type Named = { getAttribute(name: string): string | null };
type Head = { querySelector(selector: string): Named | null; querySelectorAll(selector: string): Iterable<Named> };

/** The attribute a host page gives a service's `<meta>` to say what the service is called. */
export const SERVICE_NAME_ATTR = 'data-name';
/** The longest name shown for a service. */
const MAX_NAME_LENGTH = 40;

/** A service this page hands worlds to, with what the page calls it. */
export interface HandoffService extends HandoffTarget {
  /** The name the host page gives it; its site's name when the page gives none. */
  name: string;
  /**
   * The host page's own line for what Get a link does on this service
   * (`data-says`). What a service costs and who can find a place on it are
   * the service's to promise; the client has no such words. Absent, the
   * page says only where the place is sent.
   */
  says?: string;
  /**
   * The host page's own line for what the tick does on this service
   * (`data-tick`). Giving it is how a host page says the service can keep a
   * place to a few people; absent, no tick is offered for it.
   */
  tick?: string;
  /**
   * Where the service's terms are (`data-terms`), an https address. With
   * it the page says, under Get a link, that getting one agrees to them.
   * The terms are the service's; the client has none and names no site.
   */
  terms?: string;
  /** Where the service's privacy policy is (`data-privacy`), an https address; linked beside the terms, never without them. */
  privacy?: string;
}

/**
 * The address of a page a host page links a visitor to, or null: https and nothing else, with no name or password in
 * it. Also how the menu reads the deployment's own privacy policy and terms (`webverse-privacy`, `webverse-terms`,
 * written by the build from WEBVERSE_PRIVACY and WEBVERSE_TERMS): the client has none of its own and names no site.
 */
export function linkedPage(address: string | null | undefined): string | null {
  if (address == null) return null;
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.href : null;
}

/** The longest line of the host page's own shown for a service. */
const MAX_LINE_LENGTH = 200;

/**
 * The services this page hands worlds to, in the order its markup names
 * them: the first is the one a visitor gets until they choose another.
 * Left out: anything that is not a service's address, a second naming of
 * the same address, and any service this page could not send a form to.
 * The name is the host page's own word, one short line of it.
 */
export function readHandoffServices(doc: Head): HandoffService[] {
  const { policies, referrer } = readPagePolicy(doc);
  const services: HandoffService[] = [];
  for (const meta of doc.querySelectorAll(`meta[name="${HANDOFF_META}"]`)) {
    const target = handoffTarget(meta.getAttribute('content'));
    if (target === null || services.some((other) => other.address === target.address)) continue;
    if (!mayHandTo(target.origin, policies, referrer)) continue;
    const line = (attr: string, most: number): string => (meta.getAttribute(attr) ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
    const name = line(SERVICE_NAME_ATTR, MAX_NAME_LENGTH);
    const says = line('data-says', MAX_LINE_LENGTH);
    const tick = line('data-tick', MAX_LINE_LENGTH);
    const terms = linkedPage(meta.getAttribute('data-terms'));
    const privacy = terms === null ? null : linkedPage(meta.getAttribute('data-privacy'));
    services.push({
      ...target,
      name: name === '' ? target.host : name,
      ...(says === '' ? {} : { says }),
      ...(tick === '' ? {} : { tick }),
      ...(terms === null ? {} : { terms }),
      ...(privacy === null ? {} : { privacy }),
    });
  }
  return services;
}

/** The selector for a policy a page carries in its head. */
export const POLICY_META = 'meta[http-equiv="Content-Security-Policy"]';

/**
 * What decides where a form may go from this page: every policy in its
 * head, in order, the markup's first and then any the page added itself,
 * and its referrer policy. Read each time it is asked, since the page may
 * have narrowed itself since.
 */
export function readPagePolicy(doc: Head): { policies: string[]; referrer: string | null } {
  const policies: string[] = [];
  for (const meta of doc.querySelectorAll(POLICY_META)) {
    const content = meta.getAttribute('content');
    if (content !== null && content !== '') policies.push(content);
  }
  return { policies, referrer: doc.querySelector('meta[name="referrer"]')?.getAttribute('content') ?? null };
}

/** The first of them, or null: the service a page with one service hands worlds to. */
export function readHandoffService(doc: Head): HandoffTarget | null {
  return readHandoffServices(doc)[0] ?? null;
}
