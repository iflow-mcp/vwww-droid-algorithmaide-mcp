import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

import { executeTool } from "../src/tools.js";
import { PROFILE_SCHEMA_VERSION } from "../src/lib/profile-store.js";

const profileDir = resolve(process.cwd(), "profiles");

test("list_hook_profiles", () => {
  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });

  executeTool("save_hook_profile", {
    profileName: "demo-list",
    configJson: { enableScript: "", hookList: [] }
  });

  const out = executeTool("list_hook_profiles", {});
  assert.equal(out.ok, true);
  const matched = out.profiles.find((p) => p.profileName === "demo-list");
  assert.ok(matched);
  assert.equal(matched.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(matched.storedSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(matched.needsMigration, false);
  assert.equal(matched.migration, null);

  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
});
