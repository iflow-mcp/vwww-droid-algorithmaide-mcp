import { runAdb, runSu } from "./adb-core.js";

export const ALGORITHM_AIDE_PACKAGE = "com.junge.algorithmAidePro";
export const LSPOSED_CLI = "/data/adb/lspd/bin/cli";
export const DEFAULT_SCOPE_STRATEGY = "adb_root";

const DEFAULT_UI_OPTIONS = {
  managerPackage: "",
  managerActivity: "",
  useNotificationEntry: true,
  moduleLabel: "算法助手",
  scopeLabel: "作用域",
  systemFrameworkLabel: "系统框架",
  requireAsciiIme: true
};

const UI_DUMP_REMOTE = "/sdcard/algorithmaide_lsposed_dump.xml";

function isSearchPlaceholder(text) {
  return text === "搜索…" || text === "搜索...";
}

function decodeXml(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function parseBounds(bounds) {
  const match = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(bounds || "");
  if (!match) return null;
  const [, left, top, right, bottom] = match.map(Number);
  return {
    left,
    top,
    right,
    bottom,
    centerX: Math.floor((left + right) / 2),
    centerY: Math.floor((top + bottom) / 2)
  };
}

function parseUiNodes(xml) {
  const nodes = [];
  const regex = /<node\b([^>]*)\/>/g;
  for (const match of xml.matchAll(regex)) {
    const rawAttrs = match[1];
    const attrs = {};
    for (const attrMatch of rawAttrs.matchAll(/([\w:-]+)="([^"]*)"/g)) {
      attrs[attrMatch[1]] = decodeXml(attrMatch[2]);
    }
    nodes.push({
      ...attrs,
      boundsRect: parseBounds(attrs.bounds)
    });
  }
  return nodes;
}

function dumpUi(serial) {
  runAdb(serial, ["shell", "uiautomator", "dump", UI_DUMP_REMOTE]);
  return runAdb(serial, ["shell", "cat", UI_DUMP_REMOTE]);
}

function tapBounds(serial, boundsRect) {
  runAdb(serial, ["shell", "input", "tap", String(boundsRect.centerX), String(boundsRect.centerY)]);
}

function waitForUi(serial, attempts = 1) {
  let lastXml = "";
  for (let i = 0; i < attempts; i += 1) {
    runAdb(serial, ["shell", "sleep", "1"]);
    lastXml = dumpUi(serial);
  }
  return lastXml;
}

function textOf(node) {
  return `${node.text || ""}\n${node["content-desc"] || ""}`.trim();
}

function includesLabel(node, label) {
  const haystack = textOf(node);
  return Boolean(label) && haystack.includes(label);
}

function findNode(nodes, predicate) {
  return nodes.find(predicate) || null;
}

function findFirstByLabels(nodes, labels) {
  for (const label of labels) {
    const node = findNode(nodes, (candidate) => includesLabel(candidate, label));
    if (node) return node;
  }
  return null;
}

function requireNode(nodes, predicate, message) {
  const node = findNode(nodes, predicate);
  if (!node || !node.boundsRect) {
    throw new Error(message);
  }
  return node;
}

function findCheckboxNear(nodes, anchorNode) {
  if (!anchorNode?.boundsRect) return null;
  const anchor = anchorNode.boundsRect;
  const candidates = nodes.filter(
    (node) =>
      node.class === "android.widget.CheckBox" &&
      node.boundsRect &&
      node.boundsRect.centerX > anchor.centerX &&
      node.boundsRect.centerY >= anchor.top - 80 &&
      node.boundsRect.centerY <= anchor.bottom + 80
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => Math.abs(a.boundsRect.centerY - anchor.centerY) - Math.abs(b.boundsRect.centerY - anchor.centerY));
  return candidates[0];
}

function findSwitchNear(nodes, label) {
  const labelNode = findNode(nodes, (node) => includesLabel(node, label));
  if (!labelNode?.boundsRect) return null;
  const anchor = labelNode.boundsRect;
  const candidates = nodes.filter(
    (node) =>
      node.class === "android.widget.Switch" &&
      node.boundsRect &&
      node.boundsRect.centerX > anchor.centerX &&
      node.boundsRect.centerY >= anchor.top - 80 &&
      node.boundsRect.centerY <= anchor.bottom + 80
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => Math.abs(a.boundsRect.centerY - anchor.centerY) - Math.abs(b.boundsRect.centerY - anchor.centerY));
  return {
    labelNode,
    switchNode: candidates[0]
  };
}

function ensureModuleEnabled(serial, nodes) {
  const matched = findSwitchNear(nodes, "启用模块");
  if (!matched?.switchNode?.boundsRect) {
    throw new Error('模块状态校验失败: 未找到 "启用模块" 开关');
  }
  if (matched.switchNode.checked === "true") {
    return {
      changed: false,
      label: "启用模块",
      bounds: matched.switchNode.bounds,
      checked: true
    };
  }

  tapBounds(serial, matched.switchNode.boundsRect);
  const verifiedNodes = parseUiNodes(waitForUi(serial));
  const verified = findSwitchNear(verifiedNodes, "启用模块");
  if (!verified?.switchNode || verified.switchNode.checked !== "true") {
    throw new Error('模块状态校验失败: "启用模块" 打开后校验失败');
  }
  return {
    changed: true,
    label: "启用模块",
    bounds: verified.switchNode.bounds,
    checked: true
  };
}

function isScopePage(nodes) {
  return nodes.some((node) => includesLabel(node, "启用模块")) && nodes.some((node) => includesLabel(node, "系统框架"));
}

function isModulesListPage(nodes) {
  return nodes.some((node) => includesLabel(node, "模块")) && nodes.some((node) => includesLabel(node, "搜索"));
}

function isOverviewPage(nodes) {
  return nodes.some((node) => includesLabel(node, "已激活")) && nodes.some((node) => includesLabel(node, "LSPosed"));
}

function isSearchState(nodes) {
  return nodes.some((node) => node.class === "android.widget.EditText" && (node.focused === "true" || node.text));
}

function backToStableEntry(serial, initialNodes) {
  let nodes = initialNodes;
  const history = [];

  for (let i = 0; i < 3; i += 1) {
    if (isScopePage(nodes) || isModulesListPage(nodes) || isOverviewPage(nodes)) {
      return { nodes, history };
    }
    history.push({
      step: i + 1,
      state: isSearchState(nodes) ? "search" : "unknown"
    });
    runAdb(serial, ["shell", "input", "keyevent", "KEYCODE_BACK"]);
    nodes = parseUiNodes(waitForUi(serial));
  }

  if (isScopePage(nodes) || isModulesListPage(nodes) || isOverviewPage(nodes)) {
    return { nodes, history };
  }

  throw new Error("LSPosed 页面异常：通知进入后未能返回到稳定入口页");
}

function findModuleMatch(nodes, moduleLabel, modulePackage) {
  return (
    findFirstByLabels(nodes, [`${moduleLabel}Pro`, moduleLabel, modulePackage]) ||
    findNode(
      nodes,
      (node) =>
        includesLabel(node, moduleLabel) ||
        includesLabel(node, `${moduleLabel}Pro`) ||
        includesLabel(node, modulePackage)
    )
  );
}

function searchInCurrentPage(serial, nodes, keyword, failureMessage) {
  const searchButton = requireNode(
    nodes,
    (node) => includesLabel(node, "搜索"),
    "LSPosed 页面异常：未找到搜索入口"
  );
  tapBounds(serial, searchButton.boundsRect);

  let searchNodes = parseUiNodes(waitForUi(serial));
  const searchInput = requireNode(
    searchNodes,
    (node) => node.class === "android.widget.EditText",
    "LSPosed 页面异常：未找到搜索输入框"
  );
  if (searchInput.focused !== "true") {
    throw new Error("LSPosed 页面异常：搜索输入框未聚焦");
  }

  const existingText = isSearchPlaceholder(searchInput.text || "") ? "" : searchInput.text || "";
  if (existingText && existingText !== keyword) {
    const clearNode = findNode(searchNodes, (node) => includesLabel(node, "清除查询"));
    if (clearNode?.boundsRect) {
      tapBounds(serial, clearNode.boundsRect);
      searchNodes = parseUiNodes(waitForUi(serial));
    } else {
      for (let i = 0; i < existingText.length + 4; i += 1) {
        runAdb(serial, ["shell", "input", "keyevent", "KEYCODE_DEL"]);
      }
      searchNodes = parseUiNodes(waitForUi(serial));
      const afterDeleteInput = requireNode(
        searchNodes,
        (node) => node.class === "android.widget.EditText",
        "LSPosed 页面异常：删除旧搜索词后未找到输入框"
      );
      if (afterDeleteInput.text) {
        throw new Error("LSPosed 页面异常：搜索框已有内容但无法清空");
      }
    }
  }

  const refreshedInput = requireNode(
    searchNodes,
    (node) => node.class === "android.widget.EditText",
    "LSPosed 页面异常：清空后未找到搜索输入框"
  );
  const refreshedText = isSearchPlaceholder(refreshedInput.text || "") ? "" : refreshedInput.text || "";
  if (refreshedText !== keyword) {
    runAdb(serial, ["shell", "input", "text", keyword]);
    searchNodes = parseUiNodes(waitForUi(serial));
  }

  const resultNode = findNode(
    searchNodes,
    (node) => includesLabel(node, keyword)
  );
  if (!resultNode?.boundsRect) {
    throw new Error(failureMessage);
  }

  return {
    searchInput: {
      bounds: refreshedInput.bounds
    },
    resultMatch: {
      text: textOf(resultNode),
      bounds: resultNode.bounds
    },
    searchNodes
  };
}

function ensureChecked(serial, nodes, label, failurePrefix) {
  // skip EditText to avoid matching the search input instead of the result list item
  const labelNode = requireNode(
    nodes,
    (node) => includesLabel(node, label) && node.class !== "android.widget.EditText",
    `${failurePrefix}: 未找到 "${label}"`
  );
  const checkbox = findCheckboxNear(nodes, labelNode);
  if (!checkbox?.boundsRect) {
    throw new Error(`${failurePrefix}: 未找到 "${label}" 对应的勾选框`);
  }
  if (checkbox.checked !== "true") {
    tapBounds(serial, checkbox.boundsRect);
    const verifiedNodes = parseUiNodes(dumpUi(serial));
    const verifiedLabelNode = requireNode(
      verifiedNodes,
      (node) => includesLabel(node, label),
      `${failurePrefix}: 勾选后未找到 "${label}"`
    );
    const verifiedCheckbox = findCheckboxNear(verifiedNodes, verifiedLabelNode);
    if (!verifiedCheckbox || verifiedCheckbox.checked !== "true") {
      throw new Error(`${failurePrefix}: "${label}" 勾选后校验失败`);
    }
    return {
      changed: true,
      label,
      bounds: verifiedCheckbox.bounds,
      checked: true
    };
  }
  return {
    changed: false,
    label,
    bounds: checkbox.bounds,
    checked: true
  };
}

function openManagerFromNotification(serial) {
  runAdb(serial, ["shell", "input", "keyevent", "KEYCODE_WAKEUP"]);
  runAdb(serial, ["shell", "input", "keyevent", "KEYCODE_HOME"]);
  runAdb(serial, ["shell", "cmd", "statusbar", "collapse"]);
  runAdb(serial, ["shell", "cmd", "statusbar", "expand-notifications"]);

  const notificationNodes = parseUiNodes(dumpUi(serial));
  const entry =
    findFirstByLabels(notificationNodes, ["点按通知以打开管理器", "LSPosed 已加载", "寄生管理器", "LSPosed"]) || null;
  if (!entry?.boundsRect) {
    throw new Error("通知入口不匹配：未找到 LSPosed/寄生管理器通知");
  }

  tapBounds(serial, entry.boundsRect);

  let managerXml = "";
  for (let i = 0; i < 3; i += 1) {
    managerXml = waitForUi(serial);
    if (managerXml.includes("LSPosed") || managerXml.includes("org.lsposed.manager")) {
      break;
    }
  }
  const managerNodes = parseUiNodes(managerXml);
  const managerReady = managerXml.includes("LSPosed") || managerXml.includes("org.lsposed.manager");
  if (!managerReady) {
    throw new Error("通知入口不匹配：点击通知后未进入 LSPosed/寄生管理器");
  }

  return {
    notificationMatch: {
      text: textOf(entry),
      bounds: entry.bounds
    },
    managerNodes
  };
}

function openModulesTab(serial, nodes) {
  const moduleTab = requireNode(
    nodes,
    (node) => includesLabel(node, "模块"),
    "LSPosed 页面异常：未找到“模块”入口"
  );
  tapBounds(serial, moduleTab.boundsRect);
  return parseUiNodes(waitForUi(serial));
}

function openModuleScopePage(serial, nodes, moduleLabel) {
  if (isScopePage(nodes)) {
    const titleNode = findFirstByLabels(nodes, [`${moduleLabel}Pro`, moduleLabel]);
    return {
      moduleMatch: titleNode
        ? {
            text: textOf(titleNode),
            bounds: titleNode.bounds
          }
        : null,
      scopeEntry: null,
      scopeNodes: nodes
    };
  }

  let pageNodes = nodes;
  let moduleNode = findModuleMatch(pageNodes, moduleLabel, ALGORITHM_AIDE_PACKAGE);
  let moduleSearch = null;
  if (!moduleNode && isModulesListPage(pageNodes)) {
    moduleSearch = searchInCurrentPage(
      serial,
      pageNodes,
      ALGORITHM_AIDE_PACKAGE,
      `LSPosed 页面异常：搜索后未找到模块 "${moduleLabel}"`
    );
    pageNodes = moduleSearch.searchNodes;
    moduleNode = findModuleMatch(pageNodes, moduleLabel, ALGORITHM_AIDE_PACKAGE);
  }
  if (!moduleNode?.boundsRect) {
    throw new Error(`LSPosed 页面异常：未找到模块 "${moduleLabel}"`);
  }
  tapBounds(serial, moduleNode.boundsRect);
  let scopeNodes = parseUiNodes(waitForUi(serial));

  const explicitScopeNode = findNode(scopeNodes, (node) => includesLabel(node, "作用域"));
  if (explicitScopeNode?.boundsRect) {
    tapBounds(serial, explicitScopeNode.boundsRect);
    scopeNodes = parseUiNodes(waitForUi(serial));
  }

  const scopeReady =
    isScopePage(scopeNodes);
  if (!scopeReady) {
    throw new Error("LSPosed 页面异常：未进入算法助手作用域页");
  }

  return {
    moduleSearch,
    moduleMatch: {
      text: textOf(moduleNode),
      bounds: moduleNode.bounds
    },
    scopeEntry: explicitScopeNode
      ? {
          text: textOf(explicitScopeNode),
          bounds: explicitScopeNode.bounds
        }
      : null,
    scopeNodes
  };
}

function searchTargetPackage(serial, nodes, targetPackage) {
  return searchInCurrentPage(serial, nodes, targetPackage, `搜索结果异常：未找到目标包 "${targetPackage}"`);
}

function executeUiAutomationScopeSync({
  serial,
  modulePackage,
  targetPackage,
  includeSystemFramework,
  uiOptions
}) {
  const calibration = {};

  const launch = uiOptions.useNotificationEntry
    ? openManagerFromNotification(serial)
    : (() => {
        throw new Error("当前仅支持通知入口优先的 LSPosed UI 自动化");
      })();
  calibration.notificationEntry = launch.notificationMatch;
  const stabilized = backToStableEntry(serial, launch.managerNodes);
  calibration.backtrack = stabilized.history;

  const entryNodes = stabilized.nodes;
  const scopePage = isScopePage(entryNodes)
    ? openModuleScopePage(serial, entryNodes, uiOptions.moduleLabel || modulePackage)
    : openModuleScopePage(serial, openModulesTab(serial, entryNodes), uiOptions.moduleLabel || modulePackage);
  calibration.moduleSearch = scopePage.moduleSearch;
  calibration.moduleMatch = scopePage.moduleMatch;
  calibration.scopeEntry = scopePage.scopeEntry;

  const selections = [];
  selections.push(ensureModuleEnabled(serial, scopePage.scopeNodes));
  if (includeSystemFramework) {
    selections.push(ensureChecked(serial, scopePage.scopeNodes, uiOptions.systemFrameworkLabel, "系统框架校验失败"));
  }

  const searched = searchTargetPackage(serial, scopePage.scopeNodes, targetPackage);
  calibration.searchInput = searched.searchInput;
  calibration.targetMatch = searched.resultMatch;
  selections.push(ensureChecked(serial, searched.searchNodes, targetPackage, "目标应用勾选失败"));

  return {
    ok: true,
    strategy: "ui_automation",
    modulePackage,
    targetPackage,
    calibration,
    selections
  };
}

function toScopeEntry(packageName, uid) {
  return `${packageName}/${uid}`;
}

export function buildLsposedScopeEntries({ targetPackage, includeSystemFramework = true }) {
  const scopes = [toScopeEntry(targetPackage, 0)];
  if (includeSystemFramework) {
    scopes.unshift(toScopeEntry("android", 1000));
    scopes.unshift(toScopeEntry("system", 1000));
  }
  return scopes;
}

function isInstalled(serial, packageName) {
  try {
    const out = runAdb(serial, ["shell", "pm", "path", packageName]);
    return out.includes(`package:${packageName}`) || out.includes("package:");
  } catch {
    return false;
  }
}

function buildCliScopeSyncPlan({ modulePackage, targetPackage, includeSystemFramework }) {
  const scopes = buildLsposedScopeEntries({ targetPackage, includeSystemFramework });
  const executed = [
    `su: test -x ${LSPOSED_CLI}`,
    `su: ${LSPOSED_CLI} status`,
    `su: ${LSPOSED_CLI} scope set -i -s ${modulePackage} ${scopes.join(" ")}`,
    `su: ${LSPOSED_CLI} modules set -i -e ${modulePackage}`,
    `su: ${LSPOSED_CLI} scope ls ${modulePackage}`,
    `su: ${LSPOSED_CLI} modules ls -e`
  ];

  return {
    backend: "lsposed_cli",
    scopes,
    executed
  };
}

function executeCliScopeSync({
  serial,
  modulePackage,
  targetPackage,
  includeSystemFramework,
  dryRun,
  prerequisites,
  strategy
}) {
  const plan = buildCliScopeSyncPlan({
    modulePackage,
    targetPackage,
    includeSystemFramework
  });

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      strategy,
      backend: plan.backend,
      modulePackage,
      targetPackage,
      prerequisites,
      scopes: plan.scopes,
      executed: plan.executed
    };
  }

  try {
    runSu(serial, `test -x ${LSPOSED_CLI}`);
    const status = runSu(serial, `${LSPOSED_CLI} status`);
    runSu(serial, `${LSPOSED_CLI} scope set -i -s ${modulePackage} ${plan.scopes.join(" ")}`);
    runSu(serial, `${LSPOSED_CLI} modules set -i -e ${modulePackage}`);
    const scopeList = runSu(serial, `${LSPOSED_CLI} scope ls ${modulePackage}`);
    const enabledModules = runSu(serial, `${LSPOSED_CLI} modules ls -e`);

    return {
      ok: true,
      strategy,
      backend: plan.backend,
      modulePackage,
      targetPackage,
      prerequisites,
      scopes: plan.scopes,
      verification: {
        status,
        scopeList,
        enabledModules
      },
      executed: plan.executed
    };
  } catch (error) {
    const message = error?.message || String(error);
    throw new Error(`LSPosed CLI 调用失败。原始错误: ${message}`);
  }
}

function buildUiAutomationPlan({
  modulePackage,
  targetPackage,
  includeSystemFramework,
  managerPackage,
  managerActivity,
  useNotificationEntry,
  moduleLabel,
  scopeLabel,
  systemFrameworkLabel,
  requireAsciiIme
}) {
  const launchTarget = useNotificationEntry
    ? "adb shell cmd statusbar expand-notifications -> click LSPosed/寄生管理器通知进入"
    : managerPackage
      ? managerActivity
        ? `adb shell am start -n ${managerPackage}/${managerActivity}`
        : `adb shell monkey -p ${managerPackage} -c android.intent.category.LAUNCHER 1`
      : "adb shell monkey -p <lsposed-manager-package> -c android.intent.category.LAUNCHER 1";

  const steps = [
    `open LSPosed manager -> ${launchTarget}`,
    `uiautomator dump current screen and locate module "${moduleLabel || modulePackage}"`,
    `adb shell input tap <module-center-x> <module-center-y>`,
    `uiautomator dump and locate scope entry "${scopeLabel}"`,
    `adb shell input tap <scope-center-x> <scope-center-y>`,
    requireAsciiIme
      ? "assert current IME supports stable ADB text injection; if not, stop immediately and ask user to switch to an ASCII-friendly IME"
      : "use current IME as-is"
  ];

  if (includeSystemFramework) {
    steps.push(`uiautomator dump and toggle "${systemFrameworkLabel}"`);
  }

  steps.push(`uiautomator dump and toggle target package "${targetPackage}"`);
  steps.push(`uiautomator dump again to verify selected entries remain visible`);

  return {
    strategy: "ui_automation",
    managerPackage: managerPackage || null,
    managerActivity: managerActivity || null,
    selectors: {
      moduleLabel,
      scopeLabel,
      systemFrameworkLabel,
      targetPackage,
      useNotificationEntry,
      requireAsciiIme
    },
    steps,
    calibrationHints: {
      notificationText: ["LSPosed 已加载", "点按通知以打开管理器", "寄生管理器"],
      moduleText: [moduleLabel, `${moduleLabel}Pro`],
      scopeMode: "prefer direct scope page if explicit scope entry is absent",
      searchText: targetPackage
    }
  };
}

export function checkHookPrerequisites({
  serial,
  modulePackage = ALGORITHM_AIDE_PACKAGE,
  targetPackage,
  scopeStrategy = DEFAULT_SCOPE_STRATEGY,
  uiOptions = {}
}) {
  const checks = [];
  const ui = { ...DEFAULT_UI_OPTIONS, ...uiOptions };

  const adbState = runAdb(serial, ["get-state"]);
  checks.push({ name: "adb", ok: adbState === "device", detail: adbState });

  const suIdentity = runSu(serial, "id");
  checks.push({ name: "root", ok: /uid=0\b/.test(suIdentity), detail: suIdentity });

  const moduleInstalled = isInstalled(serial, modulePackage);
  checks.push({ name: "algorithm_aide_installed", ok: moduleInstalled, detail: modulePackage });

  if (targetPackage) {
    const targetInstalled = isInstalled(serial, targetPackage);
    checks.push({ name: "target_installed", ok: targetInstalled, detail: targetPackage });
  }

  if (scopeStrategy === "cli" || scopeStrategy === "adb_root") {
    let cliStatus = "";
    let cliOk = false;
    try {
      runSu(serial, `test -x ${LSPOSED_CLI}`);
      cliStatus = runSu(serial, `${LSPOSED_CLI} status`);
      cliOk = true;
    } catch (error) {
      cliStatus = error?.message || String(error);
    }
    checks.push({
      name: scopeStrategy === "adb_root" ? "lsposed_adb_backend" : "lsposed_cli",
      ok: cliOk,
      detail: cliStatus
    });
  } else {
    checks.push({
      name: "lsposed_ui_automation",
      ok: true,
      detail: "requires manager package/activity/selectors supplied by caller or project preset"
    });
    if (ui.requireAsciiIme) {
      const currentIme = runAdb(serial, ["shell", "settings", "get", "secure", "default_input_method"]);
      const imeOk = /latin|adbkeyboard|fastinputime/i.test(currentIme);
      checks.push({
        name: "ascii_friendly_ime",
        ok: imeOk,
        detail: currentIme
      });
    }
  }

  const ok = checks.every((item) => item.ok);
  if (!ok) {
    const failed = checks
      .filter((item) => !item.ok)
      .map((item) => `${item.name}: ${item.detail}`)
      .join("; ");
    throw new Error(`前置校验失败: ${failed}`);
  }

  return {
    ok: true,
    modulePackage,
    targetPackage: targetPackage || null,
    scopeStrategy,
    checks
  };
}

export function syncLsposedModuleScope({
  serial,
  modulePackage = ALGORITHM_AIDE_PACKAGE,
  targetPackage,
  includeSystemFramework = true,
  scopeStrategy = DEFAULT_SCOPE_STRATEGY,
  dryRun = false,
  uiOptions = {}
}) {
  if (!targetPackage) throw new Error("targetPackage 不能为空");

  const ui = { ...DEFAULT_UI_OPTIONS, ...uiOptions };
  const prerequisites = dryRun
    ? {
        ok: true,
        dryRun: true,
        scopeStrategy,
        checks: [
          { name: "adb", ok: true, detail: "planned" },
          { name: "root", ok: true, detail: "planned" },
          { name: "algorithm_aide_installed", ok: true, detail: modulePackage },
          { name: "target_installed", ok: true, detail: targetPackage }
        ]
      }
    : checkHookPrerequisites({ serial, modulePackage, targetPackage, scopeStrategy, uiOptions: ui });

  if (scopeStrategy === "cli" || scopeStrategy === "adb_root") {
    return executeCliScopeSync({
      serial,
      modulePackage,
      targetPackage,
      includeSystemFramework,
      dryRun,
      prerequisites,
      strategy: scopeStrategy
    });
  }

  const plan = buildUiAutomationPlan({
    modulePackage,
    targetPackage,
    includeSystemFramework,
    managerPackage: ui.managerPackage,
    managerActivity: ui.managerActivity,
    useNotificationEntry: ui.useNotificationEntry,
    moduleLabel: ui.moduleLabel,
    scopeLabel: ui.scopeLabel,
    systemFrameworkLabel: ui.systemFrameworkLabel,
    requireAsciiIme: ui.requireAsciiIme
  });

  if (!dryRun) {
    const executed = executeUiAutomationScopeSync({
      serial,
      modulePackage,
      targetPackage,
      includeSystemFramework,
      uiOptions: ui
    });
    return {
      ok: true,
      strategy: "ui_automation",
      modulePackage,
      targetPackage,
      includeSystemFramework,
      prerequisites,
      uiAutomation: plan,
      execution: executed
    };
  }

  return {
    ok: true,
    dryRun: true,
    strategy: "ui_automation",
    modulePackage,
    targetPackage,
    prerequisites,
    includeSystemFramework,
    uiAutomation: plan
  };
}
