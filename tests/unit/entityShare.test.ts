// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Sharing moving things (VEML 4.0 §7): tabs, each its own NullEngine scene and
 * WorldSync client, seated in one real authority, with the clock turned by
 * hand.
 *
 *  1  What one tab moves, the others see move, smoothed, to where it went.
 *  2  One mover at a time. While one tab moves a thing the others may not:
 *     their own moves are refused before they touch it, so it never flickers,
 *     and the place they show is only the mover's. Two 2 s after the mover
 *     stops, it lets go, and another tab may move it.
 *  3  Two tabs that start moving the same thing together: one is granted it,
 *     and the other ends up showing the winner's place, its moves refused.
 *  4  A visitor who joins later sees where everything is now, at once.
 *  5  A body another tab is moving follows its moves instead of this tab's
 *     simulation, and is given back when they stop.
 *  6  A floor another tab is moving carries a rider on this tab: the rider
 *     moves with it, frame by frame, without judder or sliding off.
 *  7  No more than the authority's allowance of writes a second, however many
 *     things one tab moves.
 */
import { describe, expect, it } from 'vitest';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { createAuthority, type Authority } from '@fivesqd/worldsync';
import { encodeFrame } from '@fivesqd/worldsync';
import { createClient, type Client } from '@fivesqd/worldsync/client';
import { createFirstPersonController } from '../../src/controller/firstPersonController';
import type { LocomotionInputSource } from '../../src/input/desktopInput';
import { createEntityShare, SHARE_RELEASE_AFTER_MS, SHARE_SEND_EVERY_MS, type EntityShare } from '../../src/net/entityShare';

const FRAME_MS = 1000 / 60;

interface Tab {
  name: string;
  scene: Scene;
  tram: Mesh;
  client: Client;
  share: EntityShare;
  followed: Array<[string, boolean]>;
  walk: Set<AbstractMesh>;
}

function room(): { authority: Authority; clock: { t: number }; tabs: Tab[]; join(name: string, extra?: string[]): Tab; frame(n?: number): void } {
  let n = 0;
  const clock = { t: 0 };
  const authority = createAuthority({
    session: 'street',
    snapshotFrom: 'ops',
    host: {
      capabilities: { now: () => clock.t, nonce: () => `n${(n += 1)}` },
      verifyPrincipal: (c: unknown) => (typeof c === 'string' && c.length > 0 ? { principal: c, individuates: true } : null),
    },
  });
  authority.start();
  const tabs: Tab[] = [];
  const deliver = (from: string, text: string | null): void => {
    if (text === null) return;
    for (const e of authority.deliver(from, text)) {
      if (!('frame' in e) || e.frame === undefined) continue;
      const to = (e as { to?: string }).to;
      for (const tab of tabs) if (to === undefined || to === tab.name) tab.share.receive(tab.client.receive(encodeFrame(e.frame)));
    }
  };
  const join = (name: string, extra: string[] = []): Tab => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const tram = CreateBox(`tram:${name}`, { width: 4, height: 1, depth: 10 }, scene);
    tram.position.set(0, -0.5, 0);
    tram.checkCollisions = true;
    tram.computeWorldMatrix(true);
    const things = [{ key: 'tram', id: 'tram', node: tram }];
    for (const key of extra) {
      const box = CreateBox(`${key}:${name}`, { size: 1 }, scene);
      box.position.set(0, 0.5, 20);
      things.push({ key, id: key, node: box });
    }
    const client = createClient({ credential: name });
    const followed: Array<[string, boolean]> = [];
    const tab: Tab = {
      name,
      scene,
      tram,
      client,
      followed,
      walk: new Set<AbstractMesh>([tram]),
      share: createEntityShare({
        entities: things,
        client,
        send: (text) => deliver(name, text),
        now: () => clock.t,
        physics: { followRemote: (id, on) => void followed.push([id, on]) },
      }),
    };
    tabs.push(tab);
    deliver(name, client.hello());
    return tab;
  };
  const frame = (count = 1): void => {
    for (let i = 0; i < count; i++) {
      clock.t += FRAME_MS;
      for (const tab of tabs) tab.share.tick(FRAME_MS);
    }
  };
  return { authority, clock, tabs, join, frame };
}

/** Moves `tab`'s tram the way a script does: only if the gate lets it. */
function scriptMove(tab: Tab, x: number): boolean {
  if (!tab.share.mayMove('tram')) return false;
  tab.tram.position.x = x;
  tab.tram.computeWorldMatrix(true);
  return true;
}

describe('what one tab moves, the others see (test 1)', () => {
  it('follows the mover, smoothed, to where it stopped', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    for (let i = 1; i <= 60; i++) {
      expect(scriptMove(ann, i * 0.1)).toBe(true);
      r.frame();
    }
    // It rests where it stopped within a second and a half: it first waits out writes a busy page might be holding back.
    r.frame(90);
    expect(bob.tram.position.x).toBeCloseTo(6, 2);
  });
});

describe('one mover at a time (test 2)', () => {
  it('refuses the others before their moves touch it, and lets go 2 s after the mover stops', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    const seen: number[] = [];
    for (let i = 1; i <= 60; i++) {
      scriptMove(ann, i * 0.1);
      r.frame();
      // Bob's script keeps trying to put it somewhere else entirely.
      if (i > 10) expect(scriptMove(bob, -50)).toBe(false);
      seen.push(bob.tram.position.x);
    }
    // Bob's tram only ever showed Ann's moves: never near -50, never going back.
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]! - 1e-9);

    // Ann stops; until she has been still for the release time, Bob still may not.
    r.frame(Math.floor((SHARE_RELEASE_AFTER_MS * 0.5) / FRAME_MS));
    expect(bob.share.mayMove('tram')).toBe(false);
    r.frame(Math.ceil((SHARE_RELEASE_AFTER_MS + 1500) / FRAME_MS));
    expect(bob.share.mayMove('tram')).toBe(true);
    for (let i = 1; i <= 30; i++) {
      expect(scriptMove(bob, 6 - i * 0.1)).toBe(true);
      r.frame();
    }
    // It rests where it stopped within a second and a half: it first waits out writes a busy page might be holding back.
    r.frame(90);
    expect(ann.tram.position.x).toBeCloseTo(3, 2);
    expect(ann.share.mayMove('tram')).toBe(false);
  });
});

describe('two who start together (test 3)', () => {
  it('one is granted it; the other shows the winner’s place and is refused', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    for (let i = 1; i <= 30; i++) {
      scriptMove(ann, i * 0.1);
      scriptMove(bob, -i * 0.1);
      r.frame();
    }
    // It rests where it stopped within a second and a half: it first waits out writes a busy page might be holding back.
    r.frame(90);
    expect(ann.tram.position.x).toBeCloseTo(bob.tram.position.x, 2);
    const movers = [ann, bob].filter((t) => t.share.mayMove('tram'));
    expect(movers).toHaveLength(1);
  });
});

describe('a visitor who joins later (test 4)', () => {
  it('sees where it is now, at once', () => {
    const r = room();
    const ann = r.join('ann');
    r.frame(5);
    for (let i = 1; i <= 50; i++) {
      scriptMove(ann, i * 0.1);
      r.frame();
    }
    r.frame(Math.ceil((SHARE_RELEASE_AFTER_MS + 1000) / FRAME_MS));
    const cat = r.join('cat');
    r.frame(2);
    expect(cat.tram.position.x).toBeCloseTo(5, 3);
  });
});

describe('a body another tab moves follows it (test 5)', () => {
  it('is handed to the remote mover while they move it, and given back after', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    for (let i = 1; i <= 20; i++) {
      scriptMove(ann, i * 0.1);
      r.frame();
    }
    expect(bob.followed).toEqual([['tram', true]]);
    r.frame(Math.ceil((SHARE_RELEASE_AFTER_MS + 1500) / FRAME_MS));
    expect(bob.followed).toEqual([
      ['tram', true],
      ['tram', false],
    ]);
    expect(ann.followed).toEqual([]);
  });
});

describe('a floor another tab moves carries a rider here (test 6)', () => {
  it('moves the rider with it, frame by frame, without judder or sliding off', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    // Bob stands on the tram's deck (its top at y 0).
    const camera = new FreeCamera('cam', new Vector3(0, 2, 0), bob.scene);
    const input: LocomotionInputSource = { moveAxes: () => ({ forward: 0, strafe: 0 }), consumeLookDelta: () => ({ yawPx: 0, pitchPx: 0 }) };
    const rider = createFirstPersonController(bob.scene, camera, input, new Vector3(0, 0.2, 0), () => [...bob.walk]);
    for (let i = 0; i < 30; i++) rider.tick(FRAME_MS / 1000);
    expect(rider.feetPosition().y).toBeCloseTo(0, 1);

    // Ann drives the tram at 5 m/s for three seconds; Bob's tab ticks its share then the rider, as the render loop does.
    const offsets: number[] = [];
    const deck: number[] = [];
    for (let i = 1; i <= 180; i++) {
      scriptMove(ann, (5 * i) / 60);
      r.frame();
      rider.tick(FRAME_MS / 1000);
      offsets.push(rider.feetPosition().x - bob.tram.position.x);
      deck.push(bob.tram.position.x);
    }
    // The deck itself moves at an even speed here, not in steps as the writes arrive: within a quarter of 5 m/s each frame.
    for (let i = 40; i < deck.length; i++) expect(Math.abs((deck[i]! - deck[i - 1]!) * 60 - 5)).toBeLessThan(1.25);
    // Still on the deck, at the same place on it: carried, not slid.
    expect(rider.feetPosition().y).toBeCloseTo(0, 1);
    const drift = Math.max(...offsets.slice(30)) - Math.min(...offsets.slice(30));
    expect(drift).toBeLessThan(0.05);
    // No judder: the rider's place on the deck changes by under a centimetre a frame.
    for (let i = 31; i < offsets.length; i++) expect(Math.abs(offsets[i]! - offsets[i - 1]!)).toBeLessThan(0.01);
    // It is drawn a moment behind Ann's writes: once that moment has passed, it is where she stopped it.
    r.frame(30);
    expect(bob.tram.position.x).toBeGreaterThan(14);
  });
});

describe('within the authority’s allowance (test 7)', () => {
  it('one tab moving many things sends no more than its writes a second allow', () => {
    const keys = Array.from({ length: 12 }, (_, i) => `crate-${i}`);
    const r = room();
    const ann = r.join('ann', keys);
    const sent: string[] = [];
    const original = ann.client.submit.bind(ann.client);
    ann.client.submit = (path, intent, rid) => {
      sent.push(path);
      return original(path, intent, rid);
    };
    r.frame(5);
    const nodes = keys.map((k) => ann.scene.getMeshByName(`${k}:ann`)!);
    const start = r.clock.t;
    for (let i = 1; i <= 120; i++) {
      for (const n of nodes) n.position.x = i * 0.05;
      r.frame();
    }
    const seconds = (r.clock.t - start) / 1000;
    expect(sent.length / seconds).toBeLessThanOrEqual(30);
    // Every one of them was sent at least once a second.
    for (const k of keys) expect(sent.filter((p) => p === `entities/${k}`).length).toBeGreaterThanOrEqual(Math.floor(seconds));
    expect(SHARE_SEND_EVERY_MS).toBe(100);
  });
});

describe('which entities are shared, and by what name (test 8)', () => {
  it('those naming the joined service, by id, else by a tag no other entity has; the rest stay local, said once each', async () => {
    const { sharedEntitiesOf } = await import('../../src/net/entityShare');
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const node = (n: string) => CreateBox(n, { size: 1 }, scene);
    type E = { tag?: string; id?: string; synchronizer?: string; children: E[] };
    const doc: E[] = [
      { tag: 'tram', id: 'tram-1', synchronizer: 'street', children: [{ tag: 'door', synchronizer: 'street', children: [] }] },
      { tag: 'ball', synchronizer: 'street', children: [] },
      { tag: 'crate', synchronizer: 'street', children: [] },
      { tag: 'crate', children: [] },
      { tag: 'has space', synchronizer: 'street', children: [] },
      { tag: 'elsewhere', synchronizer: 'other', children: [] },
      { tag: 'ghost', synchronizer: 'street', children: [] },
    ];
    const warned: string[] = [];
    const shared = sharedEntitiesOf(doc, 'street', (e) => (e.tag === 'ghost' ? undefined : { id: `reg-${e.tag}`, node: node(e.tag ?? '?') }), (m) => warned.push(m));
    expect(shared.map((s) => [s.key, s.id])).toEqual([
      ['tram-1', 'reg-tram'],
      ['door', 'reg-door'],
      ['ball', 'reg-ball'],
    ]);
    expect(warned).toHaveLength(3);
    expect(warned.some((w) => w.includes("'crate'") && w.includes('needs an id'))).toBe(true);
    expect(warned.some((w) => w.includes("'has space'"))).toBe(true);
    expect(warned.some((w) => w.includes("'ghost'") && w.includes('not in the world'))).toBe(true);
    engine.dispose();
  });
});

describe('a newcomer who moves a thing someone has only just stopped moving (test 9)', () => {
  it('is refused the lease, puts it back where the room has it, and moves it no more until they let go', () => {
    const r = room();
    const ann = r.join('ann');
    r.frame(5);
    for (let i = 1; i <= 30; i++) {
      scriptMove(ann, i * 0.1);
      r.frame();
    }
    // Ann has stopped, but holds the tram for a while yet. Cat arrives, sees it at 3, and her script moves it at once.
    r.frame(6);
    const cat = r.join('cat');
    r.frame(1);
    expect(cat.tram.position.x).toBeCloseTo(3, 3);
    expect(scriptMove(cat, -10)).toBe(true);
    r.frame(1);
    expect(cat.tram.position.x).toBeCloseTo(3, 3);
    expect(cat.share.mayMove('tram')).toBe(false);
    expect(ann.tram.position.x).toBeCloseTo(3, 3);
  });
});

describe('a newcomer whose own script moves a thing someone else is moving (test 13)', () => {
  it('writes nothing before it holds the lease, so the others never draw its places', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    const start = r.clock.t;
    const seen: number[] = [];
    let cat: Tab | undefined;
    for (let i = 0; i < 240; i++) {
      scriptMove(ann, 5 + (2 * (r.clock.t - start)) / 1000);
      // A second in, Cat arrives, and its copy of the tram script puts the tram somewhere else entirely, every frame.
      if (i === 60) cat = r.join('cat');
      if (cat) scriptMove(cat, -50);
      r.frame();
      seen.push(bob.tram.position.x);
    }
    // Bob only ever drew Ann's tram: from 5 onwards, never near Cat's -50, never going back.
    expect(Math.min(...seen.filter((x) => x !== 0))).toBeGreaterThanOrEqual(5 - 1e-6);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]! - 1e-6);
  });
});

describe('a writer that does not say when its places were made (test 14)', () => {
  it('is drawn by when they arrive: followed along its way, and resting where it stopped', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    // An older writer: its places reach Bob with no `t`.
    const receive = bob.share.receive.bind(bob.share);
    bob.share.receive = (events) => {
      for (const ev of events) {
        const intent = (ev as { intent?: Record<string, unknown> }).intent;
        if (intent && typeof intent === 'object') delete intent['t'];
      }
      receive(events);
    };
    const seen: number[] = [];
    for (let i = 1; i <= 120; i++) {
      scriptMove(ann, i * 0.05);
      r.frame();
      seen.push(bob.tram.position.x);
    }
    // Followed, a little behind, never going back.
    expect(seen[seen.length - 1]!).toBeGreaterThan(5);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]! - 1e-9);
    r.frame(90);
    expect(bob.tram.position.x).toBeCloseTo(6, 2);
  });
});

describe('a driver holds the thing, sitting still or not (test 10)', () => {
  it('a claim is granted to the first and refused to a second; a hold keeps it, and the others are told, however still', async () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    expect(await ann.share.claim('tram')).toBe(true);
    ann.share.hold('tram', true);
    // Ann sits still in it far longer than the release time; Bob may not move it, and a claim of his is refused.
    r.frame(Math.ceil((SHARE_RELEASE_AFTER_MS * 4) / FRAME_MS));
    expect(bob.share.mayMove('tram')).toBe(false);
    expect(await bob.share.claim('tram')).toBe(false);
    // Ann gets out: let go once it has been still for the release time.
    ann.share.hold('tram', false);
    r.frame(Math.ceil((SHARE_RELEASE_AFTER_MS + 1500) / FRAME_MS));
    expect(bob.share.mayMove('tram')).toBe(true);
    expect(await bob.share.claim('tram')).toBe(true);
  });
});

// Under load the writes reach a follower unevenly: nothing for a while, then several at once. The follower draws the
// thing along its path all the same, a steady distance behind, never frozen for long and then jumping.
describe('what one tab moves, the others see when its writes arrive unevenly (test 11)', () => {
  /** Delivery to `tab` held back in bursts: everything due in each `holdMs` of every `everyMs` arrives at its end. */
  const bursty = (r: ReturnType<typeof room>, tab: Tab, everyMs: number, holdMs: number): void => {
    const real = tab.share.receive.bind(tab.share);
    const held: Array<Parameters<typeof real>[0]> = [];
    tab.share.receive = (events) => {
      if (r.clock.t % everyMs < holdMs) held.push(events);
      else {
        for (const e of held.splice(0)) real(e);
        real(events);
      }
    };
    const frame = r.frame;
    r.frame = (count = 1) => {
      for (let i = 0; i < count; i++) {
        if (r.clock.t % everyMs >= holdMs) for (const e of held.splice(0)) real(e);
        frame(1);
      }
    };
  };
  const path = (tS: number): number => 10 * Math.sin(tS / 3);

  function drive(everyMs: number, holdMs: number) {
    return driveWith((r, bob) => bursty(r, bob, everyMs, holdMs));
  }
  function driveWith(network: (r: ReturnType<typeof room>, bob: Tab) => void) {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    network(r, bob);
    const lead: Array<{ t: number; x: number }> = [];
    const follow: Array<{ t: number; x: number }> = [];
    for (let i = 0; i < 600; i++) {
      scriptMove(ann, path(r.clock.t / 1000));
      r.frame();
      lead.push({ t: r.clock.t, x: ann.tram.position.x });
      follow.push({ t: r.clock.t, x: bob.tram.position.x });
    }
    // The test's own measure: the follower sampled every 150 ms over the last 3 s, against the lead's path at the
    // lag that lines them up best.
    const leadAt = (t: number): number => {
      const i = lead.findIndex((s) => s.t >= t);
      return i <= 0 ? lead[0]!.x : lead[i]!.x;
    };
    const samples = follow.filter((s) => s.t >= r.clock.t - 3000 && Math.round(s.t) % 150 < 17);
    let stray = Infinity;
    for (let shift = 0; shift <= 2000; shift += 25) {
      const errs = samples.map((s) => Math.abs(leadAt(s.t - shift) - s.x));
      stray = Math.min(stray, errs.reduce((a, b) => a + b, 0) / errs.length);
    }
    // How long it stood still, over the same last 3 s: before anything has arrived it has nothing to draw.
    const window = follow.filter((f) => f.t >= r.clock.t - 3000);
    let still = 0;
    let since = window[0]!.t;
    for (let i = 1; i < window.length; i++) {
      if (window[i]!.x !== window[i - 1]!.x) since = window[i]!.t;
      else still = Math.max(still, window[i]!.t - since);
    }
    return { stray, still };
  }

  /** Delivery to `tab` a frame or several late, by a different amount each time, in order: a busy page's arrivals. */
  const late = (r: ReturnType<typeof room>, tab: Tab, maxMs: number): void => {
    const real = tab.share.receive.bind(tab.share);
    const queue: Array<{ at: number; events: Parameters<typeof real>[0] }> = [];
    let seed = 11;
    const rnd = (): number => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    tab.share.receive = (events) => {
      const at = Math.max(r.clock.t + rnd() * maxMs, queue.length ? queue[queue.length - 1]!.at : 0);
      queue.push({ at, events });
    };
    const frame = r.frame;
    r.frame = (count = 1) => {
      for (let i = 0; i < count; i++) {
        while (queue.length && queue[0]!.at <= r.clock.t) real(queue.shift()!.events);
        frame(1);
      }
    };
  };

  it('two writes arriving a moment apart, then nothing: the follower carries on at the pace it was going, never flung off its path', () => {
    // Delivery held back for a second at a time, released at once: the last two writes of a burst arrive a
    // millisecond or so apart, and the follower must not take their gap for the time between them.
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    let held: Array<Parameters<typeof bob.share.receive>[0]> = [];
    const real = bob.share.receive.bind(bob.share);
    bob.share.receive = (events) => void held.push(events);
    let farthest = 0;
    for (let i = 0; i < 600; i++) {
      scriptMove(ann, 10 * Math.sin(r.clock.t / 3000));
      if (i % 60 === 59) {
        // The burst lands spread over a frame, a millisecond between each.
        const burst = held;
        held = [];
        for (const e of burst) {
          r.clock.t += 1;
          real(e);
        }
      }
      r.frame();
      farthest = Math.max(farthest, Math.abs(bob.tram.position.x));
    }
    // The tram's path runs from -10 to 10: carrying on can overshoot a little, never tens of metres.
    expect(farthest).toBeLessThan(11);
  });

  it('a tab that has never had the thing from anyone places it where the first write says, with no glide from its own copy', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    const xs: number[] = [];
    const start = r.clock.t;
    for (let i = 0; i < 120; i++) {
      scriptMove(ann, 6 + (2 * (r.clock.t - start)) / 1000);
      r.frame();
      xs.push(bob.tram.position.x);
    }
    // Bob's own copy stood at 0; Ann's tram never was below 6. Once Bob draws it at all, it is on her path.
    const drawn = xs.filter((x) => x !== 0);
    expect(drawn.length).toBeGreaterThan(50);
    expect(Math.min(...drawn)).toBeGreaterThanOrEqual(6 - 1e-6);
  });

  it('writes held back for 600 ms while the mover keeps going: the follower carries on and holds, never runs backwards, never leaps', () => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    bursty(r, bob, 2000, 600);
    const xs: number[] = [];
    const start = r.clock.t;
    for (let i = 0; i < 400; i++) {
      scriptMove(ann, (2 * (r.clock.t - start)) / 1000);
      r.frame();
      xs.push(bob.tram.position.x);
    }
    let back = 0;
    let leap = 0;
    for (let i = 1; i < xs.length; i++) {
      back = Math.max(back, xs[i - 1]! - xs[i]!);
      leap = Math.max(leap, xs[i]! - xs[i - 1]!);
    }
    // Ann goes one way only, at 2 m/s (about 3 cm a frame).
    expect(back, 'furthest it went backwards in a frame').toBeLessThan(1e-6);
    expect(leap, 'furthest it went forwards in a frame').toBeLessThan(0.25);
  });

  it('writes a frame or several late, unevenly, as on a busy page: the follower keeps a steady distance behind', () => {
    const { stray } = driveWith((r, bob) => late(r, bob, 150));
    expect(stray).toBeLessThan(0.25);
  });

  it('a few writes held back at a time: the follower stays on the path', () => {
    const { stray, still } = drive(600, 300);
    expect(still, 'longest the tram stood still').toBeLessThan(200);
    expect(stray).toBeLessThan(0.2);
  });

  it('writes held back longer than it waits for: the follower carries on along the way it was going, not frozen', () => {
    const { still } = drive(2000, 1200);
    expect(still, 'longest the tram stood still').toBeLessThan(300);
  });

  it('writes held back for most of a second: the follower carries on, then eases back, and stays near the path', () => {
    const { stray, still } = drive(1500, 900);
    expect(still, 'longest the tram stood still').toBeLessThan(400);
    expect(stray).toBeLessThan(0.5);
  });
});

describe('the busy pages CI recorded, replayed: the follower keeps to the path at one steady lag (test 12)', () => {
  type Rnd = () => number;
  interface Series {
    /** The follower page's next frame, in ms: it handles its updates and draws only then. */
    frame: (rnd: Rnd) => number;
    /** Each write's extra trip, up to this, in order. */
    jitterMs: number;
    /** Writes held back from [start, start + length) ms after the mover starts, then delivered together. */
    stalls: Array<[number, number]>;
    /** From `from` ms after the mover starts, every write arrives `ms` later than it would: a relay under load. */
    late?: { from: number; ms: number };
  }
  const replay = (series: Series): Array<{ stray: number; lag: number; said: number; worst: number }> => {
    const r = room();
    const ann = r.join('ann');
    const bob = r.join('bob');
    r.frame(5);
    let seed = 7;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const start = r.clock.t;
    const receive = bob.share.receive.bind(bob.share);
    const tick = bob.share.tick.bind(bob.share);
    const queue: Array<{ due: number; events: Parameters<typeof receive>[0] }> = [];
    bob.share.receive = (events) => {
      const since = r.clock.t - start;
      let due = r.clock.t + rnd() * series.jitterMs + (series.late && since >= series.late.from ? series.late.ms : 0);
      for (const [at, length] of series.stalls) if (since >= at && since < at + length) due = Math.max(due, start + at + length);
      queue.push({ due: Math.max(due, queue.length ? queue[queue.length - 1]!.due : 0), events });
    };
    const drawn: Array<{ t: number; x: number; said?: number }> = [];
    let nextFrame = r.clock.t;
    bob.share.tick = (ms) => {
      if (r.clock.t < nextFrame) return;
      nextFrame = r.clock.t + series.frame(rnd);
      while (queue.length && queue[0]!.due <= r.clock.t) receive(queue.shift()!.events);
      tick(ms);
      drawn.push({ t: r.clock.t, x: bob.tram.position.x, said: bob.share.drawnBehind()[0]?.behindMs });
    };
    // Bob's own copy stands at 0; Ann's tram runs from 6, up to 3.3 m/s, as shared-tram's does.
    const lead: Array<{ t: number; x: number }> = [];
    for (let i = 0; i < 720; i++) {
      scriptMove(ann, 6 + 10 * Math.sin((r.clock.t - start) / 3000));
      r.frame();
      lead.push({ t: r.clock.t, x: ann.tram.position.x });
    }
    const leadAt = (t: number): number => (lead.find((l) => l.t >= t) ?? lead[lead.length - 1]!).x;
    // As shared-tram measures: the follower's own frames, one every 150 ms at most, in three 3 s windows.
    return [3000, 6000, 9000].map((from) => {
      const samples: Array<{ t: number; x: number }> = [];
      for (const d of drawn) {
        if (d.t < start + from || d.t > start + from + 3000) continue;
        if (!samples.length || d.t - samples[samples.length - 1]!.t >= 150) samples.push(d);
      }
      const said = drawn.filter((d) => d.t >= start + from && d.t <= start + from + 3000 && d.said !== undefined).map((d) => d.said!);
      let best = { stray: Infinity, lag: 0, said: Math.max(...said) - Math.min(...said), worst: Infinity };
      for (let shift = 0; shift <= 2000; shift += 25) {
        const errs = samples.map((x) => Math.abs(leadAt(x.t - shift) - x.x));
        const stray = errs.reduce((a, b) => a + b, 0) / errs.length;
        if (stray < best.stray) best = { ...best, stray, lag: shift, worst: Math.max(...errs) };
      }
      return best;
    });
  };
  const holds = (windows: Array<{ stray: number; lag: number; said: number; worst: number }>): void => {
    for (const w of windows) {
      expect(w.stray, `stray at lag ${w.lag} ms`).toBeLessThan(0.25);
      // What it reports drawing behind holds within a twentieth of a second: the writer's clock, once found, stays found.
      expect(w.said, 'spread of the reported distance behind').toBeLessThanOrEqual(50);
    }
    const lags = windows.map((w) => w.lag);
    expect(Math.max(...lags) - Math.min(...lags), `lags ${lags.join(', ')} ms`).toBeLessThanOrEqual(50);
  };

  it('run 47539480118, first attempt: frames 30 to 40 ms, sometimes 250 to 300, and writes held back 600 ms twice', () => {
    holds(replay({ frame: (rnd) => (rnd() < 0.08 ? 250 + rnd() * 50 : 30 + rnd() * 10), jitterMs: 50, stalls: [[4000, 600], [8000, 600]] }));
  });

  it('run 47539480118, second attempt: a newcomer whose frames come up to 280 ms apart', () => {
    holds(replay({ frame: (rnd) => (rnd() < 0.1 ? 130 + rnd() * 150 : 35 + rnd() * 10), jitterMs: 50, stalls: [] }));
  });

  it('a newcomer on a busy page: clumps of 30 to 40 ms, sometimes 250 to 300, and one 700 ms gap early', () => {
    // The scenario of the test this replaces, whose distance behind is now measured from where the tram is drawn.
    let once = true;
    holds(
      replay({
        frame: (rnd) => {
          if (once && rnd() < 0.05) {
            once = false;
            return 700;
          }
          return rnd() < 0.08 ? 250 + rnd() * 50 : 30 + rnd() * 10;
        },
        jitterMs: 0,
        stalls: [],
      }),
    );
  });

  it("#1043's C: a starved page, 19 frames in 3 s, with gaps of 788, 505 and 281 ms", () => {
    const long = [788, 505, 281];
    holds(replay({ frame: (rnd) => (rnd() < 0.06 ? long[Math.floor(rnd() * 3)]! : 120 + rnd() * 80), jitterMs: 50, stalls: [] }));
  });

  it("#1043's third run: writes stop for about a second while the tram keeps going, then arrive together", () => {
    // 9cc25a6f's e2e: B tracked A within 0.06 m, except from 346 to 1307 ms, when writes stopped and B carried on,
    // then went back to the last write and stood there.
    holds(replay({ frame: (rnd) => 30 + rnd() * 20, jitterMs: 30, stalls: [[3350, 1050], [6350, 1050], [9350, 1050]] }));
  });

  it("#1040's run after #1043: every write arrives 350 ms late: the follower still draws them, and no sample is wild", () => {
    // Job 145848581336: B stood at 6.26 for 1.2 s while A went on (writes later than the moment drawn were being
    // dropped), then drew one sample 7.3 m off (a speed taken from where it stood to the first write let through).
    const windows = replay({ frame: (rnd) => 30 + rnd() * 20, jitterMs: 30, stalls: [], late: { from: 1000, ms: 350 } });
    for (const w of windows) {
      expect(w.stray, `stray at lag ${w.lag} ms`).toBeLessThan(0.25);
      expect(w.worst, 'the worst single sample').toBeLessThan(1);
    }
  });

  it("#1043's B: a page drawing steadily while its writes stop for 800 ms, three times, and arrive up to 150 ms late", () => {
    holds(replay({ frame: (rnd) => 35 + rnd() * 10, jitterMs: 150, stalls: [[3500, 800], [7000, 800], [10000, 800]] }));
  });
});
