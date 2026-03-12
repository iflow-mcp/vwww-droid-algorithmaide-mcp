import { HOOK_PACKS } from "./lib/hook-packs.js";
import {
  addCustomHooks,
  applyAlgorithmAideConfig,
  collectExportedLogs,
  collectRuntimeLogs,
  getHookLogContext,
  inspectHookCandidate,
  importConfigJson,
  injectFridaScript,
  queryFridaLogs,
  queryAgentLogs,
  queryHookLogs,
  readTargetState,
  replaceFridaScript,
  resetAndApplyConfig,
  runVerifiedWorkflow,
  searchHookLogs,
  syncLsposedScope
} from "./lib/adb.js";
import { syncAlgorithmAideAppSwitch } from "./lib/algorithm-aide.js";
import { withDefaultEnvelope } from "./lib/result-envelope.js";
import { buildConfigFromPack, createEmptyHookConfig } from "./lib/workflow.js";
import { listProfiles, loadProfile, saveProfile } from "./lib/profile-store.js";

function withLegacyCompatibility(result, extras = {}) {
  const normalized = withDefaultEnvelope(result);
  return {
    ...normalized,
    ...extras,
    executed: normalized.executedActions,
    pulled: normalized.artifacts?.pulled || extras.pulled,
    outputDir: normalized.artifacts?.outputDir || extras.outputDir
  };
}

function withEnvelopeExtras(result, extras = {}) {
  return {
    ...withDefaultEnvelope(result),
    ...extras
  };
}

export const TOOL_DEFINITIONS = [
  {
    name: "list_hook_packs",
    description: "List built-in hook templates that can be applied to a target app.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "read_target_state",
    description: "Read the current target state, including config, AppSwitch, log sources, and LSPosed scope.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "apply_algorithm_aide_config",
    description: "Write files/config/<pkg>.json safely and verify the config provider readback.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        configJson: { type: "object" },
        configPatch: { type: "object" },
        hookSpec: { type: "object" },
        verifyProvider: { type: "boolean", default: true },
        restartAlgorithmAide: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "add_custom_hooks",
    description: "Add or replace custom hook entries, then sync config, AppSwitch, LSPosed, and optionally relaunch the target.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        hookEntries: { type: "array", items: { type: "object" } },
        enabledScriptName: { type: "string" },
        configPatch: { type: "object" },
        replaceExisting: { type: "boolean", default: false },
        trigger: { type: "object" },
        launchTargetApp: { type: "boolean", default: false },
        collectLogs: { type: "boolean", default: false },
        outputDir: { type: "string" },
        includeSystemFramework: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage", "hookEntries"]
    }
  },
  {
    name: "sync_appswitch_state",
    description: "Sync AppSwitch.json and logList.json, then verify both storage layers.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        enabled: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "sync_lsposed_scope",
    description: "Sync the LSPosed scope for AlgorithmAide and return the readback.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        includeSystemFramework: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "replace_frida_script",
    description: "Replace a Frida script under /data/system/junge/<pkg>/frida and verify the write.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        scriptName: { type: "string" },
        scriptContent: { type: "string" },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage", "scriptName", "scriptContent"]
    }
  },
  {
    name: "collect_runtime_logs",
    description: "Collect runtime logs, prioritizing the SQLite database and frida.log.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        outputDir: { type: "string" },
        sources: { type: "array", items: { type: "string" } },
        newestHookOnly: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "search_hook_logs",
    description: "Search the structured hook log database by keyword across class, method, details, and call stack fields.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        query: { type: "string" },
        fields: { type: "array", items: { type: "string" } },
        outputDir: { type: "string" },
        limit: { type: "integer", default: 20 },
        timeFrom: { type: ["string", "number"] },
        timeTo: { type: ["string", "number"] },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage", "query"]
    }
  },
  {
    name: "get_hook_log_context",
    description: "Expand one structured hook log entry into a short surrounding time-window context.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        entryId: { type: "integer" },
        outputDir: { type: "string" },
        windowMs: { type: "integer", default: 3000 },
        limitBefore: { type: "integer", default: 10 },
        limitAfter: { type: "integer", default: 10 },
        includeCallStack: { type: "boolean", default: false },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage", "entryId"]
    }
  },
  {
    name: "inspect_hook_candidate",
    description: "Summarize one dynamic candidate into short hits, short context, jadx-ai-mcp hints, and draft add_custom_hooks suggestions.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        query: { type: "string" },
        entryId: { type: "integer" },
        fields: { type: "array", items: { type: "string" } },
        outputDir: { type: "string" },
        searchLimit: { type: "integer", default: 10 },
        timeFrom: { type: ["string", "number"] },
        timeTo: { type: ["string", "number"] },
        contextWindowMs: { type: "integer", default: 3000 },
        limitBefore: { type: "integer", default: 5 },
        limitAfter: { type: "integer", default: 5 },
        maxHookSuggestions: { type: "integer", default: 5 },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "query_hook_logs",
    description: "Pull runtime logs and query recent hook records from algorithmAidePro.db and frida.log.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        outputDir: { type: "string" },
        limit: { type: "integer", default: 20 },
        className: { type: "string" },
        methodName: { type: "string" },
        timeFrom: { type: ["string", "number"] },
        timeTo: { type: ["string", "number"] },
        includeCallStack: { type: "boolean", default: false },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "query_agent_logs",
    description: "Build a short unified log view from sqlite hits, short context, and frida.log supplements.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        query: { type: "string" },
        entryId: { type: "integer" },
        fields: { type: "array", items: { type: "string" } },
        outputDir: { type: "string" },
        limit: { type: "integer", default: 10 },
        className: { type: "string" },
        methodName: { type: "string" },
        timeFrom: { type: ["string", "number"] },
        timeTo: { type: ["string", "number"] },
        contextWindowMs: { type: "integer", default: 3000 },
        limitBefore: { type: "integer", default: 5 },
        limitAfter: { type: "integer", default: 5 },
        fridaLimit: { type: "integer", default: 10 },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "query_frida_logs",
    description: "Pull frida.log and view a short keyword or time-window slice.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        outputDir: { type: "string" },
        limit: { type: "integer", default: 20 },
        query: { type: "string" },
        className: { type: "string" },
        methodName: { type: "string" },
        timeFrom: { type: ["string", "number"] },
        timeTo: { type: ["string", "number"] },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "inject_frida_script",
    description: "Enable one Frida script for a target package and sync config, AppSwitch, and LSPosed in one step.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        scriptName: { type: "string" },
        scriptContent: { type: "string" },
        trigger: { type: "object" },
        launchTargetApp: { type: "boolean", default: false },
        collectLogs: { type: "boolean", default: false },
        outputDir: { type: "string" },
        includeSystemFramework: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage", "scriptName"]
    }
  },
  {
    name: "run_verified_workflow",
    description: "Run the minimal verified loop: stop apps, write state, start AlgorithmAide, sync LSPosed, then optionally launch the target.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        configJson: { type: "object" },
        configPatch: { type: "object" },
        hookSpec: { type: "object" },
        fridaScript: { type: "object" },
        trigger: { type: "object" },
        launchTargetApp: { type: "boolean", default: false },
        collectLogs: { type: "boolean", default: false },
        outputDir: { type: "string" },
        includeSystemFramework: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "add_r0capture_hooks",
    description: "Generate the built-in r0capture-style network hooks and apply them with the verified workflow.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string", description: "目标 App 包名" },
        serial: { type: "string", description: "adb 设备序列号" },
        launchTargetApp: { type: "boolean", default: false },
        dryRun: { type: "boolean", default: false },
        saveAsProfile: { type: "string", description: "可选，保存为 profile 名称" },
        trigger: { type: "object" }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "reset_target_config",
    description: "Reset the target config to an empty template and apply it through the verified workflow.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  },
  {
    name: "save_hook_profile",
    description: "Save a hook configuration profile locally.",
    inputSchema: {
      type: "object",
      properties: {
        profileName: { type: "string" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        configJson: { type: "object" }
      },
      required: ["profileName", "configJson"]
    }
  },
  {
    name: "list_hook_profiles",
    description: "List locally saved hook configuration profiles.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "apply_hook_profile",
    description: "Load a saved profile and apply it with the verified workflow.",
    inputSchema: {
      type: "object",
      properties: {
        profileName: { type: "string" },
        targetPackage: { type: "string" },
        serial: { type: "string" },
        launchTargetApp: { type: "boolean", default: false },
        dryRun: { type: "boolean", default: false },
        trigger: { type: "object" }
      },
      required: ["profileName", "targetPackage"]
    }
  },
  {
    name: "import_hook_json",
    description: "Low-level config import for compatibility. Prefer apply_algorithm_aide_config for normal use.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        configJson: { type: "object" },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage", "configJson"]
    }
  },
  {
    name: "collect_exported_logs",
    description: "Compatibility tool for pulling legacy exported log files only.",
    inputSchema: {
      type: "object",
      properties: {
        targetPackage: { type: "string" },
        serial: { type: "string" },
        outputDir: { type: "string" },
        newestHookOnly: { type: "boolean", default: true },
        dryRun: { type: "boolean", default: false }
      },
      required: ["targetPackage"]
    }
  }
];

export function executeTool(name, args = {}) {
  if (name === "list_hook_packs") {
    return {
      ok: true,
      packs: Object.values(HOOK_PACKS).map((pack) => ({
        id: pack.id,
        title: pack.title,
        hookCount: pack.hooks.length,
        sourceRefs: pack.sourceRefs || []
      }))
    };
  }

  if (name === "read_target_state") {
    return readTargetState({
      serial: args.serial,
      targetPackage: args.targetPackage,
      dryRun: args.dryRun === true
    });
  }

  if (name === "apply_algorithm_aide_config") {
    return applyAlgorithmAideConfig({
      serial: args.serial,
      targetPackage: args.targetPackage,
      configJson: args.configJson || null,
      configPatch: args.configPatch || null,
      hookSpec: args.hookSpec || null,
      verifyProvider: args.verifyProvider !== false,
      restartAlgorithmAide: args.restartAlgorithmAide !== false,
      dryRun: args.dryRun === true
    });
  }

  if (name === "add_custom_hooks") {
    return addCustomHooks({
      serial: args.serial,
      targetPackage: args.targetPackage,
      hookEntries: args.hookEntries,
      enabledScriptName: args.enabledScriptName ?? null,
      configPatch: args.configPatch || null,
      replaceExisting: args.replaceExisting === true,
      trigger: args.trigger || null,
      launchTargetApp: args.launchTargetApp === true,
      collectLogs: args.collectLogs === true,
      outputDir: args.outputDir || ".tmp/device-logs",
      includeSystemFramework: args.includeSystemFramework !== false,
      dryRun: args.dryRun === true
    });
  }

  if (name === "sync_appswitch_state") {
    return syncAlgorithmAideAppSwitch({
      serial: args.serial,
      targetPackage: args.targetPackage,
      enabled: args.enabled !== false,
      dryRun: args.dryRun === true
    });
  }

  if (name === "sync_lsposed_scope") {
    return syncLsposedScope({
      serial: args.serial,
      targetPackage: args.targetPackage,
      includeSystemFramework: args.includeSystemFramework !== false,
      dryRun: args.dryRun === true
    });
  }

  if (name === "replace_frida_script") {
    return replaceFridaScript({
      serial: args.serial,
      targetPackage: args.targetPackage,
      scriptName: args.scriptName,
      scriptContent: args.scriptContent,
      dryRun: args.dryRun === true
    });
  }

  if (name === "collect_runtime_logs") {
    return withLegacyCompatibility(
      collectRuntimeLogs({
        serial: args.serial,
        targetPackage: args.targetPackage,
        outputDir: args.outputDir || ".tmp/device-logs",
        sources: args.sources || null,
        newestHookOnly: args.newestHookOnly !== false,
        dryRun: args.dryRun === true
      })
    );
  }

  if (name === "search_hook_logs") {
    return searchHookLogs({
      serial: args.serial,
      targetPackage: args.targetPackage,
      query: args.query,
      fields: args.fields || null,
      outputDir: args.outputDir || ".tmp/device-logs/search-hook-logs",
      limit: args.limit ?? 20,
      timeFrom: args.timeFrom ?? null,
      timeTo: args.timeTo ?? null,
      dryRun: args.dryRun === true
    });
  }

  if (name === "get_hook_log_context") {
    return getHookLogContext({
      serial: args.serial,
      targetPackage: args.targetPackage,
      entryId: args.entryId,
      outputDir: args.outputDir || ".tmp/device-logs/hook-log-context",
      windowMs: args.windowMs ?? 3000,
      limitBefore: args.limitBefore ?? 10,
      limitAfter: args.limitAfter ?? 10,
      includeCallStack: args.includeCallStack === true,
      dryRun: args.dryRun === true
    });
  }

  if (name === "inspect_hook_candidate") {
    return inspectHookCandidate({
      serial: args.serial,
      targetPackage: args.targetPackage,
      query: args.query || "",
      entryId: args.entryId ?? null,
      fields: args.fields || null,
      outputDir: args.outputDir || ".tmp/device-logs/inspect-hook-candidate",
      searchLimit: args.searchLimit ?? 10,
      timeFrom: args.timeFrom ?? null,
      timeTo: args.timeTo ?? null,
      contextWindowMs: args.contextWindowMs ?? 3000,
      limitBefore: args.limitBefore ?? 5,
      limitAfter: args.limitAfter ?? 5,
      maxHookSuggestions: args.maxHookSuggestions ?? 5,
      dryRun: args.dryRun === true
    });
  }

  if (name === "query_hook_logs") {
    return queryHookLogs({
      serial: args.serial,
      targetPackage: args.targetPackage,
      outputDir: args.outputDir || ".tmp/device-logs/query-hook-logs",
      limit: args.limit ?? 20,
      className: args.className || "",
      methodName: args.methodName || "",
      timeFrom: args.timeFrom ?? null,
      timeTo: args.timeTo ?? null,
      includeCallStack: args.includeCallStack === true,
      dryRun: args.dryRun === true
    });
  }

  if (name === "query_agent_logs") {
    return queryAgentLogs({
      serial: args.serial,
      targetPackage: args.targetPackage,
      query: args.query || "",
      entryId: args.entryId ?? null,
      fields: args.fields || null,
      outputDir: args.outputDir || ".tmp/device-logs/query-agent-logs",
      limit: args.limit ?? 10,
      className: args.className || "",
      methodName: args.methodName || "",
      timeFrom: args.timeFrom ?? null,
      timeTo: args.timeTo ?? null,
      contextWindowMs: args.contextWindowMs ?? 3000,
      limitBefore: args.limitBefore ?? 5,
      limitAfter: args.limitAfter ?? 5,
      fridaLimit: args.fridaLimit ?? 10,
      dryRun: args.dryRun === true
    });
  }

  if (name === "query_frida_logs") {
    return queryFridaLogs({
      serial: args.serial,
      targetPackage: args.targetPackage,
      outputDir: args.outputDir || ".tmp/device-logs/query-frida-logs",
      limit: args.limit ?? 20,
      query: args.query || "",
      className: args.className || "",
      methodName: args.methodName || "",
      timeFrom: args.timeFrom ?? null,
      timeTo: args.timeTo ?? null,
      dryRun: args.dryRun === true
    });
  }

  if (name === "inject_frida_script") {
    return injectFridaScript({
      serial: args.serial,
      targetPackage: args.targetPackage,
      scriptName: args.scriptName,
      scriptContent: args.scriptContent ?? null,
      trigger: args.trigger || null,
      launchTargetApp: args.launchTargetApp === true,
      collectLogs: args.collectLogs === true,
      outputDir: args.outputDir || ".tmp/device-logs",
      includeSystemFramework: args.includeSystemFramework !== false,
      dryRun: args.dryRun === true
    });
  }

  if (name === "run_verified_workflow") {
    return runVerifiedWorkflow({
      serial: args.serial,
      targetPackage: args.targetPackage,
      configJson: args.configJson || null,
      configPatch: args.configPatch || null,
      hookSpec: args.hookSpec || null,
      fridaScript: args.fridaScript || null,
      trigger: args.trigger || null,
      launchTargetApp: args.launchTargetApp === true,
      collectLogs: args.collectLogs === true,
      outputDir: args.outputDir || ".tmp/device-logs",
      includeSystemFramework: args.includeSystemFramework !== false,
      dryRun: args.dryRun === true
    });
  }

  if (name === "add_r0capture_hooks") {
    const built = buildConfigFromPack({ packId: "network_capture_r0capture_style" });
    const result = runVerifiedWorkflow({
      serial: args.serial,
      targetPackage: args.targetPackage,
      configJson: built.configJson,
      launchTargetApp: args.launchTargetApp === true,
      trigger: args.launchTargetApp === true ? args.trigger || null : null,
      dryRun: args.dryRun === true
    });

    let profile = null;
    if (args.saveAsProfile) {
      profile = saveProfile({
        profileName: args.saveAsProfile,
        description: "r0capture-style network hooks",
        tags: ["network", "r0capture"],
        configJson: built.configJson
      });
    }

    return withEnvelopeExtras(result, {
      mode: "reset_then_apply",
      generatedFrom: built.metadata,
      savedProfile: profile
    });
  }

  if (name === "reset_target_config") {
    const result = resetAndApplyConfig({
      serial: args.serial,
      targetPackage: args.targetPackage,
      configJson: createEmptyHookConfig(),
      dryRun: args.dryRun === true
    });
    return withEnvelopeExtras(result, {
      reset: true,
      mode: "reset_then_apply"
    });
  }

  if (name === "save_hook_profile") {
    return saveProfile({
      profileName: args.profileName,
      description: args.description || "",
      tags: args.tags || [],
      configJson: args.configJson
    });
  }

  if (name === "list_hook_profiles") {
    return listProfiles();
  }

  if (name === "apply_hook_profile") {
    const profile = loadProfile({ profileName: args.profileName });
    const result = runVerifiedWorkflow({
      serial: args.serial,
      targetPackage: args.targetPackage,
      configJson: profile.configJson,
      launchTargetApp: args.launchTargetApp === true,
      trigger: args.launchTargetApp === true ? args.trigger || null : null,
      dryRun: args.dryRun === true
    });
    return withEnvelopeExtras(result, {
      profileName: profile.profileName,
      schemaVersion: profile.schemaVersion,
      storedSchemaVersion: profile.storedSchemaVersion,
      migration: profile.migration,
      mode: "reset_then_apply"
    });
  }

  if (name === "import_hook_json") {
    return withLegacyCompatibility(
      importConfigJson({
        serial: args.serial,
        targetPackage: args.targetPackage,
        configJson: args.configJson,
        restartApp: true,
        dryRun: args.dryRun === true
      })
    );
  }

  if (name === "collect_exported_logs") {
    return withLegacyCompatibility(
      collectExportedLogs({
        serial: args.serial,
        targetPackage: args.targetPackage,
        outputDir: args.outputDir || ".tmp/device-logs",
        newestHookOnly: args.newestHookOnly !== false,
        dryRun: args.dryRun === true
      })
    );
  }

  throw new Error(`Unknown tool: ${name}`);
}
