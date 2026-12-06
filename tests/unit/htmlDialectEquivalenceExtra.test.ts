// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

/** @vitest-environment jsdom */
// Unit tier: XML / HTML-dialect EQUIVALENCE-COMPLETENESS.
//
// The checked-in equivalence.{veml,html} fixture covers title/background/spawn/
// sizetransform/scaletransform/2-deep-nesting/link. This file stresses the
// REST of the model surface the single fixture dodges, so the "shared table =>
// no drift" claim is proven across the whole model, not one happy path:
//   - every transform kind incl. canvastransform (attr-selects-kind vs xsi:type)
//   - a mesh with mesh-name + MULTIPLE mesh-resources
//   - an audio entity with ALL fields (be/ne defaults exercised with values)
//   - a light with the forward-extension fields
//   - a canvas with text/image/button children (UI tier)
//   - nested hierarchy 3 deep
//   - an entity carrying BOTH a link AND its subtype payload
//   - defaults applied identically when attrs are OMITTED
//
// Each pair authors the SAME world in XML and in the veml-* dialect and asserts
// the parsed VemlDocuments deep-equal.
import { describe, expect, it } from 'vitest';
import { parseVeml } from '../../src/veml/parser';
import { parseVemlHtml } from '../../src/veml/htmlDialect';

const BASE = 'https://worlds.example.com/demo/index.veml';

/** Assert an XML world and its veml-* HTML twin parse to deep-equal documents. */
function twin(xmlBody: string, htmlBody: string): void {
  const xml = parseVeml(`<veml><environment>${xmlBody}</environment></veml>`, BASE);
  const html = parseVemlHtml(`<veml-world>${htmlBody}</veml-world>`, BASE);
  if (!xml.ok) throw new Error(`XML twin failed: ${xml.report.errors[0]?.message}`);
  if (!html.ok) throw new Error(`HTML twin failed: ${html.report.errors[0]?.message}`);
  expect(html.document.environment.entities).toEqual(xml.document.environment.entities);
}

describe('equivalence completeness — transform kinds (G.5)', () => {
  it('canvastransform: attr-selection matches the xsi:type canvastransform', () => {
    twin(
      `<entity xsi:type="canvas" tag="ui">
         <transform xsi:type="canvastransform">
           <position-percent x="0.5" y="0.25"></position-percent>
           <size-percent x="0.4" y="0.3"></size-percent>
         </transform>
       </entity>`,
      `<veml-canvas tag="ui" position-percent="0.5 0.25" size-percent="0.4 0.3"></veml-canvas>`,
    );
  });

  it('canvastransform with align + stretch attrs', () => {
    twin(
      `<entity xsi:type="canvas" tag="ui">
         <transform xsi:type="canvastransform" align-horizontal="center" align-vertical="top" stretch-to-parent="true">
           <position-percent x="0" y="0"></position-percent>
           <size-percent x="1" y="1"></size-percent>
         </transform>
       </entity>`,
      `<veml-canvas tag="ui" position-percent="0 0" size-percent="1 1" align-horizontal="center" align-vertical="top" stretch-to-parent="true"></veml-canvas>`,
    );
  });

  it('sizetransform vs scaletransform pick the same kind', () => {
    twin(
      `<entity xsi:type="cubemesh" tag="s">
         <transform xsi:type="sizetransform">
           <position x="1" y="2" z="3"></position><rotation x="0" y="0" z="0" w="1"></rotation>
           <size x="4" y="5" z="6"></size>
         </transform><color>red</color>
       </entity>
       <entity xsi:type="cubemesh" tag="c">
         <transform xsi:type="scaletransform">
           <position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation>
           <scale x="2" y="2" z="2"></scale>
         </transform><color>blue</color>
       </entity>`,
      `<veml-cubemesh tag="s" position="1 2 3" size="4 5 6" color="red"></veml-cubemesh>
       <veml-cubemesh tag="c" position="0 0 0" scale="2 2 2" color="blue"></veml-cubemesh>`,
    );
  });
});

describe('equivalence completeness — resources & payloads (G.5)', () => {
  it('mesh with mesh-name + MULTIPLE mesh-resources', () => {
    twin(
      `<entity xsi:type="mesh" tag="model">
         <transform xsi:type="scaletransform">
           <position x="1" y="2" z="3"></position><rotation x="0" y="0" z="0" w="1"></rotation>
           <scale x="1" y="1" z="1"></scale>
         </transform>
         <mesh-name>Body</mesh-name>
         <mesh-resource>a.glb</mesh-resource>
         <mesh-resource>b.glb</mesh-resource>
       </entity>`,
      `<veml-mesh tag="model" position="1 2 3" scale="1 1 1" mesh-name="Body" mesh-resource="a.glb b.glb"></veml-mesh>`,
    );
  });

  it('audio with ALL fields (be/ne carrying explicit non-default values)', () => {
    twin(
      `<entity xsi:type="audio" tag="snd">
         <audio-file>music.mp3</audio-file>
         <auto-play>false</auto-play>
         <loop>false</loop>
         <priority>5</priority>
         <volume>0.5</volume>
         <pitch>1</pitch>
         <stereo-pan>0.25</stereo-pan>
       </entity>`,
      `<veml-audio tag="snd" src="music.mp3" auto-play="false" loop="false" priority="5" volume="0.5" pitch="1" stereo-pan="0.25"></veml-audio>`,
    );
  });

  it('light with the forward-extension fields', () => {
    twin(
      `<entity xsi:type="light" tag="sun">
         <light-type>directional</light-type>
         <color>#ffffff</color>
         <intensity>1.5</intensity>
         <range>100</range>
         <spot-angle>45</spot-angle>
         <cast-shadows>true</cast-shadows>
       </entity>`,
      `<veml-light tag="sun" light-type="directional" color="#ffffff" intensity="1.5" range="100" spot-angle="45" cast-shadows="true"></veml-light>`,
    );
  });

  it('a canvas with text/image/button children (UI tier)', () => {
    twin(
      `<entity xsi:type="canvas" tag="ui">
         <transform xsi:type="canvastransform">
           <position-percent x="0.5" y="0.5"></position-percent>
           <size-percent x="0.25" y="0.25"></size-percent>
         </transform>
         <entity xsi:type="text" tag="label" text="Hello" font-size="24" bold="true" color="#fff">
           <transform xsi:type="canvastransform">
             <position-percent x="0" y="0"></position-percent><size-percent x="1" y="1"></size-percent>
           </transform>
         </entity>
         <entity xsi:type="button" tag="btn" on-click-event="clicked" color="#0f0">
           <transform xsi:type="canvastransform">
             <position-percent x="0" y="0"></position-percent><size-percent x="1" y="1"></size-percent>
           </transform>
         </entity>
         <entity xsi:type="image" tag="pic">
           <transform xsi:type="canvastransform">
             <position-percent x="0" y="0"></position-percent><size-percent x="1" y="1"></size-percent>
           </transform>
           <image-file>pic.png</image-file>
         </entity>
       </entity>`,
      `<veml-canvas tag="ui" position-percent="0.5 0.5" size-percent="0.25 0.25">
         <veml-text tag="label" text="Hello" font-size="24" bold="true" color="#fff" position-percent="0 0" size-percent="1 1"></veml-text>
         <veml-button tag="btn" on-click-event="clicked" color="#0f0" position-percent="0 0" size-percent="1 1"></veml-button>
         <veml-image tag="pic" src="pic.png" position-percent="0 0" size-percent="1 1"></veml-image>
       </veml-canvas>`,
    );
  });
});

describe('equivalence completeness — hierarchy & link+payload (G.5)', () => {
  it('nested hierarchy 3 deep', () => {
    twin(
      `<entity xsi:type="container" tag="a">
         <entity xsi:type="container" tag="b">
           <entity xsi:type="spheremesh" tag="c"><color>blue</color></entity>
         </entity>
       </entity>`,
      `<veml-container tag="a">
         <veml-container tag="b">
           <veml-spheremesh tag="c" color="blue"></veml-spheremesh>
         </veml-container>
       </veml-container>`,
    );
  });

  it('an entity carrying BOTH a link AND its subtype payload (color)', () => {
    twin(
      `<entity xsi:type="spheremesh" tag="portal">
         <transform xsi:type="scaletransform">
           <position x="0" y="1" z="-6"></position><rotation x="0" y="0" z="0" w="1"></rotation>
           <scale x="1" y="1" z="1"></scale>
         </transform>
         <link href="b.veml">Go B</link>
         <color>#5a78d2ff</color>
       </entity>`,
      `<veml-spheremesh tag="portal" position="0 1 -6" scale="1 1 1" link="b.veml" link-label="Go B" color="#5a78d2ff"></veml-spheremesh>`,
    );
  });
});

describe('equivalence completeness — omitted attrs take identical defaults (G.5)', () => {
  it('an audio with NO fields gets the SAME XSD defaults on both sides', () => {
    twin(
      `<entity xsi:type="audio" tag="a"></entity>`,
      `<veml-audio tag="a"></veml-audio>`,
    );
  });

  it('a bare primitive with only a scaletransform omitting <scale> defaults (1,1,1) both ways', () => {
    twin(
      `<entity xsi:type="cubemesh" tag="c">
         <transform xsi:type="scaletransform">
           <position x="0" y="0" z="0"></position><rotation x="0" y="0" z="0" w="1"></rotation>
         </transform>
       </entity>`,
      `<veml-cubemesh tag="c" position="0 0 0"></veml-cubemesh>`,
    );
  });
});
