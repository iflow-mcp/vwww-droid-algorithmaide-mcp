import test from "node:test";
import assert from "node:assert/strict";

import * as adbFacade from "../src/lib/adb.js";
import { applyAlgorithmAideConfig } from "../src/lib/algorithm-aide-backend.js";
import { readRemoteConfig } from "../src/lib/device-adapters.js";
import { collectRuntimeLogs } from "../src/lib/runtime-log-tools.js";
import { runVerifiedWorkflow } from "../src/lib/workflow-orchestrator.js";

test("adb facade re-exports split internal modules", () => {
  assert.equal(adbFacade.readRemoteConfig, readRemoteConfig);
  assert.equal(adbFacade.applyAlgorithmAideConfig, applyAlgorithmAideConfig);
  assert.equal(adbFacade.collectRuntimeLogs, collectRuntimeLogs);
  assert.equal(adbFacade.runVerifiedWorkflow, runVerifiedWorkflow);
});
