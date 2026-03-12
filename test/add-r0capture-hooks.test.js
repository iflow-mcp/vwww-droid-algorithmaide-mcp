import test from "node:test";
import assert from "node:assert/strict";

import { executeTool } from "../src/tools.js";

test("add_r0capture_hooks dryRun", () => {
  const out = executeTool("add_r0capture_hooks", {
    targetPackage: "com.demo.target",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.mode, "reset_then_apply");
  assert.equal(out.generatedFrom.packId, "network_capture_r0capture_style");
  assert.ok(out.generatedFrom.hookCount > 0);
});
