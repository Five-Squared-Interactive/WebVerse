// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The picture a place gets as the visitor gets a link for it (fetched with
 * the hand-over, never at the page's start).
 *
 * A place made from a file has no picture, so its card in a list and its
 * link pasted in a chat show none. When the visitor presses Get a link the
 * page asks the frame showing the place for the view they have
 * (`askForPicture`), and when the form is built the picture is written
 * into the place (`pictured`): one more file, named in the document as its
 * preview, which is where a card looks.
 *
 * What it will not do:
 *
 *  - replace a picture: a document that names a preview, or a place that
 *    already has a file under the picture's name, is left as it is;
 *  - wait long: a frame that does not answer is not waited on, and the
 *    place goes without a picture;
 *  - send what a service would refuse: more than 2 MB, or bytes that are
 *    not a JPEG.
 *
 * A place only some people may see gets no picture at all; the page does
 * not ask for one (outerPage.ts).
 */
import { askPicture, readPictureAnswer } from '../import/pictureAsk';
import { PICTURE_PATH, type HandoverWorld } from './handoff';
import type { XmlTools } from './worldTitle';

export { PICTURE_PATH };
/** The most a service takes for a world's picture. */
export const PICTURE_MAX_BYTES = 2 * 1024 * 1024;

const DOCUMENT = 'index.veml';
const DECLARATION = /^\s*<\?xml[^>]*\?>/;
/** What a document's metadata holds before its preview, in the schema's order. */
const BEFORE_PREVIEW = ['title', 'description', 'author'];

/**
 * Asks for a picture by `post` and waits at most `waitMs` for the answer.
 * `heard` is handed everything the frame says meanwhile, and says whether
 * it was an answer. `picture` resolves once, with the bytes or with null.
 */
export function askForPicture(
  post: (message: unknown) => void,
  win: { setTimeout(fn: () => void, ms: number): number; clearTimeout(id: number): void },
  waitMs: number,
): { heard(data: unknown): boolean; picture: Promise<Uint8Array | null> } {
  let settle: (picture: Uint8Array | null) => void = () => undefined;
  const picture = new Promise<Uint8Array | null>((done) => {
    const wait = win.setTimeout(() => done(null), waitMs);
    settle = (bytes) => {
      win.clearTimeout(wait);
      done(bytes);
    };
  });
  try {
    post(askPicture());
  } catch {
    settle(null);
  }
  return {
    heard: (data) => {
      const answer = readPictureAnswer(data);
      if (answer === undefined) return false;
      settle(answer);
      return true;
    },
    picture,
  };
}

/** How long the frame is waited on for its picture, in ms, unless the caller says. */
const WAIT_MS = 4000;

/**
 * The picture, asked for and waited on. While it waits, `hearWith` is given
 * the function that hears the frame's answer, and null once it is over.
 * Never rejects: a frame that gives none in time resolves null.
 */
export async function takePicture(
  post: (message: unknown) => void,
  win: { setTimeout(fn: () => void, ms: number): number; clearTimeout(id: number): void },
  waitMs: number | undefined,
  hearWith: (heard: ((data: unknown) => boolean) | null) => void,
): Promise<Uint8Array | null> {
  const asked = askForPicture(post, win, waitMs ?? WAIT_MS);
  hearWith(asked.heard);
  try {
    return await asked.picture;
  } finally {
    hearWith(null);
  }
}

/** `text` with a preview naming the picture, or null when it is not a world document that can take one. */
function withPreview(text: string, xml: XmlTools): string | null {
  let doc: Document;
  try {
    doc = new xml.DOMParser().parseFromString(text, 'application/xml');
  } catch {
    return null;
  }
  const root = doc.documentElement;
  if (!root || root.localName !== 'veml' || doc.getElementsByTagName('parsererror').length > 0) return null;
  const metadata = [...root.children].find((node) => node.localName === 'metadata');
  if (metadata === undefined) return null;
  const held = [...metadata.children];
  // A place with a picture of its own keeps it. One with no title is not a document a preview can be placed in.
  if (held.some((node) => node.localName === 'preview') || !held.some((node) => node.localName === 'title')) return null;
  const preview = doc.createElementNS(root.namespaceURI, 'preview');
  preview.setAttribute('src', PICTURE_PATH);
  metadata.insertBefore(preview, held.find((node) => !BEFORE_PREVIEW.includes(node.localName)) ?? null);
  const written = new xml.XMLSerializer().serializeToString(doc);
  // The writer leaves the declaration out; a document that opened with one keeps it.
  const declared = DECLARATION.exec(text)?.[0];
  return declared !== undefined && !DECLARATION.test(written) ? `${declared.trim()}\n${written}` : written;
}

/**
 * `world` with `picture` as a file of it and its document naming that file
 * as its preview. The world given is not changed. Null, and the world goes
 * as it is, when the picture is not one to send or the place is not one to
 * give it to.
 */
export function pictured(world: HandoverWorld, picture: Uint8Array | undefined, xml: XmlTools): HandoverWorld | null {
  if (picture === undefined || picture.byteLength === 0 || picture.byteLength > PICTURE_MAX_BYTES || picture[0] !== 0xff || picture[1] !== 0xd8 || picture[2] !== 0xff) return null;
  if (world.files.some((file) => file.path === PICTURE_PATH)) return null;
  const at = world.files.findIndex((file) => file.path === DOCUMENT);
  if (at < 0) return null;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(world.files[at]!.bytes);
  } catch {
    return null;
  }
  const written = withPreview(text, xml);
  if (written === null) return null;
  const files = world.files.slice();
  files[at] = { path: DOCUMENT, bytes: new TextEncoder().encode(written) };
  files.push({ path: PICTURE_PATH, bytes: picture });
  return { title: world.title, files };
}
