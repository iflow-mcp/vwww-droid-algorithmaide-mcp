import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { executeTool } from "../src/tools.js";
import { PROFILE_SCHEMA_VERSION } from "../src/lib/profile-store.js";

const profileDir = resolve(process.cwd(), "profiles");

test("apply_hook_profile dryRun", () => {
  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });

  executeTool("save_hook_profile", {
    profileName: "demo-apply",
    configJson: { enableScript: "", hookList: [] }
  });

  const out = executeTool("apply_hook_profile", {
    profileName: "demo-apply",
    targetPackage: "com.demo.target",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.profileName, "demo-apply");
  assert.equal(out.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(out.storedSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(out.migration, null);
  assert.equal(out.mode, "reset_then_apply");

  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
});

test("apply_hook_profile dryRun migrates legacy profile", () => {
  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });

  mkdirSync(profileDir, { recursive: true });
  const legacyProfilePath = resolve(profileDir, "legacy-apply.json");
  writeFileSync(
    legacyProfilePath,
    `${JSON.stringify(
      {
        profileName: "legacy-apply",
        configJson: { enableScript: "", hookList: [] }
      },
      null,
      2
    )}\n`,
    "utf8"
  );

  const out = executeTool("apply_hook_profile", {
    profileName: "legacy-apply",
    targetPackage: "com.demo.target",
    dryRun: true
  });

  assert.equal(out.ok, true);
  assert.equal(out.profileName, "legacy-apply");
  assert.equal(out.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(out.storedSchemaVersion, null);
  assert.equal(out.migration.from, null);
  assert.equal(out.migration.to, PROFILE_SCHEMA_VERSION);
  assert.equal(out.migration.persisted, true);

  const migratedRaw = JSON.parse(readFileSync(legacyProfilePath, "utf8"));
  assert.equal(migratedRaw.schemaVersion, PROFILE_SCHEMA_VERSION);

  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
});
