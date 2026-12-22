// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The outer page (app.html) and the service a world is handed to.
 *
 * Get a link sends a world to a service's own page in a form (docs/HANDOFF.md).
 * Three lines of the page's markup have to agree for that to work, and all
 * are markup because a page cannot widen its own policy from script:
 *
 *   <meta name="webverse-handoff" content="https://worlds.example/handoff">
 *   ... form-action https: https://worlds.example; ...   in its content security policy
 *   <meta name="referrer" content="strict-origin">
 *
 * The first names the service. The second lets a form go to it, and to any
 * https site: a visitor can add a service of their own, which the page was
 * not built with. The third lets a service see which page a form came from
 * (the origin, never the address): under `no-referrer` a browser says
 * `null`, and a service takes worlds only from pages it lists.
 *
 * "Any https site" is only what the markup says. A page can narrow its
 * policy, and this one does, as the first thing its script does: a second
 * policy lists the services built in and the ones this visitor added, and
 * the browser enforces both (src/outer/narrowPolicy.ts). `entryNarrowsFirst`
 * reads the page's entry module and says whether that is still its first
 * statement; the build fails when it is not.
 *
 * The page asks for its own files and, as StraightFour's host, a world's
 * start document, from any https site or this machine in the clear, with a
 * service or without: `connect-src 'self' https: http://localhost:*
 * http://127.0.0.1:*`, always (`CONNECT_SRC`). That no longer limits where
 * a value could be sent; what is relied on is that the page runs only its
 * own scripts.
 *
 * So that they cannot drift apart, a deployment gives one value and this
 * writes all three lines (`withHandoffService`, run by the build when
 * `WEBVERSE_HANDOFF` is set), and `policyProblems` reads a page back and
 * says what does not agree, and whether anything else of the policy has
 * widened. The build runs that on what it built; a host that writes its own
 * page can run it too. The page itself checks again when it starts and
 * offers no link if its policy would stop the form.
 *
 * With no service named the page is left exactly as the repository has it:
 * `form-action 'none'`, `CONNECT_SRC`, `no-referrer`, no Get a link.
 */

/** What the page may ask for: its own files, and a world's start document from any https site or this machine. */
export const CONNECT_SRC = ["'self'", 'https:', 'http://localhost:*', 'http://127.0.0.1:*'];
/** The same for a published page (its StraightFour address set): any https site, and never this machine in the clear. */
export const CONNECT_SRC_PUBLISHED = ["'self'", 'https:'];

const HANDOFF_META = 'webverse-handoff';

const isThisMachine = (hostname) => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

/** The service's address parsed, or null: https, or http on this machine, with no name, password or fragment in it. */
function serviceAddress(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && isThisMachine(url.hostname)))) return null;
  if (url.username !== '' || url.password !== '' || address.includes('#') || /["<>\s]/.test(address)) return null;
  return url;
}

/** The address of a page a service's line links to, as written, or null: https, with no name or password, and nothing that could not stand in an attribute. */
function linkedPage(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || /["<>&\s\u0000-\u001f]/.test(address)) return null;
  return address;
}

/** The longest name a service may be given. */
const MAX_NAME_LENGTH = 40;
/** The longest line a deployment may give for what a service does. */
const MAX_LINE_LENGTH = 200;

/**
 * The services a setting names. The setting is one service or several,
 * apart by `;` or a new line, each an address or `<name>=<address>`:
 *
 *   https://worlds.example/handoff
 *   Harbor=https://worlds.example/handoff; Other=https://other.example/in
 *
 * The name is what the page's menu calls the service; one given no name is
 * called by its site. The first is the one a visitor gets until they choose
 * another.
 *
 * A service may be followed by two lines of the deployment's own, apart by
 * `|`: what Get a link does there, and what the tick does there.
 *
 *   Harbor=https://worlds.example/handoff|Get a link puts it on Harbor, free.|Tick it and only people you name can come in.
 *
 * What a service costs, who can find a place on it and whether it can keep
 * one to a few people are that service's to promise, and the page has no
 * such words of its own. Without the first line the page says only where
 * the place is sent. Without the second it offers no tick for that service:
 * giving the line is how a deployment says the service takes one.
 *
 * After its lines a service may give the address of its terms, and of its
 * privacy policy, each said by name:
 *
 *   Harbor=https://worlds.example/handoff|Get a link puts it on Harbor.|terms=https://harbor.example/terms|privacy=https://harbor.example/privacy
 *
 * With its terms the page says, under Get a link, that getting one agrees
 * to them, and links to both. The terms are the service's own, so the page
 * says this only of a service whose deployment gave the address. Each is an
 * https address; a privacy policy is given only beside terms.
 *
 * Throws on an address that is not a service's, a name or a line that could
 * not stand in the page as plain text, terms or a privacy policy that are
 * not an https address, or the same address twice.
 */
function servicesOf(setting) {
  const services = [];
  for (const whole of setting.split(/[;\n]/).map((part) => part.trim()).filter((part) => part !== '')) {
    const parts = whole.split('|').map((part) => part.trim());
    // A part that begins `terms=` or `privacy=` is an address said by name; the rest are the service's lines, in order.
    const linked = { terms: '', privacy: '' };
    const lines = [];
    for (const part of parts.slice(1)) {
      const said = /^(terms|privacy)\s*=\s*(.*)$/i.exec(part);
      if (said === null) {
        lines.push(part);
        continue;
      }
      const what = said[1].toLowerCase();
      const page = linkedPage(said[2]);
      if (page === null) throw new Error(`WEBVERSE_HANDOFF gives a service ${what === 'terms' ? 'terms' : 'a privacy policy'} that the page cannot link to (an https address, with no name or password and nothing of " < > & or a space): ${said[2]}`);
      if (linked[what] !== '') throw new Error(`WEBVERSE_HANDOFF gives a service its ${what === 'terms' ? 'terms' : 'privacy policy'} twice: ${whole}`);
      linked[what] = page;
    }
    if (linked.privacy !== '' && linked.terms === '') throw new Error(`WEBVERSE_HANDOFF gives a service a privacy policy with no terms beside it, and the page shows one only with the other: ${whole}`);
    const [entry] = parts;
    const [says = '', tick = '', ...more] = lines;
    if (more.length > 0) throw new Error(`WEBVERSE_HANDOFF gives a service more than two lines after its address: ${whole}`);
    for (const line of [says, tick]) {
      if (line.length > MAX_LINE_LENGTH || /["<>&\u0000-\u001f]/.test(line)) {
        throw new Error(`WEBVERSE_HANDOFF gives a service a line the page cannot show as it is (at most ${MAX_LINE_LENGTH} characters, none of " < > &): ${line}`);
      }
    }
    // A name ends at the first `=` that comes before the address's scheme.
    const named = /^([^=]*?)\s*=\s*([a-z][a-z0-9+.-]*:.*)$/i.exec(entry);
    const name = named ? named[1].trim() : '';
    const address = named ? named[2].trim() : entry;
    const url = serviceAddress(address);
    if (url === null) throw new Error(`WEBVERSE_HANDOFF names something that is not a service's address (https, or http on this machine, with no name, password or fragment): ${address}`);
    if (name.length > MAX_NAME_LENGTH || /["<>&=\u0000-\u001f]/.test(name)) throw new Error(`WEBVERSE_HANDOFF gives a service a name the page cannot show as it is (at most ${MAX_NAME_LENGTH} characters, none of " < > & =): ${name}`);
    if (services.some((other) => other.url.href === url.href)) throw new Error(`WEBVERSE_HANDOFF names the same service twice: ${url.href}`);
    services.push({ name, url, says, tick, terms: linked.terms, privacy: linked.privacy });
  }
  return services;
}

/**
 * `html` (app.html) with the services `setting` names written into it, in
 * order, their origins the only places a form may go, and its referrer
 * policy `strict-origin`. Unchanged when `setting` is undefined or empty.
 * Throws on a setting that cannot be read (see `servicesOf`), or a page
 * that does not have the three lines to change: a page built wrong is
 * worse than a build that stops.
 */
export function withHandoffService(html, setting) {
  if (setting === undefined || setting.trim() === '') return html;
  const services = servicesOf(setting);
  if (services.length === 0) return html;
  const anchor = /(\n[ \t]*)<meta name="webverse-frames-domain"[^>]*>/.exec(html);
  // The directive as the policy has it, between two others: the same words in a comment are not it.
  const closed = "; form-action 'none';";
  if (anchor === null || !html.includes(closed) || !html.includes('<meta name="referrer" content="no-referrer" />')) {
    throw new Error('app.html does not have the lines a hand-over service is written into (the frames domain, form-action, the referrer policy)');
  }
  const metas = services
    .map(({ name, url, says, tick, terms, privacy }) => {
      const said = [['data-name', name], ['data-says', says], ['data-tick', tick], ['data-terms', terms], ['data-privacy', privacy]].map(([attr, text]) => (text === '' ? '' : ` ${attr}="${text}"`)).join('');
      return `${anchor[1]}<meta name="${HANDOFF_META}" content="${url.href}"${said} />`;
    })
    .join('');
  const wants = policyFor(services.map(({ url }) => url));
  return html
    .replace(anchor[0], `${anchor[0]}${metas}`)
    .replace(closed, `; form-action ${wants.formAction.join(' ')};`)
    .replace('<meta name="referrer" content="no-referrer" />', '<meta name="referrer" content="strict-origin" />');
}

/** This machine, on any port, in the clear: for a build made to be tried here. */
const THIS_MACHINE = ['http://127.0.0.1:*', 'http://localhost:*'];

/**
 * The two directives a page that hands worlds to `urls` has, exactly.
 *
 * A visitor may add a service of their own, which the page was not built
 * with, and a page cannot widen its own policy from script. So in the
 * markup a form may go to any https site as well as to the services named;
 * the page narrows that itself as it starts. It asks the services nothing.
 *
 * A build whose own service is on this machine in the clear is one made to
 * be tried here, and lets a form go to this machine as well. A
 * deployment's never does.
 */
function policyFor(urls) {
  const origins = [...new Set(urls.map((url) => url.origin))];
  const local = urls.some((url) => url.protocol === 'http:') ? THIS_MACHINE : [];
  return { formAction: ['https:', ...origins, ...local], connect: ["'self'"] };
}

/** The call that narrows the page's policy, as the entry module makes it. */
const NARROWING_CALL = /^narrowFormAction\s*\(/;

/**
 * True when `source`, the text of the page's entry module, narrows the
 * page's policy as its first statement: after its comments and its imports
 * are set aside, the first thing in it is the call that narrows, standing
 * by itself, and the page is built after it.
 */
export function entryNarrowsFirst(source) {
  const body = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^\s*import\b[^;]*;/gm, '')
    .trim();
  if (!NARROWING_CALL.test(body)) return false;
  const builds = body.indexOf('mountOuterPage(');
  return builds > 0;
}

/** The parts of the policy a hand-over never touches, and what each has to say. */
const FIXED = {
  'default-src': "'none'",
  'script-src': "'self'",
  'worker-src': "'self'",
  'style-src': "'self'",
  'font-src': "'self'",
  'base-uri': "'none'",
  // No markup or script is ever made from text: the page runs its own scripts only.
  'require-trusted-types-for': "'script'",
};

/** What a page says about handing worlds over: the services it names, its policy by directive, and its referrer policy. */
function read(html) {
  const meta = (name) => new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`).exec(html)?.[1];
  const services = [...html.matchAll(new RegExp(`<meta\\s+name="${HANDOFF_META}"\\s+content="([^"]*)"`, 'g'))].map((found) => found[1]);
  const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
  const directives = new Map(
    policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0] !== '')
      .map((d) => [d[0], d.slice(1)]),
  );
  return { services, directives, referrer: meta('referrer') };
}

/** The services a built page names, as addresses, in its order. */
export function namedServices(html) {
  return read(html).services;
}

const same = (said, wanted) => said !== undefined && said.length === wanted.length && wanted.every((source) => said.includes(source));

/**
 * What is wrong with `html` as a page that hands worlds over, one sentence
 * each; empty when it agrees with itself.
 *
 * A page that names no service lets no form leave and asks nobody but
 * itself for anything. A page that names some has exactly the two
 * directives `policyFor` gives for them, so every service it names can be
 * reached and nothing wider is let in, and does not hide where a form came
 * from. Either way the rest of the policy is as narrow as it was: scripts,
 * workers, styles and fonts are the page's own.
 */
export function policyProblems(html) {
  const said = read(html);
  const problems = [];
  for (const [directive, value] of Object.entries(FIXED)) {
    if (!same(said.directives.get(directive), [value])) {
      problems.push(`the page's policy must say ${directive} ${value} and nothing more (it says: ${(said.directives.get(directive) ?? []).join(' ') || 'nothing'})`);
    }
  }
  const formAction = said.directives.get('form-action');
  const connect = said.directives.get('connect-src');
  if (!same(connect, CONNECT_SRC) && !same(connect, CONNECT_SRC_PUBLISHED)) {
    problems.push(`the page asks for its own files and a world's start document and nothing else, so its policy must say exactly connect-src ${CONNECT_SRC.join(' ')}, or ${CONNECT_SRC_PUBLISHED.join(' ')} once published (it says: ${(connect ?? []).join(' ') || 'nothing'})`);
  }
  if (said.services.length === 0) {
    if (!same(formAction, ["'none'"])) problems.push("the page names no hand-over service, so its policy must say form-action 'none'");
    return problems;
  }
  const urls = said.services.map((address) => serviceAddress(address));
  const bad = said.services.filter((_, at) => urls[at] === null);
  if (bad.length > 0) return [...problems, ...bad.map((address) => `the page's hand-over service is not a service's address: ${address}`)];
  const wants = policyFor(urls);
  if (!same(formAction, wants.formAction)) {
    problems.push(`the page hands worlds to ${[...new Set(urls.map((url) => url.origin))].join(' and ')}, so its policy must say exactly form-action ${wants.formAction.join(' ')} (it says: ${(formAction ?? []).join(' ') || 'nothing'})`);
  }
  if (said.referrer === undefined || said.referrer === 'no-referrer') {
    problems.push('the page hands worlds to a service, so its referrer policy must not be no-referrer (strict-origin tells the service the page\'s origin and nothing more)');
  }
  return problems;
}

/** A frame address as the outer page reads it: a host (a name, not a number), with a port and a path when the pages are under a folder. */
const FRAMES_DOMAIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?(?:\/[A-Za-z0-9._~-]+)*\/?$/i;

/**
 * `html` (app.html) with the deployment's frame address and lobby written
 * over the ones it is written with: `WEBVERSE_STRAIGHTFOUR_DOMAIN` (the one host
 * every world is framed at, with a path for a folder; no scheme, no
 * wildcard) and `WEBVERSE_LOBBY` (an https address, or a path on the page's
 * own site). Unset, unchanged: this machine's frame address and the lobby
 * beside the page. Throws, naming the setting, on a value that is not one;
 * whether a frame address fits the site the page is published on is only
 * known there, and the page checks it itself (outerCore.ts `framesFitPage`).
 *
 * `WEBVERSE_BLENDER_ADDRESS` is where Blender's windows open: an https
 * folder address of their own, written as `<meta name="webverse-blender">`.
 * Those windows are pages with rights, which keep a visitor's file while it
 * converts, so the address is never StraightFour's host, where frames have
 * none, nor the page's own origin (known to the build when
 * `WEBVERSE_HOST_ORIGIN` is set; the page checks again where it runs).
 * Unset, the page names none and offers no Blender files.
 *
 * `WEBVERSE_SIGN_IN` is the sign-in the page offers in its menu
 * (src/outer/visitorSignIn.ts): the address of a service that tells the page
 * who its visitor is, an https address or http on this machine, written as
 * `<meta name="webverse-sign-in">`. Unset, the page offers no sign-in.
 *
 * `WEBVERSE_COUNT` is where the page counts the worlds opened in it
 * (src/outer/visitCount.ts): an https address, or http on this machine,
 * written as `<meta name="webverse-count">`. Unset, the page counts nothing.
 *
 * `WEBVERSE_WORLDS_FEED` is where the Worlds panel reads a list of worlds from
 * (src/outer/worldsPanel.ts): an https address, or http on this machine,
 * written as `<meta name="webverse-worlds-feed">`. Unset, the panel lists only
 * the page's own worlds.
 *
 * `WEBVERSE_PRIVACY` and `WEBVERSE_TERMS` are the deployment's privacy policy
 * and terms, which the menu links at its foot (src/outer/outerPolicy.ts): each
 * an https address, or http on this machine, written as
 * `<meta name="webverse-privacy">` and `<meta name="webverse-terms">`. The page
 * links only an https one. Unset, the menu links none.
 *
 * `WEBVERSE_SERVICES` names the files of the services the page shows
 * something of (src/outer/serviceFile.ts): https addresses apart by commas,
 * at most four, each once, written as one `<meta name="webverse-services">`.
 * The page asks for each after a world is in, and draws a service's name and
 * links from its file; a file's feed, privacy policy and terms then stand in
 * for the three settings above. Never in the clear, on this machine or off
 * it: what a file says is shown to visitors under a service's name. The
 * page's policy already lets it ask any https site, so naming a file widens
 * nothing. Unset, the page asks no service for a file and shows none.
 */
export function withOuterSettings(html, env) {
  let out = html;
  const frames = (env.WEBVERSE_STRAIGHTFOUR_DOMAIN ?? '').trim();
  if (frames !== '') {
    const host = frames.split(/[:/]/)[0] ?? '';
    if (!FRAMES_DOMAIN.test(frames) || /^\d+$/.test(host.split('.').pop() ?? '')) {
      throw new Error(`WEBVERSE_STRAIGHTFOUR_DOMAIN is not a host with an optional path (no scheme, no wildcard): ${frames}`);
    }
    out = replaceMeta(out, 'webverse-frames-domain', frames);
    // The page's policy frames that one host, over https, and no other: this machine's comes out.
    const hostAndPort = frames.split('/')[0];
    const framing = /(http-equiv="Content-Security-Policy"\s+content="[^"]*?)frame-src [^;"]*/;
    if (!framing.test(out)) throw new Error('app.html has no frame-src in its policy to write the frame address into');
    out = out.replace(framing, `$1frame-src https://${hostAndPort}`);
    // And it fetches a world's start document from any https site, never this machine in the clear.
    const connecting = /(http-equiv="Content-Security-Policy"\s+content="[^"]*?)connect-src [^;"]*/;
    if (!connecting.test(out)) throw new Error('app.html has no connect-src in its policy to narrow');
    out = out.replace(connecting, `$1connect-src ${CONNECT_SRC_PUBLISHED.join(' ')}`);
  }
  const lobby = (env.WEBVERSE_LOBBY ?? '').trim();
  if (lobby !== '') {
    if (/["<>&\s]/.test(lobby) || lobby.startsWith('//')) throw new Error(`WEBVERSE_LOBBY is not an address the page can carry: ${lobby}`);
    if (/^[a-z][a-z0-9+.-]*:/i.test(lobby)) {
      let url = null;
      try {
        url = new URL(lobby);
      } catch {
        // Not an address: refused below.
      }
      if (url === null || url.protocol !== 'https:') throw new Error(`WEBVERSE_LOBBY has to be an https address, or a path on the page's own site: ${lobby}`);
    }
    out = replaceMeta(out, 'webverse-lobby', lobby);
  }
  const blender = (env.WEBVERSE_BLENDER_ADDRESS ?? '').trim();
  if (blender !== '') out = withBlenderAddress(out, blender, frames, (env.WEBVERSE_HOST_ORIGIN ?? '').trim());
  const signIn = (env.WEBVERSE_SIGN_IN ?? '').trim();
  if (signIn !== '') out = withAddressMeta(out, 'WEBVERSE_SIGN_IN', 'webverse-sign-in', signIn);
  const count = (env.WEBVERSE_COUNT ?? '').trim();
  if (count !== '') out = withAddressMeta(out, 'WEBVERSE_COUNT', 'webverse-count', count);
  const feed = (env.WEBVERSE_WORLDS_FEED ?? '').trim();
  if (feed !== '') out = withAddressMeta(out, 'WEBVERSE_WORLDS_FEED', 'webverse-worlds-feed', feed);
  const privacy = (env.WEBVERSE_PRIVACY ?? '').trim();
  if (privacy !== '') out = withAddressMeta(out, 'WEBVERSE_PRIVACY', 'webverse-privacy', privacy);
  const terms = (env.WEBVERSE_TERMS ?? '').trim();
  if (terms !== '') out = withAddressMeta(out, 'WEBVERSE_TERMS', 'webverse-terms', terms);
  out = withServiceFiles(out, env.WEBVERSE_SERVICES ?? '');
  // A published page is given no worlds beside it (split-webverse-build.mjs): it names only worlds where worlds are.
  if (frames !== '') {
    if (lobby === '' || !/^https:/i.test(lobby)) {
      throw new Error('WEBVERSE_LOBBY has to be set to an https address for a published page: the worlds beside the page are not published with it');
    }
    out = replaceWorlds(out, worldsOf(env.WEBVERSE_WORLDS));
  }
  return out;
}

/** `html` naming `address` as where Blender's windows open, beside its frames domain. Throws, naming the setting, on an address the page could not use. */
function withBlenderAddress(html, address, frames, pageOrigin) {
  const bad = (why) => new Error(`WEBVERSE_BLENDER_ADDRESS ${why}: ${address}`);
  let url = null;
  try {
    url = new URL(address);
  } catch {
    // Not an address: refused below.
  }
  const local = url !== null && (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname === '127.0.0.1');
  if (url === null || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) throw bad('has to be an https folder address');
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || /["<>&\s]/.test(address) || address.includes('?') || address.includes('#')) {
    throw bad('has to be a folder address and nothing more (no name, password, query or fragment)');
  }
  if (frames !== '' && url.hostname === (frames.split(/[:/]/)[0] ?? '').toLowerCase()) {
    throw bad("is StraightFour's host, where frames have no rights: Blender's windows need an address of their own");
  }
  if (pageOrigin !== '' && url.origin === pageOrigin) throw bad("is the page's own origin: Blender's windows need an address of their own");
  const anchor = /(\n[ \t]*)<meta name="webverse-frames-domain"[^>]*>/.exec(html);
  if (anchor === null) throw new Error('app.html has no webverse-frames-domain line to write Blender\'s address beside');
  const folder = url.href.endsWith('/') ? url.href : `${url.href}/`;
  return html.replace(anchor[0], () => `${anchor[0]}${anchor[1]}<meta name="webverse-blender" content="${folder}" />`);
}

/** The most service files a build may name; the page reads no more (src/outer/serviceFile.ts, MAX_SERVICE_FILES). */
const MAX_SERVICE_FILES = 4;

/** `html` naming the service files in `setting`, beside its frames domain; unchanged when it names none. Throws, naming the setting, on anything but https addresses, each once, at most four. */
function withServiceFiles(html, setting) {
  const named = setting.split(',').map((part) => part.trim()).filter((part) => part !== '');
  if (named.length === 0) return html;
  const files = [];
  for (const address of named) {
    let url = null;
    try {
      url = new URL(address);
    } catch {
      // Not an address: refused below.
    }
    if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '' || address.includes('#') || /["<>&\s]/.test(address)) {
      throw new Error(`WEBVERSE_SERVICES has to be https addresses apart by commas, each with no name, password or fragment: ${address}`);
    }
    if (files.includes(url.href)) throw new Error(`WEBVERSE_SERVICES names the same file twice: ${url.href}`);
    files.push(url.href);
  }
  if (files.length > MAX_SERVICE_FILES) throw new Error(`WEBVERSE_SERVICES names ${files.length} files, and the page reads at most ${MAX_SERVICE_FILES}`);
  const anchor = /(\n[ \t]*)<meta name="webverse-frames-domain"[^>]*>/.exec(html);
  if (anchor === null) throw new Error('app.html has no webverse-frames-domain line to write WEBVERSE_SERVICES beside');
  return html.replace(anchor[0], () => `${anchor[0]}${anchor[1]}<meta name="webverse-services" content="${files.join(',')}" />`);
}

/** `html` with `address` as the `name` meta beside its frames domain. Throws, naming `setting`, on an address the page could not use: https, or http on this machine, with no name, password or fragment. */
function withAddressMeta(html, setting, name, address) {
  let url = null;
  try {
    url = new URL(address);
  } catch {
    // Not an address: refused below.
  }
  const ok = url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && isThisMachine(url.hostname)));
  if (!ok || url.username !== '' || url.password !== '' || url.hash !== '' || address.includes('#') || /["<>&\s]/.test(address)) {
    throw new Error(`${setting} has to be an https address, or http on this machine, with no name, password or fragment: ${address}`);
  }
  const anchor = /(\n[ \t]*)<meta name="webverse-frames-domain"[^>]*>/.exec(html);
  if (anchor === null) throw new Error(`app.html has no webverse-frames-domain line to write ${setting} beside`);
  return html.replace(anchor[0], () => `${anchor[0]}${anchor[1]}<meta name="${name}" content="${url.href}" />`);
}

/** The worlds a published page lists, from `WEBVERSE_WORLDS` (JSON); none when it is unset. Throws, naming it, on anything else. */
function worldsOf(raw) {
  const text = (raw ?? '').trim();
  if (text === '') return [];
  const bad = (why) => new Error(`WEBVERSE_WORLDS ${why}`);
  let list;
  try {
    list = JSON.parse(text);
  } catch {
    throw bad('is not JSON: a list of { "title", "url", "picture" }');
  }
  if (!Array.isArray(list)) throw bad('is not a list');
  const https = (value) => {
    try {
      return new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  };
  return list.map((w) => {
    if (w === null || typeof w !== 'object' || Array.isArray(w)) throw bad('holds something that is not a world');
    const keys = Object.keys(w);
    if (keys.some((k) => k !== 'title' && k !== 'url' && k !== 'picture')) throw bad(`holds a field other than title, url and picture: ${keys.join(', ')}`);
    if (typeof w.url !== 'string' || !https(w.url)) throw bad(`names a world that is not at an https address: ${String(w.url)}`);
    if (w.picture !== undefined && (typeof w.picture !== 'string' || !https(w.picture))) throw bad(`names a picture that is not at an https address: ${String(w.picture)}`);
    if (w.title !== undefined && (typeof w.title !== 'string' || /[<>&]/.test(w.title))) throw bad('has a title the page cannot carry as it is');
    return { ...(w.title !== undefined ? { title: w.title } : {}), url: w.url, ...(w.picture !== undefined ? { picture: w.picture } : {}) };
  });
}

function replaceWorlds(html, worlds) {
  const block = /(<script type="application\/json" id="webverse-worlds">)[\s\S]*?(<\/script>)/;
  if (!block.test(html)) throw new Error('app.html has no webverse-worlds list to write the setting into');
  return html.replace(block, (_, open, close) => `${open}${JSON.stringify(worlds)}${close}`);
}

function replaceMeta(html, name, content) {
  const meta = new RegExp(`<meta name="${name}" content="[^"]*"`);
  if (!meta.test(html)) throw new Error(`app.html has no ${name} line to write the setting into`);
  return html.replace(meta, `<meta name="${name}" content="${content}"`);
}
