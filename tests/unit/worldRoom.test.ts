// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The room a world made in the tab is. The shell's deployment says where
 * rooms meet (`rooms.address` in webverse.config.json, beside its sign-in);
 * each world made here gets a name of its own, so the people who open its
 * address meet each other and nobody else. A deployment that names no
 * meeting place makes worlds with no room, as before.
 */
import { describe, expect, it } from 'vitest';
import { newRoomName, readShellRooms, roomForNewWorld } from '../../src/import/worldRoom';

const SHELL_BASE = 'https://shell.example/app/';

const answering = (body: unknown, ok = true) => {
  const asked: string[] = [];
  const fetchImpl = async (url: string): Promise<Response> => {
    asked.push(url);
    return { ok, json: async () => body } as Response;
  };
  return { asked, fetchImpl };
};

/** Fills with a counter, so two names made in a row differ and each is known. */
const counting = () => {
  let n = 0;
  return (bytes: Uint8Array): void => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = n++ & 0xff;
  };
};

describe('readShellRooms: where the deployment says rooms meet', () => {
  it('takes a secure address', () => {
    expect(readShellRooms({ rooms: { address: 'wss://meet.example/' } })).toBe('wss://meet.example/');
    expect(readShellRooms({ rooms: { address: 'wss://meet.example' } })).toBe('wss://meet.example/');
  });

  it('takes an address in clear only on this machine', () => {
    expect(readShellRooms({ rooms: { address: 'ws://127.0.0.1:8790/' } })).toBe('ws://127.0.0.1:8790/');
    expect(readShellRooms({ rooms: { address: 'ws://localhost:8790/' } })).toBe('ws://localhost:8790/');
    expect(readShellRooms({ rooms: { address: 'ws://meet.example/' } })).toBeNull();
  });

  it('is null for anything that is not a socket address, and for a deployment that names none', () => {
    for (const json of [null, undefined, 7, {}, { rooms: null }, { rooms: {} }, { rooms: { address: 7 } }, { rooms: { address: '' } }, { rooms: { address: 'https://meet.example/' } }, { rooms: { address: 'not an address' } }]) {
      expect(readShellRooms(json), JSON.stringify(json)).toBeNull();
    }
  });
});

describe('newRoomName: a name of its own for each world', () => {
  it('is room- and sixteen hex digits, from the random bytes it is given', () => {
    expect(newRoomName(counting())).toBe('room-0001020304050607');
  });

  it('differs from one world to the next', () => {
    const names = new Set(Array.from({ length: 50 }, () => newRoomName()));
    expect(names.size).toBe(50);
    for (const name of names) expect(name).toMatch(/^room-[0-9a-f]{16}$/);
  });
});

describe('roomForNewWorld: what the converter is told', () => {
  it('reads the config beside the shell and names the meeting place and a new room', async () => {
    const { asked, fetchImpl } = answering({ rooms: { address: 'wss://meet.example/' } });
    expect(await roomForNewWorld(SHELL_BASE, fetchImpl, counting())).toEqual({ sync: 'wss://meet.example/', session: 'room-0001020304050607' });
    expect(asked).toEqual(['https://shell.example/app/webverse.config.json']);
  });

  it('gives each world its own room', async () => {
    const { fetchImpl } = answering({ rooms: { address: 'wss://meet.example/' } });
    const a = await roomForNewWorld(SHELL_BASE, fetchImpl);
    const b = await roomForNewWorld(SHELL_BASE, fetchImpl);
    expect(a.session).not.toBe(b.session);
  });

  it('names nothing when the deployment names no meeting place, has no config, or cannot be reached', async () => {
    expect(await roomForNewWorld(SHELL_BASE, answering({ publish: { endpoint: 'https://worlds.example' } }).fetchImpl)).toEqual({});
    expect(await roomForNewWorld(SHELL_BASE, answering({ rooms: { address: 'wss://meet.example/' } }, false).fetchImpl)).toEqual({});
    expect(
      await roomForNewWorld(SHELL_BASE, async () => {
        throw new Error('offline');
      }),
    ).toEqual({});
  });
});
