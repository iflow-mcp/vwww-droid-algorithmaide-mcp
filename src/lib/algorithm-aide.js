import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { planRootCommand, runAdb, runRoot, shellQuote } from "./adb-core.js";
import { APP_PACKAGE } from "./constants.js";
import {
  APP_SWITCH_JSON,
  LOG_LIST_JSON,
  readRemoteOwner,
  readRootFile,
  resolveAppSwitchStore
} from "./device-facts.js";

function escapeXmlAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function createEmptyAppSwitchXml(entry) {
  return `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n${entry}\n</map>\n`;
}

export function upsertAppSwitchXml(xml, targetPackage, enabled = true) {
  const packageName = String(targetPackage || "").trim();
  if (!packageName) throw new Error("targetPackage 不能为空");

  const booleanEntry = `    <boolean name="${escapeXmlAttr(packageName)}" value="${enabled ? "true" : "false"}" />`;
  const raw = String(xml || "");

  if (!raw.includes("<map")) {
    return createEmptyAppSwitchXml(booleanEntry);
  }

  const existingPattern = new RegExp(
    `<boolean\\s+name="${escapeRegex(escapeXmlAttr(packageName))}"\\s+value="(?:true|false)"\\s*/>`,
    "g"
  );
  if (existingPattern.test(raw)) {
    return raw.replace(existingPattern, booleanEntry.trim());
  }

  const closeTagIndex = raw.lastIndexOf("</map>");
  if (closeTagIndex === -1) {
    return createEmptyAppSwitchXml(booleanEntry);
  }

  const prefix = raw.slice(0, closeTagIndex).replace(/\s*$/, "\n");
  return `${prefix}${booleanEntry}\n</map>\n`;
}

export function upsertAppSwitchJson(jsonText, targetPackage, enabled = true) {
  const packageName = String(targetPackage || "").trim();
  if (!packageName) throw new Error("targetPackage 不能为空");

  let current = {};
  if (String(jsonText || "").trim()) {
    current = JSON.parse(jsonText);
  }
  current[packageName] = enabled;
  return `${JSON.stringify(current)}\n`;
}

function readJsonBooleanFlag(raw, targetPackage) {
  try {
    const parsed = JSON.parse(raw);
    return Object.prototype.hasOwnProperty.call(parsed, targetPackage) ? parsed[targetPackage] === true : null;
  } catch {
    return null;
  }
}

function readAppSwitchEnabled({ kind, raw, targetPackage }) {
  if (!targetPackage) return null;
  if (kind === "json") {
    return readJsonBooleanFlag(raw, targetPackage);
  }

  const matched = new RegExp(
    `<boolean\\s+name="${escapeRegex(escapeXmlAttr(targetPackage))}"\\s+value="(true|false)"\\s*/>`
  ).exec(raw);
  return matched ? matched[1] === "true" : null;
}

function buildAppSwitchPayload({ kind, existingRaw, targetPackage, enabled }) {
  return kind === "json"
    ? upsertAppSwitchJson(existingRaw, targetPackage, enabled)
    : upsertAppSwitchXml(existingRaw, targetPackage, enabled);
}

function forceStopAlgorithmAide(serial) {
  runAdb(serial, ["shell", "am", "force-stop", APP_PACKAGE]);
}

function startAlgorithmAide(serial) {
  runAdb(serial, ["shell", "monkey", "-p", APP_PACKAGE, "-c", "android.intent.category.LAUNCHER", "1"]);
}

export function readAppSwitchState({ serial, targetPackage, includeRaw = false }) {
  const resolved = resolveAppSwitchStore(serial);
  const raw = readRootFile(serial, resolved.path);
  const logListRaw = readRootFile(serial, LOG_LIST_JSON);

  return {
    ok: true,
    kind: resolved.kind,
    path: resolved.path,
    candidates: resolved.candidates,
    enabled: readAppSwitchEnabled({ kind: resolved.kind, raw, targetPackage }),
    logListPath: LOG_LIST_JSON,
    logListEnabled: readJsonBooleanFlag(logListRaw, targetPackage),
    raw: includeRaw ? raw : undefined,
    logListRaw: includeRaw ? logListRaw : undefined
  };
}

export function syncAlgorithmAideAppSwitch({
  serial,
  targetPackage,
  enabled = true,
  forceStopFirst = true,
  restartAlgorithmAide = true,
  dryRun = false
}) {
  const resolved = dryRun
    ? {
        ok: true,
        kind: "json",
        path: "/data/system/junge/AppSwitch.json",
        candidates: ["/data/system/junge/AppSwitch.json"]
      }
    : resolveAppSwitchStore(serial);

  const remoteDst = resolved.path;
  const remoteTmp = `/data/local/tmp/${APP_PACKAGE}.AppSwitch.${resolved.kind}`;
  const logListTmp = `/data/local/tmp/${APP_PACKAGE}.logList.json`;
  const plannedActions = [
    ...(forceStopFirst ? [`adb shell am force-stop ${APP_PACKAGE}`] : []),
    `resolve AppSwitch store (${resolved.kind})`,
    `read current ${remoteDst}`,
    `read current ${LOG_LIST_JSON}`,
    `adb push <generated AppSwitch.${resolved.kind}> ${remoteTmp}`,
    `adb push <generated logList.json> ${logListTmp}`,
    `${planRootCommand(`cp ${remoteTmp} ${remoteDst} && rm -f ${remoteTmp}`)}`,
    `${planRootCommand(`cp ${logListTmp} ${LOG_LIST_JSON} && rm -f ${logListTmp}`)}`,
    ...(restartAlgorithmAide ? [`adb shell monkey -p ${APP_PACKAGE} -c android.intent.category.LAUNCHER 1`] : []),
    `read back ${remoteDst}`,
    `read back ${LOG_LIST_JSON}`
  ];

  const existingRaw = dryRun ? "" : readRootFile(serial, remoteDst);
  const existingLogListRaw = dryRun ? "" : readRootFile(serial, LOG_LIST_JSON);
  const nextRaw = buildAppSwitchPayload({
    kind: resolved.kind,
    existingRaw,
    targetPackage,
    enabled
  });
  const nextLogListRaw = upsertAppSwitchJson(existingLogListRaw, targetPackage, enabled);
  const changed = nextRaw !== existingRaw;
  const logListChanged = nextLogListRaw !== existingLogListRaw;

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      plannedActions,
      executedActions: [],
      artifacts: {
        appSwitchPath: remoteDst,
        appSwitchKind: resolved.kind,
        preview: nextRaw,
        logListPath: LOG_LIST_JSON,
        logListPreview: nextLogListRaw,
        storageState: {
          path: remoteDst,
          kind: resolved.kind,
          desiredEnabled: enabled
        },
        runtimeListState: {
          path: LOG_LIST_JSON,
          desiredEnabled: enabled
        }
      },
      verification: {
        storageVerified: null,
        runtimeListVerified: null
      },
      warnings: [],
      nextSuggestedStep: "Sync LSPosed scope before launching the target app."
    };
  }

  const owner = readRemoteOwner(serial, remoteDst);
  const logListOwner = readRemoteOwner(serial, LOG_LIST_JSON);
  const localTempDir = mkdtempSync(join(tmpdir(), "algorithmaide-appswitch-"));
  const localFile = join(localTempDir, `AppSwitch.${resolved.kind}`);
  const logListFile = join(localTempDir, "logList.json");

  try {
    if (forceStopFirst) {
      forceStopAlgorithmAide(serial);
    }
    writeFileSync(localFile, nextRaw);
    writeFileSync(logListFile, nextLogListRaw);
    runAdb(serial, ["push", localFile, remoteTmp]);
    runAdb(serial, ["push", logListFile, logListTmp]);

    const ownership = owner.uid !== null && owner.gid !== null ? ` && chown ${owner.uid}:${owner.gid} ${shellQuote(remoteDst)}` : "";
    const mode = owner.mode !== null ? ` && chmod ${owner.mode} ${shellQuote(remoteDst)}` : "";
    const logListOwnership =
      logListOwner.uid !== null && logListOwner.gid !== null
        ? ` && chown ${logListOwner.uid}:${logListOwner.gid} ${shellQuote(LOG_LIST_JSON)}`
        : "";
    const logListMode = logListOwner.mode !== null ? ` && chmod ${logListOwner.mode} ${shellQuote(LOG_LIST_JSON)}` : "";
    runRoot(
      serial,
      `cp ${shellQuote(remoteTmp)} ${shellQuote(remoteDst)}${ownership}${mode} && rm -f ${shellQuote(remoteTmp)}`
    );
    runRoot(
      serial,
      `cp ${shellQuote(logListTmp)} ${shellQuote(LOG_LIST_JSON)}${logListOwnership}${logListMode} && rm -f ${shellQuote(logListTmp)}`
    );
    if (restartAlgorithmAide) {
      startAlgorithmAide(serial);
    }

    const readback = readRootFile(serial, remoteDst);
    const logListReadback = readRootFile(serial, LOG_LIST_JSON);
    const storageEnabled = readAppSwitchEnabled({ kind: resolved.kind, raw: readback, targetPackage });
    const logListEnabled = readJsonBooleanFlag(logListReadback, targetPackage);
    const readbackMatched = readback.trim() === nextRaw.trim();
    const logListReadbackMatched = logListReadback.trim() === nextLogListRaw.trim();
    const storageVerified = readbackMatched && storageEnabled === enabled;
    const runtimeListVerified = logListReadbackMatched && logListEnabled === enabled;
    const warnings = [];
    if (logListEnabled !== null && storageEnabled !== null && logListEnabled !== storageEnabled) {
      warnings.push(`AppSwitch.json 与 logList.json 状态不一致: appSwitch=${storageEnabled} logList=${logListEnabled}`);
    }

    return {
      ok: true,
      plannedActions,
      executedActions: plannedActions,
      artifacts: {
        appSwitchPath: remoteDst,
        appSwitchKind: resolved.kind,
        changed,
        logListPath: LOG_LIST_JSON,
        logListChanged,
        storageState: {
          path: remoteDst,
          kind: resolved.kind,
          enabled: storageEnabled,
          changed
        },
        runtimeListState: {
          path: LOG_LIST_JSON,
          enabled: logListEnabled,
          changed: logListChanged
        }
      },
      verification: {
        readbackMatched,
        storageEnabled,
        storageVerified,
        logListReadbackMatched,
        logListEnabled,
        runtimeListVerified
      },
      warnings,
      nextSuggestedStep: "Sync LSPosed scope before launching the target app."
    };
  } finally {
    rmSync(localTempDir, { recursive: true, force: true });
  }
}
