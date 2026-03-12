import test from "node:test";
import assert from "node:assert/strict";

import { runReleaseSelfcheck } from "../scripts/release-selfcheck.js";

test("release selfcheck passes and reports required checks", () => {
  const result = runReleaseSelfcheck();

  assert.equal(result.mode, "release_selfcheck");
  assert.equal(result.ok, true);
  assert.ok(Array.isArray(result.checks));

  const checkNames = result.checks.map((item) => item.name);
  assert.ok(checkNames.includes("tool_contracts_match_source"));
  assert.ok(checkNames.includes("readme_tool_groups_match_source"));
  assert.ok(checkNames.includes("tool_json_examples_parse"));
  assert.ok(checkNames.includes("tool_json_examples_known_tools"));
  assert.ok(checkNames.includes("tool_json_examples_required_args"));
  assert.ok(checkNames.includes("doc_commands_reference_existing_entries"));
  assert.ok(checkNames.includes("minimal_loop_stable_envelope"));
});
