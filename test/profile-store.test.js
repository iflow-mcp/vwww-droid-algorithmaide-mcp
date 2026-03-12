import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { PROFILE_SCHEMA_VERSION, listProfiles, loadProfile, saveProfile } from "../src/lib/profile-store.js";

const profileDir = resolve(process.cwd(), "profiles");

test("profile-store save/list/load", () => {
  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });

  const configJson = { enableScript: "", hookList: [] };
  const saved = saveProfile({
    profileName: "r0capture-default",
    description: "network",
    tags: ["network"],
    configJson
  });

  assert.equal(saved.ok, true);
  assert.equal(saved.schemaVersion, PROFILE_SCHEMA_VERSION);

  const listed = listProfiles();
  assert.equal(listed.ok, true);
  assert.equal(listed.profiles.length, 1);
  assert.equal(listed.profiles[0].schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(listed.profiles[0].storedSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(listed.profiles[0].needsMigration, false);
  assert.equal(listed.profiles[0].migration, null);

  const loaded = loadProfile({ profileName: "r0capture-default" });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(loaded.storedSchemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(loaded.migration, null);
  assert.deepEqual(loaded.configJson, configJson);

  const raw = JSON.parse(readFileSync(resolve(profileDir, "r0capture-default.json"), "utf8"));
  assert.equal(raw.schemaVersion, PROFILE_SCHEMA_VERSION);

  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
});

test("profile-store migrates legacy unversioned profiles on load", () => {
  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });

  mkdirSync(profileDir, { recursive: true });
  const legacyProfilePath = resolve(profileDir, "legacy-profile.json");
  const payload = {
    profileName: "legacy-profile",
    description: "legacy",
    tags: ["legacy"],
    updatedAt: "2026-03-10T00:00:00.000Z",
    configJson: { enableScript: "", hookList: [] }
  };

  writeFileSync(legacyProfilePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  const listed = listProfiles();
  assert.equal(listed.ok, true);
  assert.equal(listed.profiles[0].schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(listed.profiles[0].storedSchemaVersion, null);
  assert.equal(listed.profiles[0].needsMigration, true);
  assert.equal(listed.profiles[0].migration.from, null);
  assert.equal(listed.profiles[0].migration.to, PROFILE_SCHEMA_VERSION);

  const rawBeforeLoad = JSON.parse(readFileSync(legacyProfilePath, "utf8"));
  assert.equal(rawBeforeLoad.schemaVersion, undefined);

  const loaded = loadProfile({ profileName: "legacy-profile" });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(loaded.storedSchemaVersion, null);
  assert.equal(loaded.migration.from, null);
  assert.equal(loaded.migration.to, PROFILE_SCHEMA_VERSION);
  assert.equal(loaded.migration.persisted, true);
  assert.deepEqual(loaded.configJson, payload.configJson);

  const rawAfterLoad = JSON.parse(readFileSync(legacyProfilePath, "utf8"));
  assert.equal(rawAfterLoad.schemaVersion, PROFILE_SCHEMA_VERSION);

  if (existsSync(profileDir)) rmSync(profileDir, { recursive: true, force: true });
});
