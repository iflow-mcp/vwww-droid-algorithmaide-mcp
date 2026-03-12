import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

import { executeTool } from "../src/tools.js";
import { PROFILE_SCHEMA_VERSION } from "../src/lib/profile-store.js";

const profileDir = resolve(process.cwd(), "profiles");

test("save_hook_profile", () => {
  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });

  const out = executeTool("save_hook_profile", {
    profileName: "demo-save",
    configJson: { enableScript: "", hookList: [] }
  });

  assert.equal(out.ok, true);
  assert.equal(out.profileName, "demo-save");
  assert.equal(out.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(out.storedSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(out.migration, null);

  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
});
