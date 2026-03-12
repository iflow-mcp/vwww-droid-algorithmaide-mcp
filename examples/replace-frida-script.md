# Replace A Frida Script

Recommended path: use `inject_frida_script` so the script is enabled and the rest of the environment is synced in one step.

Tool: `inject_frida_script`

```json
{
  "targetPackage": "com.example.app",
  "scriptName": "probe.js",
  "scriptContent": "Java.perform(function () {\\n  __aaLogHit(\\\"com.example.app.MainActivity\\\", \\\"onResume\\\", \\\"entered\\\");\\n});\\n",
  "launchTargetApp": true,
  "collectLogs": true,
  "outputDir": ".tmp/device-logs/frida-probe"
}
```

Low-level alternative:

Tool: `replace_frida_script`

```json
{
  "targetPackage": "com.example.app",
  "scriptName": "probe.js",
  "scriptContent": "Java.perform(function () {\\n  __aaLogHit(\\\"com.example.app.MainActivity\\\", \\\"onResume\\\", \\\"entered\\\");\\n});\\n"
}
```
