// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Asking a room where things were left. A room whose welcome says its
 * snapshot is `ops` answers that question; one whose welcome names a URL
 * has said it will not (the document at the URL is all a joiner gets), and
 * answers the question with a notice that it was not one to ask. So the
 * question is put only to a room that takes it.
 */
import { describe, expect, it } from 'vitest';
import type { ClientEvent } from '@fivesqd/worldsync/client';
import { createEntityShare } from '../../src/net/entityShare';

function share() {
  const asked: string[] = [];
  const sent: string[] = [];
  const s = createEntityShare({
    entities: [],
    client: {
      submit: () => null,
      leaseTake: () => null,
      leaseRefresh: () => null,
      leaseRelease: () => null,
      snapshotRequest: (rid: string) => {
        asked.push(rid);
        return `snapshot/request ${rid}`;
      },
      member: () => 2,
    },
    send: (text) => void sent.push(text),
    now: () => 0,
  });
  return { s, asked, sent };
}
const welcomed = (snapshotFrom: string): ClientEvent => ({ kind: 'welcomed', session: 'room', member: 2, epoch: 1, worldSeq: 0, snapshotFrom, roster: [] });

describe('asking a room where things were left', () => {
  it('a room that keeps where things are (`ops`) is asked, once a welcome', () => {
    const { s, asked, sent } = share();
    s.receive([welcomed('ops')]);
    expect(asked).toHaveLength(1);
    expect(sent).toEqual([`snapshot/request ${asked[0]}`]);
  });

  it('a room whose snapshot is a document is not asked: it has said the document is all there is', () => {
    const { s, asked, sent } = share();
    s.receive([welcomed('https://worlds.example/w/index.veml')]);
    expect(asked).toEqual([]);
    expect(sent).toEqual([]);
  });
});
