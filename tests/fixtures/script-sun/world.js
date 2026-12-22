// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// The world declares no light: its one light is this script's sun, made as the script starts. The shell's
// default lighting should not light the world as well, so what is lit and what is in shade is this sun's
// doing alone. The right-hand box is given a fifth of the sun's light, so it should be clearly darker than
// the left-hand one.

var sun = LightEntity.Create(null, new Vector3(0, 10, 0), Quaternion.CreateLookRotation(new Vector3(-0.4, -1, -0.6)));
sun.SetLightType(LightType.Directional);
sun.SetLightProperties(new Color(1, 0.95, 0.85, 1), 0, 1.5);
sun.SetVisibility(true);

var dimmed = Entity.Get('dimmed');
if (dimmed) dimmed.SetSunlight(0.2);
Logging.Log('script sun made; dimmed box sunlight ' + (dimmed ? dimmed.GetSunlight() : 'n/a'));
