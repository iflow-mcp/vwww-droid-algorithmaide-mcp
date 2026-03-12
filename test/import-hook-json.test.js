import test from "node:test";
import assert from "node:assert/strict";

import { executeTool } from "../src/tools.js";

test("import_hook_json dryRun", () => {
  const out = executeTool("import_hook_json", {
    targetPackage: "com.demo.target",
    configJson: { enableScript: "", hookList: [] },
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.remoteConfigPath, "/sdcard/Android/data/com.junge.algorithmAidePro/files/config/com.demo.target.json");
  assert.ok(Array.isArray(out.executed));
  assert.equal(out.executed.length, 0);
  assert.ok(out.plannedActions.length > 0);
});
