// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT
// @vitest-environment jsdom

// The picture taken of a place as the visitor gets a link for it: the view
// they have, asked of the frame that shows the place, written into the
// place as a file and named in its document as its preview. A place that
// already names a picture keeps its own, and a picture that is too big, or
// is not one, is not sent.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { askPicture, isPictureAsk, pictureAnswer, readPictureAnswer } from '../../src/import/pictureAsk';
import { PICTURE_MAX_BYTES, PICTURE_PATH, askForPicture, pictured } from '../../src/outer/publishPicture';
import { IMPORT_HANDOFF_TAG } from '../../src/import/importHandoff';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const text = (b: Uint8Array): string => new TextDecoder().decode(b);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const veml = (metadata: string): string => `<?xml version="1.0" encoding="utf-8"?>\n<veml xmlns="${NS}" version="4.0"><metadata>${metadata}</metadata><environment/></veml>`;
const world = (metadata: string, more: Array<{ path: string; bytes: Uint8Array }> = []) => ({
  title: 'Loft',
  files: [{ path: 'index.veml', bytes: bytes(veml(metadata)) }, { path: 'assets/model.glb', bytes: new Uint8Array(8) }, ...more],
});
const xml = window as unknown as { DOMParser: typeof DOMParser; XMLSerializer: typeof XMLSerializer };
const metadataOf = (doc: string): string[] => [...new DOMParser().parseFromString(doc, 'application/xml').documentElement.children[0]!.children].map((e) => e.localName);

afterEach(() => vi.useRealTimers());

describe('the picture, written into the place', () => {
  it('is one more file of the place, named in its document as its preview, where the schema has a preview', () => {
    const before = world('<title>Loft</title><description>A loft</description><author>Ada</author><capability>x</capability><script src="a.js"/>');
    const after = pictured(before, JPEG, xml)!;
    expect(after.files.map((f) => f.path)).toEqual(['index.veml', 'assets/model.glb', PICTURE_PATH]);
    expect(after.files[2]!.bytes).toBe(JPEG);
    const doc = text(after.files[0]!.bytes);
    expect(metadataOf(doc)).toEqual(['title', 'description', 'author', 'preview', 'capability', 'script']);
    expect(doc).toContain(`<preview src="${PICTURE_PATH}"/>`);
    expect(doc.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true);
    // The world it was given is not changed.
    expect(before.files).toHaveLength(2);
    expect(text(before.files[0]!.bytes)).not.toContain('preview');
    expect(PICTURE_PATH).toBe('thumbnail.jpg');
  });

  it('goes last when the document holds only what comes before a preview', () => {
    expect(metadataOf(text(pictured(world('<title>Loft</title>'), JPEG, xml)!.files[0]!.bytes))).toEqual(['title', 'preview']);
  });

  it('never replaces a picture the place already names, whatever that names', () => {
    for (const own of ['<preview src="cover.png"/>', '<preview src="https://elsewhere.example/p.jpg"/>', `<preview src="${PICTURE_PATH}"/>`]) {
      expect(pictured(world(`<title>Loft</title>${own}`), JPEG, xml), own).toBeNull();
    }
  });

  it('never writes over a file the place already has under that name', () => {
    expect(pictured(world('<title>Loft</title>', [{ path: PICTURE_PATH, bytes: bytes('theirs') }]), JPEG, xml)).toBeNull();
  });

  it('is not written when it is too big, empty, or not a JPEG by its bytes', () => {
    const big = new Uint8Array(PICTURE_MAX_BYTES + 1);
    big.set(JPEG);
    const most = new Uint8Array(PICTURE_MAX_BYTES);
    most.set(JPEG);
    expect(PICTURE_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(pictured(world('<title>Loft</title>'), big, xml)).toBeNull();
    expect(pictured(world('<title>Loft</title>'), most, xml)).not.toBeNull();
    expect(pictured(world('<title>Loft</title>'), new Uint8Array(0), xml)).toBeNull();
    expect(pictured(world('<title>Loft</title>'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), xml)).toBeNull();
  });

  it('leaves alone a document it cannot read, or one that is not a world with a title to come after', () => {
    for (const doc of ['<veml><metadata><title>a', '<html/>', '<veml/>', '<veml><metadata/></veml>']) {
      expect(pictured({ title: 't', files: [{ path: 'index.veml', bytes: bytes(doc) }] }, JPEG, xml), doc).toBeNull();
    }
    expect(pictured({ title: 't', files: [{ path: 'assets/model.glb', bytes: JPEG }] }, JPEG, xml)).toBeNull();
  });
});

describe('asking the frame for a picture', () => {
  it('is a question only the frame for a file knows, answered with the bytes or with none', () => {
    expect(askPicture()).toEqual({ [IMPORT_HANDOFF_TAG]: 1, ask: 'picture' });
    expect(isPictureAsk(askPicture())).toBe(true);
    for (const not of [null, 7, {}, { [IMPORT_HANDOFF_TAG]: 1, ask: 'pose' }, { [IMPORT_HANDOFF_TAG]: 2, ask: 'picture' }, { ask: 'picture' }]) expect(isPictureAsk(not)).toBe(false);
    expect(readPictureAnswer(pictureAnswer(JPEG))).toBe(JPEG);
    expect(readPictureAnswer(pictureAnswer(null))).toBeNull();
    for (const not of [null, 7, {}, { [IMPORT_HANDOFF_TAG]: 1 }, { [IMPORT_HANDOFF_TAG]: 1, pose: null }, { [IMPORT_HANDOFF_TAG]: 2, picture: JPEG }]) expect(readPictureAnswer(not)).toBeUndefined();
    // Bytes or none: anything else in an answer is no picture.
    expect(readPictureAnswer({ [IMPORT_HANDOFF_TAG]: 1, picture: 'data:image/jpeg;base64,AAAA' })).toBeNull();
    const hostile = new Proxy({}, { get() { throw new Error('no'); } });
    expect(isPictureAsk(hostile)).toBe(false);
    expect(readPictureAnswer(hostile)).toBeUndefined();
  });

  it('posts the question once and resolves with the first answer; nothing else it hears is an answer', async () => {
    const posted: unknown[] = [];
    const asked = askForPicture((message) => void posted.push(message), window, 1000);
    expect(posted).toEqual([askPicture()]);
    expect(asked.heard({ [IMPORT_HANDOFF_TAG]: 1, pose: null })).toBe(false);
    expect(asked.heard(pictureAnswer(JPEG))).toBe(true);
    expect(await asked.picture).toBe(JPEG);
  });

  it('gives up with no picture when the frame does not answer in time, or says it has none', async () => {
    vi.useFakeTimers();
    const silent = askForPicture(() => undefined, window, 1000);
    vi.advanceTimersByTime(1001);
    expect(await silent.picture).toBeNull();
    // An answer after that is heard as one, and changes nothing.
    expect(silent.heard(pictureAnswer(JPEG))).toBe(true);
    const none = askForPicture(() => undefined, window, 1000);
    none.heard(pictureAnswer(null));
    expect(await none.picture).toBeNull();
    const broken = askForPicture(() => { throw new Error('gone'); }, window, 1000);
    expect(await broken.picture).toBeNull();
  });
});

describe('the view as a picture small enough to send', () => {
  it('is a JPEG at a card\'s shape, and nothing when the engine has none or it comes out too big', async () => {
    const shots: Array<[unknown, unknown, unknown]> = [];
    let next: Blob | null = new Blob([JPEG], { type: 'image/jpeg' });
    vi.doMock('../../src/scene/placements/worldPicture', () => ({
      shootView: async (scene: unknown, type: unknown, quality: unknown) => {
        shots.push([scene, type, quality]);
        return next;
      },
    }));
    const { viewPicture } = await import('../../src/import/viewPicture');
    const scene = {} as never;
    expect(await viewPicture(scene)).toEqual(JPEG);
    expect(shots[0]![0]).toBe(scene);
    expect(shots[0]![1]).toBe('image/jpeg');
    expect(shots[0]![2]).toBeGreaterThan(0.5);
    expect(shots[0]![2]).toBeLessThan(1);
    next = null;
    expect(await viewPicture(scene)).toBeNull();
    next = new Blob([new Uint8Array(2 * 1024 * 1024 + 1)]);
    expect(await viewPicture(scene)).toBeNull();
    vi.doUnmock('../../src/scene/placements/worldPicture');
  });
});
