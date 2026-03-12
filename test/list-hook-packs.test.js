import test from "node:test";
import assert from "node:assert/strict";

import { executeTool } from "../src/tools.js";

test("list_hook_packs", () => {
  const out = executeTool("list_hook_packs", {});
  assert.equal(out.ok, true);
  assert.ok(out.packs.some((p) => p.id === "network_capture_r0capture_style"));
});
