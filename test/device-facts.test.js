import test from "node:test";
import assert from "node:assert/strict";

import { listRuntimeLogSources, parseContentQueryOutput } from "../src/lib/device-facts.js";

test("parseContentQueryOutput parses boolean and json payloads", () => {
  const rows = parseContentQueryOutput(
    'Row: 0 AppSwitch=true, config={"enableScript":"bezierzhixian.js","hookList":[]}, count=2'
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].AppSwitch, true);
  assert.deepEqual(rows[0].config, { enableScript: "bezierzhixian.js", hookList: [] });
  assert.equal(rows[0].count, 2);
});

test("listRuntimeLogSources prioritizes sqlite and frida runtime logs", () => {
  const sources = listRuntimeLogSources({ targetPackage: "com.mb.hawkeye" });

  assert.equal(sources[0].id, "sqlite_db");
  assert.equal(sources[1].id, "frida_runtime_log");
  assert.match(sources[0].remote, /algorithmAidePro\.db$/);
  assert.match(sources[1].remote, /frida\.log$/);
});
