import test from "node:test";
import assert from "node:assert/strict";

import { executeTool } from "../src/tools.js";

test("collect_exported_logs dryRun", () => {
  const out = executeTool("collect_exported_logs", {
    targetPackage: "com.mb.hawkeye",
    outputDir: ".tmp/test-device-logs",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.pulled.length, 2);
  assert.equal(out.pulled[0].sourceId, "frida_export_html");
  assert.equal(out.pulled[1].sourceId, "legacy_hook_exports");
  assert.match(out.pulled[0].remote, /fridaLog\.html$/);
  assert.match(out.pulled[1].remote, /\/Log\/\*\.log$/);
});
