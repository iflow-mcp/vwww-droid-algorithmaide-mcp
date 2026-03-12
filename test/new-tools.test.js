import test from "node:test";
import assert from "node:assert/strict";

import { executeTool } from "../src/tools.js";

test("read_target_state dryRun exposes layered state and prioritized log sources", () => {
  const out = executeTool("read_target_state", {
    targetPackage: "com.mb.hawkeye",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.match(out.artifacts.configState.path, /\/files\/config\/com\.mb\.hawkeye\.json$/);
  assert.equal(out.artifacts.appSwitchState.path, "/data/system/junge/AppSwitch.json");
  assert.equal(out.artifacts.logListState.path, "/data/system/junge/logList.json");
  assert.equal(out.artifacts.providerState.config, null);
  assert.equal(out.artifacts.lsposedState.strategy, "adb_root");
  assert.equal(out.artifacts.logSources[0].id, "sqlite_db");
  assert.equal(out.artifacts.logSources[1].id, "frida_runtime_log");
  assert.equal(out.artifacts.appSwitchState.storageEnabled, null);
});

test("collect_runtime_logs dryRun prefers sqlite and frida runtime logs", () => {
  const out = executeTool("collect_runtime_logs", {
    targetPackage: "com.mb.hawkeye",
    outputDir: ".tmp/test-runtime-logs",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.pulled.length, 4);
  assert.equal(out.pulled[0].sourceId, "sqlite_db");
  assert.equal(out.pulled[1].sourceId, "frida_runtime_log");
});

test("query_hook_logs dryRun plans sqlite and frida queries", () => {
  const out = executeTool("query_hook_logs", {
    targetPackage: "com.mb.hawkeye",
    className: "com.mb.hawkeye.MainActivity",
    methodName: "onCreate",
    limit: 10,
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.filters.limit, 10);
  assert.equal(out.artifacts.filters.className, "com.mb.hawkeye.MainActivity");
  assert.ok(out.plannedActions.includes("query sqlite_db"));
  assert.ok(out.plannedActions.includes("query frida_runtime_log"));
});

test("query_agent_logs dryRun plans unified log view", () => {
  const out = executeTool("query_agent_logs", {
    targetPackage: "com.mb.hawkeye",
    query: "runPluginTest",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.filters.query, "runPluginTest");
  assert.ok(out.plannedActions.includes("build agent-friendly log view"));
  assert.ok(out.plannedActions.includes("collect sqlite_db from /sdcard/Android/media/com.mb.hawkeye/database/algorithmAidePro.db"));
  assert.ok(out.plannedActions.includes("collect frida_runtime_log from /sdcard/Android/media/com.mb.hawkeye/database/frida.log"));
});

test("search_hook_logs dryRun plans sqlite search", () => {
  const out = executeTool("search_hook_logs", {
    targetPackage: "com.mb.hawkeye",
    query: "runPluginTest",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.filters.query, "runPluginTest");
  assert.ok(out.plannedActions.includes("search sqlite_db"));
});

test("get_hook_log_context dryRun plans sqlite context loading", () => {
  const out = executeTool("get_hook_log_context", {
    targetPackage: "com.mb.hawkeye",
    entryId: 123,
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.filters.entryId, 123);
  assert.ok(out.plannedActions.includes("load sqlite context"));
});

test("inspect_hook_candidate dryRun plans high-level candidate inspection", () => {
  const out = executeTool("inspect_hook_candidate", {
    targetPackage: "com.mb.hawkeye",
    query: "runPluginTest",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.filters.query, "runPluginTest");
  assert.ok(out.plannedActions.includes("inspect sqlite candidate"));
});

test("query_frida_logs dryRun plans frida runtime query", () => {
  const out = executeTool("query_frida_logs", {
    targetPackage: "com.mb.hawkeye",
    query: "Activity.onResume",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.filters.query, "Activity.onResume");
  assert.ok(out.plannedActions.includes("query frida_runtime_log"));
});

test("add_custom_hooks dryRun plans verified workflow", () => {
  const out = executeTool("add_custom_hooks", {
    targetPackage: "com.mb.hawkeye",
    hookEntries: [
      {
        className: "com.mb.hawkeye.MainActivity",
        methodName: "runPluginTest",
        parameterSign: "Z"
      }
    ],
    launchTargetApp: true,
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.mode, "add_custom_hooks");
  assert.equal(out.addedHookCount, 1);
  assert.equal(out.totalHookCount, 1);
  assert.ok(out.plannedActions.includes("sync LSPosed scope"));
  assert.ok(out.plannedActions.includes("launch target com.mb.hawkeye"));
});

test("replace_frida_script dryRun plans direct script replacement", () => {
  const out = executeTool("replace_frida_script", {
    targetPackage: "com.mb.hawkeye",
    scriptName: "bezierzhixian.js",
    scriptContent: "__aaLogHit('com.mb.hawkeye.MainActivity', 'onCreate', 'ok');",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.match(out.artifacts.remoteScriptPath, /\/data\/system\/junge\/com\.mb\.hawkeye\/frida\/bezierzhixian\.js$/);
  assert.equal(out.artifacts.logContract.name, "algorithmaide.frida.log");
  assert.equal(out.artifacts.logContract.structuredLogCallCount, 1);
  assert.ok(out.plannedActions.length > 0);
});

test("replace_frida_script dryRun rejects scripts without structured Frida logging", () => {
  assert.throws(
    () =>
      executeTool("replace_frida_script", {
        targetPackage: "com.mb.hawkeye",
        scriptName: "bezierzhixian.js",
        scriptContent: "console.log('ok');",
        dryRun: true
      }),
    /__aaLog/
  );
});

test("inject_frida_script dryRun plans full config and scope sync", () => {
  const out = executeTool("inject_frida_script", {
    targetPackage: "com.mb.hawkeye",
    scriptName: "bezierzhixian.js",
    scriptContent: "__aaLogHit('com.mb.hawkeye.MainActivity', 'onCreate', 'ok');",
    launchTargetApp: true,
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.mode, "inject_frida_script");
  assert.equal(out.scriptName, "bezierzhixian.js");
  assert.ok(out.plannedActions.includes("sync LSPosed scope"));
  assert.ok(out.plannedActions.includes("launch target com.mb.hawkeye"));
});

test("inject_frida_script dryRun rejects scripts without structured Frida logging", () => {
  assert.throws(
    () =>
      executeTool("inject_frida_script", {
        targetPackage: "com.mb.hawkeye",
        scriptName: "bezierzhixian.js",
        scriptContent: "console.log('ok');",
        dryRun: true
      }),
    /__aaLog/
  );
});

test("sync_appswitch_state dryRun includes logList plan", () => {
  const out = executeTool("sync_appswitch_state", {
    targetPackage: "com.mb.hawkeye",
    enabled: true,
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.artifacts.appSwitchPath, "/data/system/junge/AppSwitch.json");
  assert.equal(out.artifacts.logListPath, "/data/system/junge/logList.json");
  assert.equal(out.artifacts.storageState.desiredEnabled, true);
  assert.equal(out.artifacts.runtimeListState.desiredEnabled, true);
  assert.equal(out.verification.storageVerified, null);
  assert.equal(out.verification.runtimeListVerified, null);
  assert.ok(!out.plannedActions.some((item) => item.includes("projection=AppSwitch")));
  assert.match(out.artifacts.logListPreview, /"com\.mb\.hawkeye":true/);
});

test("run_verified_workflow dryRun keeps target launch optional", () => {
  const out = executeTool("run_verified_workflow", {
    targetPackage: "com.mb.hawkeye",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.ok(out.plannedActions.includes("adb shell am force-stop com.junge.algorithmAidePro"));
  assert.ok(!out.plannedActions.includes("launch target com.mb.hawkeye"));
  assert.ok(!out.plannedActions.some((item) => item.includes("projection=AppSwitch")));
  assert.equal(out.verification.configState.providerReference, null);
  assert.equal(out.verification.appSwitchState.storageVerified, null);
});

test("run_verified_workflow dryRun only plans target launch when requested", () => {
  const out = executeTool("run_verified_workflow", {
    targetPackage: "com.mb.hawkeye",
    launchTargetApp: true,
    trigger: { action: "android.intent.action.VIEW" },
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.ok(out.plannedActions.includes("adb shell am force-stop com.mb.hawkeye"));
  assert.ok(out.plannedActions.includes("launch target com.mb.hawkeye"));
  assert.ok(out.plannedActions.includes("trigger intent"));
});
