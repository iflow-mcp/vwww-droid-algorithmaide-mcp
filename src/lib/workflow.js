import { HOOK_PACKS } from "./hook-packs.js";
import { normalizeHookEntries, normalizeParameterSign } from "./internal-models.js";

function hookIdentityKey(hook) {
  return [
    hook.className || "",
    hook.constructor === true ? "<init>" : hook.methodName || "",
    normalizeParameterSign(hook.parameterSign),
    hook.constructor === true ? "ctor" : "method"
  ].join("::");
}

export function createEmptyHookConfig() {
  return {
    enableScript: "",
    hookList: []
  };
}

export function compileHookSpec({
  baseConfig = null,
  hookEntries = [],
  enabledScriptName = "",
  configPatch = null
}) {
  const next = {
    ...(baseConfig && typeof baseConfig === "object" ? baseConfig : createEmptyHookConfig())
  };
  const normalizedHookEntries = normalizeHookEntries(hookEntries);

  if (normalizedHookEntries.length > 0) {
    next.hookList = normalizedHookEntries;
  } else if (!Array.isArray(next.hookList)) {
    next.hookList = [];
  }

  if (enabledScriptName !== undefined && enabledScriptName !== null) {
    next.enableScript = enabledScriptName;
  } else if (typeof next.enableScript !== "string") {
    next.enableScript = "";
  }

  if (configPatch && typeof configPatch === "object") {
    Object.assign(next, configPatch);
  }

  return next;
}

export function mergeHookEntries({
  existingHookList = [],
  hookEntries = [],
  replaceExisting = false
}) {
  const normalizedNewHooks = compileHookSpec({
    baseConfig: createEmptyHookConfig(),
    hookEntries
  }).hookList;

  if (replaceExisting) {
    return normalizedNewHooks;
  }

  const merged = new Map();
  for (const hook of Array.isArray(existingHookList) ? existingHookList : []) {
    if (!hook || typeof hook !== "object") continue;
    merged.set(hookIdentityKey(hook), hook);
  }
  for (const hook of normalizedNewHooks) {
    merged.set(hookIdentityKey(hook), hook);
  }

  return [...merged.values()];
}

export function buildConfigFromPack({ packId, baseConfig = null }) {
  const pack = HOOK_PACKS[packId];
  if (!pack) throw new Error(`未知 hook pack: ${packId}`);

  const configJson = compileHookSpec({
    baseConfig,
    hookEntries: pack.hooks
  });

  return {
    configJson,
    metadata: {
      packId,
      packTitle: pack.title,
      sourceRefs: pack.sourceRefs || [],
      hookCount: configJson.hookList.length
    }
  };
}
