function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item));
}

export function withDefaultEnvelope(payload = {}) {
  const merged = {
    plannedActions: [],
    executedActions: [],
    artifacts: {},
    verification: {},
    warnings: [],
    nextSuggestedStep: null,
    ...(isPlainObject(payload) ? payload : {})
  };

  return {
    ...merged,
    plannedActions: toStringArray(merged.plannedActions),
    executedActions: toStringArray(merged.executedActions),
    artifacts: isPlainObject(merged.artifacts) ? merged.artifacts : {},
    verification: isPlainObject(merged.verification) ? merged.verification : {},
    warnings: toStringArray(merged.warnings),
    nextSuggestedStep:
      merged.nextSuggestedStep === undefined || merged.nextSuggestedStep === null
        ? null
        : String(merged.nextSuggestedStep)
  };
}

export function validateStableEnvelope(value) {
  const issues = [];
  if (!isPlainObject(value)) {
    issues.push("result 必须是 object");
    return {
      ok: false,
      issues
    };
  }

  if (!Array.isArray(value.plannedActions)) issues.push("plannedActions 必须是 array");
  if (!Array.isArray(value.executedActions)) issues.push("executedActions 必须是 array");
  if (!isPlainObject(value.artifacts)) issues.push("artifacts 必须是 object");
  if (!isPlainObject(value.verification)) issues.push("verification 必须是 object");
  if (!Array.isArray(value.warnings)) issues.push("warnings 必须是 array");
  if (!(typeof value.nextSuggestedStep === "string" || value.nextSuggestedStep === null)) {
    issues.push("nextSuggestedStep 必须是 string|null");
  }

  return {
    ok: issues.length === 0,
    issues
  };
}

export function assertStableEnvelope(value, label = "result") {
  const validation = validateStableEnvelope(value);
  if (!validation.ok) {
    throw new Error(`${label} stable envelope 校验失败: ${validation.issues.join("; ")}`);
  }
  return value;
}

export function stableJson(value) {
  return JSON.stringify(value);
}

export function maybeParseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
