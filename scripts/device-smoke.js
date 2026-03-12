#!/usr/bin/env node

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { executeTool } from "../src/tools.js";
import { writeRemoteFile, startApp, forceStopApp } from "../src/lib/device-adapters.js";
import {
  CONFIG_DIR,
  listRuntimeLogSources,
  queryAlgorithmAideProvider,
  readRootFile,
  resolveAppSwitchStore
} from "../src/lib/device-facts.js";
import { checkHookPrerequisites } from "../src/lib/lsposed.js";
import { runAdb, runSu } from "../src/lib/adb-core.js";

function parseArgs(argv) {
  const args = {
    mode: "smoke",
    targetPackage: "",
    serial: null,
    includeSystemFramework: true,
    outputDir: ".tmp/device-smoke",
    resetAfter: false,
    scriptName: null,
    hookClassName: null,
    hookMethodName: null,
    hookParameterSign: null,
    hookConstructor: false,
    enableHookPhase: true,
    enableFridaPhase: true,
    suiteCases: "hooks_agent,frida_logs,reset_clean"
  };

  const tokens = [...argv];
  if (tokens[0] && !tokens[0].startsWith("-")) {
    args.mode = tokens.shift();
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const next = tokens[i + 1];
    const consume = () => {
      i += 1;
      return next;
    };

    if (token === "--target-package") {
      args.targetPackage = consume() || "";
      continue;
    }
    if (token === "--serial") {
      args.serial = consume() || null;
      continue;
    }
    if (token === "--output-dir") {
      args.outputDir = consume() || args.outputDir;
      continue;
    }
    if (token === "--script-name") {
      args.scriptName = consume() || null;
      continue;
    }
    if (token === "--hook-class") {
      args.hookClassName = consume() || null;
      continue;
    }
    if (token === "--hook-method") {
      args.hookMethodName = consume() || null;
      continue;
    }
    if (token === "--hook-signature") {
      args.hookParameterSign = consume() || "";
      continue;
    }
    if (token === "--hook-constructor") {
      args.hookConstructor = true;
      continue;
    }
    if (token === "--skip-hook-phase") {
      args.enableHookPhase = false;
      continue;
    }
    if (token === "--skip-frida-phase") {
      args.enableFridaPhase = false;
      continue;
    }
    if (token === "--suite-cases") {
      args.suiteCases = consume() || args.suiteCases;
      continue;
    }
    if (token === "--no-system-framework") {
      args.includeSystemFramework = false;
      continue;
    }
    if (token === "--reset-after") {
      args.resetAfter = true;
      continue;
    }
    if (token === "--help" || token === "-h") {
      args.help = true;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }

  return args;
}

function printHelp() {
  process.stdout.write(`Usage:
  node scripts/device-smoke.js preflight --target-package <pkg> [--serial <serial>]
  node scripts/device-smoke.js smoke --target-package <pkg> [--serial <serial>] [--script-name <name>] [--reset-after]
  node scripts/device-smoke.js smoke-suite --target-package <pkg> [--serial <serial>] [--suite-cases hooks_agent,frida_logs,reset_clean]

Options:
  --target-package <pkg>   Target app package name
  --serial <serial>        Optional adb serial
  --output-dir <dir>       Base output directory, default: .tmp/device-smoke
  --script-name <name>     Frida script to reuse during smoke
  --hook-class <name>      Override hook class used by add_custom_hooks
  --hook-method <name>     Override hook method used by add_custom_hooks
  --hook-signature <sig>   Override hook parameterSign
  --hook-constructor       Mark the smoke hook as constructor
  --skip-hook-phase        Skip add_custom_hooks/query_agent_logs phase when mode=smoke
  --skip-frida-phase       Skip inject_frida_script/query_frida_logs phase when mode=smoke
  --suite-cases <list>     Comma-separated suite cases: hooks_agent,frida_logs,reset_clean
  --no-system-framework    Exclude android/system framework from LSPosed scope sync
  --reset-after            Run reset_target_config and verify clean state at the end
`);
}

function makeStep(name) {
  return {
    name,
    startedAt: new Date().toISOString(),
    ok: false
  };
}

function finishStep(step, payload) {
  return {
    ...step,
    endedAt: new Date().toISOString(),
    ...payload
  };
}

function collectFailedChecks(preflightResult) {
  const checks = Array.isArray(preflightResult?.checks) ? preflightResult.checks : [];
  return checks
    .filter((item) => !item.ok)
    .map((item) => ({
      name: item.name,
      detail: item.detail
    }));
}

function summarizeChecks(preflightResult) {
  const checks = Array.isArray(preflightResult?.checks) ? preflightResult.checks : [];
  const failedChecks = collectFailedChecks(preflightResult);
  return {
    totalChecks: checks.length,
    passedChecks: checks.length - failedChecks.length,
    failedChecks
  };
}

function buildSmokeFailureResult({
  serial,
  targetPackage,
  startedAt,
  runOutputDir,
  failedStep,
  steps,
  warnings,
  preflight,
  stepResult
}) {
  const preflightSummary = summarizeChecks(preflight);
  const preflightOk = Boolean(preflight?.ok);
  const failureType = preflightOk ? "smoke_step_failed" : "environment_prerequisite_missing";
  const diagnosis = {
    failureType,
    toolRegressionSuspected: preflightOk,
    failedStep,
    preflight: {
      ok: preflightOk,
      ...preflightSummary
    },
    action: preflightOk
      ? "Inspect the failed smoke step artifacts; treat as regression candidate only after confirming device state is stable."
      : "Fix preflight failed checks first, then rerun smoke."
  };
  if (stepResult?.error) {
    diagnosis.stepError = stepResult.error;
  }

  return {
    ok: false,
    mode: "smoke",
    serial,
    targetPackage,
    startedAt,
    endedAt: new Date().toISOString(),
    outputDir: runOutputDir,
    failedStep,
    steps,
    warnings,
    diagnosis
  };
}

function safeTool(name, args) {
  return executeTool(name, args);
}

function ensureTargetPackage(targetPackage) {
  if (!targetPackage) {
    throw new Error("--target-package 不能为空");
  }
}

function fileExistsAsRoot(serial, remotePath) {
  try {
    return runSu(serial, `if [ -e '${remotePath.replace(/'/g, `'\\''`)}' ]; then echo EXISTS; fi`) === "EXISTS";
  } catch {
    return false;
  }
}

function buildRunOutputDir(baseDir, targetPackage, mode) {
  const ts = new Date().toISOString().replace(/[.:]/g, "-");
  return resolve(process.cwd(), baseDir, `${targetPackage}-${mode}-${ts}`);
}

function summarizeProviderProbe(serial, targetPackage) {
  try {
    const provider = queryAlgorithmAideProvider({
      serial,
      targetPackage,
      projection: "config"
    });
    return {
      ok: provider.rows.length > 0,
      raw: provider.raw,
      rowCount: provider.rows.length
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error)
    };
  }
}

function selectSmokeHook(state, overrides) {
  if (overrides.hookClassName && overrides.hookMethodName) {
    return {
      className: overrides.hookClassName,
      methodName: overrides.hookMethodName,
      parameterSign: overrides.hookParameterSign || "",
      constructor: overrides.hookConstructor === true
    };
  }

  const hookList = state?.artifacts?.configState?.configJson?.hookList || [];
  const targetPackage = state?.artifacts?.targetPackage || "";
  const scored = hookList
    .filter((entry) => typeof entry.className === "string" && typeof entry.methodName === "string")
    .map((entry) => {
      let score = 0;
      if (entry.className.startsWith(`${targetPackage}.`)) score += 5;
      if (entry.className.endsWith(".MainActivity")) score += 3;
      if (entry.constructor !== true) score += 2;
      if (!/^access\$\d+$/.test(entry.methodName || "")) score += 1;
      if (!/^lambda\$/.test(entry.methodName || "")) score += 1;
      return { entry, score };
    })
    .sort((left, right) => right.score - left.score);
  const preferred = scored[0]?.entry || null;

  if (!preferred) {
    return {
      className: `${targetPackage}.MainActivity`,
      methodName: "onCreate",
      parameterSign: "Landroid/os/Bundle;",
      constructor: false,
      generatedFallback: true
    };
  }

  return {
    className: preferred.className,
    methodName: preferred.methodName,
    parameterSign: preferred.parameterSign || "",
    constructor: preferred.constructor === true
  };
}

function selectSmokeScript(state, scriptNameOverride) {
  if (scriptNameOverride) return scriptNameOverride;

  const enabledScriptName = state?.artifacts?.configState?.enabledScriptName;
  if (enabledScriptName) return enabledScriptName;

  const scriptData = state?.artifacts?.fridaState?.scriptData || [];
  const firstScript = scriptData.find((item) => item.alias || item.fileName);
  if (!firstScript) {
    throw new Error("当前目标包没有可复用的 Frida script；请通过 --script-name 显式指定");
  }
  return firstScript.alias || firstScript.fileName;
}

function toErrorMessage(error) {
  return error?.message || String(error);
}

function quoteForShell(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function resolveFridaRuntimeLogPath(targetPackage) {
  const source = listRuntimeLogSources({ targetPackage }).find((item) => item.id === "frida_runtime_log");
  return source?.remote || null;
}

function clearFridaRuntimeLog(serial, targetPackage) {
  const fridaLogPath = resolveFridaRuntimeLogPath(targetPackage);
  if (!fridaLogPath) {
    return { ok: false, reason: "missing_path", path: null };
  }
  try {
    runSu(
      serial,
      `if [ -f ${quoteForShell(fridaLogPath)} ]; then : > ${quoteForShell(fridaLogPath)}; else touch ${quoteForShell(fridaLogPath)}; fi`
    );
    return { ok: true, path: fridaLogPath };
  } catch (error) {
    return {
      ok: false,
      path: fridaLogPath,
      reason: toErrorMessage(error)
    };
  }
}

function buildStructuredSmokeFridaScript(targetPackage, scriptName) {
  const marker = `aa_device_smoke_${Date.now()}`;
  return {
    marker,
    scriptContent: `setImmediate(function () {
  console.log(JSON.stringify({
    contract: "algorithmaide.frida.log",
    version: 1,
    timeMs: Date.now(),
    level: "info",
    targetPackage: ${JSON.stringify(targetPackage)},
    scriptName: ${JSON.stringify(scriptName)},
    event: "script_loaded",
    className: "java.lang.Object",
    methodName: "toString",
    payload: "${marker}:loaded"
  }));
});`
  };
}

export const SMOKE_SUITE_CASES = ["hooks_agent", "frida_logs", "reset_clean"];

export function parseSuiteCases(raw) {
  const input = String(raw || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const selected = input.length > 0 ? input : [...SMOKE_SUITE_CASES];
  const unknown = selected.filter((item) => !SMOKE_SUITE_CASES.includes(item));
  if (unknown.length > 0) {
    throw new Error(`--suite-cases 包含未知 case: ${unknown.join(", ")}; 可选值: ${SMOKE_SUITE_CASES.join(", ")}`);
  }
  return selected;
}

export function runDevicePreflight({
  serial = null,
  targetPackage,
  includeSystemFramework = true
}) {
  ensureTargetPackage(targetPackage);

  const checks = [];
  const startedAt = new Date().toISOString();
  const prerequisiteSummary = checkHookPrerequisites({
    serial,
    targetPackage
  });
  checks.push(...prerequisiteSummary.checks);

  const configDirExists = fileExistsAsRoot(serial, CONFIG_DIR);
  checks.push({
    name: "config_dir_access",
    ok: configDirExists,
    detail: CONFIG_DIR
  });

  let appSwitchStore = null;
  try {
    appSwitchStore = resolveAppSwitchStore(serial);
    checks.push({
      name: "appswitch_store",
      ok: true,
      detail: `${appSwitchStore.kind}:${appSwitchStore.path}`
    });
  } catch (error) {
    checks.push({
      name: "appswitch_store",
      ok: false,
      detail: error?.message || String(error)
    });
  }

  const logSources = listRuntimeLogSources({ targetPackage }).map((source) => ({
    ...source,
    exists: fileExistsAsRoot(serial, source.remote)
  }));
  const primaryRuntimeOk = logSources.some((source) => source.priority === 1 && source.exists);
  checks.push({
    name: "runtime_log_sources",
    ok: primaryRuntimeOk,
    detail: logSources
      .map((source) => `${source.id}:${source.exists ? "present" : "missing"}`)
      .join(", ")
  });

  const providerProbe = summarizeProviderProbe(serial, targetPackage);
  const warnings = [];
  if (!providerProbe.ok) {
    warnings.push(
      "projection=config provider 未通过；这不会阻断 smoke，因为当前主验收面仍以文件状态、AppSwitch/logList、LSPosed 和运行日志为准。"
    );
  }

  return {
    ok: checks.every((item) => item.ok),
    mode: "preflight",
    serial,
    targetPackage,
    includeSystemFramework,
    startedAt,
    endedAt: new Date().toISOString(),
    checks,
    artifacts: {
      appSwitchStore,
      logSources,
      providerProbe
    },
    warnings,
    summary: summarizeChecks({ checks })
  };
}

export function runDeviceSmoke({
  serial = null,
  targetPackage,
  includeSystemFramework = true,
  outputDir = ".tmp/device-smoke",
  resetAfter = false,
  preflightResult = null,
  scriptName = null,
  hookClassName = null,
  hookMethodName = null,
  hookParameterSign = null,
  hookConstructor = false,
  enableHookPhase = true,
  enableFridaPhase = true
}) {
  ensureTargetPackage(targetPackage);

  const startedAt = new Date().toISOString();
  const runOutputDir = buildRunOutputDir(outputDir, targetPackage, "smoke");
  const steps = [];
  const warnings = [];

  const preflightStep = makeStep("preflight");
  const preflight = preflightResult || runDevicePreflight({ serial, targetPackage, includeSystemFramework });
  steps.push(
    finishStep(preflightStep, {
      ok: preflight.ok,
      result: preflight
    })
  );
  if (!preflight.ok) {
    return buildSmokeFailureResult({
      serial,
      targetPackage,
      startedAt,
      runOutputDir,
      failedStep: "preflight",
      steps,
      warnings: [...warnings, ...preflight.warnings],
      preflight
    });
  }
  warnings.push(...preflight.warnings);

  const readStateStep = makeStep("read_target_state");
  const readState = safeTool("read_target_state", { serial, targetPackage });
  steps.push(
    finishStep(readStateStep, {
      ok: Boolean(readState.ok),
      result: readState
    })
  );
  if (!readState.ok) {
    return buildSmokeFailureResult({
      serial,
      targetPackage,
      startedAt,
      runOutputDir,
      failedStep: "read_target_state",
      steps,
      warnings,
      preflight,
      stepResult: readState
    });
  }

  let smokeHook = null;
  if (enableHookPhase) {
    try {
      smokeHook = selectSmokeHook(readState, {
        hookClassName,
        hookMethodName,
        hookParameterSign,
        hookConstructor
      });
      if (smokeHook?.generatedFallback) {
        warnings.push(
          `当前配置未找到可复用 hook，已回退使用默认 smoke hook: ${smokeHook.className}#${smokeHook.methodName}`
        );
      }
    } catch (error) {
      return buildSmokeFailureResult({
        serial,
        targetPackage,
        startedAt,
        runOutputDir,
        failedStep: "select_smoke_hook",
        steps,
        warnings,
        preflight,
        stepResult: {
          error: toErrorMessage(error)
        }
      });
    }
  }

  let smokeScriptName = null;
  if (enableFridaPhase) {
    try {
      smokeScriptName = selectSmokeScript(readState, scriptName);
    } catch (error) {
      return buildSmokeFailureResult({
        serial,
        targetPackage,
        startedAt,
        runOutputDir,
        failedStep: "select_smoke_script",
        steps,
        warnings,
        preflight,
        stepResult: {
          error: toErrorMessage(error)
        }
      });
    }
  }
  const remoteScriptPath = smokeScriptName ? `/data/system/junge/${targetPackage}/frida/${smokeScriptName}` : null;
  let originalScriptContent = null;
  const temporaryStructuredScript =
    smokeScriptName && enableFridaPhase ? buildStructuredSmokeFridaScript(targetPackage, smokeScriptName) : null;

  try {
    if (enableFridaPhase) {
      try {
        originalScriptContent = readRootFile(serial, remoteScriptPath);
      } catch (error) {
        warnings.push(`读取当前 Frida 脚本失败，smoke 结束后将无法自动恢复原脚本: ${error?.message || String(error)}`);
      }
      warnings.push(`smoke 将临时注入受控 Frida 脚本 ${smokeScriptName}，验证完成后恢复原脚本。`);
    }

    if (enableHookPhase) {
      const addHookStep = makeStep("add_custom_hooks");
      const addHookOut = safeTool("add_custom_hooks", {
        serial,
        targetPackage,
        hookEntries: [smokeHook],
        launchTargetApp: true,
        collectLogs: true,
        includeSystemFramework,
        outputDir: resolve(runOutputDir, "add-custom-hooks")
      });
      steps.push(
        finishStep(addHookStep, {
          ok: Boolean(addHookOut.ok),
          sample: smokeHook,
          result: addHookOut
        })
      );
      if (!addHookOut.ok) {
        return buildSmokeFailureResult({
          serial,
          targetPackage,
          startedAt,
          runOutputDir,
          failedStep: "add_custom_hooks",
          steps,
          warnings,
          preflight,
          stepResult: addHookOut
        });
      }

      const agentLogStep = makeStep("query_agent_logs");
      const agentQuery = smokeHook.className;
      const agentLogOut = safeTool("query_agent_logs", {
        serial,
        targetPackage,
        query: agentQuery,
        limit: 5,
        outputDir: resolve(runOutputDir, "query-agent-logs")
      });
      steps.push(
        finishStep(agentLogStep, {
          ok: Boolean(agentLogOut.ok) && ((agentLogOut?.verification?.indexCount || 0) > 0),
          query: agentQuery,
          result: agentLogOut
        })
      );
      if (!agentLogOut.ok || (agentLogOut?.verification?.indexCount || 0) <= 0) {
        return buildSmokeFailureResult({
          serial,
          targetPackage,
          startedAt,
          runOutputDir,
          failedStep: "query_agent_logs",
          steps,
          warnings,
          preflight,
          stepResult: agentLogOut
        });
      }
    }

    if (enableFridaPhase) {
      const stageScriptStep = makeStep("stage_smoke_frida_script");
      const stagedScript = writeRemoteFile({
        serial,
        remoteDst: remoteScriptPath,
        content: `${temporaryStructuredScript.scriptContent}\n`
      });
      const markerWritten = String(stagedScript?.readback || "").includes(temporaryStructuredScript.marker);
      steps.push(
        finishStep(stageScriptStep, {
          ok: markerWritten,
          scriptName: smokeScriptName,
          marker: temporaryStructuredScript.marker,
          result: {
            plannedActions: stagedScript.plannedActions || [],
            executedActions: stagedScript.executedActions || [],
            markerWritten
          }
        })
      );
      if (!markerWritten) {
        return buildSmokeFailureResult({
          serial,
          targetPackage,
          startedAt,
          runOutputDir,
          failedStep: "stage_smoke_frida_script",
          steps,
          warnings,
          preflight,
          stepResult: {
            error: "写入 Frida smoke 脚本后未在 readback 中发现 marker"
          }
        });
      }

      const clearFridaLogStep = makeStep("clear_frida_runtime_log");
      const clearLogResult = clearFridaRuntimeLog(serial, targetPackage);
      steps.push(
        finishStep(clearFridaLogStep, {
          ok: clearLogResult.ok,
          result: clearLogResult
        })
      );
      if (!clearLogResult.ok) {
        warnings.push(
          `清空 frida.log 失败，可能影响本轮 marker 校验准确性: ${clearLogResult.reason || "unknown"}`
        );
      }

      const injectStep = makeStep("inject_frida_script");
      const injectOut = safeTool("inject_frida_script", {
        serial,
        targetPackage,
        scriptName: smokeScriptName,
        launchTargetApp: false,
        collectLogs: false,
        includeSystemFramework,
        outputDir: resolve(runOutputDir, "inject-frida-script")
      });
      steps.push(
        finishStep(injectStep, {
          ok: Boolean(injectOut.ok),
          scriptName: smokeScriptName,
          result: injectOut
        })
      );
      if (!injectOut.ok) {
        return buildSmokeFailureResult({
          serial,
          targetPackage,
          startedAt,
          runOutputDir,
          failedStep: "inject_frida_script",
          steps,
          warnings,
          preflight,
          stepResult: injectOut
        });
      }

      forceStopApp({ serial, packageName: targetPackage });
      runAdb(serial, ["shell", "sleep", "2"]);
      runAdb(serial, ["shell", "monkey", "-p", "com.junge.algorithmAidePro", "-c", "android.intent.category.LAUNCHER", "1"]);
      runAdb(serial, ["shell", "sleep", "6"]);

      const fridaStep = makeStep("query_frida_logs");
      let fridaOut = null;
      let fridaEntryCount = 0;
      let retryCount = 0;
      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        forceStopApp({ serial, packageName: targetPackage });
        runAdb(serial, ["shell", "sleep", "2"]);
        startApp({ serial, packageName: targetPackage });
        runAdb(serial, ["shell", "sleep", attempt === 1 ? "6" : "4"]);
        fridaOut = safeTool("query_frida_logs", {
          serial,
          targetPackage,
          query: temporaryStructuredScript?.marker || undefined,
          limit: 5,
          outputDir: resolve(runOutputDir, attempt === 1 ? "query-frida-logs" : `query-frida-logs-retry-${attempt - 1}`)
        });
        fridaEntryCount = fridaOut?.verification?.entryCount || 0;
        if (fridaOut.ok && fridaEntryCount > 0) {
          retryCount = attempt - 1;
          break;
        }
        retryCount = attempt;
      }
      if (retryCount > 0) {
        warnings.push(`query_frida_logs 首轮未命中，已自动重试 ${retryCount} 次。`);
      }
      steps.push(
        finishStep(fridaStep, {
          ok: Boolean(fridaOut.ok) && fridaEntryCount > 0,
          scriptName: smokeScriptName,
          temporaryScriptInjected: true,
          retryCount,
          result: fridaOut
        })
      );
      if (!fridaOut.ok || fridaEntryCount <= 0) {
        return buildSmokeFailureResult({
          serial,
          targetPackage,
          startedAt,
          runOutputDir,
          failedStep: "query_frida_logs",
          steps,
          warnings,
          preflight,
          stepResult: fridaOut
        });
      }
    }

    if (resetAfter) {
      const resetStep = makeStep("reset_target_config");
      const resetOut = safeTool("reset_target_config", {
        serial,
        targetPackage
      });
      const postResetState = safeTool("read_target_state", {
        serial,
        targetPackage
      });
      const hookCount = postResetState?.artifacts?.configState?.hookCount ?? null;
      const resetOk = Boolean(resetOut.ok) && Boolean(postResetState.ok) && hookCount === 0;
      steps.push(
        finishStep(resetStep, {
          ok: resetOk,
          hookCountAfterReset: hookCount,
          result: {
            reset: resetOut,
            readTargetState: postResetState
          }
        })
      );
      if (!resetOk) {
        return buildSmokeFailureResult({
          serial,
          targetPackage,
          startedAt,
          runOutputDir,
          failedStep: "reset_target_config",
          steps,
          warnings,
          preflight,
          stepResult: {
            resetOk,
            hookCount
          }
        });
      }
    }

    return {
      ok: true,
      mode: "smoke",
      serial,
      targetPackage,
      startedAt,
      endedAt: new Date().toISOString(),
      outputDir: runOutputDir,
      steps,
      warnings,
      summary: {
        smokeHook,
        smokeScriptName,
        temporaryStructuredScriptUsed: enableFridaPhase,
        hookPhaseEnabled: enableHookPhase,
        fridaPhaseEnabled: enableFridaPhase,
        resetAfter
      }
    };
  } finally {
    if (enableFridaPhase && originalScriptContent !== null && remoteScriptPath) {
      try {
        writeRemoteFile({
          serial,
          remoteDst: remoteScriptPath,
          content: originalScriptContent
        });
      } catch (error) {
        warnings.push(`恢复原始 Frida 脚本失败: ${error?.message || String(error)}`);
      }
    }
  }
}

function runSmokeCase(caseName, args, preflight) {
  const common = {
    ...args,
    preflightResult: preflight,
    outputDir: resolve(args.outputDir || ".tmp/device-smoke", caseName)
  };
  try {
    if (caseName === "hooks_agent") {
      return runDeviceSmoke({
        ...common,
        enableHookPhase: true,
        enableFridaPhase: false,
        resetAfter: false
      });
    }
    if (caseName === "frida_logs") {
      return runDeviceSmoke({
        ...common,
        enableHookPhase: false,
        enableFridaPhase: true,
        resetAfter: false
      });
    }
    if (caseName === "reset_clean") {
      return runDeviceSmoke({
        ...common,
        enableHookPhase: false,
        enableFridaPhase: false,
        resetAfter: true
      });
    }
    throw new Error(`Unsupported smoke suite case: ${caseName}`);
  } catch (error) {
    return {
      ok: false,
      mode: "smoke",
      serial: args.serial || null,
      targetPackage: args.targetPackage,
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      outputDir: resolve(args.outputDir || ".tmp/device-smoke", caseName),
      failedStep: "suite_case_runtime_error",
      steps: [],
      warnings: [],
      diagnosis: {
        failureType: "smoke_step_failed",
        toolRegressionSuspected: true,
        failedStep: "suite_case_runtime_error",
        stepError: toErrorMessage(error),
        action: "Inspect the runtime exception and rerun this suite case."
      }
    };
  }
}

export function runDeviceSmokeSuite({
  serial = null,
  targetPackage,
  includeSystemFramework = true,
  outputDir = ".tmp/device-smoke",
  suiteCases = "hooks_agent,frida_logs,reset_clean",
  scriptName = null,
  hookClassName = null,
  hookMethodName = null,
  hookParameterSign = null,
  hookConstructor = false
}) {
  ensureTargetPackage(targetPackage);
  const startedAt = new Date().toISOString();
  const selectedCases = parseSuiteCases(suiteCases);
  const preflight = runDevicePreflight({ serial, targetPackage, includeSystemFramework });

  if (!preflight.ok) {
    return {
      ok: false,
      mode: "smoke-suite",
      serial,
      targetPackage,
      startedAt,
      endedAt: new Date().toISOString(),
      selectedCases,
      preflight,
      results: [],
      warnings: preflight.warnings,
      diagnosis: {
        failureType: "environment_prerequisite_missing",
        toolRegressionSuspected: false,
        action: "Fix preflight failed checks first, then rerun smoke-suite."
      }
    };
  }

  const caseArgs = {
    serial,
    targetPackage,
    includeSystemFramework,
    outputDir,
    scriptName,
    hookClassName,
    hookMethodName,
    hookParameterSign,
    hookConstructor
  };
  const results = selectedCases.map((caseName) => ({
    caseName,
    result: runSmokeCase(caseName, caseArgs, preflight)
  }));
  const failedCases = results.filter((item) => !item.result?.ok).map((item) => item.caseName);

  return {
    ok: failedCases.length === 0,
    mode: "smoke-suite",
    serial,
    targetPackage,
    startedAt,
    endedAt: new Date().toISOString(),
    selectedCases,
    preflight,
    results,
    warnings: preflight.warnings,
    summary: {
      totalCases: selectedCases.length,
      failedCases
    }
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  let result = null;
  if (args.mode === "preflight") {
    result = runDevicePreflight(args);
  } else if (args.mode === "smoke") {
    result = runDeviceSmoke(args);
  } else if (args.mode === "smoke-suite") {
    result = runDeviceSmokeSuite(args);
  } else {
    throw new Error(`Unsupported mode: ${args.mode}`);
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) {
    process.exitCode = 1;
  }
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (entryPath && entryPath === fileURLToPath(import.meta.url)) {
  main();
}
