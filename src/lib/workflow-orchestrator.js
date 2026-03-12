import { syncAlgorithmAideAppSwitch } from "./algorithm-aide.js";
import {
  applyAlgorithmAideConfig,
  buildConfigWithCustomHooks,
  queryProviderWithRetry,
  replaceFridaScript
} from "./algorithm-aide-backend.js";
import { APP_PACKAGE } from "./constants.js";
import { forceStopApp, readRemoteConfig, startApp, triggerIntent } from "./device-adapters.js";
import { buildWorkflowInputModel } from "./internal-models.js";
import { DEFAULT_SCOPE_STRATEGY, syncLsposedModuleScope } from "./lsposed.js";
import { withDefaultEnvelope } from "./result-envelope.js";
import { collectRuntimeLogs } from "./runtime-log-tools.js";

export function addCustomHooks({
  serial,
  targetPackage,
  hookEntries,
  enabledScriptName = null,
  configPatch = null,
  replaceExisting = false,
  trigger = null,
  launchTargetApp = false,
  collectLogs = false,
  outputDir = ".tmp/device-logs",
  includeSystemFramework = true,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (!Array.isArray(hookEntries) || hookEntries.length === 0) {
    throw new Error("hookEntries 不能为空");
  }

  const workflowModel = buildWorkflowInputModel({
    targetPackage,
    hookEntries,
    enabledScriptName,
    includeSystemFramework,
    launchTargetApp,
    trigger,
    collectLogs,
    outputDir
  });
  const currentConfig = dryRun ? null : readRemoteConfig({ serial, targetPackage });
  const nextConfig = buildConfigWithCustomHooks({
    currentConfig,
    hookEntries: workflowModel.hookEntries,
    enabledScriptName: workflowModel.enabledScriptName,
    configPatch,
    replaceExisting
  });
  const result = runVerifiedWorkflow({
    serial,
    targetPackage,
    configJson: nextConfig,
    trigger: workflowModel.launchPlan.trigger,
    launchTargetApp: workflowModel.launchPlan.shouldLaunchTarget,
    collectLogs: workflowModel.logCollectionPlan.enabled,
    outputDir: workflowModel.logCollectionPlan.outputDir,
    includeSystemFramework: workflowModel.scopeTargets.includes("android"),
    dryRun,
    workflowModel
  });

  return {
    ...result,
    mode: "add_custom_hooks",
    addedHookCount: workflowModel.hookEntries.length,
    totalHookCount: nextConfig.hookList.length,
    replaceExisting,
    nextSuggestedStep: workflowModel.logCollectionPlan.enabled
      ? "Inspect recent structured hook logs and decide whether jadx-ai-mcp should analyze the newly hit methods."
      : "Launch or trigger the target flow, then inspect the newly added hook points."
  };
}

export function injectFridaScript({
  serial,
  targetPackage,
  scriptName,
  scriptContent = null,
  trigger = null,
  launchTargetApp = false,
  collectLogs = false,
  outputDir = ".tmp/device-logs",
  includeSystemFramework = true,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (!scriptName) throw new Error("scriptName 不能为空");

  const workflowModel = buildWorkflowInputModel({
    targetPackage,
    enabledScriptName: scriptName,
    fridaScript: {
      scriptName,
      scriptContent
    },
    includeSystemFramework,
    launchTargetApp,
    trigger,
    collectLogs,
    outputDir
  });
  const fridaWritePlan = workflowModel.fridaScripts.find((item) => item.scriptContent !== null) || null;
  const result = runVerifiedWorkflow({
    serial,
    targetPackage,
    configPatch: { enableScript: workflowModel.enabledScriptName },
    fridaScript: fridaWritePlan,
    trigger: workflowModel.launchPlan.trigger,
    launchTargetApp: workflowModel.launchPlan.shouldLaunchTarget,
    collectLogs: workflowModel.logCollectionPlan.enabled,
    outputDir: workflowModel.logCollectionPlan.outputDir,
    includeSystemFramework: workflowModel.scopeTargets.includes("android"),
    dryRun,
    workflowModel
  });

  return {
    ...result,
    mode: "inject_frida_script",
    scriptName,
    scriptUpdated: scriptContent !== null && scriptContent !== undefined,
    nextSuggestedStep: workflowModel.logCollectionPlan.enabled
      ? "Inspect sqlite_db and frida.log to confirm whether this Frida probe adds useful evidence."
      : "Launch the target flow, then query frida.log or structured hook logs."
  };
}

export function runVerifiedWorkflow({
  serial,
  targetPackage,
  configJson = null,
  configPatch = null,
  hookSpec = null,
  fridaScript = null,
  trigger = null,
  launchTargetApp = false,
  collectLogs = false,
  outputDir = ".tmp/device-logs",
  includeSystemFramework = true,
  dryRun = false,
  workflowModel = null
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const normalizedWorkflowModel =
    workflowModel ||
    buildWorkflowInputModel({
      targetPackage,
      hookEntries: hookSpec?.hookEntries || [],
      enabledScriptName: hookSpec?.enabledScriptName ?? configPatch?.enableScript ?? null,
      fridaScript,
      includeSystemFramework,
      launchTargetApp,
      trigger,
      collectLogs,
      outputDir
    });
  const shouldTriggerIntent = normalizedWorkflowModel.launchPlan.shouldTriggerIntent;
  const shouldLaunchTarget = normalizedWorkflowModel.launchPlan.shouldLaunchTarget;
  const shouldPrepareTarget = normalizedWorkflowModel.launchPlan.shouldPrepareTarget;
  const preflightPlannedActions = normalizedWorkflowModel.launchPlan.forceStopPackages.map(
    (packageName) => `adb shell am force-stop ${packageName}`
  );
  const preflightExecutedActions = [];

  if (!dryRun) {
    forceStopApp({ serial, packageName: APP_PACKAGE });
    preflightExecutedActions.push(`adb shell am force-stop ${APP_PACKAGE}`);
    if (shouldPrepareTarget) {
      forceStopApp({ serial, packageName: targetPackage });
      preflightExecutedActions.push(`adb shell am force-stop ${targetPackage}`);
    }
  }

  const configResult = applyAlgorithmAideConfig({
    serial,
    targetPackage,
    configJson,
    configPatch,
    hookSpec,
    verifyProvider: false,
    restartAlgorithmAide: false,
    forceStopBeforeWrite: false,
    dryRun
  });
  const fridaWritePlan = normalizedWorkflowModel.fridaScripts.find((item) => item.scriptContent !== null) || null;
  const fridaResult = fridaWritePlan
    ? replaceFridaScript({
        serial,
        targetPackage,
        scriptName: fridaWritePlan.scriptName,
        scriptContent: fridaWritePlan.scriptContent,
        dryRun
      })
    : null;
  const appSwitchResult = syncAlgorithmAideAppSwitch({
    serial,
    targetPackage,
    enabled: true,
    forceStopFirst: false,
    restartAlgorithmAide: true,
    dryRun
  });
  const lsposedResult = syncLsposedModuleScope({
    serial,
    targetPackage,
    includeSystemFramework: normalizedWorkflowModel.scopeTargets.includes("android"),
    scopeStrategy: DEFAULT_SCOPE_STRATEGY,
    dryRun
  });
  let providerConfig = null;
  if (!dryRun) {
    providerConfig = queryProviderWithRetry({ serial, targetPackage, projection: "config" });
  }

  const executedActions = [
    ...preflightExecutedActions,
    ...configResult.executedActions,
    ...(fridaResult ? fridaResult.executedActions : []),
    ...appSwitchResult.executedActions,
    ...(!dryRun ? [`query content://algorithmAidePro/${targetPackage} projection=config`] : []),
    ...(lsposedResult.executed ? lsposedResult.executed : [])
  ];

  let targetLaunch = null;
  let intentResult = null;
  let logsResult = null;
  if (!dryRun) {
    if (shouldLaunchTarget) {
      targetLaunch = startApp({ serial, packageName: targetPackage });
      executedActions.push(`adb shell monkey -p ${targetPackage} -c android.intent.category.LAUNCHER 1`);
    }
    if (shouldTriggerIntent) {
      intentResult = triggerIntent({
        serial,
        action: normalizedWorkflowModel.launchPlan.trigger.action,
        data: normalizedWorkflowModel.launchPlan.trigger.data,
        component: normalizedWorkflowModel.launchPlan.trigger.component,
        extras: normalizedWorkflowModel.launchPlan.trigger.extras || {}
      });
      executedActions.push("adb shell am start ...");
    }
    if (normalizedWorkflowModel.logCollectionPlan.enabled) {
      logsResult = collectRuntimeLogs({
        serial,
        targetPackage,
        outputDir: normalizedWorkflowModel.logCollectionPlan.outputDir,
        sources: normalizedWorkflowModel.logCollectionPlan.sources,
        newestHookOnly: normalizedWorkflowModel.logCollectionPlan.newestHookOnly,
        dryRun
      });
      executedActions.push(...logsResult.executedActions);
    }
  } else if (normalizedWorkflowModel.logCollectionPlan.enabled) {
    logsResult = collectRuntimeLogs({
      serial,
      targetPackage,
      outputDir: normalizedWorkflowModel.logCollectionPlan.outputDir,
      sources: normalizedWorkflowModel.logCollectionPlan.sources,
      newestHookOnly: normalizedWorkflowModel.logCollectionPlan.newestHookOnly,
      dryRun
    });
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions: [
      ...preflightPlannedActions,
      ...configResult.plannedActions,
      ...(fridaResult ? fridaResult.plannedActions : []),
      ...appSwitchResult.plannedActions,
      `query content://algorithmAidePro/${targetPackage} projection=config`,
      "sync LSPosed scope",
      ...(shouldLaunchTarget ? [`launch target ${targetPackage}`] : []),
      ...(shouldTriggerIntent ? ["trigger intent"] : []),
      ...(normalizedWorkflowModel.logCollectionPlan.enabled && logsResult ? logsResult.plannedActions : [])
    ],
    executedActions,
    artifacts: {
      config: configResult,
      fridaScript: fridaResult,
      appSwitch: appSwitchResult,
      lsposed: lsposedResult,
      workflowModel: normalizedWorkflowModel,
      providerState: {
        config: providerConfig
      },
      targetLaunch,
      intentResult,
      logs: logsResult
    },
    verification: {
      configState: {
        readbackMatched: configResult.verification.readbackMatched,
        providerReference: providerConfig
      },
      appSwitchState: {
        storageVerified: appSwitchResult.verification.storageVerified,
        runtimeListVerified: appSwitchResult.verification.runtimeListVerified
      },
      providerConfig,
      lsposed: lsposedResult.verification || null
    },
    warnings: [
      ...(configResult.warnings || []),
      ...(appSwitchResult.warnings || []),
      ...(fridaResult?.warnings || [])
    ],
    nextSuggestedStep: normalizedWorkflowModel.logCollectionPlan.enabled
      ? "Inspect collected logs and derive the next hook/script iteration."
      : "Collect runtime logs after reproducing the target flow."
  });
}

export function syncLsposedScope(args) {
  const result = syncLsposedModuleScope({
    serial: args.serial,
    targetPackage: args.targetPackage,
    includeSystemFramework: args.includeSystemFramework !== false,
    scopeStrategy: DEFAULT_SCOPE_STRATEGY,
    dryRun: args.dryRun === true
  });
  return withDefaultEnvelope({
    ok: true,
    plannedActions: result.executed || result.uiAutomation?.steps || [],
    executedActions: result.executed || [],
    artifacts: {
      scope: result.scopes || null
    },
    verification: result.verification || {},
    warnings: [],
    nextSuggestedStep: "Enable AppSwitch or apply config next."
  });
}

export function importConfigJson({
  serial,
  targetPackage,
  configJson,
  restartApp = true,
  verifyReadback = true,
  dryRun = false
}) {
  return applyAlgorithmAideConfig({
    serial,
    targetPackage,
    configJson,
    verifyProvider: verifyReadback,
    restartAlgorithmAide: restartApp,
    dryRun
  });
}

export function collectExportedLogs(args) {
  return collectRuntimeLogs({
    serial: args.serial,
    targetPackage: args.targetPackage,
    outputDir: args.outputDir,
    sources: ["frida_export_html", "legacy_hook_exports"],
    newestHookOnly: args.newestHookOnly !== false,
    dryRun: args.dryRun === true
  });
}

export function resetAndApplyConfig({
  serial,
  targetPackage,
  configJson,
  includeSystemFramework = true,
  launchTargetApp = false,
  trigger = null,
  dryRun = false
}) {
  return runVerifiedWorkflow({
    serial,
    targetPackage,
    configJson,
    launchTargetApp,
    collectLogs: false,
    includeSystemFramework,
    trigger: launchTargetApp ? trigger : null,
    dryRun
  });
}

export function enableHookWorkflow(args) {
  return runVerifiedWorkflow(args);
}
