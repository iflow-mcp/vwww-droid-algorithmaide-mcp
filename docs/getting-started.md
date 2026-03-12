# Recommended Path

This is the shortest recommended path for a new user who wants to verify the project on a real device.

## 1. Install

```bash
npm install
```

## 2. Register The MCP Server

Use the local server entrypoint:

```json
{
  "mcpServers": {
    "algorithmaide": {
      "command": "node",
      "args": ["/absolute/path/to/algorithmaide-mcp/src/server.js"]
    }
  }
}
```

## 3. Verify The Device First

Run preflight:

```bash
npm run device:preflight -- --target-package com.mb.hawkeye
```

Run smoke:

```bash
npm run device:smoke -- --target-package com.mb.hawkeye
```

Run the full smoke suite:

```bash
npm run device:smoke:suite -- --target-package com.mb.hawkeye
```

If smoke fails, inspect `diagnosis.failureType` in the JSON result:

- `environment_prerequisite_missing`: fix device preflight conditions first
- `smoke_step_failed`: preflight passed; investigate step artifacts as regression candidate

Do not skip this step. It verifies:

- adb connectivity
- root access
- AlgorithmAide installation
- LSPosed CLI access
- runtime log paths
- sqlite evidence
- structured Frida evidence

## 4. Use The Minimal MCP Loop

Read state:

```json
{
  "targetPackage": "com.mb.hawkeye"
}
```

Add one hook:

```json
{
  "targetPackage": "com.mb.hawkeye",
  "hookEntries": [
    {
      "className": "com.mb.hawkeye.MainActivity",
      "methodName": "onCreate",
      "parameterSign": "Landroid/os/Bundle;",
      "constructor": false
    }
  ],
  "launchTargetApp": true,
  "collectLogs": true
}
```

Query the short unified view:

```json
{
  "targetPackage": "com.mb.hawkeye",
  "query": "MainActivity",
  "limit": 10
}
```

## 5. Expand Only After The Minimal Loop Works

After the minimal loop succeeds, move on to:

- `inject_frida_script`
- `query_frida_logs`
- `search_hook_logs`
- `inspect_hook_candidate`

If the minimal loop does not work, fix the environment before trying more advanced tools.
