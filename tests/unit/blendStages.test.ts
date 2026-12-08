// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * What the window that converts a Blender file says while it works: which
 * of its three steps it is on, and a plain line when nothing has moved for
 * a while.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PROGRESS_MARK, QUIET_AFTER_MS, blendStageLines, progressOf, stageReporter, type BlendStage } from '../../src/import/blendStages';

describe('what the converter says', () => {
  it('names the step it is on, of three, at every stage', () => {
    const stages: BlendStage[] = [
      { step: 'loading' },
      { step: 'loading', loaded: 9_000_000, total: 36_000_000 },
      { step: 'preparing' },
      { step: 'starting' },
      { step: 'converting', file: 'room.blend', tail: [] },
    ];
    const first = stages.map((stage) => blendStageLines(stage, 0)[0]!);
    expect(first).toEqual([
      'Step 1 of 3: loading the converter.',
      'Step 1 of 3: loading the converter, 25%.',
      'Step 2 of 3: starting the converter.',
      'Step 2 of 3: starting the converter.',
      'Step 3 of 3: converting room.blend.',
    ]);
  });

  it('with no size to go by, says how much has arrived', () => {
    expect(blendStageLines({ step: 'loading', loaded: 5 * 1024 * 1024 }, 0)[0]).toBe('Step 1 of 3: loading the converter, 5.0 MB so far.');
  });

  it('says once that the first load is the long one', () => {
    expect(blendStageLines({ step: 'loading' }, 0).join(' ')).toMatch(/first time/i);
    expect(blendStageLines({ step: 'converting', file: 'room.blend', tail: [] }, 0).join(' ')).not.toMatch(/first time/i);
  });

  it('while converting, shows the last two things Blender said', () => {
    const lines = blendStageLines({ step: 'converting', file: 'room.blend', tail: ['a', 'b', 'c'] }, 0);
    expect(lines.slice(-2)).toEqual(['b', 'c']);
  });

  it('after thirty seconds with nothing new, says so in a plain line, and not before', () => {
    const stage: BlendStage = { step: 'converting', file: 'room.blend', tail: [] };
    expect(QUIET_AFTER_MS).toBe(30_000);
    expect(blendStageLines(stage, 29_999).join(' ')).not.toMatch(/Nothing has changed/);
    const quiet = blendStageLines(stage, 45_000);
    expect(quiet.at(-1)).toMatch(/^Nothing has changed for 45 seconds\./);
    expect(quiet.at(-1)).toMatch(/still/i);
  });
});

describe('the converter\'s reporter', () => {
  const fakeClock = () => {
    let now = 0;
    let tick: (() => void) | null = null;
    return {
      clock: { now: () => now, every: (_ms: number, fn: () => void) => ((tick = fn), () => void (tick = null)) },
      pass: (ms: number) => {
        now += ms;
        tick?.();
      },
      ticking: () => tick !== null,
    };
  };

  it('shows each stage as it is set, and the quiet line once nothing has been set for thirty seconds', () => {
    const shown: string[][] = [];
    const time = fakeClock();
    const report = stageReporter((lines) => void shown.push(lines), time.clock);
    report.set({ step: 'loading' });
    expect(shown.at(-1)![0]).toBe('Step 1 of 3: loading the converter.');
    time.pass(20_000);
    expect(shown.at(-1)!.join(' ')).not.toMatch(/Nothing has changed/);
    time.pass(15_000);
    expect(shown.at(-1)!.at(-1)).toMatch(/^Nothing has changed for 35 seconds\./);
    // Something moves: the quiet line goes, and the count starts again.
    report.set({ step: 'starting' });
    expect(shown.at(-1)!.join(' ')).not.toMatch(/Nothing has changed/);
    time.pass(29_000);
    expect(shown.at(-1)!.join(' ')).not.toMatch(/Nothing has changed/);
  });

  it('the same stage said again with nothing new in it is not movement', () => {
    const shown: string[][] = [];
    const time = fakeClock();
    const report = stageReporter((lines) => void shown.push(lines), time.clock);
    report.set({ step: 'loading', loaded: 1, total: 4 });
    time.pass(20_000);
    report.set({ step: 'loading', loaded: 1, total: 4 });
    time.pass(15_000);
    expect(shown.at(-1)!.at(-1)).toMatch(/^Nothing has changed for 35 seconds\./);
  });

  it('stops counting when the work is over', () => {
    const shown: string[][] = [];
    const time = fakeClock();
    const report = stageReporter((lines) => void shown.push(lines), time.clock);
    report.set({ step: 'starting' });
    expect(time.ticking()).toBe(true);
    report.stop();
    expect(time.ticking()).toBe(false);
    const before = shown.length;
    time.pass(60_000);
    expect(shown).toHaveLength(before);
  });

  it('a line from Blender that leaves the card reading the same is movement, and does not draw the card again', () => {
    const shown: string[][] = [];
    const time = fakeClock();
    const report = stageReporter((lines) => void shown.push(lines), time.clock);
    const at = (heard: number): BlendStage => ({ step: 'converting', file: 'room.blend', tail: [], doing: 'Baking material 1 of 2: "Oak"', heard });
    report.set(at(1));
    expect(shown).toHaveLength(1);
    time.pass(20_000);
    report.set(at(2));
    expect(shown).toHaveLength(1);
    time.pass(20_000);
    // Forty seconds since the card changed, twenty since Blender last said anything: not quiet.
    expect(shown.at(-1)!.join(' ')).not.toMatch(/Nothing has changed/);
    time.pass(15_000);
    expect(shown.at(-1)!.at(-1)).toMatch(/^Nothing has changed for 35 seconds\./);
    // The next line takes the quiet line away, though the card says nothing new.
    report.set(at(3));
    expect(shown.at(-1)).toEqual(blendStageLines(at(3), 0));
  });
});

describe('where the export script says the work is', () => {
  it('is read from the lines it marks, and from no other', () => {
    expect(PROGRESS_MARK).toBe('[world] ');
    expect(progressOf('[world] Baking "Oak" (diffuse): object 12 of 300')).toBe('Baking "Oak" (diffuse): object 12 of 300');
    expect(progressOf('Info: Baking map saved to internal image, save it externally or pack it')).toBeNull();
    expect(progressOf('07:02:58 | INFO: Extracting primitive: [world] Tile0')).toBeNull();
    expect(progressOf('[world] ')).toBeNull();
  });

  it('is shown in place of what Blender said last, as a sentence', () => {
    const lines = blendStageLines({ step: 'converting', file: 'room.blend', tail: ['Fra:1 Mem:11.96M', 'Info: Baking map saved'], doing: 'Baking material 3 of 10: "Oak"' }, 0);
    expect(lines).toEqual(['Step 3 of 3: converting room.blend.', 'The converter is working through the scene. Nothing is uploaded.', 'Baking material 3 of 10: "Oak".']);
  });

  it('the page takes it from each line Blender says', () => {
    const source = readFileSync(new URL('../../src/import/blendImport.ts', import.meta.url), 'utf8');
    expect(source).toContain('const at = progressOf(line);');
    expect(source).toContain('if (at !== null) doing = at;');
  });
});
