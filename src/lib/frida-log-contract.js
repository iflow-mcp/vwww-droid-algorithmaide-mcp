export const FRIDA_LOG_CONTRACT_NAME = "algorithmaide.frida.log";
export const FRIDA_LOG_CONTRACT_VERSION = 1;
export const FRIDA_LOG_CONTRACT_MARKER = "__AA_FRIDA_LOG_CONTRACT_V1__";

const STRUCTURED_LOG_CALL_PATTERN = /\b(?:globalThis\.)?__aaLog(?:Hit)?\s*\(/g;
const RAW_CONSOLE_LOG_PATTERN = /\bconsole\.log\s*\(/g;
const VALID_LEVELS = new Set(["debug", "info", "warn", "error"]);

function countMatches(pattern, text) {
  const matches = String(text || "").match(pattern);
  return matches ? matches.length : 0;
}

function normalizeLevel(level) {
  const normalized = String(level || "info")
    .trim()
    .toLowerCase();
  return VALID_LEVELS.has(normalized) ? normalized : "info";
}

function normalizeOptionalText(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function toPayloadText(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function normalizeTimeMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.trunc(parsed);
    }
    const dateMs = Date.parse(value);
    if (!Number.isNaN(dateMs)) {
      return dateMs;
    }
  }
  return null;
}

function tryParseJsonObject(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text.startsWith("{") || !text.endsWith("}")) {
    return null;
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function inspectFridaScriptLogging(scriptContent) {
  const text = String(scriptContent || "");
  return {
    contractMarkerPresent: text.includes(FRIDA_LOG_CONTRACT_MARKER),
    structuredLogCallCount: countMatches(STRUCTURED_LOG_CALL_PATTERN, text),
    rawConsoleLogCount: countMatches(RAW_CONSOLE_LOG_PATTERN, text)
  };
}

export function buildFridaLogContractPrelude({ targetPackage, scriptName }) {
  return `// ${FRIDA_LOG_CONTRACT_MARKER}
(function initAlgorithmAideFridaLogContract() {
  if (typeof globalThis !== "object") {
    return;
  }
  if (
    globalThis.__aaFridaLogContract &&
    typeof globalThis.__aaLog === "function" &&
    typeof globalThis.__aaLogHit === "function"
  ) {
    return;
  }

  var contractInfo = {
    contract: ${JSON.stringify(FRIDA_LOG_CONTRACT_NAME)},
    version: ${FRIDA_LOG_CONTRACT_VERSION},
    targetPackage: ${JSON.stringify(String(targetPackage || ""))},
    scriptName: ${JSON.stringify(String(scriptName || ""))}
  };

  function normalizeText(value) {
    if (value === undefined || value === null) return null;
    var text = String(value).trim();
    return text ? text : null;
  }

  function normalizeLevel(level) {
    var normalized = String(level || "info").trim().toLowerCase();
    switch (normalized) {
      case "debug":
      case "info":
      case "warn":
      case "error":
        return normalized;
      default:
        return "info";
    }
  }

  function toPayloadText(value) {
    if (value === undefined || value === null) return "";
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value);
    } catch (error) {
      return String(value);
    }
  }

  globalThis.__aaFridaLogContract = contractInfo;
  globalThis.__aaLog = function aaLog(entryOrPayload, extras) {
    var entry =
      typeof entryOrPayload === "string" || entryOrPayload === undefined || entryOrPayload === null
        ? Object.assign({ payload: entryOrPayload }, extras || {})
        : Object.assign({}, entryOrPayload || {});
    var record = {
      contract: contractInfo.contract,
      version: contractInfo.version,
      timeMs: Date.now(),
      level: normalizeLevel(entry.level),
      targetPackage: normalizeText(entry.targetPackage) || contractInfo.targetPackage,
      scriptName: normalizeText(entry.scriptName) || contractInfo.scriptName,
      event: normalizeText(entry.event) || "probe",
      className: normalizeText(entry.className),
      methodName: normalizeText(entry.methodName),
      payload: toPayloadText(entry.payload)
    };
    if (entry.extra && typeof entry.extra === "object" && !Array.isArray(entry.extra)) {
      record.extra = entry.extra;
    }
    console.log(JSON.stringify(record));
    return record;
  };
  globalThis.__aaLogHit = function aaLogHit(className, methodName, payload, extra) {
    return globalThis.__aaLog({
      event: "method_hit",
      className: className,
      methodName: methodName,
      payload: payload,
      extra: extra
    });
  };
})();
`;
}

export function wrapFridaScriptWithContract({
  targetPackage,
  scriptName,
  scriptContent
}) {
  const originalScriptContent = String(scriptContent || "");
  const inspection = inspectFridaScriptLogging(originalScriptContent);

  if (inspection.contractMarkerPresent) {
    return {
      scriptContent: originalScriptContent,
      originalScriptContent,
      inspection,
      preludeInjected: false
    };
  }

  return {
    scriptContent: `${buildFridaLogContractPrelude({ targetPackage, scriptName })}\n${originalScriptContent}`,
    originalScriptContent,
    inspection,
    preludeInjected: true
  };
}

export function normalizeFridaLogRecord(parsedLine) {
  if (!parsedLine || typeof parsedLine !== "object" || Array.isArray(parsedLine)) {
    return null;
  }

  const candidates = [parsedLine];
  for (const key of ["payload", "message"]) {
    const nested = tryParseJsonObject(parsedLine[key]);
    if (nested) {
      candidates.push({ ...parsedLine, ...nested });
    }
  }

  for (const candidate of candidates) {
    if (candidate.contract !== FRIDA_LOG_CONTRACT_NAME) {
      continue;
    }
    if (Number(candidate.version) !== FRIDA_LOG_CONTRACT_VERSION) {
      continue;
    }

    const timeMs = normalizeTimeMs(
      candidate.timeMs ?? candidate.timestampMs ?? candidate.timestamp ?? candidate.time
    );
    if (!Number.isFinite(timeMs)) {
      continue;
    }

    return {
      contract: FRIDA_LOG_CONTRACT_NAME,
      version: FRIDA_LOG_CONTRACT_VERSION,
      timeMs,
      level: normalizeLevel(candidate.level),
      targetPackage: normalizeOptionalText(candidate.targetPackage),
      scriptName: normalizeOptionalText(candidate.scriptName),
      event: normalizeOptionalText(candidate.event) || "probe",
      className: normalizeOptionalText(candidate.className),
      methodName: normalizeOptionalText(candidate.methodName),
      payload: toPayloadText(candidate.payload ?? candidate.message),
      extra:
        candidate.extra && typeof candidate.extra === "object" && !Array.isArray(candidate.extra)
          ? candidate.extra
          : null
    };
  }

  return null;
}
