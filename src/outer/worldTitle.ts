// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The name a visitor gives their world, written into the world itself.
 *
 * A world's name is the title in its own document, and that is what every
 * page that opens it shows. A world made from a file starts with the
 * file's name there. When the visitor gives it another before getting a
 * link, the document is given that title, so the place is called what they
 * called it wherever it is opened, and not only on the card that said so.
 *
 * The document is read as XML, its title set as text (so whatever was
 * typed is escaped by the writer, never pasted in), and written back. A
 * document that cannot be read is left exactly as it was: the world is
 * still handed on, under its old title.
 *
 * Pure but for the browser's own XML reader and writer, which are handed
 * in. Nothing is fetched and no script runs: the document is parsed as
 * data and never put in a page.
 */

/** A world as the page holds it: a title and the folder's files. */
export interface TitledWorld<F extends { path: string; bytes: Uint8Array }> {
  title: string;
  files: readonly F[];
}

/** The browser's XML reader and writer. */
export interface XmlTools {
  DOMParser: typeof DOMParser;
  XMLSerializer: typeof XMLSerializer;
}

const DOCUMENT = 'index.veml';
const DECLARATION = /^\s*<\?xml[^>]*\?>/;

/** `text` with its title set to `name`, or null when it is not a world document that can be read. */
function retitled(text: string, name: string, xml: XmlTools): string | null {
  let doc: Document;
  try {
    doc = new xml.DOMParser().parseFromString(text, 'application/xml');
  } catch {
    return null;
  }
  const root = doc.documentElement;
  if (!root || root.localName !== 'veml' || doc.getElementsByTagName('parsererror').length > 0) return null;
  const child = (parent: Element, tag: string): Element | null => [...parent.children].find((node) => node.localName === tag) ?? null;
  const make = (tag: string): Element => doc.createElementNS(root.namespaceURI, tag);
  let metadata = child(root, 'metadata');
  if (metadata === null) {
    metadata = make('metadata');
    root.insertBefore(metadata, root.firstChild);
  }
  let title = child(metadata, 'title');
  if (title === null) {
    title = make('title');
    metadata.insertBefore(title, metadata.firstChild);
  }
  title.textContent = name;
  const written = new xml.XMLSerializer().serializeToString(doc);
  // The writer leaves the declaration out; a document that opened with one keeps it.
  const declared = DECLARATION.exec(text)?.[0];
  return declared !== undefined && !DECLARATION.test(written) ? `${declared.trim()}\n${written}` : written;
}

/**
 * `world` under `name`: the same files, with the title in its document set
 * to `name`. The world given is not changed. With an empty name, no
 * document, or one that cannot be read, the world comes back as it was.
 */
export function named<F extends { path: string; bytes: Uint8Array }>(world: TitledWorld<F>, name: string, xml: XmlTools): TitledWorld<F> {
  const title = name.replace(/\s+/g, ' ').trim();
  const at = world.files.findIndex((file) => file.path === DOCUMENT);
  if (title === '' || at < 0) return world;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(world.files[at]!.bytes);
  } catch {
    return world;
  }
  const written = retitled(text, title, xml);
  if (written === null) return world;
  const files = world.files.slice();
  files[at] = { ...world.files[at]!, bytes: new TextEncoder().encode(written) };
  return { ...world, title, files };
}
