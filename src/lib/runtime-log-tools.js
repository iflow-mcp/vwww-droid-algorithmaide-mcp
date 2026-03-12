import { mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { runAdb } from "./adb-core.js";
import {
  listRemoteGlob,
  listRuntimeLogSources,
  remoteFileExists
} from "./device-facts.js";
import {
  getSqliteHookLogContextFile,
  inspectSqliteHookCandidateFile,
  queryAgentLogViewFile,
  queryFridaLogFile,
  querySqliteHookLogFile,
  searchSqliteHookLogFile
} from "./hook-logs.js";
import { withDefaultEnvelope } from "./result-envelope.js";

export function collectRuntimeLogs({
  serial,
  targetPackage,
  outputDir = ".tmp/device-logs",
  sources = null,
  newestHookOnly = true,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const resolvedOutputDir = resolve(outputDir);
  const requested = Array.isArray(sources) && sources.length > 0 ? sources : null;
  const sourceDefs = listRuntimeLogSources({ targetPackage }).filter((item) => !requested || requested.includes(item.id));
  const pulled = [];
  const discovered = [];

  if (!dryRun) {
    mkdirSync(resolvedOutputDir, { recursive: true });
  }

  for (const source of sourceDefs) {
    if (source.type === "glob") {
      const files = dryRun ? [source.remote] : listRemoteGlob(serial, source.remote);
      const selected = newestHookOnly ? files.slice(0, 1) : files;
      discovered.push({ ...source, matches: files });
      for (const remote of selected) {
        const local = join(resolvedOutputDir, basename(remote));
        if (!dryRun) {
          runAdb(serial, ["pull", remote, local]);
        }
        pulled.push({ sourceId: source.id, remote, local });
      }
      continue;
    }

    const exists = dryRun ? null : remoteFileExists(serial, source.remote);
    discovered.push({ ...source, exists });
    if (dryRun || exists) {
      const local = join(resolvedOutputDir, basename(source.remote));
      if (!dryRun) {
        runAdb(serial, ["pull", source.remote, local]);
      }
      pulled.push({ sourceId: source.id, remote: source.remote, local });
    }
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions: sourceDefs.map((item) => `collect ${item.id} from ${item.remote}`),
    executedActions: dryRun ? [] : pulled.map((item) => `adb pull ${item.remote} ${item.local}`),
    artifacts: {
      outputDir: resolvedOutputDir,
      pulled
    },
    verification: {
      discovered
    },
    nextSuggestedStep: "Inspect sqlite_db and frida_runtime_log first; legacy exports are secondary."
  });
}

export function queryHookLogs({
  serial,
  targetPackage,
  outputDir = ".tmp/device-logs/query-hook-logs",
  limit = 20,
  className = "",
  methodName = "",
  timeFrom = null,
  timeTo = null,
  includeCallStack = false,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const filters = {
    limit,
    className: className || null,
    methodName: methodName || null,
    timeFrom: timeFrom || null,
    timeTo: timeTo || null,
    includeCallStack
  };
  const logPull = collectRuntimeLogs({
    serial,
    targetPackage,
    outputDir,
    sources: ["sqlite_db", "frida_runtime_log"],
    newestHookOnly: true,
    dryRun
  });
  const plannedActions = [
    ...logPull.plannedActions,
    "query sqlite_db",
    "query frida_runtime_log"
  ];

  if (dryRun) {
    return withDefaultEnvelope({
      ok: true,
      dryRun: true,
      plannedActions,
      executedActions: [],
      artifacts: {
        outputDir: resolve(outputDir),
        filters,
        requestedSources: ["sqlite_db", "frida_runtime_log"]
      },
      verification: {},
      warnings: [],
      nextSuggestedStep: "Run on device to pull algorithmAidePro.db and frida.log, then query recent records."
    });
  }

  const pulled = logPull.artifacts?.pulled || [];
  const sqliteDb = pulled.find((item) => item.sourceId === "sqlite_db") || null;
  const fridaLog = pulled.find((item) => item.sourceId === "frida_runtime_log") || null;
  const warnings = [];
  const executedActions = [...logPull.executedActions];
  let sqliteResult = null;
  let fridaResult = null;

  if (sqliteDb?.local) {
    sqliteResult = querySqliteHookLogFile({
      dbPath: sqliteDb.local,
      limit,
      className,
      methodName,
      timeFrom,
      timeTo,
      includeCallStack,
      targetPackage
    });
    executedActions.push(`query sqlite_db ${sqliteDb.local}`);
  } else {
    warnings.push("未发现 sqlite_db，无法返回结构化 hook 日志。");
  }

  if (fridaLog?.local) {
    fridaResult = queryFridaLogFile({
      filePath: fridaLog.local,
      limit,
      className,
      methodName,
      timeFrom,
      timeTo
    });
    executedActions.push(`query frida_runtime_log ${fridaLog.local}`);
    if ((timeFrom || timeTo) && fridaResult.timeFilteringSupported !== true) {
      warnings.push("frida.log 当前行格式不带时间戳；timeFrom/timeTo 仅对 sqlite_db 查询生效。");
    }
  } else {
    warnings.push("未发现 frida_runtime_log，无法返回 Frida 文本日志。");
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions,
    executedActions,
    artifacts: {
      outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
      pulled,
      filters,
      sqlite: sqliteResult,
      frida: fridaResult
    },
    verification: {
      sqliteEntryCount: sqliteResult?.entries.length || 0,
      fridaEntryCount: fridaResult?.entries.length || 0
    },
    warnings,
    nextSuggestedStep: "Tighten class/method/time filters or inspect the pulled DB and frida.log directly."
  });
}

export function queryAgentLogs({
  serial,
  targetPackage,
  query = "",
  entryId = null,
  fields = null,
  outputDir = ".tmp/device-logs/query-agent-logs",
  limit = 10,
  className = "",
  methodName = "",
  timeFrom = null,
  timeTo = null,
  contextWindowMs = 3000,
  limitBefore = 5,
  limitAfter = 5,
  fridaLimit = 10,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const filters = {
    query: String(query || "").trim() || null,
    entryId: entryId ?? null,
    fields: Array.isArray(fields) && fields.length > 0 ? fields : ["className", "methodName", "details", "callStack"],
    limit,
    className: className || null,
    methodName: methodName || null,
    timeFrom: timeFrom || null,
    timeTo: timeTo || null,
    contextWindowMs,
    limitBefore,
    limitAfter,
    fridaLimit
  };
  const logPull = collectRuntimeLogs({
    serial,
    targetPackage,
    outputDir,
    sources: ["sqlite_db", "frida_runtime_log"],
    newestHookOnly: true,
    dryRun
  });
  const plannedActions = [...logPull.plannedActions, "build agent-friendly log view"];

  if (dryRun) {
    return withDefaultEnvelope({
      ok: true,
      dryRun: true,
      plannedActions,
      executedActions: [],
      artifacts: {
        outputDir: resolve(outputDir),
        filters,
        requestedSources: ["sqlite_db", "frida_runtime_log"]
      },
      verification: {},
      warnings: [],
      nextSuggestedStep:
        "Run on device to pull algorithmAidePro.db and frida.log, then unify short sqlite hits, short context, and short Frida supplements."
    });
  }

  const pulled = logPull.artifacts?.pulled || [];
  const sqliteDb = pulled.find((item) => item.sourceId === "sqlite_db") || null;
  const fridaLog = pulled.find((item) => item.sourceId === "frida_runtime_log") || null;
  const executedActions = [...logPull.executedActions];
  const warnings = [];

  const agentLogView = queryAgentLogViewFile({
    dbPath: sqliteDb?.local || null,
    fridaLogPath: fridaLog?.local || null,
    targetPackage,
    query,
    entryId,
    fields,
    limit,
    className,
    methodName,
    timeFrom,
    timeTo,
    contextWindowMs,
    limitBefore,
    limitAfter,
    fridaLimit
  });
  executedActions.push("build agent-friendly log view");

  if (!sqliteDb?.local) {
    warnings.push("未发现 sqlite_db，统一视图当前只返回 frida.log 补充面。");
  }
  if (!fridaLog?.local) {
    warnings.push("未发现 frida_runtime_log，统一视图当前不包含 Frida 补充日志。");
  } else if ((timeFrom || timeTo) && agentLogView.fridaDiagnostics?.timeFilteringSupported !== true) {
    warnings.push("frida.log 当前行格式不带时间戳；timeFrom/timeTo 仅对 sqlite_db 查询稳定生效。");
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions,
    executedActions,
    artifacts: {
      outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
      pulled,
      filters,
      agentLogView
    },
    verification: {
      indexCount: agentLogView.indexEntries.length,
      contextCount: agentLogView.contextEntries.length,
      fridaCount: agentLogView.fridaEntries.length
    },
    warnings,
    nextSuggestedStep: agentLogView.focusEntry
      ? "If the focus entry looks relevant, send it to inspect_hook_candidate or turn the confirmed method into add_custom_hooks."
      : "Loosen the query/time filters or reproduce the target flow to generate more structured logs."
  });
}

export function searchHookLogs({
  serial,
  targetPackage,
  query,
  fields = null,
  outputDir = ".tmp/device-logs/search-hook-logs",
  limit = 20,
  timeFrom = null,
  timeTo = null,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (!String(query || "").trim()) throw new Error("query 不能为空");

  const filters = {
    query: String(query).trim(),
    fields: Array.isArray(fields) && fields.length > 0 ? fields : ["className", "methodName", "details", "callStack"],
    limit,
    timeFrom: timeFrom || null,
    timeTo: timeTo || null
  };
  const logPull = collectRuntimeLogs({
    serial,
    targetPackage,
    outputDir,
    sources: ["sqlite_db"],
    newestHookOnly: true,
    dryRun
  });
  const plannedActions = [...logPull.plannedActions, "search sqlite_db"];

  if (dryRun) {
    return withDefaultEnvelope({
      ok: true,
      dryRun: true,
      plannedActions,
      executedActions: [],
      artifacts: {
        outputDir: resolve(outputDir),
        filters
      },
      verification: {},
      warnings: [],
      nextSuggestedStep: "Run on device to pull algorithmAidePro.db, then search by keyword across class/method/details/callStack."
    });
  }

  const sqliteDb = (logPull.artifacts?.pulled || []).find((item) => item.sourceId === "sqlite_db") || null;
  if (!sqliteDb?.local) {
    return withDefaultEnvelope({
      ok: true,
      plannedActions,
      executedActions: [...logPull.executedActions],
      artifacts: {
        outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
        filters,
        sqlite: null
      },
      verification: {
        hitCount: 0
      },
      warnings: ["未发现 sqlite_db，无法执行结构化日志搜索。"],
      nextSuggestedStep: "Confirm the target app has already produced algorithmAidePro.db logs."
    });
  }

  const sqlite = searchSqliteHookLogFile({
    dbPath: sqliteDb.local,
    query,
    fields,
    limit,
    timeFrom,
    timeTo,
    targetPackage
  });

  return withDefaultEnvelope({
    ok: true,
    plannedActions,
    executedActions: [...logPull.executedActions, `search sqlite_db ${sqliteDb.local}`],
    artifacts: {
      outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
      filters,
      sqlite
    },
    verification: {
      hitCount: sqlite.hits.length
    },
    warnings: [],
    nextSuggestedStep: sqlite.hits.length > 0 ? "Pick an entryId and call get_hook_log_context." : "Try a different keyword or narrow the time window."
  });
}

export function getHookLogContext({
  serial,
  targetPackage,
  entryId,
  outputDir = ".tmp/device-logs/hook-log-context",
  windowMs = 3000,
  limitBefore = 10,
  limitAfter = 10,
  includeCallStack = false,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (entryId === undefined || entryId === null || entryId === "") throw new Error("entryId 不能为空");

  const filters = {
    entryId,
    windowMs,
    limitBefore,
    limitAfter,
    includeCallStack
  };
  const logPull = collectRuntimeLogs({
    serial,
    targetPackage,
    outputDir,
    sources: ["sqlite_db"],
    newestHookOnly: true,
    dryRun
  });
  const plannedActions = [...logPull.plannedActions, "load sqlite context"];

  if (dryRun) {
    return withDefaultEnvelope({
      ok: true,
      dryRun: true,
      plannedActions,
      executedActions: [],
      artifacts: {
        outputDir: resolve(outputDir),
        filters
      },
      verification: {},
      warnings: [],
      nextSuggestedStep: "Run on device to pull algorithmAidePro.db, then expand one entryId into a short time-window context."
    });
  }

  const sqliteDb = (logPull.artifacts?.pulled || []).find((item) => item.sourceId === "sqlite_db") || null;
  if (!sqliteDb?.local) {
    return withDefaultEnvelope({
      ok: true,
      plannedActions,
      executedActions: [...logPull.executedActions],
      artifacts: {
        outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
        filters,
        sqlite: null
      },
      verification: {
        contextCount: 0
      },
      warnings: ["未发现 sqlite_db，无法展开日志上下文。"],
      nextSuggestedStep: "Confirm the target app has already produced algorithmAidePro.db logs."
    });
  }

  const sqlite = getSqliteHookLogContextFile({
    dbPath: sqliteDb.local,
    entryId,
    windowMs,
    limitBefore,
    limitAfter,
    includeCallStack,
    targetPackage
  });

  return withDefaultEnvelope({
    ok: true,
    plannedActions,
    executedActions: [...logPull.executedActions, `load sqlite context ${sqliteDb.local} entryId=${entryId}`],
    artifacts: {
      outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
      filters,
      sqlite
    },
    verification: {
      contextCount: sqlite.contextEntries.length
    },
    warnings: [],
    nextSuggestedStep: "Use the focus entry and nearby rows to decide whether this point is business-relevant enough for another hook."
  });
}

export function inspectHookCandidate({
  serial,
  targetPackage,
  query = "",
  entryId = null,
  fields = null,
  outputDir = ".tmp/device-logs/inspect-hook-candidate",
  searchLimit = 10,
  timeFrom = null,
  timeTo = null,
  contextWindowMs = 3000,
  limitBefore = 5,
  limitAfter = 5,
  maxHookSuggestions = 5,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");
  if (!String(query || "").trim() && (entryId === undefined || entryId === null || entryId === "")) {
    throw new Error("query 和 entryId 至少要提供一个");
  }

  const filters = {
    query: String(query || "").trim() || null,
    entryId: entryId ?? null,
    fields: Array.isArray(fields) && fields.length > 0 ? fields : ["className", "methodName", "details", "callStack"],
    searchLimit,
    timeFrom: timeFrom || null,
    timeTo: timeTo || null,
    contextWindowMs,
    limitBefore,
    limitAfter,
    maxHookSuggestions
  };
  const logPull = collectRuntimeLogs({
    serial,
    targetPackage,
    outputDir,
    sources: ["sqlite_db"],
    newestHookOnly: true,
    dryRun
  });
  const plannedActions = [...logPull.plannedActions, "inspect sqlite candidate"];

  if (dryRun) {
    return withDefaultEnvelope({
      ok: true,
      dryRun: true,
      plannedActions,
      executedActions: [],
      artifacts: {
        outputDir: resolve(outputDir),
        filters
      },
      verification: {},
      warnings: [],
      nextSuggestedStep: "Run on device to pull algorithmAidePro.db, then summarize one candidate into dynamic hits, context, jadx hints, and draft hook suggestions."
    });
  }

  const sqliteDb = (logPull.artifacts?.pulled || []).find((item) => item.sourceId === "sqlite_db") || null;
  if (!sqliteDb?.local) {
    return withDefaultEnvelope({
      ok: true,
      plannedActions,
      executedActions: [...logPull.executedActions],
      artifacts: {
        outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
        filters,
        inspection: null
      },
      verification: {
        hitCount: 0,
        contextCount: 0,
        hookSuggestionCount: 0
      },
      warnings: ["未发现 sqlite_db，无法做候选点联动分析。"],
      nextSuggestedStep: "Confirm the target app has already produced algorithmAidePro.db logs."
    });
  }

  const inspection = inspectSqliteHookCandidateFile({
    dbPath: sqliteDb.local,
    targetPackage,
    query,
    entryId,
    fields,
    searchLimit,
    timeFrom,
    timeTo,
    contextWindowMs,
    limitBefore,
    limitAfter,
    maxHookSuggestions
  });

  const warnings = [];
  if (inspection.focusEntry?.packageAffinity === "framework") {
    warnings.push("当前焦点更像框架层；建议优先用 staticAnalysisHints.relatedTargets 回溯到目标包代码。");
  }
  if ((inspection.hookSuggestions || []).some((item) => item.requiresSignatureConfirmation === true)) {
    warnings.push("hookSuggestions 还是草案；调用 add_custom_hooks 前请先用 jadx-ai-mcp 确认 parameterSign。");
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions,
    executedActions: [...logPull.executedActions, `inspect sqlite candidate ${sqliteDb.local}`],
    artifacts: {
      outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
      filters,
      inspection
    },
    verification: {
      hitCount: inspection.candidateHits.length,
      contextCount: inspection.contextEntries.length,
      hookSuggestionCount: inspection.hookSuggestions.length
    },
    warnings,
    nextSuggestedStep:
      "Send staticAnalysisHints.jadxQueries or staticAnalysisHints.jadxPrompt to jadx-ai-mcp, then turn the confirmed signatures into add_custom_hooks."
  });
}

export function queryFridaLogs({
  serial,
  targetPackage,
  outputDir = ".tmp/device-logs/query-frida-logs",
  limit = 20,
  query = "",
  className = "",
  methodName = "",
  timeFrom = null,
  timeTo = null,
  dryRun = false
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const filters = {
    limit,
    query: query || null,
    className: className || null,
    methodName: methodName || null,
    timeFrom: timeFrom || null,
    timeTo: timeTo || null
  };
  const logPull = collectRuntimeLogs({
    serial,
    targetPackage,
    outputDir,
    sources: ["frida_runtime_log"],
    newestHookOnly: true,
    dryRun
  });
  const plannedActions = [...logPull.plannedActions, "query frida_runtime_log"];

  if (dryRun) {
    return withDefaultEnvelope({
      ok: true,
      dryRun: true,
      plannedActions,
      executedActions: [],
      artifacts: {
        outputDir: resolve(outputDir),
        filters
      },
      verification: {},
      warnings: [],
      nextSuggestedStep: "Run on device to pull frida.log, then inspect a short keyword/time slice."
    });
  }

  const fridaLog = (logPull.artifacts?.pulled || []).find((item) => item.sourceId === "frida_runtime_log") || null;
  if (!fridaLog?.local) {
    return withDefaultEnvelope({
      ok: true,
      plannedActions,
      executedActions: [...logPull.executedActions],
      artifacts: {
        outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
        filters,
        frida: null
      },
      verification: {
        entryCount: 0
      },
      warnings: ["未发现 frida_runtime_log，无法查看 Frida 日志。"],
      nextSuggestedStep: "Inject or enable a Frida script first, then reproduce the target flow."
    });
  }

  const frida = queryFridaLogFile({
    filePath: fridaLog.local,
    limit,
    query,
    className,
    methodName,
    timeFrom,
    timeTo
  });
  const warnings = [];
  if ((timeFrom || timeTo) && frida.timeFilteringSupported !== true) {
    warnings.push("frida.log 当前行格式不带时间戳；timeFrom/timeTo 仅在日志行自带时间字段时生效。");
  }

  return withDefaultEnvelope({
    ok: true,
    plannedActions,
    executedActions: [...logPull.executedActions, `query frida_runtime_log ${fridaLog.local}`],
    artifacts: {
      outputDir: logPull.artifacts?.outputDir || resolve(outputDir),
      filters,
      frida
    },
    verification: {
      entryCount: frida.entries.length
    },
    warnings,
    nextSuggestedStep: "Use frida.log only as supplemental evidence; prefer structured sqlite hits for the main decision loop."
  });
}
