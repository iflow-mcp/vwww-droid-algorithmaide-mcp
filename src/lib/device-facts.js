import { APP_PACKAGE, PROVIDER_AUTHORITY } from "./constants.js";
import { runAdb, runRoot, shellQuote } from "./adb-core.js";

export const APP_SWITCH_GLOB = `/data/misc/*/prefs/${APP_PACKAGE}/AppSwitch.xml`;
export const APP_SWITCH_JSON = "/data/system/junge/AppSwitch.json";
export const LOG_LIST_JSON = "/data/system/junge/logList.json";
export const CONFIG_DIR = `/sdcard/Android/data/${APP_PACKAGE}/files/config`;
export const EXPORT_LOG_DIR = `/sdcard/Android/data/${APP_PACKAGE}/files/Log`;

function splitLines(value) {
  return String(value || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function splitContentRows(raw) {
  const rows = [];
  let current = [];
  for (const line of String(raw || "").split("\n")) {
    if (line.startsWith("Row:")) {
      if (current.length > 0) {
        rows.push(current.join("\n"));
      }
      current = [line];
    } else if (current.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) {
    rows.push(current.join("\n"));
  }
  return rows;
}

function parseShellList(raw) {
  return splitLines(raw).filter((line) => !line.startsWith("find:") && !line.includes("No such file or directory"));
}

export function discoverAppSwitchCandidates(serial) {
  const raw = runRoot(
    serial,
    `find /data/misc -path ${shellQuote(APP_SWITCH_GLOB)} -type f 2>/dev/null | sort`
  );
  return parseShellList(raw);
}

export function resolveAppSwitchStore(serial) {
  const jsonExists = runRoot(
    serial,
    `if [ -f ${shellQuote(APP_SWITCH_JSON)} ]; then echo EXISTS; fi`
  );
  if (jsonExists === "EXISTS") {
    return {
      ok: true,
      kind: "json",
      path: APP_SWITCH_JSON,
      candidates: [APP_SWITCH_JSON]
    };
  }

  const candidates = discoverAppSwitchCandidates(serial);
  if (candidates.length === 1) {
    return {
      ok: true,
      kind: "xml",
      path: candidates[0],
      candidates
    };
  }
  if (candidates.length === 0) {
    throw new Error("未找到 AppSwitch 存储，/data/system/junge/AppSwitch.json 与 legacy XML 均不存在");
  }
  throw new Error(`发现多个 legacy AppSwitch.xml 候选路径，拒绝猜测: ${candidates.join(", ")}`);
}

export function readRootFile(serial, remotePath) {
  return runRoot(serial, `cat ${shellQuote(remotePath)}`);
}

export function readRemoteOwner(serial, remotePath) {
  const raw = runRoot(serial, `stat -c '%u:%g:%a' ${shellQuote(remotePath)}`);
  const [uid = "", gid = "", mode = ""] = String(raw).trim().split(":");
  return {
    uid: uid ? Number(uid) : null,
    gid: gid ? Number(gid) : null,
    mode: mode ? Number(mode) : null
  };
}

function decodeContentValue(value) {
  const raw = String(value || "").trim();
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+$/.test(raw)) return Number(raw);
  if ((raw.startsWith("{") && raw.endsWith("}")) || (raw.startsWith("[") && raw.endsWith("]"))) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export function parseContentQueryOutput(raw) {
  const rows = [];
  for (const rowText of splitContentRows(raw)) {
    const row = {};
    const body = rowText.replace(/^Row:\s*\d+\s*/, "");
    const matches = [...body.matchAll(/([A-Za-z0-9_]+)=/g)];
    for (let i = 0; i < matches.length; i += 1) {
      const key = matches[i][1];
      const valueStart = matches[i].index + matches[i][0].length;
      const valueEnd = i + 1 < matches.length ? matches[i + 1].index - 2 : body.length;
      const rawValue = body.slice(valueStart, valueEnd >= valueStart ? valueEnd : body.length).trim().replace(/,$/, "");
      row[key] = decodeContentValue(rawValue);
    }
    rows.push(row);
  }
  return rows;
}

export function queryAlgorithmAideProvider({ serial, targetPackage, projection }) {
  const uri = `content://${PROVIDER_AUTHORITY}/${targetPackage}`;
  const raw = runAdb(serial, ["shell", "content", "query", "--uri", uri, "--projection", projection]);
  return {
    uri,
    projection,
    raw,
    rows: parseContentQueryOutput(raw)
  };
}

export function listRuntimeLogSources({ targetPackage }) {
  const runtimeDir = `/sdcard/Android/media/${targetPackage}/database`;
  return [
    {
      id: "sqlite_db",
      priority: 1,
      remote: `${runtimeDir}/algorithmAidePro.db`,
      type: "sqlite"
    },
    {
      id: "frida_runtime_log",
      priority: 1,
      remote: `${runtimeDir}/frida.log`,
      type: "text"
    },
    {
      id: "frida_export_html",
      priority: 2,
      remote: `/sdcard/Android/data/${APP_PACKAGE}/files/files/fridaLog.html`,
      type: "html"
    },
    {
      id: "legacy_hook_exports",
      priority: 2,
      remote: `${EXPORT_LOG_DIR}/*.log`,
      type: "glob"
    }
  ];
}

export function remoteFileExists(serial, remotePath) {
  const out = runAdb(serial, ["shell", `if [ -f ${shellQuote(remotePath)} ]; then echo EXISTS; fi`]);
  return out === "EXISTS";
}

export function listRemoteGlob(serial, pattern) {
  const raw = runAdb(serial, ["shell", `ls -1t ${shellQuote(pattern)} 2>/dev/null || true`]);
  return parseShellList(raw);
}

export function listRootGlob(serial, pattern) {
  const raw = runRoot(serial, `ls -1t ${shellQuote(pattern)} 2>/dev/null || true`);
  return parseShellList(raw);
}
