import { readAppSwitchState } from "./algorithm-aide.js";
import { runAdb } from "./adb-core.js";
import { APP_PACKAGE } from "./constants.js";
import {
  APP_SWITCH_JSON,
  CONFIG_DIR,
  LOG_LIST_JSON,
  listRuntimeLogSources,
  queryAlgorithmAideProvider
} from "./device-facts.js";
import { forceStopApp, readFridaScriptStore, readRemoteConfig, remoteConfigPath, startApp, writeRemoteFile } from "./device-adapters.js";
import {
  FRIDA_LOG_CONTRACT_NAME,
  FRIDA_LOG_CONTRACT_VERSION,
  wrapFridaScriptWithContract
} from "./frida-log-contract.js";
import { ALGORITHM_AIDE_PACKAGE, DEFAULT_SCOPE_STRATEGY, syncLsposedModuleScope } from "./lsposed.js";
import { maybeParseJson, stableJson, withDefaultEnvelope } from "./result-envelope.js";
import { compileHookSpec, createEmptyHookConfig, mergeHookEntries } from "./workflow.js";

const BACKUP_DIR = `${CONFIG_DIR}/.backup`;

function buildTargetStateArtifacts({ targetPackage, state }) {
  const configJson = state.configJson;
  const storageState = state.appSwitchState;
  const providerConfig = state.providerConfig;
  const storageEnabled = storageState?.enabled ?? null;
  const logListEnabled = storageState?.logListEnabled ?? null;
  const lsposedScope = state.lsposedScope;
  const fridaScriptStore = state.fridaScriptStore;

  return {
    targetPackage,
    configState: {
      path: remoteConfigPath(targetPackage),
      configJson,
      hookCount: Array.isArray(configJson?.hookList) ? configJson.hookList.length : null,
      enabledScriptName: typeof configJson?.enableScript === "string" ? configJson.enableScript : null,
      providerReference: providerConfig
    },
    appSwitchState: {
      path: storageState?.path ?? APP_SWITCH_JSON,
      kind: storageState?.kind ?? null,
      candidates: storageState?.candidates ?? [],
      storageEnabled
    },
    logListState: {
      path: storageState?.logListPath ?? LOG_LIST_JSON,
      enabled: logListEnabled,
      referenceAgreement: logListEnabled !== null && storageEnabled !== null ? logListEnabled === storageEnabled : null
    },
    providerState: {
      config: providerConfig
    },
    lsposedState: {
      strategy: lsposedScope?.strategy ?? DEFAULT_SCOPE_STRATEGY,
      scopes: lsposedScope?.scopes ?? null,
      prerequisites: lsposedScope?.prerequisites ?? null,
      verification: lsposedScope?.verification ?? null
    },
    fridaState: fridaScriptStore
      ? {
          baseDir: fridaScriptStore.baseDir,
          scriptDataPath: fridaScriptStore.scriptDataPath,
          scriptDir: fridaScriptStore.scriptDir,
          scriptData: fridaScriptStore.scriptData ?? null,
          scripts: fridaScriptStore.scripts ?? []
        }
      : null,
    logSources: state.logSources
  };
}

function ensureObject(value, fieldName) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${fieldName} 必须是 object`);
  }
}

function mergeConfig({ currentConfig, configJson, configPatch, hookSpec }) {
  let next = currentConfig && typeof currentConfig === "object" ? { ...currentConfig } : createEmptyHookConfig();

  if (configJson) {
    ensureObject(configJson, "configJson");
    next = { ...configJson };
  }

  if (hookSpec) {
    next = compileHookSpec({
      baseConfig: next,
      hookEntries: hookSpec.hookEntries || [],
      enabledScriptName: hookSpec.enabledScriptName ?? next.enableScript ?? "",
      configPatch: hookSpec.configPatch || null
    });
  }

  if (configPatch) {
    ensureObject(configPatch, "configPatch");
    next = { ...next, ...configPatch };
  }

  if (!Array.isArray(next.hookList)) {
    next.hookList = [];
  }
  if (typeof next.enableScript !== "string") {
    next.enableScript = "";
  }

  return next;
}

export function buildConfigWithCustomHooks({
  currentConfig,
  hookEntries,
  enabledScriptName = null,
  configPatch = null,
  replaceExisting = false
}) {
  if (!Array.isArray(hookEntries) || hookEntries.length === 0) {
    throw new Error("hookEntries 不能为空");
  }

  const next = currentConfig && typeof currentConfig === "object" ? { ...currentConfig } : createEmptyHookConfig();
  next.hookList = mergeHookEntries({
    existingHookList: next.hookList,
    hookEntries,
    replaceExisting
  });

  if (enabledScriptName !== undefined && enabledScriptName !== null) {
    next.enableScript = String(enabledScriptName);
  } else if (typeof next.enableScript !== "string") {
    next.enableScript = "";
  }

  if (configPatch) {
    ensureObject(configPatch, "configPatch");
    Object.assign(next, configPatch);
  }

  return next;
}

export function queryProviderWithRetry({ serial, targetPackage, projection, attempts = 4, delaySeconds = 1 }) {
  let last = null;
  for (let i = 0; i < attempts; i += 1) {
    last = queryAlgorithmAideProvider({ serial, targetPackage, projection });
    if (last.raw && last.rows.length > 0) {
      return last;
    }
    if (i + 1 < attempts) {
      runAdb(serial, ["shell", "sleep", String(delaySeconds)]);
    }
  }
  return last;
}

export function applyAlgorithmAideConfig({
  serial,
  targetPackage,
  configJson = null,
  configPatch = null,
  hookSpec = null,
  verifyProvider = true,
  restartAlgorithmAide = true,
  forceStopBeforeWrite = true,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const currentConfig = dryRun ? createEmptyHookConfig() : readRemoteConfig({ serial, targetPackage });
  const nextConfig = mergeConfig({ currentConfig, configJson, configPatch, hookSpec });
  const writeResult = writeRemoteFile({
    serial,
    remoteDst: remoteConfigPath(targetPackage),
    content: `${JSON.stringify(nextConfig, null, 2)}\n`,
    backupDir: BACKUP_DIR,
    backupName: `${targetPackage}.json`,
    dryRun
  });

  const plannedActions = [
    ...(forceStopBeforeWrite ? [`adb shell am force-stop ${APP_PACKAGE}`] : []),
    ...writeResult.plannedActions,
    restartAlgorithmAide ? `adb shell monkey -p ${APP_PACKAGE} -c android.intent.category.LAUNCHER 1` : "skip restart algorithm aide",
    verifyProvider ? `query content://algorithmAidePro/${targetPackage} projection=config` : "skip provider verification"
  ];
  const executedActions = [...writeResult.executedActions];

  let provider = null;
  if (!dryRun) {
    if (forceStopBeforeWrite) {
      forceStopApp({ serial, packageName: APP_PACKAGE });
      executedActions.unshift(`adb shell am force-stop ${APP_PACKAGE}`);
    }
    if (restartAlgorithmAide) {
      startApp({ serial, packageName: APP_PACKAGE });
      executedActions.push(`adb shell monkey -p ${APP_PACKAGE} -c android.intent.category.LAUNCHER 1`);
    }
    if (verifyProvider) {
      provider = queryProviderWithRetry({ serial, targetPackage, projection: "config" });
      executedActions.push(`query content://algorithmAidePro/${targetPackage} projection=config`);
    }
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions,
    executedActions,
    artifacts: {
      remoteConfigPath: remoteConfigPath(targetPackage),
      remoteBackupPath: writeResult.remoteBackup,
      configJson: nextConfig
    },
    verification: {
      readbackMatched: stableJson(maybeParseJson(writeResult.readback) || nextConfig) === stableJson(nextConfig),
      provider
    },
    nextSuggestedStep: "Enable AppSwitch and LSPosed scope before launching the target app."
  });
}

export function replaceFridaScript({
  serial,
  targetPackage,
  scriptName,
  scriptContent,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (!scriptName) throw new Error("scriptName 不能为空");

  const remoteScriptPath = `/data/system/junge/${targetPackage}/frida/${scriptName}`;
  const preparedScript = wrapFridaScriptWithContract({
    targetPackage,
    scriptName,
    scriptContent
  });
  if (preparedScript.inspection.structuredLogCallCount === 0) {
    throw new Error("scriptContent 必须至少调用一次 __aaLog(...) 或 __aaLogHit(...)，否则无法保证 frida.log 契约");
  }
  const store = dryRun ? null : readFridaScriptStore({ serial, targetPackage });
  const metadataContainsScript = dryRun
    ? null
    : JSON.stringify(store.scriptData || store.scriptDataRaw || "").includes(scriptName);
  const writeResult = writeRemoteFile({
    serial,
    remoteDst: remoteScriptPath,
    content: preparedScript.scriptContent,
    backupDir: `/data/system/junge/${targetPackage}/.backup`,
    backupName: scriptName,
    dryRun
  });

  const warnings = [];
  if (preparedScript.inspection.rawConsoleLogCount > 0) {
    warnings.push("检测到原始 console.log 调用；这些行会绕过结构化契约并污染 frida.log。");
  }
  if (metadataContainsScript === false) {
    warnings.push("script_data.json 中未发现该脚本名，新增脚本时可能需要同步元数据。");
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions: writeResult.plannedActions,
    executedActions: writeResult.executedActions,
    artifacts: {
      remoteScriptPath,
      remoteBackupPath: writeResult.remoteBackup,
      metadataPath: `/data/system/junge/${targetPackage}/script_data.json`,
      logContract: {
        name: FRIDA_LOG_CONTRACT_NAME,
        version: FRIDA_LOG_CONTRACT_VERSION,
        preludeInjected: preparedScript.preludeInjected,
        structuredLogCallCount: preparedScript.inspection.structuredLogCallCount,
        rawConsoleLogCount: preparedScript.inspection.rawConsoleLogCount
      }
    },
    verification: {
      readbackMatched: writeResult.readback === preparedScript.scriptContent,
      metadataContainsScript
    },
    warnings,
    nextSuggestedStep: "Start AlgorithmAide, wait a few seconds, then launch the target app."
  });
}

export function readTargetState({
  serial,
  targetPackage,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const warnings = [];
  const state = {
    configJson: null,
    appSwitchState: null,
    providerConfig: null,
    lsposedScope: null,
    fridaScriptStore: null,
    logSources: listRuntimeLogSources({ targetPackage })
  };

  if (!dryRun) {
    try {
      state.configJson = readRemoteConfig({ serial, targetPackage });
    } catch (error) {
      warnings.push(`读取 config 失败: ${error.message}`);
    }
    try {
      state.appSwitchState = readAppSwitchState({ serial, targetPackage });
    } catch (error) {
      warnings.push(`读取 AppSwitch/logList 状态失败: ${error.message}`);
    }
    try {
      state.providerConfig = queryAlgorithmAideProvider({ serial, targetPackage, projection: "config" });
    } catch (error) {
      warnings.push(`读取 provider config 失败: ${error.message}`);
    }
    try {
      state.lsposedScope = syncLsposedModuleScope({
        serial,
        modulePackage: ALGORITHM_AIDE_PACKAGE,
        targetPackage,
        includeSystemFramework: true,
        scopeStrategy: DEFAULT_SCOPE_STRATEGY,
        dryRun: true
      });
    } catch (error) {
      warnings.push(`构建 LSPosed 读状态失败: ${error.message}`);
    }
    try {
      state.fridaScriptStore = readFridaScriptStore({ serial, targetPackage });
    } catch (error) {
      warnings.push(`读取 Frida 脚本仓库失败: ${error.message}`);
    }
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions: [
      `read ${remoteConfigPath(targetPackage)}`,
      "read AppSwitch and logList state",
      `query content://algorithmAidePro/${targetPackage} projection=config`,
      `read /data/system/junge/${targetPackage}/script_data.json`,
      "list runtime log sources"
    ],
    executedActions: dryRun ? [] : ["read target state"],
    artifacts: buildTargetStateArtifacts({ targetPackage, state }),
    warnings,
    nextSuggestedStep: "Use apply_algorithm_aide_config or run_verified_workflow to move the state forward."
  });
}
