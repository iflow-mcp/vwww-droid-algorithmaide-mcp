import test from "node:test";
import assert from "node:assert/strict";

import { buildConfigFromPack, compileHookSpec, createEmptyHookConfig, mergeHookEntries } from "../src/lib/workflow.js";

test("createEmptyHookConfig returns reset template", () => {
  const cfg = createEmptyHookConfig();
  assert.deepEqual(cfg, {
    enableScript: "",
    hookList: []
  });
});

test("buildConfigFromPack builds r0capture hookList", () => {
  const built = buildConfigFromPack({ packId: "network_capture_r0capture_style" });
  assert.ok(Array.isArray(built.configJson.hookList));
  assert.ok(built.configJson.hookList.length >= 4);
  assert.equal(built.metadata.packId, "network_capture_r0capture_style");
  assert.deepEqual(built.configJson.hookList[0].argsValues, []);
  assert.equal(built.configJson.hookList[0].parameterSign, "Ljava/io/FileDescriptor;[BII");
});

test("compileHookSpec supports constructor hook entries", () => {
  const built = compileHookSpec({
    hookEntries: [{ className: "demo.Target", methodName: "<init>", constructor: true, parameterSign: "I" }],
    enabledScriptName: "bezierzhixian.js",
    configPatch: { printToast: true }
  });

  assert.equal(built.enableScript, "bezierzhixian.js");
  assert.equal(built.hookList[0].constructor, true);
  assert.equal(built.hookList[0].methodName, "<init>");
  assert.equal(built.printToast, true);
});

test("mergeHookEntries upserts by class/method/signature", () => {
  const merged = mergeHookEntries({
    existingHookList: [
      {
        className: "com.demo.MainActivity",
        constructor: false,
        methodName: "onCreate",
        parameterSign: "Landroid/os/Bundle;",
        enable: true,
        printLog: true,
        intercept: false,
        argsValues: [],
        results: ""
      }
    ],
    hookEntries: [
      {
        className: "com.demo.MainActivity",
        methodName: "onCreate",
        parameterSign: "Landroid/os/Bundle;",
        printLog: false
      },
      {
        className: "com.demo.MainActivity",
        methodName: "onResume",
        parameterSign: ""
      }
    ]
  });

  assert.equal(merged.length, 2);
  assert.equal(merged[0].methodName, "onCreate");
  assert.equal(merged[0].printLog, false);
  assert.equal(merged[1].methodName, "onResume");
});
