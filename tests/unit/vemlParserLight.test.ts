// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Parser coverage for the light forward-extension fields. Light is EMPTY in
// the XSD;
// v4 reads the WorldKit Blender plugin's child elements as data (zero Babylon).
import { describe, expect, it } from 'vitest';
import { parseVeml } from '../../src/veml/parser';
import type { VemlLightEntity } from '../../src/veml/documentModel';

const BASE = 'https://worlds.example.com/demo/index.veml';

function light(inner: string): { entity: VemlLightEntity; warnings: number } {
  const xml = `<?xml version="1.0"?><veml><environment>
    <entity xsi:type="light" tag="l">
      <transform xsi:type="scaletransform">
        <position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation><scale x="1" y="1" z="1"></scale>
      </transform>
      ${inner}
    </entity>
  </environment></veml>`;
  const r = parseVeml(xml, BASE);
  if (!r.ok) throw new Error('parse failed');
  return {
    entity: r.document.environment.entities[0] as VemlLightEntity,
    warnings: r.report.warnings.length,
  };
}

describe('parser light forward-extension (Story 2.4)', () => {
  it('captures light-type/color/intensity/range/spot-angle/cast-shadows', () => {
    const { entity, warnings } = light(
      '<light-type>spot</light-type><color>#ff8040ff</color><intensity>2</intensity><range>20</range><spot-angle>35</spot-angle><cast-shadows>true</cast-shadows><temperature>2700</temperature>',
    );
    expect(entity.type).toBe('light');
    expect(entity.lightType).toBe('spot');
    expect(entity.color).toBe('#ff8040ff');
    expect(entity.intensity).toBe(2);
    expect(entity.range).toBe(20);
    expect(entity.spotAngle).toBe(35);
    expect(entity.castShadows).toBe(true);
    expect(entity.temperature).toBe(2700);
    // The authored light fields are known — they must NOT warn as unknown content.
    expect(warnings).toBe(0);
  });

  it('leaves fields absent (and cast-shadows false) for a bare light — the Unity default path', () => {
    const { entity } = light('');
    expect(entity.lightType).toBeUndefined();
    expect(entity.color).toBeUndefined();
    expect(entity.intensity).toBeUndefined();
    expect(entity.range).toBeUndefined();
    expect(entity.spotAngle).toBeUndefined();
    expect(entity.temperature).toBeUndefined();
    expect(entity.castShadows).toBe(false);
  });
});
