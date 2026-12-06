// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * `manifest` on the 4.0 parse path (§6.3): the declaration is kept, resolved
 * against the document; a `manifest:` name in a reference is kept as the
 * name, untouched by resolution, for the session to resolve once the
 * manifest is in hand.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL40 = 'https://worlds.example/site/hall/index.veml';
const NS = 'http://www.fivesqd.com/schemas/veml/4.0';
const world = (metadata: string, body: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<veml xmlns="${NS}" version="4.0"><metadata><title>t</title>${metadata}</metadata><environment>${body}</environment></veml>`;

function parsed(metadata: string, body: string) {
  const r = parseWorld40Xml(world(metadata, body), URL40);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

describe('the manifest declaration', () => {
  it('is kept and resolved against the document', () => {
    const r = parsed(`<manifest href="../manifest.json"/>`, '');
    expect(r.document.metadata.manifest).toEqual({ raw: '../manifest.json', resolved: 'https://worlds.example/site/manifest.json' });
  });

  it('is absent when the document declares none', () => {
    expect(parsed('', '').document.metadata.manifest).toBeUndefined();
  });
});

describe('manifest: names stay names until resolved', () => {
  it('in asset src, include href, prototype href and script src', () => {
    const r = parsed(
      `<manifest href="manifest.json"/><script src="manifest:game"/><prototype name="chair" href="manifest:chair"/>`,
      `<asset tag="h" src="manifest:hero"/><container tag="a"><include href="manifest:annex"/></container>`,
    );
    expect(r.document.metadata.scripts[0]?.resolved).toBe('manifest:game');
    expect(r.document.metadata.prototypes?.[0]?.url).toBe('manifest:chair');
    const [h, a] = r.document.environment.entities;
    expect(h && 'meshResources' in h ? h.meshResources[0]?.resolved : undefined).toBe('manifest:hero');
    expect(a?.include?.resolved).toBe('manifest:annex');
    expect(r.document.metadata.subsidiaryRefs).toEqual(['manifest:chair', 'manifest:annex']);
  });
});
