import test from "node:test";
import assert from "node:assert/strict";

import { executeTool } from "../src/tools.js";

test("unknown tool throws", () => {
  assert.throws(() => executeTool("not_exists", {}), /Unknown tool/);
});
