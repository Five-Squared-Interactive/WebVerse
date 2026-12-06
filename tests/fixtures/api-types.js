// Copyright (c) 2019-2026 Five Squared Interactive
// SPDX-License-Identifier: MIT

// E2E fixture: WorldTypes math + statics run IN-SANDBOX; reported via Logging.
var z = Vector3.zero;
var n = new Vector3(0, 5, 0).GetNormalized();
var dot = Vector3.GetDotProduct(new Vector3(1, 2, 3), new Vector3(4, 5, 6));
var cross = Vector3.GetCrossProduct(new Vector3(1, 0, 0), new Vector3(0, 1, 0));
Logging.Log("zero=" + z.ToString());
Logging.Log("norm=" + n.ToString());
Logging.Log("dot=" + dot);
Logging.Log("cross=" + cross.ToString());
Logging.Log("qid=" + Quaternion.identity.w);
Logging.Log("red=" + Color.red.r + "," + Color.red.g + "," + Color.red.b);
Logging.Log("uuidlen=" + UUID.NewUUID().ToString().length);
// Levels (the e2e captures console.warn / console.error).
Logging.LogWarning("a warning from script");
Logging.LogError("an error from script");
