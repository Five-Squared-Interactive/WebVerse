// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * loadWorld.
 *
 * fetch → detect → parse → return AND store the document model + parse
 * report. NOTHING here builds scene content: the scene builder consumes the
 * stored document, spawn and links; the shell presents the error surface.
 * Main-bundle code, zero Babylon imports.
 *
 * Detection (conformance A.1): a URL whose pathname ends `.veml`
 * (query/hash ignored) is treated as VEML; any other fetched document is
 * still accepted when its root element is <veml> — parseVeml performs the
 * root check either way, so detection only affects intent, never correctness.
 *
 * HTML dialect (conformance G.1): a `.html`/`.htm` URL OR a `text/html`
 * content-type routes to the HTML DIALECT front-end (parseVemlHtml) — parsed as
 * inert HTML, a world only if it contains ≥1 `veml-*` element (else a clear
 * "not a world document" error). EXTENSION wins over content-type (a `.veml`
 * served as text/html still takes the XML path). Both paths converge on the
 * SAME VemlDocument → the SAME scene build. The dialect's parser is
 * code-split: it is fetched the first time a document routes to it, so a
 * typical, XML world never downloads it.
 *
 * Self-boot (conformance G.7): the INLINE path — a running
 * world page hands the runtime its OWN serialized source (an HTML string, no
 * fetch). `parseInlineWorldDocument` runs the SAME inert
 * `parseVemlHtml` on that string and stores `lastResult` so observability is
 * uniform with the fetch path. This is a one-way parse of the document's own
 * source — no live-DOM traversal, no custom elements (G.4).
 */

import { isHtmlWorldUrl, mimeIsHtml, worldPointerInHtml } from './htmlRouting';
import { parseWorldText, readerUnavailable } from './parse40';
import type { VemlParseResult } from './parser';
import type { VemlDocument, VemlMeshEntity } from './documentModel';
import { IMPLEMENTED_SYNC_TYPES, selectSynchronization } from './syncSelection';

/** Does the URL's pathname (query/hash excluded) end in `.veml`? */
export function hasVemlExtension(url: string, base?: string): boolean {
  try {
    return new URL(url, base).pathname.toLowerCase().endsWith('.veml');
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Bare glTF model URLs load as implicit worlds (the Model Explorer direct
// path). Same routing precedence as the HTML dialect:
// extension is authoritative; content-type only decides for extensionless
// URLs. The synthesizer emits a plain 4.0-shaped VemlDocument, so the whole
// standard pipeline (registry, auto-frame spawn, grounding, capability
// report) runs unchanged — no bespoke scene building.
// ---------------------------------------------------------------------------

/** Does the URL's pathname end in `.glb`/`.gltf`? */
export function isModelWorldUrl(url: string, base?: string): boolean {
  try {
    const pathname = new URL(url, base).pathname.toLowerCase();
    return pathname.endsWith('.glb') || pathname.endsWith('.gltf');
  } catch {
    return false;
  }
}

/** Is the content-type a glTF model MIME (`model/gltf-binary`/`model/gltf+json`)? */
export function mimeIsModel(contentType: string | null): boolean {
  if (!contentType) return false;
  const mime = contentType.split(';')[0]?.trim().toLowerCase();
  return mime === 'model/gltf-binary' || mime === 'model/gltf+json';
}

/** The model filename stem — entity tag + world title (`chair.glb` → `chair`). */
function modelStem(url: string): string {
  try {
    const segments = new URL(url).pathname.split('/');
    const last = segments[segments.length - 1] ?? '';
    const stem = decodeURIComponent(last).replace(/\.(glb|gltf)$/i, '');
    return stem.length > 0 ? stem : 'model';
  } catch {
    return 'model';
  }
}

/**
 * Synthesize the implicit world around a bare model URL: one tagged asset at
 * origin, NO spawn (the spawn auto-frame chain frames the model, so a
 * model authored far from origin still frames), the shell's neutral
 * environment. The report records the synthesized nature as a diagnostic —
 * observability never pretends a document existed.
 */
export function synthesizeModelWorld(modelUrl: string): VemlParseResult {
  const tag = modelStem(modelUrl);
  const mesh: VemlMeshEntity = {
    type: 'mesh',
    tag,
    meshName: tag,
    meshResources: [{ raw: modelUrl, resolved: modelUrl }],
    children: [],
    placementSockets: [],
  };
  const document: VemlDocument = {
    declaredVersion: '4.0',
    metadata: {
      title: tag,
      capabilities: [],
      scripts: [],
      inputEvents: [],
      synchronizationServices: [],
    },
    environment: {
      background: undefined,
      spawn: undefined,
      entities: [mesh],
    },
  };
  return {
    ok: true,
    document,
    report: {
      url: modelUrl,
      declaredVersion: '4.0',
      errors: [],
      warnings: [
        {
          kind: 'diagnostic',
          name: 'veml:implicit-world:model-url',
          path: `implicit world synthesized around ${modelUrl} — no world document exists`,
        },
      ],
    },
  };
}

/**
 * Parse an HTML-dialect document, loading the dialect's chunk on first use.
 * A chunk that cannot be fetched (the viewer went offline) is reported like
 * any other failed fetch, never thrown.
 */
async function parseVemlHtml(htmlText: string, worldDocUrl: string): Promise<VemlParseResult> {
  let parse: (htmlText: string, worldDocUrl: string) => VemlParseResult;
  try {
    parse = await loadHtmlDialectParser();
  } catch (err) {
    return readerUnavailable('HTML world', worldDocUrl, err);
  }
  return parse(htmlText, worldDocUrl);
}

/**
 * The destructured import is what lets the bundler drop the chunk's other
 * exports; a whole-namespace import would ship all of them.
 */
async function loadHtmlDialectParser(): Promise<(htmlText: string, worldDocUrl: string) => VemlParseResult> {
  const { parseVemlHtml } = await import('./htmlDialect');
  return parseVemlHtml;
}

let lastResult: VemlParseResult | undefined;

/** The most recent loadWorld outcome (test/observability surface). */
export function lastParseResult(): VemlParseResult | undefined {
  return lastResult;
}

/**
 * Parse a VEML world from an HTML STRING already in hand (the
 * self-boot inline path: the running page serialized via
 * `document.documentElement.outerHTML`). No fetch: the runtime feeds the
 * document's OWN source to the inert HTML dialect parser. Stores `lastResult`
 * like `loadWorld` so `lastParseResult()` / `__webverse.lastParse` are uniform
 * across the fetch and inline paths. Never rejects (`parseVemlHtml`'s posture).
 */
export async function parseInlineWorldDocument(
  htmlText: string,
  worldDocUrl: string,
): Promise<VemlParseResult> {
  const result = await parseVemlHtml(htmlText, worldDocUrl);
  applySyncSelection(result);
  lastResult = result;
  return result;
}

/**
 * Decide which synchronization declaration this shell would use, and put
 * what it could not use into the report (§7).
 *
 * Deliberately here rather than in either parser: it is a decision about
 * what THIS shell implements, not about what the document says, and the
 * two XML dialects plus the HTML one would otherwise each need their own
 * copy of the rule.
 *
 * A group with no declaration of a type in `IMPLEMENTED_SYNC_TYPES` reports
 * "no usable declaration for this shell" and entities naming it stay
 * static. That is worth SAYING: otherwise a world declares its session and
 * gets silence back, with nothing to tell the author why.
 */
function applySyncSelection(result: VemlParseResult): void {
  if (!result.ok) return;
  const declared = result.document.metadata.synchronizationServices;
  if (declared.length === 0) return;
  const selection = selectSynchronization(declared, IMPLEMENTED_SYNC_TYPES);
  for (const w of selection.warnings) {
    result.report.warnings.push({
      kind: 'diagnostic',
      name: `veml:7-sync:${w.slug}`,
      path: w.detail,
    });
  }
}

/**
 * Fetch and parse a VEML world document.
 * Never rejects for document-level problems — all failures (network, HTTP
 * status, CORS, malformed XML, wrong root, unsupported namespace) land in
 * the returned report so the shell can present them.
 */
export async function loadWorld(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VemlParseResult> {
  // Resolve against the page so relative test/fixture URLs behave like links.
  let absoluteUrl = url;
  try {
    absoluteUrl = new URL(url, typeof document !== 'undefined' ? document.baseURI : undefined).href;
  } catch {
    // Leave as authored; fetch will surface the problem below.
  }

  // A bare model URL by EXTENSION synthesizes without any fetch — the
  // model itself streams later through buildWorld's byte pipeline (progress +
  // failure semantics), never twice.
  if (isModelWorldUrl(absoluteUrl)) {
    const synthesized = synthesizeModelWorld(absoluteUrl);
    lastResult = synthesized;
    return synthesized;
  }

  const result = await fetchWorldDocument(absoluteUrl, fetchImpl);
  applySyncSelection(result);
  lastResult = result;
  return result;
}

/**
 * The document's URL after a fetch of `requested`: the URL the response came
 * from (after any redirect), with the requested fragment, which a browser
 * never reports there, kept on it unless that URL names its own, as a
 * browser's redirect keeps it. The fragment is the visitor's (an entry point,
 * a place on a planet), so it must reach the world.
 */
export function responseUrlOf(requested: string, responseUrl: string | undefined): string {
  if (!responseUrl) return requested;
  if (responseUrl.includes('#')) return responseUrl;
  const hash = requested.indexOf('#');
  return hash < 0 ? responseUrl : responseUrl + requested.slice(hash);
}

/**
 * Fetch and parse one document at an absolute URL, with every failure in
 * the result. This is the step `loadWorld` wraps for the root; an included
 * document (§6.2) takes it alone, since a child neither picks the world's
 * synchronization nor becomes the last parse the debug surface shows.
 *
 * A world's PAGE is a world address too: the address people share for a
 * published world, and what a door in another world names, is the page
 * its boot script runs on, an HTML page with no `veml-*` element of its
 * own and a `<veml-world src>` pointer to the document. Reaching such a
 * page, this follows the pointer the way the page itself would, once:
 * a page that points at another page is not a world, and two pages
 * pointing at each other must end.
 */
export async function fetchWorldDocument(
  absoluteUrl: string,
  fetchImpl: typeof fetch = fetch,
  followPointer = true,
): Promise<VemlParseResult> {
  let result: VemlParseResult;
  try {
    const response = await fetchImpl(absoluteUrl);
    if (!response.ok) {
      result = {
        ok: false,
        report: {
          url: absoluteUrl,
          declaredVersion: null,
          errors: [
            {
              kind: 'fetch',
              phase: 'http',
              message: `Failed to fetch world document: HTTP ${response.status} ${response.statusText} for ${absoluteUrl}`,
              url: absoluteUrl,
            },
          ],
          warnings: [],
        },
      };
    } else {
      // Resolve against the POST-redirect URL when the platform provides it
      // (relative refs must follow the document, like a browser would);
      // parseVeml/parseVemlHtml never throw, so parse errors cannot be
      // misattributed to the fetch catch below.
      const docUrl = responseUrlOf(absoluteUrl, response.url);
      // An extensionless URL serving a model MIME synthesizes the
      // implicit world — the body is a binary model, never document text.
      // Extension (.veml/.html — and a post-redirect model extension) still
      // wins, mirroring the HTML-dialect precedence below.
      if (
        isModelWorldUrl(docUrl) ||
        (!hasVemlExtension(docUrl) &&
          !isHtmlWorldUrl(docUrl) &&
          mimeIsModel(response.headers.get('content-type')))
      ) {
        void response.body?.cancel?.();
        result = synthesizeModelWorld(docUrl);
      } else {
        const body = await response.text();
        // Extension is authoritative; content-type only decides for an
        // extensionless URL — so a `.veml` served as text/html still parses as
        // XML, and a `.html` always takes the dialect path.
        const isHtml =
          isHtmlWorldUrl(docUrl) ||
          (!hasVemlExtension(docUrl) && mimeIsHtml(response.headers.get('content-type')));
        // The XML path routes by the §1.4 discriminator:
        // 4.0 → packages/veml-parse; 3.0/3.1 → the legacy prototype parser.
        // A page that POINTS at a world is that world, as the boot script
        // reads its own page: the pointer wins over the page's markup. Read
        // before parsing, because a `<veml-world src>` is itself a veml-*
        // element and would otherwise parse as an empty world.
        const pointer = isHtml ? worldPointerInHtml(body) : null;
        if (pointer !== null) {
          let pointed: string | null = null;
          try {
            pointed = new URL(pointer, docUrl).href;
          } catch {
            // An unresolvable pointer is reported below like any other.
          }
          if (pointed && followPointer) return fetchWorldDocument(pointed, fetchImpl, false);
          // Pointed at from a page already, or unresolvable: a page that
          // points elsewhere is not a world's document, and the hop ends.
          result = {
            ok: false,
            report: {
              url: docUrl,
              declaredVersion: null,
              errors: [
                {
                  kind: 'not-veml',
                  message: `${docUrl} points at ${pointer} and is not itself a world document.`,
                  url: docUrl,
                },
              ],
              warnings: [],
            },
          };
        } else {
          result = isHtml ? await parseVemlHtml(body, docUrl) : await parseWorldText(body, docUrl);
        }
        // A `.veml` that came back as a WEB PAGE and then failed to
        // parse is almost never a damaged world. A dev server, and any static
        // host with SPA fallback, answers a missing file with 200 and its own
        // shell, so the shell dutifully parses HTML as XML and reports the
        // world as malformed. The two ways to reach it — a typo, and a deploy
        // that did not land — are both "there is nothing at this address".
        //
        // This changes no ROUTING. Extension still beats content-type, so a
        // `.veml` served as text/html that parses still loads as a world; the
        // diagnosis only replaces the message once parsing has already
        // failed. And it needs an explicit HTML content-type: a server that
        // sent none has told us nothing, and guessing there would relabel a
        // genuinely broken world as a missing one.
        if (!isHtml && !result.ok && mimeIsHtml(response.headers.get('content-type'))) {
          result = {
            ok: false,
            report: {
              ...result.report,
              errors: [
                {
                  kind: 'served-html',
                  message:
                    `${docUrl} served a web page, not a world document. ` +
                    'Nothing is published at that address — check the path, or that the ' +
                    'world was deployed where the viewer is looking.',
                  url: docUrl,
                },
                ...result.report.errors,
              ],
            },
          };
        }
      }
    }
  } catch (err) {
    // Network/CORS failures reject before a response exists.
    result = {
      ok: false,
      report: {
        url: absoluteUrl,
        declaredVersion: null,
        errors: [
          {
            kind: 'fetch',
            phase: 'network',
            message: `Failed to fetch world document at ${absoluteUrl}: ${
              err instanceof Error ? err.message : String(err)
            } (a cross-origin server must send CORS headers)`,
            url: absoluteUrl,
          },
        ],
        warnings: [],
      },
    };
  }
  return result;
}
