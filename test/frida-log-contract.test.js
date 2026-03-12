import test from "node:test";
import assert from "node:assert/strict";

import {
  FRIDA_LOG_CONTRACT_MARKER,
  FRIDA_LOG_CONTRACT_NAME,
  FRIDA_LOG_CONTRACT_VERSION,
  inspectFridaScriptLogging,
  normalizeFridaLogRecord,
  wrapFridaScriptWithContract
} from "../src/lib/frida-log-contract.js";

test("wrapFridaScriptWithContract prepends helper and preserves script body", () => {
  const originalScript = `
Java.perform(function () {
  __aaLogHit("com.demo.MainActivity", "runPluginTest", "entered");
});
`.trim();

  const wrapped = wrapFridaScriptWithContract({
    targetPackage: "com.demo",
    scriptName: "probe.js",
    scriptContent: originalScript
  });

  assert.equal(wrapped.preludeInjected, true);
  assert.equal(wrapped.inspection.structuredLogCallCount, 1);
  assert.equal(wrapped.inspection.rawConsoleLogCount, 0);
  assert.match(wrapped.scriptContent, new RegExp(FRIDA_LOG_CONTRACT_MARKER));
  assert.match(wrapped.scriptContent, /__aaLogHit\("com\.demo\.MainActivity"/);
});

test("inspectFridaScriptLogging counts raw console logs separately", () => {
  const inspection = inspectFridaScriptLogging(`
Java.perform(function () {
  console.log("raw");
  console.log("raw2");
});
`);

  assert.equal(inspection.structuredLogCallCount, 0);
  assert.equal(inspection.rawConsoleLogCount, 2);
  assert.equal(inspection.contractMarkerPresent, false);
});

test("normalizeFridaLogRecord accepts valid contract records", () => {
  const out = normalizeFridaLogRecord({
    contract: FRIDA_LOG_CONTRACT_NAME,
    version: FRIDA_LOG_CONTRACT_VERSION,
    timeMs: 1700000005000,
    level: "warn",
    targetPackage: "com.demo",
    scriptName: "probe.js",
    event: "method_hit",
    className: "com.demo.MainActivity",
    methodName: "runPluginTest",
    payload: { token: "abc123" }
  });

  assert.equal(out.contract, FRIDA_LOG_CONTRACT_NAME);
  assert.equal(out.version, FRIDA_LOG_CONTRACT_VERSION);
  assert.equal(out.level, "warn");
  assert.equal(out.targetPackage, "com.demo");
  assert.equal(out.scriptName, "probe.js");
  assert.equal(out.className, "com.demo.MainActivity");
  assert.equal(out.methodName, "runPluginTest");
  assert.match(out.payload, /abc123/);
});

test("normalizeFridaLogRecord accepts contract records wrapped by AlgorithmAide log envelope", () => {
  const out = normalizeFridaLogRecord({
    type: "log",
    level: "info",
    payload:
      '{"contract":"algorithmaide.frida.log","version":1,"timeMs":1700000005000,"level":"info","targetPackage":"com.demo","scriptName":"probe.js","event":"method_hit","className":"com.demo.MainActivity","methodName":"runPluginTest","payload":"token=abc123"}'
  });

  assert.equal(out.contract, FRIDA_LOG_CONTRACT_NAME);
  assert.equal(out.version, FRIDA_LOG_CONTRACT_VERSION);
  assert.equal(out.timeMs, 1700000005000);
  assert.equal(out.scriptName, "probe.js");
  assert.equal(out.className, "com.demo.MainActivity");
  assert.equal(out.methodName, "runPluginTest");
  assert.equal(out.payload, "token=abc123");
});
