import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

import { assertStableEnvelope, withDefaultEnvelope } from "../src/lib/result-envelope.js";
import { executeTool } from "../src/tools.js";

const profileDir = resolve(process.cwd(), "profiles");

test("withDefaultEnvelope normalizes stable envelope field types", () => {
  const out = withDefaultEnvelope({
    plannedActions: [1, "two"],
    executedActions: ["three"],
    artifacts: [],
    verification: null,
    warnings: [false],
    nextSuggestedStep: 42
  });

  assert.deepEqual(out.plannedActions, ["1", "two"]);
  assert.deepEqual(out.executedActions, ["three"]);
  assert.deepEqual(out.artifacts, {});
  assert.deepEqual(out.verification, {});
  assert.deepEqual(out.warnings, ["false"]);
  assert.equal(out.nextSuggestedStep, "42");
  assertStableEnvelope(out, "normalized");
});

const dryRunEnvelopeCases = [
  ["read_target_state", { targetPackage: "com.mb.hawkeye", dryRun: true }],
  ["apply_algorithm_aide_config", { targetPackage: "com.mb.hawkeye", configPatch: { printToast: true }, dryRun: true }],
  [
    "add_custom_hooks",
    {
      targetPackage: "com.mb.hawkeye",
      hookEntries: [{ className: "com.mb.hawkeye.MainActivity", methodName: "runPluginTest", parameterSign: "" }],
      dryRun: true
    }
  ],
  ["sync_appswitch_state", { targetPackage: "com.mb.hawkeye", dryRun: true }],
  ["sync_lsposed_scope", { targetPackage: "com.mb.hawkeye", dryRun: true }],
  [
    "replace_frida_script",
    {
      targetPackage: "com.mb.hawkeye",
      scriptName: "probe.js",
      scriptContent: "__aaLogHit('com.mb.hawkeye.MainActivity', 'onResume', 'ok');",
      dryRun: true
    }
  ],
  ["collect_runtime_logs", { targetPackage: "com.mb.hawkeye", dryRun: true }],
  ["search_hook_logs", { targetPackage: "com.mb.hawkeye", query: "runPluginTest", dryRun: true }],
  ["get_hook_log_context", { targetPackage: "com.mb.hawkeye", entryId: 1, dryRun: true }],
  ["inspect_hook_candidate", { targetPackage: "com.mb.hawkeye", query: "runPluginTest", dryRun: true }],
  ["query_hook_logs", { targetPackage: "com.mb.hawkeye", dryRun: true }],
  ["query_agent_logs", { targetPackage: "com.mb.hawkeye", query: "runPluginTest", dryRun: true }],
  ["query_frida_logs", { targetPackage: "com.mb.hawkeye", query: "onResume", dryRun: true }],
  [
    "inject_frida_script",
    {
      targetPackage: "com.mb.hawkeye",
      scriptName: "probe.js",
      scriptContent: "__aaLogHit('com.mb.hawkeye.MainActivity', 'onResume', 'ok');",
      dryRun: true
    }
  ],
  ["run_verified_workflow", { targetPackage: "com.mb.hawkeye", collectLogs: true, dryRun: true }],
  ["add_r0capture_hooks", { targetPackage: "com.mb.hawkeye", dryRun: true }],
  ["reset_target_config", { targetPackage: "com.mb.hawkeye", dryRun: true }],
  ["import_hook_json", { targetPackage: "com.mb.hawkeye", configJson: { enableScript: "", hookList: [] }, dryRun: true }],
  ["collect_exported_logs", { targetPackage: "com.mb.hawkeye", dryRun: true }]
];

for (const [toolName, args] of dryRunEnvelopeCases) {
  test(`${toolName} dryRun returns stable envelope`, () => {
    const out = executeTool(toolName, args);
    assertStableEnvelope(out, toolName);
  });
}

test("apply_hook_profile dryRun keeps stable envelope", () => {
  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });

  executeTool("save_hook_profile", {
    profileName: "envelope-profile",
    configJson: { enableScript: "", hookList: [] }
  });

  const out = executeTool("apply_hook_profile", {
    profileName: "envelope-profile",
    targetPackage: "com.mb.hawkeye",
    dryRun: true
  });

  assertStableEnvelope(out, "apply_hook_profile");

  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
});
