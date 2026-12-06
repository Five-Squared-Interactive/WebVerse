// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The client's own page as a deployment builds it.
 *
 * Two settings a deployment gives as build settings, since a publish that
 * replaces the page wholesale leaves no source of its own to edit:
 *
 *  - `WEBVERSE_WORLD_ORIGINS`: the origins the page opens worlds from,
 *    separated by spaces or commas, or `*` for any. Unset, the page opens
 *    worlds from its own origin only. Written as the page's
 *    `webverse-world-origins` meta, which the client already reads
 *    (src/net/worldRequests.ts).
 *  - `WEBVERSE_HOME_WORLD`: the world the page opens when its address names
 *    none: an https address, or a path on the page's own site. Unset, such a
 *    page shows its empty scene. An address on another site has to be on
 *    the listed origins.
 *
 * Either set wrongly fails the build. They go into the client's own page
 * only: the framed pages are made from it before they go in, and open by
 * their own rule. The open client names no host; the addresses are the
 * deployment's.
 */

export const WORLD_ORIGINS_META = 'webverse-world-origins';
export const HOME_WORLD_META = 'webverse-home-world';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An origin written exactly, over https (or in clear on this machine); null when `entry` is not one. */
function exactOrigin(entry) {
  let url;
  try {
    url = new URL(entry);
  } catch {
    return null;
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  return secure && url.origin === entry.replace(/\/$/, '') ? url.origin : null;
}

/** The settings in `env`, checked; throws, naming the setting, when one is not what it should be. */
export function singlePageSettings(env) {
  const rawOrigins = (env.WEBVERSE_WORLD_ORIGINS ?? '').trim();
  let origins = null;
  if (rawOrigins !== '') {
    origins = [];
    for (const entry of rawOrigins.split(/[\s,]+/).filter(Boolean)) {
      const origin = entry === '*' ? '*' : exactOrigin(entry);
      if (origin === null) throw new Error(`WEBVERSE_WORLD_ORIGINS lists something that is not an origin (scheme, host and port, nothing more): ${entry}`);
      origins.push(origin);
    }
  }
  const rawHome = (env.WEBVERSE_HOME_WORLD ?? '').trim();
  let home = null;
  if (rawHome !== '') {
    if (/["<>&\s]/.test(rawHome) || rawHome.startsWith('//')) throw new Error(`WEBVERSE_HOME_WORLD is not an address the page can carry: ${rawHome}`);
    if (/^[a-z][a-z0-9+.-]*:/i.test(rawHome)) {
      let url;
      try {
        url = new URL(rawHome);
      } catch {
        throw new Error(`WEBVERSE_HOME_WORLD is not an address: ${rawHome}`);
      }
      if (url.protocol !== 'https:') throw new Error(`WEBVERSE_HOME_WORLD has to be an https address, or a path on the page's own site: ${rawHome}`);
      if (!(origins ?? []).some((each) => each === '*' || each === url.origin)) {
        throw new Error(`WEBVERSE_HOME_WORLD is on ${url.origin}, which the page does not open worlds from: add ${url.origin} to WEBVERSE_WORLD_ORIGINS`);
      }
    }
    home = rawHome;
  }
  // `*` is kept for a page on an origin with nothing to steal; whoever builds with it is told what it means.
  const warnings = (origins ?? []).includes('*')
    ? [
        "WEBVERSE_WORLD_ORIGINS is *: this page opens a world from any site, and every world it opens runs on this page's own origin. " +
          'It must not be used for a page whose origin has a sign-in, cookies or account pages.',
      ]
    : [];
  return { origins, home, warnings };
}

/** `html` with the settings in `env` written into its head; unchanged when neither is set. */
export function withSinglePageSettings(html, env) {
  const { origins, home } = singlePageSettings(env);
  const lines = [
    ...(origins === null ? [] : [`<meta name="${WORLD_ORIGINS_META}" content="${origins.join(' ')}" />`]),
    ...(home === null ? [] : [`<meta name="${HOME_WORLD_META}" content="${home}" />`]),
  ];
  if (lines.length === 0) return html;
  if (!html.includes('<head>')) throw new Error('the client page has no <head> to write its settings into');
  return html.replace('<head>', `<head>\n    ${lines.join('\n    ')}`);
}
