# Query Logs

## Search The Structured Hook Database

Tool: `search_hook_logs`

```json
{
  "targetPackage": "com.example.app",
  "query": "token",
  "limit": 10
}
```

## Expand One Entry Into Context

Tool: `get_hook_log_context`

```json
{
  "targetPackage": "com.example.app",
  "entryId": 471,
  "windowMs": 3000,
  "limitBefore": 5,
  "limitAfter": 5
}
```

## Build The Short Unified Agent View

Tool: `query_agent_logs`

```json
{
  "targetPackage": "com.example.app",
  "query": "token",
  "limit": 10,
  "fridaLimit": 10
}
```

## Query Frida Logs Directly

Tool: `query_frida_logs`

```json
{
  "targetPackage": "com.example.app",
  "query": "onResume",
  "limit": 20
}
```
