# Tool Contracts

This file documents the public MCP tool surface exported by `src/tools.js`.

## Shared Conventions

Common inputs:

- `targetPackage`: required for almost every device-facing tool
- `serial`: optional adb device serial
- `dryRun`: supported by most device-facing tools; plans actions without touching a device
- `outputDir`: local directory for pulled runtime artifacts
- `timeFrom` and `timeTo`: accept epoch milliseconds or ISO timestamps

Common helper shapes:

Hook entry:

```json
{
  "className": "com.example.app.MainActivity",
  "methodName": "onCreate",
  "parameterSign": "Landroid/os/Bundle;",
  "constructor": false
}
```

Intent trigger:

```json
{
  "action": "android.intent.action.VIEW",
  "data": "example://path",
  "component": "com.example.app/.MainActivity",
  "extras": {
    "from": "mcp"
  }
}
```

Stable mutating result envelope:

```json
{
  "plannedActions": [],
  "executedActions": [],
  "artifacts": {},
  "verification": {},
  "warnings": [],
  "nextSuggestedStep": null
}
```

## State And Environment Tools

| Tool | Required args | Purpose | Notes |
| --- | --- | --- | --- |
| `list_hook_packs` | none | List built-in hook templates | Returns `{ ok, packs }` |
| `read_target_state` | `targetPackage` | Read config, AppSwitch, log sources, LSPosed, and Frida state | Returns stable envelope |
| `apply_algorithm_aide_config` | `targetPackage` | Write `files/config/<pkg>.json` safely | Accepts `configJson`, `configPatch`, or `hookSpec` |
| `sync_appswitch_state` | `targetPackage` | Sync `AppSwitch.json` and `logList.json` | Verifies `storageVerified` and `runtimeListVerified` |
| `sync_lsposed_scope` | `targetPackage` | Sync AlgorithmAide LSPosed scope | `includeSystemFramework` defaults to `true` |

## Hooks, Scripts, And Workflow Tools

| Tool | Required args | Purpose | Notes |
| --- | --- | --- | --- |
| `add_custom_hooks` | `targetPackage`, `hookEntries` | Upsert custom hook entries and run the verified workflow | Optional `replaceExisting`, `trigger`, `collectLogs` |
| `replace_frida_script` | `targetPackage`, `scriptName`, `scriptContent` | Replace one Frida script on device | Script must call `__aaLog(...)` or `__aaLogHit(...)` |
| `inject_frida_script` | `targetPackage`, `scriptName` | Enable one script and optionally replace its content | High-level wrapper around script write + workflow sync |
| `run_verified_workflow` | `targetPackage` | Minimal closed loop for config/script/AppSwitch/LSPosed | Use for advanced orchestration |
| `add_r0capture_hooks` | `targetPackage` | Apply built-in network capture hooks | Can also `saveAsProfile` |
| `reset_target_config` | `targetPackage` | Reset to an empty hook config | High-level reset helper |
| `apply_hook_profile` | `profileName`, `targetPackage` | Load a saved profile and apply it | Returns stable envelope plus profile metadata |

## Log And Analysis Tools

| Tool | Required args | Purpose | Notes |
| --- | --- | --- | --- |
| `collect_runtime_logs` | `targetPackage` | Pull runtime log sources to `outputDir` | Prioritizes sqlite DB and `frida.log` |
| `search_hook_logs` | `targetPackage`, `query` | Search sqlite hook logs by keyword | Default fields: class, method, details, call stack |
| `get_hook_log_context` | `targetPackage`, `entryId` | Expand a short time window around one sqlite row | Default window: `3000ms` |
| `inspect_hook_candidate` | `targetPackage` | Build candidate summary for agent handoff | Accepts either `query` or `entryId` |
| `query_hook_logs` | `targetPackage` | Query recent sqlite and Frida records | Pulls logs before querying |
| `query_agent_logs` | `targetPackage` | Build one short unified agent view | Combines sqlite index, sqlite context, and Frida supplements |
| `query_frida_logs` | `targetPackage` | Query contract-compliant Frida records | Frida time filtering depends on line timestamps |

## Profiles And Compatibility Tools

| Tool | Required args | Purpose | Notes |
| --- | --- | --- | --- |
| `save_hook_profile` | `profileName`, `configJson` | Save a local profile under `profiles/` | Returns `{ ok, profileName, path, ... }` |
| `list_hook_profiles` | none | List local profiles | Returns `{ ok, profiles }` |
| `import_hook_json` | `targetPackage`, `configJson` | Compatibility import path | Prefer `apply_algorithm_aide_config` |
| `collect_exported_logs` | `targetPackage` | Pull legacy exported logs only | Compatibility only |

## Behavioral Guarantees

- Mutating tools favor explicit readback and verification over fire-and-forget writes.
- `AppSwitch.json` and `logList.json` are treated as separate verification surfaces.
- Frida tooling enforces a structured logging contract so log readers can stay deterministic.
- Log query tools pull files to the host first, then query local copies.
- High-level workflow tools should return enough `plannedActions` and `executedActions` for auditability.
