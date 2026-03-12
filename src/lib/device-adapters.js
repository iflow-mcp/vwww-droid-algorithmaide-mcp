import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { planRootCommand, runAdb, runRoot, shellQuote } from "./adb-core.js";
import { CONFIG_DIR, listRootGlob, readRootFile } from "./device-facts.js";
import { maybeParseJson } from "./result-envelope.js";

export function remoteConfigPath(targetPackage) {
  return `${CONFIG_DIR}/${targetPackage}.json`;
}

export function writeRemoteFile({
  serial,
  remoteDst,
  content,
  backupDir = null,
  backupName = basename(remoteDst),
  dryRun = false
}) {
  const localTempDir = mkdtempSync(join(tmpdir(), "algorithmaide-write-"));
  const localFile = join(localTempDir, basename(remoteDst));
  const remoteTmp = `/data/local/tmp/${basename(remoteDst)}`;
  const ts = new Date().toISOString().replace(/[.:]/g, "-");
  const remoteBackup = backupDir ? `${backupDir}/${backupName}.${ts}` : null;
  const plannedActions = [];

  try {
    writeFileSync(localFile, content);

    if (backupDir) {
      plannedActions.push(`${planRootCommand(`mkdir -p ${backupDir}`)}`);
      plannedActions.push(
        `${planRootCommand(
          `if [ -f ${remoteDst} ]; then cp ${remoteDst} ${remoteBackup}; fi`
        )}`
      );
    }
    plannedActions.push(`adb push ${localFile} ${remoteTmp}`);
    plannedActions.push(`${planRootCommand(`cp ${remoteTmp} ${remoteDst} && rm -f ${remoteTmp}`)}`);
    plannedActions.push(`${planRootCommand(`cat ${remoteDst}`)}`);

    if (dryRun) {
      return {
        plannedActions,
        executedActions: [],
        remoteBackup,
        readback: content
      };
    }

    if (backupDir) {
      runRoot(serial, `mkdir -p ${shellQuote(backupDir)}`);
      runRoot(
        serial,
        `if [ -f ${shellQuote(remoteDst)} ]; then cp ${shellQuote(remoteDst)} ${shellQuote(remoteBackup)}; fi`
      );
    }

    runAdb(serial, ["push", localFile, remoteTmp]);
    runRoot(serial, `cp ${shellQuote(remoteTmp)} ${shellQuote(remoteDst)} && rm -f ${shellQuote(remoteTmp)}`);
    const readback = runRoot(serial, `cat ${shellQuote(remoteDst)}`);

    return {
      plannedActions,
      executedActions: plannedActions,
      remoteBackup,
      readback
    };
  } finally {
    rmSync(localTempDir, { recursive: true, force: true });
  }
}

export function readRemoteConfig({ serial, targetPackage }) {
  const raw = readRootFile(serial, remoteConfigPath(targetPackage));
  return JSON.parse(raw);
}

function readAppPid(serial, packageName) {
  try {
    const pid = runAdb(serial, ["shell", "pidof", packageName]).trim();
    return pid || null;
  } catch {
    return null;
  }
}

export function startApp({ serial, packageName }) {
  const stdout = runAdb(serial, ["shell", "monkey", "-p", packageName, "-c", "android.intent.category.LAUNCHER", "1"]);
  return {
    ok: true,
    packageName,
    stdout,
    pid: readAppPid(serial, packageName)
  };
}

export function forceStopApp({ serial, packageName }) {
  const pidBefore = readAppPid(serial, packageName);
  runAdb(serial, ["shell", "am", "force-stop", packageName]);
  return {
    ok: true,
    packageName,
    pidBefore,
    pidAfter: readAppPid(serial, packageName)
  };
}

export function triggerIntent({ serial, action, data, component, extras = {} }) {
  const args = ["shell", "am", "start"];
  if (action) args.push("-a", action);
  if (data) args.push("-d", data);
  if (component) args.push("-n", component);
  for (const [key, value] of Object.entries(extras)) {
    args.push("--es", key, String(value));
  }
  const stdout = runAdb(serial, args);
  return {
    ok: true,
    command: `adb ${args.join(" ")}`,
    stdout
  };
}

export function readFridaScriptStore({ serial, targetPackage }) {
  const baseDir = `/data/system/junge/${targetPackage}`;
  const scriptDataPath = `${baseDir}/script_data.json`;
  const scriptDir = `${baseDir}/frida`;
  const scriptDataRaw = readRootFile(serial, scriptDataPath);
  const scriptData = maybeParseJson(scriptDataRaw);
  const scripts = listRootGlob(serial, `${scriptDir}/*.js`);
  return {
    baseDir,
    scriptDataPath,
    scriptData,
    scriptDataRaw,
    scriptDir,
    scripts
  };
}
