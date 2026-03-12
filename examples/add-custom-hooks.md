# Add Custom Hooks

Use `add_custom_hooks` when you already know the method(s) you want to observe and want one high-level tool
to write config, sync state, optionally launch the target, and collect fresh logs.

Tool: `add_custom_hooks`

```json
{
  "targetPackage": "com.example.app",
  "hookEntries": [
    {
      "className": "com.example.app.MainActivity",
      "methodName": "onCreate",
      "parameterSign": "Landroid/os/Bundle;",
      "constructor": false
    },
    {
      "className": "com.example.app.net.ApiClient",
      "methodName": "buildHeaders",
      "parameterSign": "",
      "constructor": false
    }
  ],
  "launchTargetApp": true,
  "collectLogs": true,
  "outputDir": ".tmp/device-logs/custom-hooks"
}
```

Follow-up:

Tool: `query_agent_logs`

```json
{
  "targetPackage": "com.example.app",
  "query": "ApiClient",
  "limit": 10
}
```
