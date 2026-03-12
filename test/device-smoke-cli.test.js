import test from "node:test";
import assert from "node:assert/strict";

import { SMOKE_SUITE_CASES, parseSuiteCases } from "../scripts/device-smoke.js";

test("parseSuiteCases uses default suite when input is empty", () => {
  assert.deepEqual(parseSuiteCases(""), SMOKE_SUITE_CASES);
});

test("parseSuiteCases accepts explicit known cases", () => {
  assert.deepEqual(parseSuiteCases("hooks_agent,reset_clean"), ["hooks_agent", "reset_clean"]);
});

test("parseSuiteCases rejects unknown case", () => {
  assert.throws(() => parseSuiteCases("hooks_agent,unknown_case"), /未知 case/);
});
