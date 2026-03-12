import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { normalizeFridaLogRecord } from "./frida-log-contract.js";

const SQLITE_SEARCH_FIELD_MAP = {
  objectName: "ifnull(OBJ_NAME, '')",
  className: "ifnull(CLASS_NAME, '')",
  methodName: "ifnull(LOG_NAME, '')",
  details: "CAST(LOG_DETAILS_RAW as TEXT)",
  callStack: "ifnull(CALL_STACK, '')"
};

const DEFAULT_SEARCH_FIELDS = ["className", "methodName", "details", "callStack"];
const FRAMEWORK_PREFIXES = [
  "android.",
  "androidx.",
  "com.android.",
  "dalvik.",
  "java.",
  "javax.",
  "kotlin.",
  "kotlinx.",
  "libcore.",
  "sun."
];
const SUSPICION_RULES = [
  { tag: "network", pattern: /\b(okhttp|retrofit|request|response|http|https|socket|websocket|url|host)\b/i },
  { tag: "crypto", pattern: /\b(cipher|crypto|digest|hash|encrypt|decrypt|rsa|aes|md5|sha|sign|signature)\b/i },
  { tag: "file_io", pattern: /\b(file|stream|path|write|read|mkdir|delete)\b/i },
  { tag: "shared_prefs", pattern: /\b(sharedpref|sharedpreferences|preference|prefs|sp_)\b/i },
  { tag: "sqlite", pattern: /\b(sqlite|database|cursor|room)\b/i },
  { tag: "reflection", pattern: /\b(reflect|reflection|invoke|declaredmethod|declaredfield|classloader)\b/i },
  { tag: "dynamic_load", pattern: /\b(dex|plugin|loadclass|loadlibrary|load|native)\b/i },
  { tag: "webview", pattern: /\b(webview|javascriptinterface|evaluatejavascript)\b/i },
  { tag: "root_detection", pattern: /\b(root|magisk|xposed|lsposed|su\b|busybox)\b/i }
];
const HOOK_BRIDGE_FRAME_PATTERNS = [
  /(?:^|[.$])LSPHooker_/,
  /JungeSpoxedBridge/,
  /XC_MethodReplacement/,
  /HookBridge/,
  /HookDynamicClassCallback/,
  /LegacyApiSupport\.handle/
];
const BOUNDARY_FRAME_PATTERNS = [
  /^J\.callback$/,
  /^java\.lang\.reflect\.Method\.invoke$/
];
const KEY_FRAME_PREFIXES = [
  "android.app.ContextImpl",
  "android.app.SharedPreferencesImpl",
  "android.content.ContextImpl",
  "android.content.SharedPreferences",
  "android.database.sqlite.",
  "android.webkit.",
  "java.io.",
  "java.net.",
  "java.security.",
  "javax.crypto.",
  "javax.net.",
  "libcore.io.",
  "okhttp3.",
  "retrofit2."
];

function clampLimit(value) {
  if (value === undefined || value === null) return 20;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("limit 必须是正整数");
  }
  return parsed;
}

function clampNonNegativeLimit(value, fieldName) {
  if (value === undefined || value === null) return 0;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${fieldName} 必须是非负整数`);
  }
  return parsed;
}

function sqlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function normalizeTimeBound(value, fieldName) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }

  const text = String(value).trim();
  if (!text) return null;

  if (/^-?\d+$/.test(text)) {
    return Number(text);
  }

  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    return parsed;
  }

  throw new Error(`${fieldName} 不是合法时间；请使用 epoch ms 或 ISO 时间字符串`);
}

function toIsoTime(value) {
  if (!Number.isFinite(value)) return null;
  return new Date(value).toISOString();
}

function sanitizeMultilineText(value) {
  return String(value || "")
    .replace(/\r/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .trim();
}

function compactText(value, maxLength = 200) {
  const compacted = sanitizeMultilineText(value).replace(/\s+/g, " ").trim();
  if (compacted.length <= maxLength) {
    return compacted;
  }
  return `${compacted.slice(0, maxLength - 3)}...`;
}

function splitFrameTarget(target) {
  const trimmed = String(target || "").trim();
  if (!trimmed) {
    return { className: "", methodName: "" };
  }
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0) {
    return { className: "", methodName: trimmed };
  }
  return {
    className: trimmed.slice(0, dot),
    methodName: trimmed.slice(dot + 1)
  };
}

function parseCallStackFrames(rawCallStack) {
  const sanitized = sanitizeMultilineText(rawCallStack);
  if (!sanitized) return [];

  const frames = [];
  const pattern = /(?:^|\s)at\s+([^\s(]+)\(([^)]*)\)/g;
  let match = null;
  while ((match = pattern.exec(sanitized)) !== null) {
    const target = match[1].trim();
    const location = match[2].trim();
    const { className, methodName } = splitFrameTarget(target);
    frames.push({
      raw: `${target}(${location})`,
      target,
      className,
      methodName,
      location
    });
  }
  return frames;
}

function frameKey(frame) {
  return `${frame.className || ""}::${frame.methodName || ""}`;
}

function frameDisplay(frame) {
  if (frame.className && frame.methodName) {
    return `${frame.className}.${frame.methodName}`;
  }
  return frame.target || frame.raw || "";
}

function isHookBridgeFrame(frame) {
  const haystack = frameDisplay(frame);
  return HOOK_BRIDGE_FRAME_PATTERNS.some((pattern) => pattern.test(haystack));
}

function isBoundaryFrame(frame) {
  const haystack = frameDisplay(frame);
  return BOUNDARY_FRAME_PATTERNS.some((pattern) => pattern.test(haystack));
}

function isKeyFrameworkFrame(frame) {
  if (!frame.className) return false;
  return KEY_FRAME_PREFIXES.some((prefix) => frame.className.startsWith(prefix));
}

function toAppFocusFrame({ targetPackage, focusClassName, focusMethodName }) {
  const methodName = stripMethodSignature(focusMethodName);
  if (!targetPackage || !focusClassName || !methodName) {
    return null;
  }
  if (classifyPackageAffinity(focusClassName, targetPackage) !== "target_package") {
    return null;
  }
  if (isSyntheticMethod({ className: focusClassName, methodName })) {
    return null;
  }
  return {
    raw: `${focusClassName}.${methodName}(focus)`,
    target: `${focusClassName}.${methodName}`,
    className: focusClassName,
    methodName,
    location: "focus"
  };
}

function dedupeFrames(frames) {
  return uniqueBy(frames, (frame) => frameKey(frame) || frameDisplay(frame));
}

function buildCallStackSummary({
  rawCallStack,
  targetPackage = null,
  focusClassName = null,
  focusMethodName = null
}) {
  const raw = sanitizeMultilineText(rawCallStack);
  if (!raw) {
    return {
      callStackRawPreview: "",
      callStackNormalized: "",
      appCallPathPreview: "",
      bridgeFramesPreview: "",
      callStackPreview: ""
    };
  }

  const parsedFrames = parseCallStackFrames(raw);
  if (parsedFrames.length === 0) {
    const preview = compactText(raw);
    return {
      callStackRawPreview: preview,
      callStackNormalized: preview,
      appCallPathPreview: "",
      bridgeFramesPreview: "",
      callStackPreview: preview
    };
  }

  const focusAppFrame = toAppFocusFrame({
    targetPackage,
    focusClassName,
    focusMethodName
  });
  const meaningfulFrames = [];
  const boundaryFrames = [];
  let keptSignalFrameCount = 0;

  for (const frame of parsedFrames) {
    if (isHookBridgeFrame(frame)) {
      continue;
    }
    if (isBoundaryFrame(frame)) {
      boundaryFrames.push(frame);
      continue;
    }
    if (targetPackage && classifyPackageAffinity(frame.className, targetPackage) === "target_package") {
      if (!isSyntheticMethod(frame)) {
        meaningfulFrames.push(frame);
      }
      continue;
    }
    if (isKeyFrameworkFrame(frame) && keptSignalFrameCount < 2) {
      meaningfulFrames.push(frame);
      keptSignalFrameCount += 1;
      continue;
    }
  }

  const normalizedFrames = dedupeFrames(
    focusAppFrame ? [focusAppFrame, ...meaningfulFrames] : meaningfulFrames
  ).slice(0, 6);
  const appFrames = dedupeFrames(
    normalizedFrames.filter(
      (frame) => targetPackage && classifyPackageAffinity(frame.className, targetPackage) === "target_package"
    )
  ).slice(0, 4);
  const bridgeFramesPreview = dedupeFrames(boundaryFrames)
    .slice(0, 2)
    .map((frame) => frameDisplay(frame))
    .join(" -> ");

  const callStackNormalized = normalizedFrames.map((frame) => frameDisplay(frame)).join(" -> ");
  const appCallPathPreview = appFrames.map((frame) => frameDisplay(frame)).join(" -> ");
  const callStackPreview = compactText(appCallPathPreview || callStackNormalized || raw);

  return {
    callStackRawPreview: compactText(raw),
    callStackNormalized,
    appCallPathPreview,
    bridgeFramesPreview,
    callStackPreview
  };
}

function isFrameworkClass(className) {
  if (!className) return false;
  return FRAMEWORK_PREFIXES.some((prefix) => className.startsWith(prefix));
}

function classifyPackageAffinity(className, targetPackage) {
  if (!className) return "unknown";
  if (className === targetPackage || className.startsWith(`${targetPackage}.`)) {
    return "target_package";
  }
  if (isFrameworkClass(className)) {
    return "framework";
  }
  return "external_or_unknown";
}

function stripMethodSignature(methodName) {
  if (!methodName) return "";
  const trimmed = String(methodName).trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^([^(]+)\((.*)\)$/);
  return match ? match[1].trim() : trimmed;
}

function extractMethodParameterHint(methodName) {
  if (!methodName) return "";
  const trimmed = String(methodName).trim();
  const match = trimmed.match(/^[^(]+\((.*)\)$/);
  return match ? match[1].trim() : "";
}

function isSyntheticMethod({ className, methodName }) {
  const haystack = `${className || ""} ${methodName || ""}`;
  return /lambda\$|\$\$ExternalSyntheticLambda/.test(haystack) || /^access\$\d+$/.test(stripMethodSignature(methodName));
}

function isReasonableHookMethodName(methodName) {
  return methodName === "<init>" || (/^[A-Za-z_$][\w$]*$/.test(methodName) && !/^access\$\d+$/.test(methodName));
}

function detectSuspicionTags(entry) {
  const haystack = [entry.className, entry.methodName, entry.details, entry.callStack, entry.detailsPreview]
    .filter(Boolean)
    .join("\n");
  const tags = [];
  for (const rule of SUSPICION_RULES) {
    if (rule.pattern.test(haystack)) {
      tags.push(rule.tag);
    }
  }
  return tags;
}

function buildEntryScore(entry, { targetPackage, matchedFields = [] }) {
  let score = 0;
  const reasons = [];
  const packageAffinity = classifyPackageAffinity(entry.className, targetPackage);
  if (packageAffinity === "target_package") {
    score += 5;
    reasons.push("命中目标包代码");
  } else if (packageAffinity === "framework") {
    score -= 2;
    reasons.push("更像框架噪声");
  }

  if (matchedFields.includes("methodName")) {
    score += 2;
    reasons.push("关键词直接命中方法名");
  }
  if (matchedFields.includes("className")) {
    score += 1;
    reasons.push("关键词直接命中类名");
  }
  if (matchedFields.includes("details")) {
    score += 1;
    reasons.push("关键词命中 details");
  }
  if (matchedFields.includes("callStack")) {
    score += 1;
    reasons.push("关键词命中调用栈");
  }

  const suspicionTags = detectSuspicionTags(entry);
  if (suspicionTags.length > 0) {
    score += Math.min(3, suspicionTags.length);
    reasons.push(`包含可疑操作标签: ${suspicionTags.join(", ")}`);
  }

  if (isSyntheticMethod(entry)) {
    score -= 1;
    reasons.push("命中点更像 lambda 或胶水层");
  }

  return {
    score,
    reasons,
    packageAffinity,
    suspicionTags
  };
}

function toAgentLogPreview(entry, extras = {}) {
  return {
    recordId: `${extras.source || "sqlite_db"}:${entry.id}`,
    entryId: entry.id,
    source: extras.source || "sqlite_db",
    timeMs: entry.timeMs,
    timeIso: entry.timeIso,
    className: entry.className || null,
    methodName: entry.methodName || null,
    detailsPreview: entry.detailsPreview || "",
    callStackNormalized: entry.callStackNormalized || "",
    appCallPathPreview: entry.appCallPathPreview || "",
    bridgeFramesPreview: entry.bridgeFramesPreview || "",
    callStackPreview: entry.callStackPreview || "",
    matchedFields: extras.matchedFields || [],
    packageAffinity: extras.packageAffinity || "unknown",
    suspicionTags: extras.suspicionTags || [],
    score: extras.score ?? null,
    reasons: extras.reasons || []
  };
}

function extractFridaMessageMeta(message) {
  const sanitized = sanitizeMultilineText(message);
  if (!sanitized) {
    return {
      className: null,
      methodName: null
    };
  }

  const classMatch = sanitized.match(/\bclass=([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)\b/);
  let className = classMatch ? classMatch[1] : null;
  let methodName = null;
  const stripped = sanitized
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\bclass=[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+\b/g, " ")
    .trim();

  const fqMethodMatch = sanitized.match(
    /\b((?:[A-Za-z_$][\w$]*\.)+[A-Za-z_$][\w$]*)\.([a-z_$<][\w$<>]*)\b/
  );
  if (fqMethodMatch) {
    className = className || fqMethodMatch[1];
    methodName = fqMethodMatch[2];
  }

  if (!methodName) {
    const shortMethodMatch = stripped.match(/\b[A-Za-z_$][\w$<>]*\.([a-z_$<][\w$<>]*)\b/);
    if (shortMethodMatch) {
      methodName = shortMethodMatch[1];
    }
  }

  if (!methodName) {
    const plainMethodMatch = stripped.match(/\b([a-z_$<][\w$<>]*)(?:\([^)]*\))?\b/);
    if (plainMethodMatch) {
      methodName = stripMethodSignature(plainMethodMatch[1]);
    }
  }

  return {
    className,
    methodName
  };
}

function toAgentFridaPreview(entry, { targetPackage, query = "", className = "", methodName = "" } = {}) {
  const message = sanitizeMultilineText(entry.message || entry.raw || "");
  const inferred = extractFridaMessageMeta(message);
  const resolvedClassName = entry.className || inferred.className || className || null;
  const resolvedMethodName = entry.methodName || inferred.methodName || methodName || null;
  const matchedFields = [];
  const haystack = [message, entry.raw || ""].filter(Boolean).join("\n");

  if (query && haystack.includes(query)) {
    matchedFields.push("details");
  }
  if (className && ((resolvedClassName && resolvedClassName.includes(className)) || haystack.includes(className))) {
    matchedFields.push("className");
  }
  if (
    methodName &&
    ((resolvedMethodName && resolvedMethodName.includes(methodName)) || haystack.includes(methodName))
  ) {
    matchedFields.push("methodName");
  }

  const meta = buildEntryScore(
    {
      className: resolvedClassName,
      methodName: resolvedMethodName,
      details: message,
      detailsPreview: compactText(message),
      callStack: ""
    },
    {
      targetPackage,
      matchedFields
    }
  );

  return {
    recordId: `frida_runtime_log:${entry.lineNumber}`,
    entryId: null,
    source: "frida_runtime_log",
    lineNumber: entry.lineNumber,
    timeMs: entry.timeMs,
    timeIso: entry.timeIso,
    className: resolvedClassName,
    methodName: resolvedMethodName,
    detailsPreview: compactText(message),
    callStackNormalized: "",
    appCallPathPreview: "",
    bridgeFramesPreview: "",
    callStackPreview: "",
    matchedFields,
    packageAffinity: meta.packageAffinity,
    suspicionTags: meta.suspicionTags,
    score: meta.score,
    reasons: [...meta.reasons, "来自 frida.log 的补充证据"],
    level: entry.level || null,
    contractMatched: entry.contractMatched === true,
    scriptName: entry.scriptName || null,
    event: entry.event || null,
    message
  };
}

function toEvidenceExcerpt(value, maxLength = 500) {
  return compactText(value || "", maxLength);
}

function toAgentEvidenceEntry(entry, extras = {}) {
  return {
    entryId: entry.id,
    source: extras.source || "sqlite_db",
    timeMs: entry.timeMs,
    timeIso: entry.timeIso,
    className: entry.className || null,
    methodName: entry.methodName || null,
    matchedFields: extras.matchedFields || [],
    packageAffinity: extras.packageAffinity || "unknown",
    suspicionTags: extras.suspicionTags || [],
    score: extras.score ?? null,
    reasons: extras.reasons || [],
    detailsPreview: entry.detailsPreview || "",
    detailsExcerpt: toEvidenceExcerpt(entry.details || entry.detailsPreview),
    callStackNormalized: entry.callStackNormalized || "",
    appCallPathPreview: entry.appCallPathPreview || "",
    bridgeFramesPreview: entry.bridgeFramesPreview || "",
    callStackPreview: entry.callStackPreview || "",
    callStackRawPreview: entry.callStackRawPreview || "",
    callStackExcerpt: toEvidenceExcerpt(entry.callStack || entry.callStackPreview),
    relativePosition: extras.relativePosition || null,
    distanceMs: extras.distanceMs ?? null
  };
}

function uniqueBy(items, makeKey) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = makeKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function buildHookSuggestion(entry, reason) {
  const className = entry.className || "";
  const methodName = stripMethodSignature(entry.methodName);
  if (!className || !methodName || !isReasonableHookMethodName(methodName)) {
    return null;
  }

  const constructor = methodName === "<init>";
  return {
    className,
    methodName,
    constructor,
    parameterSign: "",
    parameterHint: extractMethodParameterHint(entry.methodName) || null,
    requiresSignatureConfirmation: true,
    sourceEntryId: entry.id,
    reason
  };
}

function buildStaticAnalysisHints({
  targetPackage,
  query,
  focusEntry,
  focusMeta,
  contextEntries,
  candidateHits
}) {
  const relatedTargets = uniqueBy(
    [
      focusEntry,
      ...contextEntries.filter(
        (entry) =>
          classifyPackageAffinity(entry.className, targetPackage) === "target_package" && !isSyntheticMethod(entry)
      )
    ],
    (entry) => `${entry.className || ""}::${stripMethodSignature(entry.methodName)}`
  )
    .filter((entry) => entry.className && stripMethodSignature(entry.methodName))
    .slice(0, 5)
    .map((entry, index) => ({
      rank: index + 1,
      className: entry.className,
      methodName: stripMethodSignature(entry.methodName),
      rawMethodName: entry.methodName,
      parameterHint: extractMethodParameterHint(entry.methodName) || null,
      relation: entry.id === focusEntry.id ? "focus" : "context"
    }));

  const searchKeywords = uniqueBy(
    [
      query || null,
      focusEntry.className || null,
      stripMethodSignature(focusEntry.methodName) || null,
      ...focusMeta.suspicionTags,
      ...candidateHits.slice(0, 3).flatMap((hit) => [hit.className || null, stripMethodSignature(hit.methodName) || null])
    ].filter(Boolean),
    (item) => item
  );

  const jadxQueries = [];
  if (focusEntry.className) {
    jadxQueries.push({
      kind: "class",
      value: focusEntry.className,
      reason: "动态命中的焦点类"
    });
  }
  if (focusEntry.className && stripMethodSignature(focusEntry.methodName)) {
    jadxQueries.push({
      kind: "method",
      className: focusEntry.className,
      value: stripMethodSignature(focusEntry.methodName),
      reason: "优先确认焦点方法的真实实现和调用链"
    });
  }
  for (const related of relatedTargets.slice(1, 4)) {
    jadxQueries.push({
      kind: "method",
      className: related.className,
      value: related.methodName,
      reason: "来自同一时间窗上下文"
    });
  }
  if (query) {
    jadxQueries.push({
      kind: "text",
      value: query,
      reason: "保留原始动态搜索关键词"
    });
  }

  const jadxPrompt = [
    `请围绕 ${focusEntry.className || targetPackage}#${stripMethodSignature(focusEntry.methodName) || "unknown"} 做静态分析。`,
    query ? `动态侧搜索关键词是 ${query}。` : null,
    relatedTargets.length > 1
      ? `同时间窗里还出现了这些目标包方法：${relatedTargets
          .slice(1)
          .map((item) => `${item.className}#${item.methodName}`)
          .join("，")}。`
      : null,
    focusMeta.suspicionTags.length > 0 ? `这批命中带有这些标签：${focusMeta.suspicionTags.join("，")}。` : null,
    "请确认它是业务关键逻辑、胶水层还是框架噪声，并给出下一轮最值得补 hook 的方法签名。"
  ]
    .filter(Boolean)
    .join("");

  return {
    packageName: targetPackage,
    packagePrefixes: [targetPackage],
    primaryTarget: {
      className: focusEntry.className || null,
      methodName: stripMethodSignature(focusEntry.methodName) || null,
      rawMethodName: focusEntry.methodName || null,
      parameterHint: extractMethodParameterHint(focusEntry.methodName) || null,
      packageAffinity: focusMeta.packageAffinity,
      suspicionTags: focusMeta.suspicionTags
    },
    relatedTargets,
    searchKeywords,
    jadxQueries,
    jadxPrompt
  };
}

function buildJadxTransferPayload({
  targetPackage,
  query,
  focusEntry,
  focusMeta,
  candidateHits,
  contextEntries,
  staticAnalysisHints
}) {
  const candidateEvidence = candidateHits.slice(0, 3).map((entry) =>
    toAgentEvidenceEntry(entry, {
      source: "sqlite_db",
      matchedFields: entry.matchedFields || [],
      packageAffinity: entry.packageAffinity,
      suspicionTags: entry.suspicionTags || [],
      score: entry.score,
      reasons: entry.reasons || []
    })
  );

  const contextEvidence = contextEntries
    .filter((entry) => !isSyntheticMethod(entry) || entry.id === focusEntry.id)
    .slice(0, 5)
    .map((entry) => {
      const meta = buildEntryScore(entry, {
        targetPackage,
        matchedFields: []
      });
      return toAgentEvidenceEntry(entry, {
        source: "sqlite_db",
        packageAffinity: meta.packageAffinity,
        suspicionTags: meta.suspicionTags,
        score: meta.score,
        reasons: meta.reasons,
        relativePosition: entry.relativePosition || null,
        distanceMs: entry.distanceMs ?? null
      });
    });

  return {
    packageName: targetPackage,
    query: query || null,
    prompt: staticAnalysisHints.jadxPrompt,
    primaryTarget: staticAnalysisHints.primaryTarget,
    relatedTargets: staticAnalysisHints.relatedTargets,
    analysisQuestions: [
      "焦点方法是业务关键逻辑、UI 胶水，还是框架回调？",
      "焦点方法和上下文方法之间的真实调用关系是什么？",
      "parameterHint 是否能被确认成 AlgorithmAide 可用的 parameterSign？",
      "这些动态命中里有没有更值得追的上游或下游方法？"
    ],
    evidence: {
      focusEntry: toAgentEvidenceEntry(focusEntry, {
        source: "sqlite_db",
        matchedFields: candidateHits.find((item) => item.id === focusEntry.id)?.matchedFields || [],
        packageAffinity: focusMeta.packageAffinity,
        suspicionTags: focusMeta.suspicionTags,
        score: focusMeta.score,
        reasons: focusMeta.reasons
      }),
      candidateHits: candidateEvidence,
      contextEntries: contextEvidence
    }
  };
}

function sqliteJson(sql, dbPath) {
  let raw = "[]";
  try {
    raw = execFileSync("sqlite3", ["-json", dbPath, sql], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch (error) {
    throw new Error(`sqlite3 查询失败: ${error.message}`);
  }

  return raw ? JSON.parse(raw) : [];
}

function normalizeSqliteEntry(row, { includeCallStack = false, targetPackage = null } = {}) {
  const rawCallStack = sanitizeMultilineText(row.callStack);
  const callStackSummary = buildCallStackSummary({
    rawCallStack,
    targetPackage,
    focusClassName: row.className || null,
    focusMethodName: row.methodName || null
  });
  return {
    id: row.id,
    groupId: row.groupId,
    typeId: row.typeId,
    objectName: row.objectName || null,
    className: row.className || null,
    methodName: row.methodName || null,
    timeMs: row.timeMs,
    timeIso: toIsoTime(row.timeMs),
    isRead: row.isRead === 1,
    details: sanitizeMultilineText(row.detailsRaw),
    detailsPreview: compactText(row.detailsRaw),
    callStack: includeCallStack ? rawCallStack : undefined,
    callStackNormalized: callStackSummary.callStackNormalized,
    appCallPathPreview: callStackSummary.appCallPathPreview,
    bridgeFramesPreview: callStackSummary.bridgeFramesPreview,
    callStackPreview: callStackSummary.callStackPreview,
    callStackRawPreview: callStackSummary.callStackRawPreview
  };
}

function buildSqliteQuery({ limit, className, methodName, timeFromMs, timeToMs, includeCallStack }) {
  const conditions = ["1=1"];

  if (className) {
    conditions.push(`instr(ifnull(CLASS_NAME, ''), ${sqlQuote(className)}) > 0`);
  }
  if (methodName) {
    conditions.push(`instr(ifnull(LOG_NAME, ''), ${sqlQuote(methodName)}) > 0`);
  }
  if (timeFromMs !== null) {
    conditions.push(`TIME >= ${timeFromMs}`);
  }
  if (timeToMs !== null) {
    conditions.push(`TIME <= ${timeToMs}`);
  }

  const callStackField = includeCallStack ? "ifnull(CALL_STACK, '') as callStack" : "'' as callStack";
  return `
    select
      _id as id,
      "GROUP" as groupId,
      TYPE as typeId,
      ifnull(OBJ_NAME, '') as objectName,
      ifnull(CLASS_NAME, '') as className,
      ifnull(LOG_NAME, '') as methodName,
      TIME as timeMs,
      IS_READ as isRead,
      CAST(LOG_DETAILS_RAW as TEXT) as detailsRaw,
      ${callStackField}
    from LOG_DATA_V2
    where ${conditions.join(" and ")}
    order by TIME desc
    limit ${limit};
  `;
}

export function querySqliteHookLogFile({
  dbPath,
  limit = 20,
  className = "",
  methodName = "",
  timeFrom = null,
  timeTo = null,
  includeCallStack = false,
  targetPackage = null
}) {
  const resolvedLimit = clampLimit(limit);
  const timeFromMs = normalizeTimeBound(timeFrom, "timeFrom");
  const timeToMs = normalizeTimeBound(timeTo, "timeTo");
  if (timeFromMs !== null && timeToMs !== null && timeFromMs > timeToMs) {
    throw new Error("timeFrom 不能大于 timeTo");
  }

  const sql = buildSqliteQuery({
    limit: resolvedLimit,
    className,
    methodName,
    timeFromMs,
    timeToMs,
    includeCallStack
  });

  const rows = sqliteJson(sql, dbPath);
  return {
    source: "sqlite_db",
    dbPath,
    limit: resolvedLimit,
    filters: {
      className: className || null,
      methodName: methodName || null,
      timeFromMs,
      timeToMs
    },
    entries: rows.map((row) => normalizeSqliteEntry(row, { includeCallStack, targetPackage }))
  };
}

function normalizeSearchFields(fields) {
  const candidates = Array.isArray(fields) && fields.length > 0 ? fields : ["className", "methodName", "details", "callStack"];
  const normalized = [];
  for (const field of candidates) {
    if (!Object.prototype.hasOwnProperty.call(SQLITE_SEARCH_FIELD_MAP, field)) {
      throw new Error(`不支持的搜索字段: ${field}`);
    }
    if (!normalized.includes(field)) {
      normalized.push(field);
    }
  }
  return normalized;
}

function buildSearchQuery({ query, fields, limit, timeFromMs, timeToMs }) {
  const queryLiteral = sqlQuote(query);
  const matchedFieldColumns = fields.map((field) => ({
    field,
    alias: `matched_${field}`,
    expr: `instr(${SQLITE_SEARCH_FIELD_MAP[field]}, ${queryLiteral}) > 0`
  }));
  const matchCondition = matchedFieldColumns.map((item) => item.expr).join(" or ");
  const conditions = [`(${matchCondition})`];

  if (timeFromMs !== null) {
    conditions.push(`TIME >= ${timeFromMs}`);
  }
  if (timeToMs !== null) {
    conditions.push(`TIME <= ${timeToMs}`);
  }

  return `
    select
      _id as id,
      "GROUP" as groupId,
      TYPE as typeId,
      ifnull(OBJ_NAME, '') as objectName,
      ifnull(CLASS_NAME, '') as className,
      ifnull(LOG_NAME, '') as methodName,
      TIME as timeMs,
      IS_READ as isRead,
      CAST(LOG_DETAILS_RAW as TEXT) as detailsRaw,
      ifnull(CALL_STACK, '') as callStack,
      ${matchedFieldColumns.map((item) => `${item.expr} as ${item.alias}`).join(",\n      ")}
    from LOG_DATA_V2
    where ${conditions.join(" and ")}
    order by TIME desc
    limit ${limit};
  `;
}

export function searchSqliteHookLogFile({
  dbPath,
  query,
  fields = null,
  limit = 20,
  timeFrom = null,
  timeTo = null,
  targetPackage = null
}) {
  const textQuery = String(query || "").trim();
  if (!textQuery) {
    throw new Error("query 不能为空");
  }

  const resolvedFields = normalizeSearchFields(fields);
  const resolvedLimit = clampLimit(limit);
  const timeFromMs = normalizeTimeBound(timeFrom, "timeFrom");
  const timeToMs = normalizeTimeBound(timeTo, "timeTo");
  if (timeFromMs !== null && timeToMs !== null && timeFromMs > timeToMs) {
    throw new Error("timeFrom 不能大于 timeTo");
  }

  const rows = sqliteJson(
    buildSearchQuery({
      query: textQuery,
      fields: resolvedFields,
      limit: resolvedLimit,
      timeFromMs,
      timeToMs
    }),
    dbPath
  );

  return {
    source: "sqlite_db",
    dbPath,
    query: textQuery,
    fields: resolvedFields,
    limit: resolvedLimit,
    filters: {
      timeFromMs,
      timeToMs
    },
    hits: rows.map((row) => {
      const matchedFields = resolvedFields.filter((field) => row[`matched_${field}`] === 1);
      return {
        ...normalizeSqliteEntry(row, { includeCallStack: false, targetPackage }),
        matchedFields
      };
    })
  };
}

function buildContextBaseSelect(includeCallStack) {
  return `
    _id as id,
    "GROUP" as groupId,
    TYPE as typeId,
    ifnull(OBJ_NAME, '') as objectName,
    ifnull(CLASS_NAME, '') as className,
    ifnull(LOG_NAME, '') as methodName,
    TIME as timeMs,
    IS_READ as isRead,
    CAST(LOG_DETAILS_RAW as TEXT) as detailsRaw,
    ${includeCallStack ? "ifnull(CALL_STACK, '')" : "''"} as callStack
  `;
}

export function getSqliteHookLogContextFile({
  dbPath,
  entryId,
  windowMs = 3000,
  limitBefore = 10,
  limitAfter = 10,
  includeCallStack = false,
  targetPackage = null
}) {
  const id = Number(entryId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("entryId 必须是正整数");
  }

  const focusRows = sqliteJson(
    `
      select
        ${buildContextBaseSelect(includeCallStack)}
      from LOG_DATA_V2
      where _id = ${id}
      limit 1;
    `,
    dbPath
  );
  const focusRow = focusRows[0];
  if (!focusRow) {
    throw new Error(`未找到 entryId=${id} 的日志`);
  }

  const resolvedWindowMs = Number(windowMs);
  if (!Number.isFinite(resolvedWindowMs) || resolvedWindowMs < 0) {
    throw new Error("windowMs 必须是非负数");
  }

  const beforeRows = sqliteJson(
    `
      select
        ${buildContextBaseSelect(includeCallStack)}
      from LOG_DATA_V2
      where _id != ${id}
        and TIME >= ${focusRow.timeMs - resolvedWindowMs}
        and TIME <= ${focusRow.timeMs}
      order by TIME desc, _id desc
      limit ${clampNonNegativeLimit(limitBefore, "limitBefore")};
    `,
    dbPath
  ).reverse();

  const afterRows = sqliteJson(
    `
      select
        ${buildContextBaseSelect(includeCallStack)}
      from LOG_DATA_V2
      where _id != ${id}
        and TIME >= ${focusRow.timeMs}
        and TIME <= ${focusRow.timeMs + resolvedWindowMs}
      order by TIME asc, _id asc
      limit ${clampNonNegativeLimit(limitAfter, "limitAfter")};
    `,
    dbPath
  );

  const focusEntry = normalizeSqliteEntry(focusRow, { includeCallStack, targetPackage });
  const contextEntries = [...beforeRows, ...afterRows].map((row) => {
    const normalized = normalizeSqliteEntry(row, { includeCallStack, targetPackage });
    return {
      ...normalized,
      distanceMs: normalized.timeMs - focusEntry.timeMs,
      relativePosition: normalized.timeMs < focusEntry.timeMs ? "before" : "after"
    };
  });

  return {
    source: "sqlite_db",
    dbPath,
    focusEntry,
    windowMs: resolvedWindowMs,
    contextEntries
  };
}

function tryParseJsonLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function extractFridaTimeMs(parsed, contractEntry = null) {
  if (contractEntry?.timeMs !== undefined && contractEntry?.timeMs !== null) {
    return contractEntry.timeMs;
  }
  if (!parsed || typeof parsed !== "object") return null;

  for (const key of ["timeMs", "timestampMs", "timestamp", "time"]) {
    const value = parsed[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.trunc(value);
    }
    if (typeof value === "string" && value.trim()) {
      try {
        return normalizeTimeBound(value, key);
      } catch {
        return null;
      }
    }
  }

  return null;
}

function fridaLineMatches({
  rawLine,
  parsedLine,
  contractEntry,
  className,
  methodName,
  timeFromMs,
  timeToMs
}) {
  if (!contractEntry) {
    return false;
  }

  const haystack = [
    rawLine,
    contractEntry?.payload,
    contractEntry?.event,
    contractEntry?.className,
    contractEntry?.methodName,
    parsedLine?.payload,
    parsedLine?.message,
    parsedLine?.className,
    parsedLine?.methodName
  ]
    .filter(Boolean)
    .join("\n");

  if (className && !haystack.includes(className)) {
    return false;
  }
  if (methodName && !haystack.includes(methodName)) {
    return false;
  }

  if (timeFromMs !== null || timeToMs !== null) {
    const timeMs = extractFridaTimeMs(parsedLine, contractEntry);
    if (timeMs === null) {
      return false;
    }
    if (timeFromMs !== null && timeMs < timeFromMs) {
      return false;
    }
    if (timeToMs !== null && timeMs > timeToMs) {
      return false;
    }
  }

  return true;
}

export function queryFridaLogFile({
  filePath,
  limit = 20,
  query = "",
  className = "",
  methodName = "",
  timeFrom = null,
  timeTo = null
}) {
  const resolvedLimit = clampLimit(limit);
  const timeFromMs = normalizeTimeBound(timeFrom, "timeFrom");
  const timeToMs = normalizeTimeBound(timeTo, "timeTo");
  if (timeFromMs !== null && timeToMs !== null && timeFromMs > timeToMs) {
    throw new Error("timeFrom 不能大于 timeTo");
  }

  const raw = readFileSync(filePath, "utf8");
  const lines = raw
    .split("\n")
    .map((line, idx) => ({ lineNumber: idx + 1, rawLine: line.trim() }))
    .filter((item) => item.rawLine);

  const matched = [];
  for (let idx = lines.length - 1; idx >= 0; idx -= 1) {
    const item = lines[idx];
    const parsedLine = tryParseJsonLine(item.rawLine);
    const contractEntry = normalizeFridaLogRecord(parsedLine);
    if (
      !fridaLineMatches({
        rawLine: item.rawLine,
        parsedLine,
        contractEntry,
        className,
        methodName,
        timeFromMs,
        timeToMs
      })
    ) {
      continue;
    }
    if (query) {
      const haystack = [
        item.rawLine,
        contractEntry?.payload,
        contractEntry?.event,
        parsedLine?.payload,
        parsedLine?.message
      ]
        .filter(Boolean)
        .join("\n");
      if (!haystack.includes(query)) {
        continue;
      }
    }

    const timeMs = extractFridaTimeMs(parsedLine, contractEntry);
    const message = contractEntry?.payload || parsedLine?.payload || parsedLine?.message || item.rawLine;
    matched.push({
      lineNumber: item.lineNumber,
      level: contractEntry?.level || parsedLine?.level || null,
      timeMs,
      timeIso: toIsoTime(timeMs),
      className: contractEntry?.className || parsedLine?.className || null,
      methodName: contractEntry?.methodName || parsedLine?.methodName || null,
      event: contractEntry?.event || null,
      targetPackage: contractEntry?.targetPackage || null,
      scriptName: contractEntry?.scriptName || null,
      contractMatched: contractEntry !== null,
      message,
      raw: item.rawLine
    });

    if (matched.length >= resolvedLimit) {
      break;
    }
  }

  return {
    source: "frida_runtime_log",
    filePath,
    limit: resolvedLimit,
    filters: {
      query: query || null,
      className: className || null,
      methodName: methodName || null,
      timeFromMs,
      timeToMs
    },
    timeFilteringSupported: lines.some((item) => {
      const parsedLine = tryParseJsonLine(item.rawLine);
      return extractFridaTimeMs(parsedLine, normalizeFridaLogRecord(parsedLine)) !== null;
    }),
    contractMatchedCount: matched.filter((entry) => entry.contractMatched === true).length,
    entries: matched
  };
}

function resolveContextWindowMs(contextWindowMs) {
  const resolvedWindowMs = Number(contextWindowMs);
  if (!Number.isFinite(resolvedWindowMs) || resolvedWindowMs < 0) {
    throw new Error("contextWindowMs 必须是非负数");
  }
  return resolvedWindowMs;
}

function intersectTimeBounds({ timeFromMs, timeToMs, focusTimeMs, windowMs }) {
  let resolvedFrom = timeFromMs;
  let resolvedTo = timeToMs;

  if (Number.isFinite(focusTimeMs)) {
    const windowFrom = focusTimeMs - windowMs;
    const windowTo = focusTimeMs + windowMs;
    resolvedFrom = resolvedFrom === null ? windowFrom : Math.max(resolvedFrom, windowFrom);
    resolvedTo = resolvedTo === null ? windowTo : Math.min(resolvedTo, windowTo);
  }

  return {
    timeFromMs: resolvedFrom,
    timeToMs: resolvedTo
  };
}

export function queryAgentLogViewFile({
  dbPath = null,
  fridaLogPath = null,
  targetPackage,
  query = "",
  entryId = null,
  fields = null,
  limit = 10,
  className = "",
  methodName = "",
  timeFrom = null,
  timeTo = null,
  contextWindowMs = 3000,
  limitBefore = 5,
  limitAfter = 5,
  fridaLimit = 10
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (!dbPath && (entryId === undefined || entryId === null || entryId === "") === false) {
    throw new Error("未发现 sqlite_db，无法用 entryId 构建统一日志视图");
  }

  const trimmedQuery = String(query || "").trim();
  const resolvedLimit = clampLimit(limit);
  const resolvedFridaLimit = clampLimit(fridaLimit);
  const resolvedWindowMs = resolveContextWindowMs(contextWindowMs);
  const resolvedLimitBefore = clampNonNegativeLimit(limitBefore, "limitBefore");
  const resolvedLimitAfter = clampNonNegativeLimit(limitAfter, "limitAfter");
  const timeFromMs = normalizeTimeBound(timeFrom, "timeFrom");
  const timeToMs = normalizeTimeBound(timeTo, "timeTo");
  if (timeFromMs !== null && timeToMs !== null && timeFromMs > timeToMs) {
    throw new Error("timeFrom 不能大于 timeTo");
  }

  const hasRequestedEntryId = entryId !== undefined && entryId !== null && entryId !== "";
  const filters = {
    query: trimmedQuery || null,
    entryId: hasRequestedEntryId ? Number(entryId) : null,
    className: className || null,
    methodName: methodName || null,
    fields: Array.isArray(fields) && fields.length > 0 ? normalizeSearchFields(fields) : DEFAULT_SEARCH_FIELDS,
    limit: resolvedLimit,
    fridaLimit: resolvedFridaLimit,
    timeFromMs,
    timeToMs,
    contextWindowMs: resolvedWindowMs,
    limitBefore: resolvedLimitBefore,
    limitAfter: resolvedLimitAfter
  };

  const agentRows = [];
  let mode = "recent";
  let focusCandidate = null;
  let searchFields = filters.fields;

  if (dbPath) {
    if (trimmedQuery) {
      mode = "query";
      const sqliteSearch = searchSqliteHookLogFile({
        dbPath,
        query: trimmedQuery,
        fields: searchFields,
        limit: resolvedLimit,
        timeFrom: timeFromMs,
        timeTo: timeToMs,
        targetPackage
      });

      const filteredHits = sqliteSearch.hits.filter(
        (hit) =>
          (!className || String(hit.className || "").includes(className)) &&
          (!methodName || String(hit.methodName || "").includes(methodName))
      );

      const rankedHits = filteredHits
        .map((hit) => {
          const meta = buildEntryScore(hit, {
            targetPackage,
            matchedFields: hit.matchedFields || []
          });
          return {
            ...hit,
            ...meta
          };
        })
        .sort((left, right) => right.score - left.score || right.timeMs - left.timeMs);

      agentRows.push(...rankedHits);
      focusCandidate = rankedHits[0] || null;
    } else if (hasRequestedEntryId) {
      mode = "entryId";
      const focusOnly = getSqliteHookLogContextFile({
        dbPath,
        entryId,
        windowMs: 0,
        limitBefore: 0,
        limitAfter: 0,
        includeCallStack: true,
        targetPackage
      });
      const meta = buildEntryScore(focusOnly.focusEntry, {
        targetPackage,
        matchedFields: []
      });
      focusCandidate = {
        ...focusOnly.focusEntry,
        matchedFields: [],
        ...meta
      };
      agentRows.push(focusCandidate);
    } else {
      const sqliteRecent = querySqliteHookLogFile({
        dbPath,
        limit: resolvedLimit,
        className,
        methodName,
        timeFrom: timeFromMs,
        timeTo: timeToMs,
        includeCallStack: true,
        targetPackage
      });

      const rankedRecent = sqliteRecent.entries.map((entry) => {
        const meta = buildEntryScore(entry, {
          targetPackage,
          matchedFields: []
        });
        return {
          ...entry,
          matchedFields: [],
          ...meta
        };
      });

      agentRows.push(...rankedRecent);
      focusCandidate = rankedRecent[0] || null;
    }
  } else if (trimmedQuery) {
    mode = "query";
  }

  const indexEntries = agentRows.slice(0, resolvedLimit).map((entry) =>
    toAgentLogPreview(entry, {
      source: "sqlite_db",
      matchedFields: entry.matchedFields || [],
      packageAffinity: entry.packageAffinity,
      suspicionTags: entry.suspicionTags || [],
      score: entry.score,
      reasons: entry.reasons || []
    })
  );

  let focusEntry = null;
  let contextEntries = [];
  if (focusCandidate && dbPath) {
    const focusContext = getSqliteHookLogContextFile({
      dbPath,
      entryId: focusCandidate.id,
      windowMs: resolvedWindowMs,
      limitBefore: resolvedLimitBefore,
      limitAfter: resolvedLimitAfter,
      includeCallStack: true,
      targetPackage
    });

    focusEntry = toAgentLogPreview(focusContext.focusEntry, {
      source: "sqlite_db",
      matchedFields: focusCandidate.matchedFields || [],
      packageAffinity: focusCandidate.packageAffinity,
      suspicionTags: focusCandidate.suspicionTags || [],
      score: focusCandidate.score,
      reasons: focusCandidate.reasons || []
    });
    contextEntries = focusContext.contextEntries.map((entry) => {
      const meta = buildEntryScore(entry, {
        targetPackage,
        matchedFields: []
      });
      return {
        ...toAgentLogPreview(entry, {
          source: "sqlite_db",
          matchedFields: [],
          packageAffinity: meta.packageAffinity,
          suspicionTags: meta.suspicionTags,
          score: meta.score,
          reasons: meta.reasons
        }),
        distanceMs: entry.distanceMs,
        relativePosition: entry.relativePosition
      };
    });
  }

  let fridaResult = null;
  if (fridaLogPath) {
    let fridaQuery = trimmedQuery;
    let fridaClassName = className || "";
    let fridaMethodName = methodName || "";
    let fridaTimeFromMs = timeFromMs;
    let fridaTimeToMs = timeToMs;

    if (focusCandidate) {
      fridaClassName = fridaClassName || focusCandidate.className || "";
      fridaMethodName = fridaMethodName || stripMethodSignature(focusCandidate.methodName) || "";
      const focusWindow = intersectTimeBounds({
        timeFromMs,
        timeToMs,
        focusTimeMs: focusCandidate.timeMs,
        windowMs: resolvedWindowMs
      });
      fridaTimeFromMs = focusWindow.timeFromMs;
      fridaTimeToMs = focusWindow.timeToMs;
      fridaQuery = "";
    }

    fridaResult = queryFridaLogFile({
      filePath: fridaLogPath,
      limit: resolvedFridaLimit,
      query: fridaQuery,
      className: fridaClassName,
      methodName: fridaMethodName,
      timeFrom: fridaTimeFromMs,
      timeTo: fridaTimeToMs
    });

    if (focusCandidate && fridaResult.entries.length === 0 && trimmedQuery) {
      fridaResult = queryFridaLogFile({
        filePath: fridaLogPath,
        limit: resolvedFridaLimit,
        query: trimmedQuery,
        className,
        methodName,
        timeFrom: timeFromMs,
        timeTo: timeToMs
      });
    }
  }

  const fridaEntries = (fridaResult?.entries || []).map((entry) =>
    toAgentFridaPreview(entry, {
      targetPackage,
      query: trimmedQuery,
      className: className || focusCandidate?.className || "",
      methodName: methodName || stripMethodSignature(focusCandidate?.methodName) || ""
    })
  );

  let focusStrategy = "none";
  if (focusEntry) {
    focusStrategy = hasRequestedEntryId ? "requested_entryId" : trimmedQuery ? "highest_scored_search_hit" : "most_recent_sqlite_entry";
  } else if (fridaEntries.length > 0) {
    focusStrategy = "frida_only";
  }

  return {
    source: "agent_log_view",
    targetPackage,
    dbPath,
    fridaLogPath,
    mode,
    filters,
    searchFields,
    focusSelection: {
      strategy: focusStrategy,
      recordId: focusEntry?.recordId || fridaEntries[0]?.recordId || null
    },
    focusEntry,
    indexEntries,
    contextEntries,
    fridaEntries,
    fridaDiagnostics: fridaResult
      ? {
          filters: fridaResult.filters,
          timeFilteringSupported: fridaResult.timeFilteringSupported,
          contractMatchedCount: fridaResult.contractMatchedCount,
          entryCount: fridaResult.entries.length
        }
      : null
  };
}

export function inspectSqliteHookCandidateFile({
  dbPath,
  targetPackage,
  query = "",
  entryId = null,
  fields = null,
  searchLimit = 10,
  timeFrom = null,
  timeTo = null,
  contextWindowMs = 3000,
  limitBefore = 5,
  limitAfter = 5,
  maxHookSuggestions = 5
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (!String(query || "").trim() && (entryId === undefined || entryId === null || entryId === "")) {
    throw new Error("query 和 entryId 至少要提供一个");
  }

  const trimmedQuery = String(query || "").trim();
  let searchResult = null;
  let focusCandidate = null;
  let candidateHits = [];

  if (trimmedQuery) {
    searchResult = searchSqliteHookLogFile({
      dbPath,
      query: trimmedQuery,
      fields: fields || DEFAULT_SEARCH_FIELDS,
      limit: searchLimit,
      timeFrom,
      timeTo,
      targetPackage
    });

    candidateHits = searchResult.hits
      .map((hit) => {
        const meta = buildEntryScore(hit, {
          targetPackage,
          matchedFields: hit.matchedFields || []
        });
        return {
          ...hit,
          ...meta
        };
      })
      .sort((left, right) => right.score - left.score || right.timeMs - left.timeMs);

    if (candidateHits.length === 0 && (entryId === undefined || entryId === null || entryId === "")) {
      return {
        source: "sqlite_db",
        dbPath,
        mode: "query",
        query: trimmedQuery,
        searchFields: fields || DEFAULT_SEARCH_FIELDS,
        focusEntry: null,
        candidateHits: [],
        contextEntries: [],
        staticAnalysisHints: {
          packageName: targetPackage,
          packagePrefixes: [targetPackage],
          primaryTarget: null,
          relatedTargets: [],
          searchKeywords: [trimmedQuery],
          jadxQueries: [
            {
              kind: "text",
              value: trimmedQuery,
              reason: "当前只有原始动态关键词，没有结构化命中"
            }
          ],
          jadxPrompt: `当前未命中 ${trimmedQuery} 的结构化日志，请先缩小时间窗或换一个关键词。`
        },
        jadxTransferPayload: {
          packageName: targetPackage,
          query: trimmedQuery,
          prompt: `当前未命中 ${trimmedQuery} 的结构化日志，请先缩小时间窗或换一个关键词。`,
          primaryTarget: null,
          relatedTargets: [],
          analysisQuestions: [
            "是否需要换一个更接近业务逻辑的关键词？",
            "是否应该先缩小时间窗再搜索？"
          ],
          evidence: {
            focusEntry: null,
            candidateHits: [],
            contextEntries: []
          }
        },
        hookSuggestions: [],
        draftAddCustomHooksArgs: null
      };
    }

    focusCandidate = candidateHits[0] || null;
  }

  if (entryId !== undefined && entryId !== null && entryId !== "") {
    const focusContext = getSqliteHookLogContextFile({
      dbPath,
      entryId,
      windowMs: 0,
      limitBefore: 0,
      limitAfter: 0,
      includeCallStack: true,
      targetPackage
    });
    const meta = buildEntryScore(focusContext.focusEntry, {
      targetPackage,
      matchedFields: []
    });
    focusCandidate = {
      ...focusContext.focusEntry,
      matchedFields: [],
      ...meta
    };
    if (!trimmedQuery) {
      candidateHits = [focusCandidate];
    }
  }

  const focusContext = getSqliteHookLogContextFile({
    dbPath,
    entryId: focusCandidate.id,
    windowMs: contextWindowMs,
    limitBefore,
    limitAfter,
    includeCallStack: true,
    targetPackage
  });

  const focusMeta = {
    score: focusCandidate.score,
    reasons: focusCandidate.reasons || [],
    packageAffinity: focusCandidate.packageAffinity,
    suspicionTags: focusCandidate.suspicionTags || []
  };

  const candidatePreviews = candidateHits.slice(0, searchLimit).map((hit) =>
    toAgentLogPreview(hit, {
      source: "sqlite_db",
      matchedFields: hit.matchedFields || [],
      packageAffinity: hit.packageAffinity,
      suspicionTags: hit.suspicionTags || [],
      score: hit.score,
      reasons: hit.reasons || []
    })
  );

  const contextPreviews = focusContext.contextEntries.map((entry) => {
    const meta = buildEntryScore(entry, {
      targetPackage,
      matchedFields: []
    });
    return {
      ...toAgentLogPreview(entry, {
        source: "sqlite_db",
        packageAffinity: meta.packageAffinity,
        suspicionTags: meta.suspicionTags,
        score: meta.score,
        reasons: meta.reasons
      }),
      distanceMs: entry.distanceMs,
      relativePosition: entry.relativePosition
    };
  });

  const staticAnalysisHints = buildStaticAnalysisHints({
    targetPackage,
    query: trimmedQuery,
    focusEntry: focusContext.focusEntry,
    focusMeta,
    contextEntries: focusContext.contextEntries,
    candidateHits
  });
  const jadxTransferPayload = buildJadxTransferPayload({
    targetPackage,
    query: trimmedQuery,
    focusEntry: focusContext.focusEntry,
    focusMeta,
    candidateHits,
    contextEntries: focusContext.contextEntries,
    staticAnalysisHints
  });

  const hookSuggestions = uniqueBy(
    [
      buildHookSuggestion(
        focusContext.focusEntry,
        "动态焦点命中；请先在 jadx-ai-mcp 中确认真实参数签名"
      ),
      ...focusContext.contextEntries
        .filter(
          (entry) =>
            classifyPackageAffinity(entry.className, targetPackage) === "target_package" && !isSyntheticMethod(entry)
        )
        .map((entry) =>
          buildHookSuggestion(
            entry,
            "来自焦点日志的同时间窗上下文；如果静态分析确认相关，可加入下一轮 hook"
          )
        )
    ].filter(Boolean),
    (entry) => `${entry.className}::${entry.methodName}::${entry.constructor ? "ctor" : "method"}`
  ).slice(0, maxHookSuggestions);

  return {
    source: "sqlite_db",
    dbPath,
    mode: trimmedQuery ? "query" : "entryId",
    query: trimmedQuery || null,
    searchFields: fields || DEFAULT_SEARCH_FIELDS,
    focusEntry: toAgentLogPreview(focusContext.focusEntry, {
      source: "sqlite_db",
      matchedFields: focusCandidate.matchedFields || [],
      packageAffinity: focusMeta.packageAffinity,
      suspicionTags: focusMeta.suspicionTags,
      score: focusMeta.score,
      reasons: focusMeta.reasons
    }),
    candidateHits: candidatePreviews,
    contextEntries: contextPreviews,
    staticAnalysisHints,
    jadxTransferPayload,
    hookSuggestions,
    draftAddCustomHooksArgs:
      hookSuggestions.length > 0
        ? {
            targetPackage,
            hookEntries: hookSuggestions.map((item) => ({
              className: item.className,
              methodName: item.methodName,
              parameterSign: item.parameterSign,
              constructor: item.constructor
            })),
            launchTargetApp: true,
            collectLogs: true,
            note: "parameterSign 当前为空，请先用 jadx-ai-mcp 确认真实签名后再调用 add_custom_hooks。"
          }
        : null
  };
}
