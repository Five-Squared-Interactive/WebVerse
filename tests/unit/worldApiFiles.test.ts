// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * Files and pictures from a script (script-interface §9), in real QuickJS,
 * with the real file code and the dialogs stood in for:
 *
 *  - `File.Save`, `File.Open` and a camera's `Capture` answer promises that
 *    settle and never reject; `File.GetLimits` states the bounds;
 *  - nothing is shown without the visitor's press, and a script calling in a
 *    loop opens one dialog, not many;
 *  - text crosses as text and bytes as bytes, both ways, unchanged;
 *  - a script gets a picked file's name, type, size and contents, and no
 *    path, folder or handle;
 *  - a picture is an id with a size: nothing on it reads its contents, and
 *    its only use is to be saved;
 *  - a tool of the world's pressed in the shell's bar counts as a press;
 *  - the raw bridges, called directly and in bulk, open nothing and make the
 *    host hold nothing;
 *  - without the `files` group, or in a shell without files, every call
 *    answers its refusal and no file code is fetched.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-singlefile-cjs-debug-sync';
import { MAX_FILE_CALLS_WAITING, createSandboxFromModule } from '../../src/sandbox/sandboxCore';
import type { EntityApiHost, PeopleScriptHost, SandboxOptions, SerializableValue } from '../../src/sandbox/sandboxTypes';
import type { FileDialogs, PickedFile, SaveRequest } from '../../src/files/browserDialogs';
import type { Press } from '../../src/files/fileGate';
import { createWorldFiles } from '../../src/files/worldFilesChunk';

let baseModule: QuickJSWASMModule;
beforeAll(async () => {
  baseModule = await newQuickJSWASMModuleFromVariant(debugVariant);
});

function setup(o: { capabilities?: SandboxOptions['capabilities']; noFiles?: boolean; root?: boolean } = {}) {
  const log: string[] = [];
  const warnings: string[] = [];
  const saves: SaveRequest[] = [];
  const opens: Array<{ accept: string }> = [];
  const answers: { save: boolean; open: PickedFile | null } = { save: true, open: null };
  const state: { press: Press | null } = { press: null };
  const captures: Array<{ id: string; options: SerializableValue }> = [];
  const shots: { next: { picture: Blob; width: number; height: number } | null } = { next: null };
  const tools: Array<() => void> = [];
  let loads = 0;
  let n = 0;
  const dialogs: FileDialogs = {
    save: async (request) => {
      saves.push(request);
      return answers.save;
    },
    open: async (request) => {
      opens.push(request);
      return answers.open;
    },
    dispose: () => undefined,
  };
  const host = {
    worldCameraCreate: () => 'camera-1',
    worldCameraCall: () => true,
    worldCameraCapture: (id: string, options: SerializableValue) => {
      captures.push({ id, options });
      return Promise.resolve(shots.next);
    },
  } as unknown as EntityApiHost;
  const people = {
    hintsGet: () => null,
    hintsSet: () => false,
    chatPost: () => false,
    onChat: () => () => undefined,
    dock: () => ({
      addTool: (_name: string, _picture: string | null, press: () => void) => {
        tools.push(press);
        return `tool-${tools.length}`;
      },
      removeTool: () => true,
      clearTools: () => undefined,
    }),
  } as PeopleScriptHost;
  const sandbox = createSandboxFromModule(baseModule, {
    entityApi: host,
    peopleHost: people,
    onLog: (m) => log.push(m),
    // The debug build of the engine is slow; the loops below are about what is opened, not how fast.
    scriptBudgetMs: 20_000,
    ...(o.capabilities ? { capabilities: o.capabilities, capabilityWarn: (m: string) => warnings.push(m) } : {}),
    ...(o.noFiles
      ? {}
      : {
          files: {
            press: () => state.press,
            root: o.root ?? true,
            presenting: () => false,
            warn: (m: string) => warnings.push(m),
            load: async () => {
              loads++;
              return { createWorldFiles: (deps) => createWorldFiles({ ...deps, dialogs }) };
            },
          },
        }),
  });
  const press = (): void => {
    state.press = { id: ++n, at: Date.now() };
  };
  /** Lets the host's promises settle and the sandbox hear the answers. */
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 0));
      sandbox.tick(16);
    }
  };
  const run = (source: string): void => {
    const err = sandbox.runScript(source, 'test.js');
    if (err) throw new Error(err.message);
  };
  return { sandbox, log, warnings, saves, opens, answers, press, settle, run, captures, shots, tools, loads: () => loads };
}

const picked = (name: string, contents: Uint8Array | string): PickedFile => {
  const bytes = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;
  return { name, size: bytes.length, bytes: async () => bytes };
};

describe('File, from a script', () => {
  it('has Save, Open and GetLimits, and states its bounds', () => {
    const { sandbox } = setup();
    expect(sandbox.evaluate('[typeof File.Save, typeof File.Open, typeof File.GetLimits].join()')).toEqual({ ok: true, value: 'function,function,function' });
    expect(sandbox.evaluate('File.GetLimits()')).toEqual({ ok: true, value: { saveBytes: 33554432, openBytes: 8388608, nameLength: 100 } });
    sandbox.dispose();
  });

  it('answers false and shows nothing when the visitor has pressed nothing', async () => {
    const { sandbox, run, settle, log, saves } = setup();
    run(`File.Save('a.txt', 'hello').then(function (v) { Logging.Log('saved=' + v); });`);
    await settle();
    expect(log).toContain('saved=false');
    expect(saves).toHaveLength(0);
    sandbox.dispose();
  });

  it('after a press, offers text under a safe name and answers what the visitor chose', async () => {
    const { sandbox, run, settle, press, log, saves, answers } = setup();
    press();
    run(`File.Save('../../pass list.csv', 'aos,los\\n1,2\\n', 'text/csv').then(function (v) { Logging.Log('saved=' + v); });`);
    await settle();
    expect(log).toContain('saved=true');
    expect(saves).toHaveLength(1);
    expect(saves[0]!.name).toBe('pass list.csv');
    expect(saves[0]!.type).toBe('text/csv');
    expect(await saves[0]!.data.text()).toBe('aos,los\n1,2\n');
    answers.save = false;
    press();
    run(`File.Save('b', 'x').then(function (v) { Logging.Log('second=' + v); });`);
    await settle();
    expect(log).toContain('second=false');
    expect(saves[1]!.name).toBe('b.txt');
    sandbox.dispose();
  });

  it('saves bytes byte for byte, from an ArrayBuffer and from a view of part of one', async () => {
    const { sandbox, run, settle, press, saves } = setup();
    press();
    run(`var all = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255, 9]);
         File.Save('part', all.subarray(3, 9), 'application/octet-stream');`);
    await settle();
    expect([...new Uint8Array(await saves[0]!.data.arrayBuffer())]).toEqual([250, 251, 252, 253, 254, 255]);
    expect(saves[0]!.name).toBe('part.bin');
    press();
    run(`File.Save('whole.png', new Uint8Array([137, 80, 78, 71]).buffer, 'image/png');`);
    await settle();
    expect([...new Uint8Array(await saves[1]!.data.arrayBuffer())]).toEqual([137, 80, 78, 71]);
    expect(saves[1]!.type).toBe('image/png');
    sandbox.dispose();
  });

  it('refuses data that is neither text, bytes nor a picture, and a type outside the list', async () => {
    const { sandbox, run, settle, press, log, saves } = setup();
    press();
    run(`Promise.all([
           File.Save('a', { fake: 1 }), File.Save('a', 42), File.Save('a', null), File.Save('a'),
           File.Save('a.html', '<script>1</script>', 'text/html'), File.Save('a.svg', '<svg/>', 'image/svg+xml')
         ]).then(function (all) { Logging.Log('all=' + all.join()); });`);
    await settle();
    await settle();
    expect(log).toContain('all=false,false,false,false,false,false');
    expect(saves).toHaveLength(0);
    sandbox.dispose();
  });

  it('opens the file the visitor picked: its name, type, size and text, and nothing else', async () => {
    const { sandbox, run, settle, press, log, opens, answers } = setup();
    answers.open = picked('C:\\Users\\someone\\scenario.json', '{"craft":3}');
    press();
    run(`File.Open(['application/json', 'text/html']).then(function (f) {
           Logging.Log('keys=' + Object.keys(f).sort().join());
           Logging.Log('file=' + JSON.stringify(f));
         });`);
    await settle();
    expect(opens).toEqual([{ accept: '.json,application/json' }]);
    expect(log).toContain('keys=name,size,text,type');
    expect(log).toContain('file=' + JSON.stringify({ name: 'scenario.json', type: 'application/json', size: 11, text: '{"craft":3}' }));
    sandbox.dispose();
  });

  it('opens bytes as an ArrayBuffer holding exactly the file', async () => {
    const { sandbox, run, settle, press, log, answers } = setup();
    answers.open = picked('shot.png', new Uint8Array([137, 80, 78, 71, 0, 255]));
    press();
    run(`File.Open('image/png').then(function (f) {
           Logging.Log('is=' + (f.bytes instanceof ArrayBuffer) + ' text=' + (f.text === undefined));
           Logging.Log('bytes=' + Array.prototype.join.call(new Uint8Array(f.bytes)));
           Logging.Log('size=' + f.size);
         });`);
    await settle();
    expect(log).toContain('is=true text=true');
    expect(log).toContain('bytes=137,80,78,71,0,255');
    expect(log).toContain('size=6');
    sandbox.dispose();
  });

  it('answers null when nothing is picked, and when the visitor has pressed nothing', async () => {
    const { sandbox, run, settle, press, log, opens, answers } = setup();
    answers.open = picked('a.txt', 'secret');
    run(`File.Open().then(function (f) { Logging.Log('unpressed=' + f); });`);
    await settle();
    expect(log).toContain('unpressed=null');
    expect(opens).toHaveLength(0);
    answers.open = null;
    press();
    run(`File.Open('text/plain', 'text').then(function (f) { Logging.Log('nothing=' + f); });`);
    await settle();
    expect(log).toContain('nothing=null');
    expect(opens).toHaveLength(1);
    sandbox.dispose();
  });

  it('a script calling in a loop opens one dialog, and every call still settles', async () => {
    const { sandbox, run, settle, press, log, saves, opens, answers } = setup();
    answers.open = picked('a.txt', 'x');
    press();
    run(`var settled = 0, yes = 0;
         for (var i = 0; i < 50; i++) {
           File.Save('f' + i + '.txt', 'x').then(function (v) { settled++; if (v) yes++; });
           File.Open().then(function (f) { settled++; if (f) yes++; });
         }
         setTimeout(function () { Logging.Log('settled=' + settled + ' yes=' + yes); }, 60);`);
    await settle();
    await settle();
    expect(saves.length + opens.length).toBe(1);
    expect(log).toContain('settled=100 yes=1');
    sandbox.dispose();
  });

  it('keeps asking on a timer from opening anything: a press opens one dialog and no more', async () => {
    const { sandbox, run, settle, press, saves } = setup();
    press();
    run(`setInterval(function () { File.Save('again.txt', 'x'); }, 1);`);
    for (let i = 0; i < 5; i++) await settle();
    expect(saves).toHaveLength(1);
    sandbox.dispose();
  });

  it('counts a press on the world’s own tool in the shell’s bar', async () => {
    const { sandbox, run, settle, saves, tools } = setup();
    run(`Dock.AddTool('Save log', null, function () { File.Save('log.txt', 'line'); });`);
    await settle();
    expect(saves).toHaveLength(0);
    tools[0]!();
    await settle();
    expect(saves.map((s) => s.name)).toEqual(['log.txt']);
    sandbox.dispose();
  });

  it('refuses an included document’s scripts', async () => {
    const { sandbox, run, settle, press, log, saves } = setup({ root: false });
    press();
    run(`File.Save('a', 'x').then(function (v) { Logging.Log('saved=' + v); });`);
    await settle();
    expect(log).toContain('saved=false');
    expect(saves).toHaveLength(0);
    sandbox.dispose();
  });
});

describe('the raw bridges, called by a hostile script', () => {
  it('make the host hold a copy for at most a few calls, and open nothing', async () => {
    const { sandbox, run, settle, saves } = setup();
    expect(MAX_FILE_CALLS_WAITING).toBe(4);
    const r = sandbox.evaluate(`(function () {
      var big = new ArrayBuffer(1024 * 1024), taken = 0;
      for (var i = 0; i < 300; i++) if (__fileSaveBytes('x', big, null, __cb.store(function () {})) === true) taken++;
      return taken;
    })()`);
    expect(r).toEqual({ ok: true, value: MAX_FILE_CALLS_WAITING });
    await settle();
    expect(saves).toHaveLength(0);
    run('1;');
    sandbox.dispose();
  });

  it('answer nothing for a call with no callback, a number that names no file, or data that is no buffer', async () => {
    const { sandbox, settle, press, saves } = setup();
    press();
    expect(sandbox.evaluate(`[__fileSaveText('a', 'x', null, 0), __fileSaveBytes('a', new ArrayBuffer(1), null, -1), __fileOpen(null, null, 'cb'), __fileSavePicture('a', 'picture-1', null)]`)).toEqual({
      ok: true,
      value: [false, false, false, false],
    });
    expect(sandbox.evaluate(`[__fileTake(1), __fileTake('1'), __fileTake(), __fileTake(-5)]`)).toEqual({ ok: true, value: [null, null, null, null] });
    sandbox.runScript(`__fileSaveBytes('a', 'not a buffer', null, __cb.store(function (v) { Logging.Log('odd=' + v); }));`, 't.js');
    await settle();
    expect(saves).toHaveLength(0);
    sandbox.dispose();
  });

  it('hand a picked file’s contents over once', async () => {
    const { sandbox, run, settle, press, log, answers } = setup();
    answers.open = picked('a.txt', 'once');
    press();
    run(`__fileOpen(null, null, __cb.store(function (f) {
           Logging.Log('first=' + __fileTake(f.token) + ' second=' + __fileTake(f.token));
         }));`);
    await settle();
    expect(log).toContain('first=once second=null');
    sandbox.dispose();
  });
});

describe('a camera’s picture, from a script', () => {
  const shot = (type = 'image/png') => ({ picture: new Blob([new Uint8Array([1, 2, 3])], { type }), width: 640, height: 360 });

  it('is an id with a size and a type, with nothing that reads its contents', async () => {
    const { sandbox, run, settle, log, shots, captures } = setup();
    shots.next = shot();
    run(`var cam = Camera.Create({});
         cam.Capture({ width: 640, height: 360, type: 'image/png', extra: 'dropped' }).then(function (p) {
           Logging.Log('own=' + Object.getOwnPropertyNames(p).sort().join());
           Logging.Log('proto=' + Object.getOwnPropertyNames(Object.getPrototypeOf(p)).sort().join());
           Logging.Log('json=' + JSON.stringify(p));
         });`);
    await settle();
    expect(captures).toEqual([{ id: 'camera-1', options: { width: 640, height: 360, type: 'image/png' } }]);
    expect(log).toContain('own=_id,height,type,width');
    expect(log).toContain('proto=Release,constructor');
    expect(log).toContain('json=' + JSON.stringify({ _id: 'picture-1', width: 640, height: 360, type: 'image/png' }));
    sandbox.dispose();
  });

  it('needs no press to take, and a press to save; it is saved as the image it is', async () => {
    const { sandbox, run, settle, press, log, saves, shots } = setup();
    shots.next = shot('image/jpeg');
    run(`var kept = null;
         Camera.Create({}).Capture().then(function (p) { kept = p; Logging.Log('took=' + (p !== null)); });
         function save() { File.Save('instrument.txt', kept, 'text/plain').then(function (v) { Logging.Log('saved=' + v); }); }`);
    await settle();
    expect(log).toContain('took=true');
    run('save();');
    await settle();
    expect(log).toContain('saved=false');
    expect(saves).toHaveLength(0);
    press();
    run('save();');
    await settle();
    expect(saves).toHaveLength(1);
    expect(saves[0]!.name).toBe('instrument.txt.jpg');
    expect(saves[0]!.type).toBe('image/jpeg');
    expect([...new Uint8Array(await saves[0]!.data.arrayBuffer())]).toEqual([1, 2, 3]);
    sandbox.dispose();
  });

  it('holds four at most, and has room again after a release', async () => {
    const { sandbox, run, settle, log, shots } = setup();
    shots.next = shot();
    run(`var cam = Camera.Create({}), held = [];
         function take(label) { cam.Capture().then(function (p) { if (p) held.push(p); Logging.Log(label + '=' + (p !== null)); }); }`);
    for (let i = 1; i <= 4; i++) {
      run(`take('p${i}');`);
      await settle();
      expect(log).toContain(`p${i}=true`);
    }
    run(`take('p5');`);
    await settle();
    expect(log).toContain('p5=false');
    run(`Logging.Log('released=' + held[0].Release()); `);
    await settle();
    run(`take('p6');`);
    await settle();
    expect(log).toContain('released=true');
    expect(log).toContain('p6=true');
    sandbox.dispose();
  });

  it('answers null where the camera gives no picture, and cannot save a picture it made up', async () => {
    const { sandbox, run, settle, press, log, saves, shots } = setup();
    shots.next = null;
    press();
    run(`Camera.Create({}).Capture().then(function (p) { Logging.Log('none=' + p); });
         __fileSavePicture('forged.png', 'picture-7', __cb.store(function (v) { Logging.Log('forged=' + v); }));`);
    await settle();
    expect(log).toContain('none=null');
    expect(log).toContain('forged=false');
    expect(saves).toHaveLength(0);
    sandbox.dispose();
  });
});

describe('a shell or a world without files', () => {
  const script = `var cam = Camera.Create({});
    Promise.all([File.Save('a', 'x'), File.Open(), cam ? cam.Capture() : null]).then(function (all) { Logging.Log('all=' + JSON.stringify(all)); });
    Logging.Log('limits=' + File.GetLimits());`;

  it('answers every call its refusal where the shell lacks the group, and fetches no file code', async () => {
    const { sandbox, run, settle, press, log, warnings, saves, loads } = setup({
      capabilities: { listed: new Set(['files', 'view-control']), supported: new Set(['view-control']) },
    });
    press();
    run(script);
    await settle();
    expect(log).toContain('all=[false,null,null]');
    expect(log).toContain('limits=null');
    expect(saves).toHaveLength(0);
    expect(loads()).toBe(0);
    expect(warnings.some((w) => w.includes('veml:9:unsupported-capability') && w.includes("'files'"))).toBe(true);
    sandbox.dispose();
  });

  it('answers every call its refusal where the shell has no files at all', async () => {
    const { sandbox, run, settle, log, saves } = setup({ noFiles: true });
    run(script);
    await settle();
    expect(log).toContain('all=[false,null,null]');
    expect(log).toContain('limits=null');
    expect(saves).toHaveLength(0);
    sandbox.dispose();
  });

  it('works, and says so once, for a world that uses files without listing them', async () => {
    const { sandbox, run, settle, press, warnings, saves } = setup({ capabilities: { listed: new Set(), supported: new Set(['files']) } });
    press();
    run(`File.Save('a', 'x'); File.GetLimits();`);
    await settle();
    expect(saves).toHaveLength(1);
    expect(warnings.filter((w) => w.includes("uses 'files' without listing it"))).toHaveLength(1);
    sandbox.dispose();
  });

  it('fetches the file code only when a script first asks', async () => {
    const { sandbox, run, settle, loads } = setup();
    run(`var limits = File.GetLimits(); Camera.Create({});`);
    await settle();
    expect(loads()).toBe(0);
    run(`File.Open();`);
    await settle();
    expect(loads()).toBe(1);
    sandbox.dispose();
  });

  it('leaves a call still waiting unanswered, without harm, when the world goes', async () => {
    const { sandbox, run, press } = setup();
    press();
    run(`File.Save('a', 'x').then(function () { Logging.Log('late'); });`);
    sandbox.dispose();
    await new Promise((r) => setTimeout(r, 5));
    expect(() => sandbox.tick(16)).not.toThrow();
  });
});
