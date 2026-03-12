import test from "node:test";
import assert from "node:assert/strict";

import { upsertAppSwitchJson, upsertAppSwitchXml } from "../src/lib/algorithm-aide.js";

test("upsertAppSwitchXml inserts new package into discovered xml", () => {
  const xml = `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name="com.demo.old" value="true" />\n</map>\n`;
  const next = upsertAppSwitchXml(xml, "com.demo.new", true);

  assert.match(next, /name="com\.demo\.new" value="true"/);
  assert.match(next, /name="com\.demo\.old" value="true"/);
});

test("upsertAppSwitchXml updates existing package state", () => {
  const xml = `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name="com.demo.target" value="true" />\n</map>\n`;
  const next = upsertAppSwitchXml(xml, "com.demo.target", false);

  assert.match(next, /name="com\.demo\.target" value="false"/);
  assert.doesNotMatch(next, /value="true"/);
});

test("upsertAppSwitchJson updates current package state", () => {
  const raw = JSON.stringify({ "com.demo.old": false, "com.demo.target": false });
  const next = upsertAppSwitchJson(raw, "com.demo.target", true);
  const parsed = JSON.parse(next);

  assert.equal(parsed["com.demo.old"], false);
  assert.equal(parsed["com.demo.target"], true);
});
