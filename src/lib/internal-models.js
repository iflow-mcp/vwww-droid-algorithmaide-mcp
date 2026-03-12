import { resolve } from "node:path";

import { APP_PACKAGE } from "./constants.js";

export function normalizeParameterSign(parameterSign) {
  if (Array.isArray(parameterSign)) {
    return parameterSign.join(",");
  }
  if (parameterSign === undefined || parameterSign === null) {
    return "";
  }
  return String(parameterSign);
}

export function normalizeHookEntry(hook = {}, idx = 0) {
  const constructor = hook.constructor === true || hook.methodName === "<init>";
  return {
    argsValues: Array.isArray(hook.argsValues) ? hook.argsValues : [],
    className: hook.className,
    constructor,
    description: hook.description || `自动生成Hook${idx + 1}`,
    enable: hook.enable !== false,
    intercept: hook.intercept === true,
    methodName: constructor ? "<init>" : hook.methodName,
    parameterSign: normalizeParameterSign(hook.parameterSign),
    printLog: hook.printLog !== false,
    results: hook.results || ""
  };
}

export function normalizeHookEntries(hookEntries = []) {
  if (!Array.isArray(hookEntries)) return [];
  return hookEntries.map((hook, idx) => normalizeHookEntry(hook, idx));
}

export function normalizeEnabledScriptName(value) {
  if (value === undefined || value === null) {
    return null;
  }
  return String(value);
}

function normalizeStringOrNull(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return String(value);
}

function normalizeTrigger(trigger) {
  if (!trigger || typeof trigger !== "object" || Array.isArray(trigger)) {
    return null;
  }

  const action = normalizeStringOrNull(trigger.action);
  const data = normalizeStringOrNull(trigger.data);
  const component = normalizeStringOrNull(trigger.component);
  if (!action && !data && !component) {
    return null;
  }

  const extras =
    trigger.extras && typeof trigger.extras === "object" && !Array.isArray(trigger.extras)
      ? Object.fromEntries(Object.entries(trigger.extras).map(([key, value]) => [key, String(value)]))
      : {};

  return {
    action,
    data,
    component,
    extras
  };
}

export function normalizeFridaScript(fridaScript) {
  if (!fridaScript || typeof fridaScript !== "object" || Array.isArray(fridaScript)) {
    return null;
  }

  const scriptName = String(fridaScript.scriptName || "").trim();
  if (!scriptName) {
    return null;
  }

  return {
    scriptName,
    scriptContent:
      fridaScript.scriptContent === undefined || fridaScript.scriptContent === null
        ? null
        : String(fridaScript.scriptContent)
  };
}

export function normalizeFridaScripts(fridaScripts = []) {
  if (!Array.isArray(fridaScripts)) {
    const single = normalizeFridaScript(fridaScripts);
    return single ? [single] : [];
  }

  const normalized = [];
  for (const fridaScript of fridaScripts) {
    const item = normalizeFridaScript(fridaScript);
    if (item) {
      normalized.push(item);
    }
  }
  return normalized;
}

export function buildScopeTargets({ targetPackage, includeSystemFramework = true }) {
  const targets = [String(targetPackage || "").trim()].filter(Boolean);
  if (includeSystemFramework) {
    targets.push("android");
  }
  return [...new Set(targets)];
}

export function buildLaunchPlan({ targetPackage, launchTargetApp = false, trigger = null }) {
  const normalizedTrigger = normalizeTrigger(trigger);
  const shouldTriggerIntent = Boolean(normalizedTrigger);
  const shouldLaunchTarget = launchTargetApp === true;
  const shouldPrepareTarget = shouldLaunchTarget || shouldTriggerIntent;

  return {
    targetPackage: String(targetPackage || "").trim(),
    forceStopAlgorithmAide: true,
    forceStopTarget: shouldPrepareTarget,
    forceStopPackages: [APP_PACKAGE, ...(shouldPrepareTarget ? [String(targetPackage || "").trim()] : [])].filter(Boolean),
    shouldPrepareTarget,
    shouldLaunchTarget,
    shouldTriggerIntent,
    trigger: normalizedTrigger
  };
}

export function buildLogCollectionPlan({
  targetPackage,
  collectLogs = false,
  outputDir = ".tmp/device-logs",
  sources = null,
  newestHookOnly = true
}) {
  return {
    enabled: collectLogs === true,
    targetPackage: String(targetPackage || "").trim(),
    outputDir: resolve(outputDir),
    sources: Array.isArray(sources) && sources.length > 0 ? [...new Set(sources.map((item) => String(item)))] : null,
    newestHookOnly: newestHookOnly !== false,
    preferredSources: ["sqlite_db", "frida_runtime_log"]
  };
}

export function buildWorkflowInputModel({
  targetPackage,
  hookEntries = [],
  enabledScriptName = null,
  fridaScript = null,
  fridaScripts = [],
  includeSystemFramework = true,
  launchTargetApp = false,
  trigger = null,
  collectLogs = false,
  outputDir = ".tmp/device-logs",
  logSources = null,
  newestHookOnly = true
}) {
  return {
    targetPackage: String(targetPackage || "").trim(),
    hookEntries: normalizeHookEntries(hookEntries),
    enabledScriptName: normalizeEnabledScriptName(enabledScriptName),
    fridaScripts: normalizeFridaScripts(
      fridaScripts.length > 0 ? fridaScripts : fridaScript ? [fridaScript] : []
    ),
    scopeTargets: buildScopeTargets({
      targetPackage,
      includeSystemFramework
    }),
    launchPlan: buildLaunchPlan({
      targetPackage,
      launchTargetApp,
      trigger
    }),
    logCollectionPlan: buildLogCollectionPlan({
      targetPackage,
      collectLogs,
      outputDir,
      sources: logSources,
      newestHookOnly
    })
  };
}
