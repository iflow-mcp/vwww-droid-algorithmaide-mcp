import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  getSqliteHookLogContextFile,
  inspectSqliteHookCandidateFile,
  queryAgentLogViewFile,
  queryFridaLogFile,
  querySqliteHookLogFile,
  searchSqliteHookLogFile
} from "../src/lib/hook-logs.js";

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "algorithmaide-log-query-"));
}

test("querySqliteHookLogFile filters by class/method/time", () => {
  const dir = makeTempDir();
  const dbPath = join(dir, "algorithmAidePro.db");

  try {
    execFileSync(
      "sqlite3",
      [
        dbPath,
        `
        CREATE TABLE LOG_DATA_V2 (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          "GROUP" INTEGER NOT NULL,
          TYPE INTEGER NOT NULL,
          OBJ_NAME TEXT,
          CLASS_NAME TEXT,
          LOG_NAME TEXT,
          TIME INTEGER NOT NULL,
          IS_READ INTEGER NOT NULL,
          LOG_DETAILS_RAW BLOB,
          CALL_STACK TEXT
        );
        INSERT INTO LOG_DATA_V2 ("GROUP", TYPE, OBJ_NAME, CLASS_NAME, LOG_NAME, TIME, IS_READ, LOG_DETAILS_RAW, CALL_STACK)
        VALUES
          (3, 0, '', 'com.demo.MainActivity', 'onCreate()', 1700000000000, 0, CAST('first detail' AS BLOB), 'stack-one'),
          (3, 0, '', 'com.demo.MainActivity', 'runPluginTest()', 1700000005000, 1, CAST('second detail' AS BLOB), 'stack-two'),
          (3, 6, '', 'java.io.FileOutputStream', '写入文件', 1700000010000, 0, CAST('other detail' AS BLOB), 'stack-three');
        `
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const out = querySqliteHookLogFile({
      dbPath,
      limit: 5,
      className: "com.demo.MainActivity",
      methodName: "runPluginTest",
      timeFrom: 1700000004000,
      timeTo: 1700000009000,
      includeCallStack: true
    });

    assert.equal(out.entries.length, 1);
    assert.equal(out.entries[0].className, "com.demo.MainActivity");
    assert.equal(out.entries[0].methodName, "runPluginTest()");
    assert.equal(out.entries[0].detailsPreview, "second detail");
    assert.equal(out.entries[0].callStack, "stack-two");
    assert.equal(out.entries[0].isRead, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("queryFridaLogFile filters recent matching lines", () => {
  const dir = makeTempDir();
  const filePath = join(dir, "frida.log");

  try {
    writeFileSync(
      filePath,
      [
        '{"type":"log","level":"info","payload":"{\\"contract\\":\\"algorithmaide.frida.log\\",\\"version\\":1,\\"timeMs\\":1700000000000,\\"level\\":\\"info\\",\\"targetPackage\\":\\"com.demo\\",\\"scriptName\\":\\"probe.js\\",\\"event\\":\\"method_hit\\",\\"className\\":\\"com.demo.MainActivity\\",\\"methodName\\":\\"onCreate\\",\\"payload\\":\\"entered\\"}"}',
        '{"type":"log","level":"info","payload":"{\\"contract\\":\\"algorithmaide.frida.log\\",\\"version\\":1,\\"timeMs\\":1700000005000,\\"level\\":\\"info\\",\\"targetPackage\\":\\"com.demo\\",\\"scriptName\\":\\"probe.js\\",\\"event\\":\\"method_hit\\",\\"className\\":\\"com.demo.MainActivity\\",\\"methodName\\":\\"runPluginTest\\",\\"payload\\":\\"token=abc123\\"}"}',
        '{"type":"log","level":"info","payload":"{\\"contract\\":\\"algorithmaide.frida.log\\",\\"version\\":1,\\"timeMs\\":1700000007000,\\"level\\":\\"info\\",\\"targetPackage\\":\\"com.demo\\",\\"scriptName\\":\\"probe.js\\",\\"event\\":\\"method_hit\\",\\"className\\":\\"com.demo.OtherActivity\\",\\"methodName\\":\\"onResume\\",\\"payload\\":\\"entered\\"}"}'
      ].join("\n")
    );

    const out = queryFridaLogFile({
      filePath,
      limit: 5,
      className: "com.demo.MainActivity",
      methodName: "runPluginTest",
      timeFrom: 1700000004000
    });

    assert.equal(out.entries.length, 1);
    assert.equal(out.entries[0].level, "info");
    assert.equal(out.entries[0].contractMatched, true);
    assert.equal(out.entries[0].methodName, "runPluginTest");
    assert.match(out.entries[0].message, /abc123/);
    assert.equal(out.timeFilteringSupported, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("queryFridaLogFile can strict-filter contract-compliant lines", () => {
  const dir = makeTempDir();
  const filePath = join(dir, "frida.log");

  try {
    writeFileSync(
      filePath,
      [
        '{"timeMs":1700000000000,"level":"info","payload":"legacy runPluginTest class=com.demo.MainActivity"}',
        '{"type":"log","level":"info","payload":"{\\"contract\\":\\"algorithmaide.frida.log\\",\\"version\\":1,\\"timeMs\\":1700000005000,\\"level\\":\\"info\\",\\"targetPackage\\":\\"com.demo\\",\\"scriptName\\":\\"probe.js\\",\\"event\\":\\"method_hit\\",\\"className\\":\\"com.demo.MainActivity\\",\\"methodName\\":\\"runPluginTest\\",\\"payload\\":\\"token=abc123\\"}"}'
      ].join("\n")
    );

    const out = queryFridaLogFile({
      filePath,
      limit: 5,
      className: "com.demo.MainActivity",
      methodName: "runPluginTest",
      timeFrom: 1700000004000
    });

    assert.equal(out.entries.length, 1);
    assert.equal(out.entries[0].contractMatched, true);
    assert.equal(out.entries[0].scriptName, "probe.js");
    assert.equal(out.entries[0].event, "method_hit");
    assert.equal(out.entries[0].className, "com.demo.MainActivity");
    assert.equal(out.entries[0].methodName, "runPluginTest");
    assert.equal(out.contractMatchedCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("searchSqliteHookLogFile searches across multiple fields", () => {
  const dir = makeTempDir();
  const dbPath = join(dir, "algorithmAidePro.db");

  try {
    execFileSync(
      "sqlite3",
      [
        dbPath,
        `
        CREATE TABLE LOG_DATA_V2 (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          "GROUP" INTEGER NOT NULL,
          TYPE INTEGER NOT NULL,
          OBJ_NAME TEXT,
          CLASS_NAME TEXT,
          LOG_NAME TEXT,
          TIME INTEGER NOT NULL,
          IS_READ INTEGER NOT NULL,
          LOG_DETAILS_RAW BLOB,
          CALL_STACK TEXT
        );
        INSERT INTO LOG_DATA_V2 ("GROUP", TYPE, OBJ_NAME, CLASS_NAME, LOG_NAME, TIME, IS_READ, LOG_DETAILS_RAW, CALL_STACK)
        VALUES
          (3, 0, 'com.demo.MainActivity', 'com.demo.MainActivity', 'runPluginTest()', 1700000005000, 0, CAST('token=abc123' AS BLOB), 'stack-one'),
          (3, 0, '', 'com.demo.OtherActivity', 'doOther()', 1700000010000, 0, CAST('not-matched' AS BLOB), 'trace runPluginTest');
        `
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const out = searchSqliteHookLogFile({
      dbPath,
      query: "runPluginTest",
      fields: ["methodName", "callStack"],
      limit: 10
    });

    assert.equal(out.hits.length, 2);
    assert.deepEqual(out.hits[0].matchedFields, ["callStack"]);
    assert.deepEqual(out.hits[1].matchedFields, ["methodName"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("getSqliteHookLogContextFile returns surrounding rows", () => {
  const dir = makeTempDir();
  const dbPath = join(dir, "algorithmAidePro.db");

  try {
    execFileSync(
      "sqlite3",
      [
        dbPath,
        `
        CREATE TABLE LOG_DATA_V2 (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          "GROUP" INTEGER NOT NULL,
          TYPE INTEGER NOT NULL,
          OBJ_NAME TEXT,
          CLASS_NAME TEXT,
          LOG_NAME TEXT,
          TIME INTEGER NOT NULL,
          IS_READ INTEGER NOT NULL,
          LOG_DETAILS_RAW BLOB,
          CALL_STACK TEXT
        );
        INSERT INTO LOG_DATA_V2 ("GROUP", TYPE, OBJ_NAME, CLASS_NAME, LOG_NAME, TIME, IS_READ, LOG_DETAILS_RAW, CALL_STACK)
        VALUES
          (3, 0, '', 'com.demo.MainActivity', 'before()', 1000, 0, CAST('before' AS BLOB), 'stack-before'),
          (3, 0, '', 'com.demo.MainActivity', 'focus()', 1500, 0, CAST('focus' AS BLOB), 'stack-focus'),
          (3, 0, '', 'com.demo.MainActivity', 'after()', 2000, 0, CAST('after' AS BLOB), 'stack-after');
        `
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const out = getSqliteHookLogContextFile({
      dbPath,
      entryId: 2,
      windowMs: 600,
      limitBefore: 5,
      limitAfter: 5,
      includeCallStack: true
    });

    assert.equal(out.focusEntry.methodName, "focus()");
    assert.equal(out.contextEntries.length, 2);
    assert.equal(out.contextEntries[0].relativePosition, "before");
    assert.equal(out.contextEntries[1].relativePosition, "after");
    assert.equal(out.contextEntries[0].callStack, "stack-before");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("inspectSqliteHookCandidateFile builds jadx hints and draft hook suggestions", () => {
  const dir = makeTempDir();
  const dbPath = join(dir, "algorithmAidePro.db");

  try {
    execFileSync(
      "sqlite3",
      [
        dbPath,
        `
        CREATE TABLE LOG_DATA_V2 (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          "GROUP" INTEGER NOT NULL,
          TYPE INTEGER NOT NULL,
          OBJ_NAME TEXT,
          CLASS_NAME TEXT,
          LOG_NAME TEXT,
          TIME INTEGER NOT NULL,
          IS_READ INTEGER NOT NULL,
          LOG_DETAILS_RAW BLOB,
          CALL_STACK TEXT
        );
        INSERT INTO LOG_DATA_V2 ("GROUP", TYPE, OBJ_NAME, CLASS_NAME, LOG_NAME, TIME, IS_READ, LOG_DETAILS_RAW, CALL_STACK)
        VALUES
          (3, 0, '', 'java.io.FileOutputStream', 'write(byte[])', 1700000003000, 0, CAST('write prefs file' AS BLOB), 'com.demo.MainActivity.runPluginTest'),
          (3, 0, '', 'com.demo.MainActivity', 'runPluginTest(boolean)', 1700000005000, 0, CAST('plugin token=abc123' AS BLOB), 'com.demo.MainActivity.runPluginTest'),
          (3, 0, '', 'com.demo.Hawkeye', 'showMessage(java.lang.String)', 1700000007000, 0, CAST('show plugin result' AS BLOB), 'com.demo.MainActivity.runPluginTest');
        `
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const out = inspectSqliteHookCandidateFile({
      dbPath,
      targetPackage: "com.demo",
      query: "runPluginTest",
      searchLimit: 10,
      contextWindowMs: 3000,
      limitBefore: 5,
      limitAfter: 5
    });

    assert.equal(out.focusEntry.className, "com.demo.MainActivity");
    assert.equal(out.focusEntry.methodName, "runPluginTest(boolean)");
    assert.equal(out.candidateHits.length, 3);
    assert.equal(out.staticAnalysisHints.primaryTarget.className, "com.demo.MainActivity");
    assert.equal(out.staticAnalysisHints.primaryTarget.methodName, "runPluginTest");
    assert.equal(out.staticAnalysisHints.relatedTargets[1].className, "com.demo.Hawkeye");
    assert.match(out.staticAnalysisHints.jadxPrompt, /runPluginTest/);
    assert.equal(out.jadxTransferPayload.primaryTarget.className, "com.demo.MainActivity");
    assert.match(out.jadxTransferPayload.evidence.focusEntry.detailsExcerpt, /token=abc123/);
    assert.equal(out.jadxTransferPayload.evidence.contextEntries[1].className, "com.demo.Hawkeye");
    assert.equal(out.hookSuggestions[0].className, "com.demo.MainActivity");
    assert.equal(out.hookSuggestions[0].parameterSign, "");
    assert.equal(out.draftAddCustomHooksArgs.targetPackage, "com.demo");
    assert.equal(out.draftAddCustomHooksArgs.hookEntries[0].methodName, "runPluginTest");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("querySqliteHookLogFile normalizes noisy call stacks into app path and boundary preview", () => {
  const dir = makeTempDir();
  const dbPath = join(dir, "algorithmAidePro.db");

  try {
    execFileSync(
      "sqlite3",
      [
        dbPath,
        `
        CREATE TABLE LOG_DATA_V2 (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          "GROUP" INTEGER NOT NULL,
          TYPE INTEGER NOT NULL,
          OBJ_NAME TEXT,
          CLASS_NAME TEXT,
          LOG_NAME TEXT,
          TIME INTEGER NOT NULL,
          IS_READ INTEGER NOT NULL,
          LOG_DETAILS_RAW BLOB,
          CALL_STACK TEXT
        );
        INSERT INTO LOG_DATA_V2 ("GROUP", TYPE, OBJ_NAME, CLASS_NAME, LOG_NAME, TIME, IS_READ, LOG_DETAILS_RAW, CALL_STACK)
        VALUES
          (
            3,
            0,
            '',
            'com.demo.MainActivity',
            'runPluginTest(boolean)',
            1700000005000,
            0,
            CAST('plugin token=abc123' AS BLOB),
            'at n.demo.XC_MethodReplacement.beforeHookedMethod(Unknown Source:0) at J.callback(Unknown Source:180) at java.lang.reflect.Method.invoke(Native Method) at com.demo.HawkeyeTestRunner.runPluginTest(HawkeyeTestRunner.java:41) at com.demo.MainActivity.runPluginTest(MainActivity.java:72)'
          );
        `
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const out = querySqliteHookLogFile({
      dbPath,
      limit: 5,
      includeCallStack: true,
      targetPackage: "com.demo"
    });

    assert.equal(out.entries.length, 1);
    assert.equal(out.entries[0].bridgeFramesPreview, "J.callback -> java.lang.reflect.Method.invoke");
    assert.match(out.entries[0].appCallPathPreview, /com\.demo\.MainActivity\.runPluginTest/);
    assert.match(out.entries[0].callStackNormalized, /com\.demo\.HawkeyeTestRunner\.runPluginTest/);
    assert.doesNotMatch(out.entries[0].callStackPreview, /XC_MethodReplacement/);
    assert.doesNotMatch(out.entries[0].callStackPreview, /LSPHooker_/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("queryAgentLogViewFile unifies short sqlite hits, context, and frida supplements", () => {
  const dir = makeTempDir();
  const dbPath = join(dir, "algorithmAidePro.db");
  const fridaPath = join(dir, "frida.log");

  try {
    execFileSync(
      "sqlite3",
      [
        dbPath,
        `
        CREATE TABLE LOG_DATA_V2 (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          "GROUP" INTEGER NOT NULL,
          TYPE INTEGER NOT NULL,
          OBJ_NAME TEXT,
          CLASS_NAME TEXT,
          LOG_NAME TEXT,
          TIME INTEGER NOT NULL,
          IS_READ INTEGER NOT NULL,
          LOG_DETAILS_RAW BLOB,
          CALL_STACK TEXT
        );
        INSERT INTO LOG_DATA_V2 ("GROUP", TYPE, OBJ_NAME, CLASS_NAME, LOG_NAME, TIME, IS_READ, LOG_DETAILS_RAW, CALL_STACK)
        VALUES
          (3, 0, '', 'com.demo.MainActivity', 'before()', 1700000004000, 0, CAST('before' AS BLOB), 'at com.demo.MainActivity.before(MainActivity.java:20)'),
          (3, 0, '', 'com.demo.MainActivity', 'runPluginTest(boolean)', 1700000005000, 0, CAST('token=abc123' AS BLOB), 'at com.demo.HawkeyeTestRunner.runPluginTest(HawkeyeTestRunner.java:41) at com.demo.MainActivity.runPluginTest(MainActivity.java:72)'),
          (3, 0, '', 'com.demo.Hawkeye', 'showMessage(java.lang.String)', 1700000007000, 0, CAST('show plugin result' AS BLOB), 'at com.demo.MainActivity.runPluginTest(MainActivity.java:72)');
        `
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    writeFileSync(
      fridaPath,
      [
        '{"type":"log","level":"info","payload":"{\\"contract\\":\\"algorithmaide.frida.log\\",\\"version\\":1,\\"timeMs\\":1700000005200,\\"level\\":\\"info\\",\\"targetPackage\\":\\"com.demo\\",\\"scriptName\\":\\"probe.js\\",\\"event\\":\\"method_hit\\",\\"className\\":\\"com.demo.MainActivity\\",\\"methodName\\":\\"runPluginTest\\",\\"payload\\":\\"token=abc123\\"}"}',
        '{"type":"log","level":"info","payload":"{\\"contract\\":\\"algorithmaide.frida.log\\",\\"version\\":1,\\"timeMs\\":1700000009000,\\"level\\":\\"info\\",\\"targetPackage\\":\\"com.demo\\",\\"scriptName\\":\\"probe.js\\",\\"event\\":\\"method_hit\\",\\"className\\":\\"com.demo.OtherActivity\\",\\"methodName\\":\\"onResume\\",\\"payload\\":\\"entered\\"}"}'
      ].join("\n")
    );

    const out = queryAgentLogViewFile({
      dbPath,
      fridaLogPath: fridaPath,
      targetPackage: "com.demo",
      query: "runPluginTest",
      contextWindowMs: 3000,
      limit: 10,
      fridaLimit: 5
    });

    assert.equal(out.mode, "query");
    assert.equal(out.focusSelection.strategy, "highest_scored_search_hit");
    assert.equal(out.focusEntry.className, "com.demo.MainActivity");
    assert.equal(out.focusEntry.methodName, "runPluginTest(boolean)");
    assert.equal(out.contextEntries.length, 2);
    assert.equal(out.fridaEntries.length, 1);
    assert.equal(out.fridaEntries[0].recordId, "frida_runtime_log:1");
    assert.equal(out.fridaEntries[0].className, "com.demo.MainActivity");
    assert.equal(out.fridaEntries[0].methodName, "runPluginTest");
    assert.equal(out.fridaEntries[0].contractMatched, true);
    assert.match(out.fridaEntries[0].detailsPreview, /abc123/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("queryAgentLogViewFile supports entryId focus without query", () => {
  const dir = makeTempDir();
  const dbPath = join(dir, "algorithmAidePro.db");

  try {
    execFileSync(
      "sqlite3",
      [
        dbPath,
        `
        CREATE TABLE LOG_DATA_V2 (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          "GROUP" INTEGER NOT NULL,
          TYPE INTEGER NOT NULL,
          OBJ_NAME TEXT,
          CLASS_NAME TEXT,
          LOG_NAME TEXT,
          TIME INTEGER NOT NULL,
          IS_READ INTEGER NOT NULL,
          LOG_DETAILS_RAW BLOB,
          CALL_STACK TEXT
        );
        INSERT INTO LOG_DATA_V2 ("GROUP", TYPE, OBJ_NAME, CLASS_NAME, LOG_NAME, TIME, IS_READ, LOG_DETAILS_RAW, CALL_STACK)
        VALUES
          (3, 0, '', 'com.demo.MainActivity', 'before()', 1000, 0, CAST('before' AS BLOB), 'stack-before'),
          (3, 0, '', 'com.demo.MainActivity', 'focus()', 1500, 0, CAST('focus' AS BLOB), 'stack-focus'),
          (3, 0, '', 'com.demo.MainActivity', 'after()', 2000, 0, CAST('after' AS BLOB), 'stack-after');
        `
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const out = queryAgentLogViewFile({
      dbPath,
      targetPackage: "com.demo",
      entryId: 2,
      contextWindowMs: 600,
      limitBefore: 1,
      limitAfter: 1
    });

    assert.equal(out.mode, "entryId");
    assert.equal(out.focusSelection.strategy, "requested_entryId");
    assert.equal(out.focusEntry.entryId, 2);
    assert.equal(out.contextEntries.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
