// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
/**
 * The page narrows where a form may go, as the first thing it does.
 *
 * Its markup lets a form go to any https site, because a visitor may add a
 * service the page was not built with and a page cannot widen its policy
 * from script. It can narrow it: a second policy, inserted before anything
 * else runs, lists the services the page was built with and the ones this
 * visitor added, and the browser enforces both.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { narrowFormAction, narrowedPolicy } from '../../src/outer/narrowPolicy';
import { mayAddServices, mayHandTo, namedByPolicy, readPagePolicy } from '../../src/outer/outerPolicy';
import { storedServices } from '../../src/outer/addedServices';
import { entryNarrowsFirst } from '../../tooling/outer-page.mjs';

const narrowsFirst = entryNarrowsFirst as (source: string) => boolean;

const BUILT = 'https://publish.example';
const MINE = 'https://mine.example';
const MARKUP = `default-src 'none'; script-src 'self'; connect-src 'self'; form-action https: ${BUILT}; base-uri 'none'`;
const kept = (...addresses: string[]): string => JSON.stringify(addresses.map((address) => ({ address })));

function page(o: { policy?: string; services?: string[]; referrer?: string } = {}): void {
  document.head.innerHTML =
    (o.services ?? [`${BUILT}/handoff`]).map((address) => `<meta name="webverse-handoff" content="${address}">`).join('') +
    `<meta http-equiv="Content-Security-Policy" content="${o.policy ?? MARKUP}">` +
    `<meta name="referrer" content="${o.referrer ?? 'strict-origin'}">`;
}
const policies = (): string[] => [...document.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')].map((meta) => meta.getAttribute('content') ?? '');
/** Whether the page's own check would let a form go to `origin`, reading every policy the page has. */
const effective = (origin: string): boolean => {
  const read = readPagePolicy(document);
  return mayHandTo(origin, read.policies, read.referrer);
};

beforeEach(() => page());

describe('the narrowing policy', () => {
  it('is a second policy in the head that says where a form may go and nothing else', () => {
    narrowFormAction(document, null);
    expect(policies()).toEqual([MARKUP, `form-action ${BUILT}`]);
    const inserted = document.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')[1]!;
    expect(inserted.parentElement).toBe(document.head);
  });

  it('lists the services the page was built with and the ones this visitor added, each by its origin', () => {
    narrowFormAction(document, kept(`${MINE}/handoff`, 'https://b.example:8443/in'));
    expect(policies()[1]).toBe(`form-action ${BUILT} ${MINE} https://b.example:8443`);
  });

  it('names no scheme and no wildcard, whatever is kept', () => {
    narrowFormAction(document, JSON.stringify([{ address: 'https:' }, { address: '*' }, { address: 'https://*.example/in' }, { address: `${MINE}/handoff` }]));
    expect(policies()[1]).toBe(`form-action ${BUILT} ${MINE}`);
    expect(policies()[1]).not.toMatch(/https:(\s|$)|\*/);
  });

  // What is kept is read as a stranger's before it is given a place in the policy.
  it('lists a kept service only when it reads as one, and only when the markup would let a form reach it', () => {
    narrowFormAction(
      document,
      JSON.stringify([
        { address: 'http://evil.example/handoff' },
        { address: 'javascript:alert(1)' },
        { address: 'http://127.0.0.1:8787/handoff' },
        { origin: 'https://evil.example' },
        { address: `${MINE}/handoff` },
      ]),
    );
    expect(policies()[1]).toBe(`form-action ${BUILT} ${MINE}`);
  });

  it('on a build for this machine a kept service on this machine is listed, by its own origin and no wildcard', () => {
    page({ policy: `default-src 'none'; form-action https: http://127.0.0.1:8787 http://127.0.0.1:* http://localhost:*`, services: ['http://127.0.0.1:8787/handoff'] });
    narrowFormAction(document, kept('http://localhost:9000/in'));
    expect(policies()[1]).toBe('form-action http://127.0.0.1:8787 http://localhost:9000');
  });

  it('is never more than the page\'s own and a few of the visitor\'s', () => {
    narrowFormAction(document, kept(...Array.from({ length: 30 }, (_, i) => `https://s${i}.example/in`)));
    expect(policies()[1]!.split(' ').length).toBe(1 + 1 + 8);
  });

  it('on a page that names no service lets no form go anywhere', () => {
    page({ policy: "default-src 'none'; form-action 'none'", services: [], referrer: 'no-referrer' });
    narrowFormAction(document, kept(`${MINE}/handoff`));
    expect(policies()[1]).toBe("form-action 'none'");
  });

  it('the text of it is a pure reading of origins', () => {
    expect(narrowedPolicy([BUILT, MINE, BUILT])).toBe(`form-action ${BUILT} ${MINE}`);
    expect(narrowedPolicy([])).toBe("form-action 'none'");
  });
});

describe("the page's own check reads what the browser enforces: every policy it has", () => {
  it('a service the visitor has not added is refused once the page has narrowed, though the markup alone would have let a form reach it', () => {
    const unstored = 'https://elsewhere.example';
    // The markup alone: any https site.
    expect(mayHandTo(unstored, MARKUP, 'strict-origin')).toBe(true);
    expect(effective(unstored)).toBe(true);
    narrowFormAction(document, kept(`${MINE}/handoff`));
    expect(effective(unstored)).toBe(false);
    expect(effective(MINE)).toBe(true);
    expect(effective(BUILT)).toBe(true);
  });

  it('a later, narrower policy counts too: a service taken away is refused from then on', () => {
    narrowFormAction(document, kept(`${MINE}/handoff`));
    expect(effective(MINE)).toBe(true);
    narrowFormAction(document, kept());
    expect(policies()).toHaveLength(3);
    expect(effective(MINE)).toBe(false);
    expect(effective(BUILT)).toBe(true);
  });

  it('one policy that does not let a form go there is enough to refuse it, in whatever order', () => {
    expect(mayHandTo(MINE, [MARKUP, `form-action ${BUILT}`], 'strict-origin')).toBe(false);
    expect(mayHandTo(MINE, [`form-action ${BUILT}`, MARKUP], 'strict-origin')).toBe(false);
    expect(mayHandTo(MINE, [MARKUP, "script-src 'self'"], 'strict-origin')).toBe(true);
    expect(mayHandTo(MINE, [], 'strict-origin')).toBe(false);
    expect(mayHandTo(MINE, ["script-src 'self'"], 'strict-origin')).toBe(false);
  });

  it('a service the visitor added is offered only when a policy names its origin itself, which only the narrowing does', () => {
    expect(namedByPolicy(MINE, [MARKUP])).toBe(false);
    expect(namedByPolicy(MINE, [MARKUP, `form-action ${BUILT} ${MINE}`])).toBe(true);
    expect(namedByPolicy(MINE, [MARKUP, `form-action ${BUILT} https://mine.example.evil.example`])).toBe(false);
    expect(namedByPolicy(MINE, [`img-src ${MINE}`])).toBe(false);
  });

  it('a service may be added only on a page whose markup is wide and which has narrowed', () => {
    expect(mayAddServices([MARKUP], 'strict-origin')).toBe(false);
    expect(mayAddServices([MARKUP, `form-action ${BUILT}`], 'strict-origin')).toBe(true);
    expect(mayAddServices([`default-src 'none'; form-action ${BUILT}`, `form-action ${BUILT}`], 'strict-origin')).toBe(false);
    expect(mayAddServices([MARKUP, `form-action ${BUILT}`], 'no-referrer')).toBe(false);
    expect(mayAddServices([MARKUP, 'form-action https:'], 'strict-origin')).toBe(false);
  });
});

describe('it is the first thing the page does', () => {
  const entry = readFileSync(join(__dirname, '../../src/outer/outerMain.ts'), 'utf8');

  it('the entry module narrows before it does anything else', () => {
    expect(narrowsFirst(entry)).toBe(true);
  });

  it('an entry that mounts the page first, or never narrows, is found', () => {
    const imports = "import { a } from './a';\nimport { b } from './b';\n";
    expect(narrowsFirst(`${imports}narrowFormAction(document, storedAdded(window));\nmountOuterPage(window, document);\n`)).toBe(true);
    expect(narrowsFirst(`// narrowFormAction(document, storedAdded(window));\n${imports}mountOuterPage(window, document);\n`)).toBe(false);
    expect(narrowsFirst(`${imports}mountOuterPage(window, document);\nnarrowFormAction(document, storedAdded(window));\n`)).toBe(false);
    expect(narrowsFirst(`${imports}const x = 1;\nnarrowFormAction(document, storedAdded(window));\n`)).toBe(false);
    expect(narrowsFirst(`${imports}if (false) narrowFormAction(document, storedAdded(window));\n`)).toBe(false);
  });

  it('nothing the entry brings in does anything by being brought in: no module of the page runs code of its own at the top', () => {
    // A form can leave the page only from script, and the page's only script is this entry. What it imports is
    // evaluated before its first statement, so none of it may act: no listener added, no element made, no call.
    const dir = join(__dirname, '../../src/outer');
    for (const name of ['outerPage.ts', 'narrowPolicy.ts', 'outerPolicy.ts', 'outerStore.ts', 'addedServices.ts', 'handoff.ts']) {
      const text = readFileSync(join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const top = text.split('\n').filter((line) => /^\S/.test(line));
      const acting = top.filter((line) => !/^(import|export|const|let|type|interface|function|async function|class|}|\)|\]|[|&]|\/\/)/.test(line));
      expect(acting, name).toEqual([]);
      expect(top.filter((line) => /^(export )?const \w+ = (document|window)\b|addEventListener|\.submit\(/.test(line)), name).toEqual([]);
    }
  });

  it('what is kept goes out and comes back through the narrowing unchanged in kind', () => {
    narrowFormAction(document, storedServices([{ address: `${MINE}/handoff`, origin: MINE, host: 'mine.example', name: 'mine.example' }]));
    expect(policies()[1]).toBe(`form-action ${BUILT} ${MINE}`);
  });
});
