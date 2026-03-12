import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const PROFILE_DIR = resolve(process.cwd(), "profiles");
export const PROFILE_SCHEMA_VERSION = 1;
const LEGACY_PROFILE_MIGRATION_STEP = "legacy_unversioned_to_v1";

function ensureDir() {
  mkdirSync(PROFILE_DIR, { recursive: true });
}

function safeName(name) {
  const n = String(name || "").trim().toLowerCase();
  if (!n) throw new Error("profileName 不能为空");
  const safe = n.replace(/[^a-z0-9._-]+/g, "-");
  if (!safe) throw new Error("profileName 非法");
  return safe;
}

function profilePath(name) {
  return join(PROFILE_DIR, `${safeName(name)}.json`);
}

function readSchemaVersion(value) {
  return Number.isInteger(value) && value > 0 ? value : null;
}

function normalizeTags(tags) {
  return Array.isArray(tags) ? tags.map((item) => String(item)) : [];
}

function createProfilePayload({
  profileName,
  description = "",
  tags = [],
  updatedAt = null,
  configJson,
  schemaVersion = PROFILE_SCHEMA_VERSION
}) {
  return {
    schemaVersion,
    profileName: safeName(profileName),
    description: description || "",
    tags: normalizeTags(tags),
    updatedAt: updatedAt || null,
    configJson
  };
}

function persistProfilePayload(path, payload) {
  ensureDir();
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function planProfileRecord(rawProfile, fallbackProfileName) {
  if (!rawProfile || typeof rawProfile !== "object" || !rawProfile.configJson || typeof rawProfile.configJson !== "object") {
    throw new Error("profile 文件缺少 configJson");
  }

  const storedSchemaVersion = readSchemaVersion(rawProfile.schemaVersion);
  if (storedSchemaVersion !== null && storedSchemaVersion > PROFILE_SCHEMA_VERSION) {
    throw new Error(
      `profile schemaVersion=${storedSchemaVersion} 高于当前支持版本=${PROFILE_SCHEMA_VERSION}`
    );
  }

  if (storedSchemaVersion === PROFILE_SCHEMA_VERSION) {
    return {
      storedSchemaVersion,
      migration: null,
      profile: createProfilePayload({
        schemaVersion: PROFILE_SCHEMA_VERSION,
        profileName: rawProfile.profileName || fallbackProfileName,
        description: rawProfile.description || "",
        tags: rawProfile.tags || [],
        updatedAt: rawProfile.updatedAt || null,
        configJson: rawProfile.configJson
      })
    };
  }

  if (storedSchemaVersion === null) {
    return {
      storedSchemaVersion: null,
      migration: {
        from: null,
        to: PROFILE_SCHEMA_VERSION,
        steps: [LEGACY_PROFILE_MIGRATION_STEP]
      },
      profile: createProfilePayload({
        schemaVersion: PROFILE_SCHEMA_VERSION,
        profileName: rawProfile.profileName || fallbackProfileName,
        description: rawProfile.description || "",
        tags: rawProfile.tags || [],
        updatedAt: rawProfile.updatedAt || null,
        configJson: rawProfile.configJson
      })
    };
  }

  throw new Error(`暂不支持 schemaVersion=${storedSchemaVersion} 的 profile migration`);
}

export function saveProfile({ profileName, description = "", configJson, tags = [] }) {
  ensureDir();
  const name = safeName(profileName);
  const payload = createProfilePayload({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileName: name,
    description,
    tags,
    updatedAt: new Date().toISOString(),
    configJson
  });

  persistProfilePayload(profilePath(name), payload);
  return {
    ok: true,
    profileName: name,
    schemaVersion: PROFILE_SCHEMA_VERSION,
    storedSchemaVersion: PROFILE_SCHEMA_VERSION,
    migration: null,
    path: profilePath(name)
  };
}

export function listProfiles() {
  ensureDir();
  const out = [];
  for (const f of readdirSync(PROFILE_DIR)) {
    if (!f.endsWith(".json")) continue;
    const p = join(PROFILE_DIR, f);
    try {
      const raw = readFileSync(p, "utf8");
      const planned = planProfileRecord(JSON.parse(raw), f.replace(/\.json$/, ""));
      out.push({
        profileName: planned.profile.profileName,
        schemaVersion: planned.profile.schemaVersion,
        storedSchemaVersion: planned.storedSchemaVersion,
        needsMigration: Boolean(planned.migration),
        migration: planned.migration,
        description: planned.profile.description,
        tags: planned.profile.tags,
        updatedAt: planned.profile.updatedAt,
        path: p
      });
    } catch (error) {
      out.push({
        profileName: f.replace(/\.json$/, ""),
        schemaVersion: null,
        storedSchemaVersion: null,
        needsMigration: false,
        migration: null,
        broken: true,
        error: error?.message || String(error),
        path: p
      });
    }
  }

  out.sort((a, b) => String(a.profileName).localeCompare(String(b.profileName)));
  return { ok: true, profiles: out };
}

export function loadProfile({ profileName }) {
  const p = profilePath(profileName);
  const raw = readFileSync(p, "utf8");
  const planned = planProfileRecord(JSON.parse(raw), profileName);
  let profile = planned.profile;
  let migration = planned.migration;

  if (migration) {
    profile = {
      ...profile,
      updatedAt: profile.updatedAt || new Date().toISOString()
    };
    persistProfilePayload(p, profile);
    migration = {
      ...migration,
      persisted: true
    };
  }

  return {
    ok: true,
    schemaVersion: profile.schemaVersion,
    storedSchemaVersion: planned.storedSchemaVersion,
    migration,
    profileName: profile.profileName,
    description: profile.description,
    tags: profile.tags,
    updatedAt: profile.updatedAt,
    configJson: profile.configJson
  };
}
