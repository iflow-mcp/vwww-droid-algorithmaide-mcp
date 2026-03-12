# Enable A Target Package

This is the safest explicit sequence when a target package has not been configured yet.

## 1. Create Or Normalize The Target Config

Tool: `apply_algorithm_aide_config`

```json
{
  "targetPackage": "com.example.app",
  "configJson": {
    "enableScript": "",
    "hookList": []
  }
}
```

## 2. Enable AppSwitch And logList

Tool: `sync_appswitch_state`

```json
{
  "targetPackage": "com.example.app",
  "enabled": true
}
```

## 3. Sync LSPosed Scope

Tool: `sync_lsposed_scope`

```json
{
  "targetPackage": "com.example.app",
  "includeSystemFramework": true
}
```

## 4. Read Back The Final State

Tool: `read_target_state`

```json
{
  "targetPackage": "com.example.app"
}
```
