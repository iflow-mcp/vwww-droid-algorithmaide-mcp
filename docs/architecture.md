# Architecture

`algorithmaide-mcp` is intentionally split into thin MCP glue, workflow orchestration, backend modules,
and low-level device adapters. The goal is to keep "what should happen" separate from "how the device is touched".

```mermaid
flowchart LR
  A["MCP client"] --> B["src/server.js"]
  B --> C["src/tools.js"]
  C --> D["workflow-orchestrator.js"]
  C --> E["algorithm-aide-backend.js"]
  C --> F["runtime-log-tools.js"]
  D --> G["algorithm-aide.js"]
  D --> H["lsposed.js"]
  D --> I["internal-models.js"]
  E --> J["device-adapters.js"]
  G --> J
  H --> J
  F --> K["hook-logs.js"]
  J --> L["adb-core.js"]
  J --> M["device-facts.js"]
  L --> N["Android device"]
  M --> N
```

## Layer Map

Protocol layer:

- `src/server.js`: MCP stdio server
- `src/tools.js`: tool definitions and argument routing

Workflow and result layer:

- `src/lib/workflow-orchestrator.js`: end-to-end verified workflows
- `src/lib/internal-models.js`: normalized workflow input model
- `src/lib/result-envelope.js`: stable result envelope helpers
- `src/lib/workflow.js`: config compilation and hook merging

Backend layer:

- `src/lib/algorithm-aide-backend.js`: config read/write, Frida script writes, target state readback
- `src/lib/algorithm-aide.js`: AppSwitch and `logList.json` read/write
- `src/lib/lsposed.js`: LSPosed scope sync
- `src/lib/runtime-log-tools.js`: runtime log collection and high-level log tools
- `src/lib/hook-logs.js`: sqlite and Frida log parsing, search, context, and candidate inspection

Device adapter layer:

- `src/lib/device-adapters.js`: push, pull, start, stop, intent trigger, Frida store read
- `src/lib/device-facts.js`: verified paths and provider/glob helpers
- `src/lib/adb-core.js`: raw `adb` and root command execution

## Core Invariants

- Mutating tools should prefer the stable envelope:
  - `plannedActions`
  - `executedActions`
  - `artifacts`
  - `verification`
  - `warnings`
  - `nextSuggestedStep`
- AppSwitch verification uses `AppSwitch.json` plus `logList.json`, not `projection=AppSwitch`.
- Config verification uses `projection=config` when available.
- Frida script writes must preserve the structured log contract.
- Runtime log tools should pull files locally before querying them.

## Verified Workflow Ownership

`run_verified_workflow` is the reference write path for end-to-end execution. It owns the sequence:

1. Normalize the request into `workflowModel`.
2. Force-stop AlgorithmAide and, when needed, the target app.
3. Write the target config.
4. Optionally replace a Frida script.
5. Sync `AppSwitch.json` and `logList.json`.
6. Sync LSPosed scope.
7. Read back provider config.
8. Optionally launch the target app, trigger an intent, and collect logs.

Higher-level tools such as `add_custom_hooks`, `inject_frida_script`, `apply_hook_profile`, and
`add_r0capture_hooks` should reuse this flow instead of reimplementing device sequencing.

## Extension Rules

- New user-facing device mutations should be routed through the workflow layer unless they are clearly low-level.
- New log analysis tools should build on `runtime-log-tools.js` and `hook-logs.js` so filtering rules stay consistent.
- New storage paths should be added to `device-facts.js` first.
- Keep `src/tools.js` declarative: schema and routing only, no device logic.
