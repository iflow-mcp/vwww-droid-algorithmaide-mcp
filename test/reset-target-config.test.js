import test from "node:test";
import assert from "node:assert/strict";

import { executeTool } from "../src/tools.js";

test("reset_target_config dryRun", () => {
  const out = executeTool("reset_target_config", {
    targetPackage: "com.demo.target",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.reset, true);
  assert.equal(out.mode, "reset_then_apply");
});
