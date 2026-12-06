// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/**
 * The 4.0 parser reads the client-hints profile
 * (specs/veml/profiles/client-hints.md): the world's hints arrive on the
 * document, `hints:vr` feeds the VR controls the shell already honours, and
 * a shell with the profile never calls its own elements unknown.
 */
import { describe, expect, it } from 'vitest';
import { parseWorld40Xml } from '../../src/veml/parse40';

const URL = 'https://worlds.example/w/x/index.veml';

function world(body: string, profile = '<profile>client-hints</profile>'): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<veml xmlns="http://www.fivesqd.com/schemas/veml/4.0"
      xmlns:hints="http://www.fivesqd.com/schemas/veml/4.0/profiles/client-hints" version="4.0">
  <metadata><title>Gallery</title>${profile}</metadata>
  <environment><background color="#20242cff"/>${body}</environment>
</veml>`;
}

function parse(xml: string) {
  const r = parseWorld40Xml(xml, URL);
  if (!r.ok) throw new Error(r.report.errors.map((e) => e.message).join('; '));
  return r;
}

const FULL = `<hints:hints>
  <hints:people avatar="avatars/guide.glb" labels="hide" label-height="2.1" tint="none"/>
  <hints:chat enabled="false" panel="hide"/>
  <hints:controls touch-buttons="jump" menu="hide"/>
  <hints:vr turn="smooth" stick-motion="true" left-pointer="teleport" right-pointer="none"/>
</hints:hints>`;

const names = (r: ReturnType<typeof parse>): string[] => r.report.warnings.map((w) => w.name);

describe('the client-hints profile in the 4.0 parser (#425 test 11)', () => {
  it("carries every hint the world set, under the runtime's names", () => {
    const r = parse(world(FULL));
    expect(r.document.environment.clientHints).toEqual({
      'people.avatar': 'avatars/guide.glb',
      'people.labels': 'hide',
      'people.label-height': '2.1',
      'people.tint': 'none',
      'chat.enabled': 'false',
      'chat.panel': 'hide',
      'controls.touch-buttons': 'jump',
      'controls.menu': 'hide',
      'vr.turn': 'smooth',
      'vr.stick-motion': 'true',
      'vr.left-pointer': 'teleport',
      'vr.right-pointer': 'none',
    });
  });

  it('hints:vr feeds the VR controls the shell already reads', () => {
    const r = parse(world(FULL));
    expect(r.document.metadata.controlFlags).toEqual({
      turnLocomotion: 'smooth',
      joystickMotion: true,
      leftVrPointer: 'teleport',
      rightVrPointer: 'none',
    });
  });

  it('carries a planet’s zoom and air, and never calls hints:planet unknown', () => {
    const r = parse(world('<hints:hints><hints:planet zoom="on" air="9000" clouds="0.4" cloud-altitude="1500" cloud-size="3000" wind="-6" cloud-color="#f0f0ff"/></hints:hints>'));
    expect(r.document.environment.clientHints).toEqual({
      'planet.zoom': 'on',
      'planet.air': '9000',
      'planet.clouds': '0.4',
      'planet.cloud-altitude': '1500',
      'planet.cloud-size': '3000',
      'planet.wind': '-6',
      'planet.cloud-color': '#f0f0ff',
    });
    expect(names(r)).not.toContain('veml:2:unknown-element');
  });

  it('carries how near a planet’s sites load, how many stand at once and how fast flight is for its height, to the planet', () => {
    const r = parse(world('<hints:hints><hints:planet site-distance="5000" site-limit="40" fly-speed="0.5"/></hints:hints>'));
    expect(r.document.environment.clientHints).toEqual({ 'planet.site-distance': '5000', 'planet.site-limit': '40', 'planet.fly-speed': '0.5' });
    expect(names(r)).not.toContain('veml:client-hints:unknown-attribute');
  });

  it('a shell with the profile never calls its own elements unknown, nor the profile unsupported', () => {
    const r = parse(world(FULL));
    expect(names(r)).not.toContain('veml:2:unknown-element');
    expect(names(r)).not.toContain('veml:4.0-port:profile-unsupported');
  });

  it('an unusable value warns and the default stands; a clamped number is kept', () => {
    const r = parse(world('<hints:hints><hints:people labels="blink" label-height="99"/></hints:hints>'));
    expect(names(r)).toContain('veml:client-hints:unknown-value');
    expect(names(r)).toContain('veml:client-hints:out-of-range');
    expect(r.document.environment.clientHints).toEqual({ 'people.label-height': '10' });
  });

  it('takes no planet day from hints:planet: the hour, the day, the season and the tide’s period are unknown hints', () => {
    const r = parse(world('<hints:hints><hints:planet time="12" day-length="1200" sun-latitude="10" tide-period="600" zoom="on"/></hints:hints>'));
    expect(r.document.environment.clientHints).toEqual({ 'planet.zoom': 'on' });
    expect(names(r).filter((n) => n === 'veml:client-hints:unknown-attribute')).toHaveLength(4);
  });

  it('an unknown attribute warns; a second hints:hints is ignored with a warning', () => {
    const r = parse(world('<hints:hints><hints:chat volume="11"/></hints:hints><hints:hints/>'));
    expect(names(r)).toContain('veml:client-hints:unknown-attribute');
    expect(names(r)).toContain('veml:client-hints:duplicate');
  });

  it('without the profile declared, the elements stay unknown and nothing is honoured', () => {
    const r = parse(world(FULL, ''));
    expect(r.document.environment.clientHints).toBeUndefined();
    expect(names(r)).toContain('veml:2:unknown-element');
  });
});
