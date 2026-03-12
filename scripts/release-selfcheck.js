#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { TOOL_DEFINITIONS, executeTool } from "../src/tools.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function readText(relPath) {
  return readFileSync(resolve(ROOT, relPath), "utf8");
}

function uniqueSorted(items) {
  return [...new Set(items)].sort();
}

function parseTableTools(markdown) {
  const names = [];
  const regex = /^\|\s*`([^`]+)`\s*\|/gm;
  let match = regex.exec(markdown);
  while (match) {
    names.push(match[1]);
    match = regex.exec(markdown);
  }
  return uniqueSorted(names);
}

function parseReadmeToolGroupTools(markdown) {
  const start = markdown.indexOf("## Tool Groups");
  const end = markdown.indexOf("## Minimal Verified Loop");
  const slice = start >= 0 && end > start ? markdown.slice(start, end) : "";
  const names = [];
  const regex = /^-\s+`([^`]+)`$/gm;
  let match = regex.exec(slice);
  while (match) {
    names.push(match[1]);
    match = regex.exec(slice);
  }
  return uniqueSorted(names);
}

function parseToolJsonExamples(markdown) {
  const items = [];
  const regex = /Tool:\s*`([^`]+)`[\s\S]*?```json\s*([\s\S]*?)```/g;
  let match = regex.exec(markdown);
  while (match) {
    const toolName = match[1];
    const rawJson = match[2].trim();
    try {
      items.push({
        toolName,
        args: JSON.parse(rawJson),
        parseError: null
      });
    } catch (error) {
      items.push({
        toolName,
        args: null,
        parseError: error?.message || String(error)
      });
    }
    match = regex.exec(markdown);
  }
  return items;
}

function parseBashCommands(markdown) {
  const commands = [];
  const blockRegex = /```bash\s*([\s\S]*?)```/g;
  let block = blockRegex.exec(markdown);
  while (block) {
    const lines = block[1]
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    commands.push(...lines);
    block = blockRegex.exec(markdown);
  }
  return commands;
}

function diffSets(expected, actual) {
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  return {
    missing: expected.filter((item) => !actualSet.has(item)),
    extra: actual.filter((item) => !expectedSet.has(item))
  };
}

function asCheck(name, ok, detail = {}) {
  return {
    name,
    ok,
    detail
  };
}

function hasStableEnvelope(result) {
  return (
    result &&
    Array.isArray(result.plannedActions) &&
    Array.isArray(result.executedActions) &&
    result.artifacts &&
    typeof result.artifacts === "object" &&
    result.verification &&
    typeof result.verification === "object" &&
    Array.isArray(result.warnings) &&
    Object.prototype.hasOwnProperty.call(result, "nextSuggestedStep")
  );
}

function runReleaseSelfcheck() {
  const startedAt = new Date().toISOString();
  const checks = [];

  const toolsFromSource = uniqueSorted(TOOL_DEFINITIONS.map((tool) => tool.name));
  const toolContractsDoc = readText("docs/tool-contracts.md");
  const readmeDoc = readText("README.md");
  const gettingStartedDoc = readText("docs/getting-started.md");
  const examplesReadme = readText("examples/README.md");
  const examplesEnable = readText("examples/enable-target-package.md");
  const examplesHooks = readText("examples/add-custom-hooks.md");
  const examplesFrida = readText("examples/replace-frida-script.md");
  const examplesLogs = readText("examples/query-logs.md");
  const packageJson = JSON.parse(readText("package.json"));

  const toolsFromToolContracts = parseTableTools(toolContractsDoc);
  const toolContractsDiff = diffSets(toolsFromSource, toolsFromToolContracts);
  const hasReadmeToolGroupsSection =
    readmeDoc.includes("## Tool Groups") && readmeDoc.includes("## Minimal Verified Loop");

  checks.push(
    asCheck("tool_contracts_match_source", toolContractsDiff.missing.length === 0 && toolContractsDiff.extra.length === 0, {
      sourceCount: toolsFromSource.length,
      docCount: toolsFromToolContracts.length,
      missingInDoc: toolContractsDiff.missing,
      extraInDoc: toolContractsDiff.extra
    })
  );
  if (hasReadmeToolGroupsSection) {
    const toolsFromReadmeGroups = parseReadmeToolGroupTools(readmeDoc);
    const readmeGroupDiff = diffSets(toolsFromSource, toolsFromReadmeGroups);
    checks.push(
      asCheck("readme_tool_groups_match_source", readmeGroupDiff.missing.length === 0 && readmeGroupDiff.extra.length === 0, {
        sourceCount: toolsFromSource.length,
        readmeCount: toolsFromReadmeGroups.length,
        missingInReadme: readmeGroupDiff.missing,
        extraInReadme: readmeGroupDiff.extra,
        skipped: false
      })
    );
  } else {
    checks.push(
      asCheck("readme_tool_groups_match_source", true, {
        skipped: true,
        reason: "README does not expose a full tool group listing; use docs/tool-contracts.md as the authoritative list."
      })
    );
  }

  const toolExamples = [
    ...parseToolJsonExamples(readmeDoc),
    ...parseToolJsonExamples(examplesEnable),
    ...parseToolJsonExamples(examplesHooks),
    ...parseToolJsonExamples(examplesFrida),
    ...parseToolJsonExamples(examplesLogs)
  ];
  const parseFailures = toolExamples.filter((item) => item.parseError);
  checks.push(
    asCheck("tool_json_examples_parse", parseFailures.length === 0, {
      totalExamples: toolExamples.length,
      parseFailures: parseFailures.map((item) => ({
        toolName: item.toolName,
        error: item.parseError
      }))
    })
  );

  const invalidTools = toolExamples.filter((item) => item.args && !toolsFromSource.includes(item.toolName));
  checks.push(
    asCheck("tool_json_examples_known_tools", invalidTools.length === 0, {
      invalidTools: invalidTools.map((item) => item.toolName)
    })
  );

  const missingRequiredArgs = [];
  for (const example of toolExamples) {
    if (!example.args) continue;
    const schema = TOOL_DEFINITIONS.find((item) => item.name === example.toolName)?.inputSchema;
    if (!schema) continue;
    const required = schema.required || [];
    for (const key of required) {
      if (!Object.prototype.hasOwnProperty.call(example.args, key)) {
        missingRequiredArgs.push({
          toolName: example.toolName,
          missing: key
        });
      }
    }
  }
  checks.push(
    asCheck("tool_json_examples_required_args", missingRequiredArgs.length === 0, {
      missingRequiredArgs
    })
  );

  const commandSources = [
    ...parseBashCommands(readmeDoc),
    ...parseBashCommands(gettingStartedDoc)
  ];
  const npmRunCommands = commandSources
    .map((line) => /^npm run ([^ ]+)/.exec(line)?.[1] || null)
    .filter(Boolean);
  const missingScripts = uniqueSorted(
    npmRunCommands.filter((scriptName) => !Object.prototype.hasOwnProperty.call(packageJson.scripts || {}, scriptName))
  );
  const missingNodeTargets = uniqueSorted(
    commandSources
      .map((line) => /^node\s+(.+)$/.exec(line)?.[1] || null)
      .filter(Boolean)
      .map((rest) => rest.split(" ")[0])
      .filter((pathLike) => pathLike.includes("/") || pathLike.includes("."))
      .filter((pathLike) => !existsSync(resolve(ROOT, pathLike)))
  );
  checks.push(
    asCheck("doc_commands_reference_existing_entries", missingScripts.length === 0 && missingNodeTargets.length === 0, {
      checkedCommandCount: commandSources.length,
      missingNpmScripts: missingScripts,
      missingNodeTargets
    })
  );

  const minimalLoop = [
    {
      tool: "read_target_state",
      args: { targetPackage: "com.example.app", dryRun: true }
    },
    {
      tool: "add_custom_hooks",
      args: {
        targetPackage: "com.example.app",
        hookEntries: [
          {
            className: "com.example.app.MainActivity",
            methodName: "onCreate",
            parameterSign: "Landroid/os/Bundle;",
            constructor: false
          }
        ],
        dryRun: true
      }
    },
    {
      tool: "query_agent_logs",
      args: {
        targetPackage: "com.example.app",
        query: "MainActivity",
        dryRun: true
      }
    }
  ];
  const minimalLoopResults = minimalLoop.map((item) => ({
    tool: item.tool,
    result: executeTool(item.tool, item.args)
  }));
  const invalidEnvelope = minimalLoopResults
    .filter((item) => !hasStableEnvelope(item.result))
    .map((item) => item.tool);
  checks.push(
    asCheck("minimal_loop_stable_envelope", invalidEnvelope.length === 0, {
      invalidEnvelope
    })
  );

  const endedAt = new Date().toISOString();
  return {
    ok: checks.every((item) => item.ok),
    mode: "release_selfcheck",
    startedAt,
    endedAt,
    checks,
    artifacts: {
      docsChecked: [
        "README.md",
        "docs/tool-contracts.md",
        "docs/getting-started.md",
        "examples/README.md",
        "examples/enable-target-package.md",
        "examples/add-custom-hooks.md",
        "examples/replace-frida-script.md",
        "examples/query-logs.md"
      ],
      toolCount: toolsFromSource.length
    }
  };
}

function main() {
  const result = runReleaseSelfcheck();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) {
    process.exitCode = 1;
  }
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (entryPath && entryPath === fileURLToPath(import.meta.url)) {
  main();
}

export { runReleaseSelfcheck };
