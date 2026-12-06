// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: a forged/stale id + a __proto__ tag degrade sanely.
Logging.Log("forged=" + (Entity.Get("not-a-real-id") ? "exists" : "null"));
Logging.Log("protoTag=" + (Entity.GetByTag("__proto__") ? "found" : "null"));
var stale = new BaseEntity("nope");
Logging.Log("stalemove=" + stale.SetPosition(new Vector3(1, 1, 1), true));
// A container with a __proto__ TAG is just a string — own-property-safe lookup.
ContainerEntity.Create(null, Vector3.zero, Quaternion.identity, Vector3.one, false, "__proto__", "pc-id", null);
var found = Entity.GetByTag("__proto__");
Logging.Log("byProto=" + (found ? found.tag : "none"));
Logging.Log("forged-done=1");
