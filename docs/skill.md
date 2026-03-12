---
name: algorithmaide-reverse-loop
description: 使用 jadx-ai-mcp 与 algorithmaide-mcp 联动做 Android 逆向：先从结构化日志里搜索和展开上下文，再交给静态分析确认价值，最后追加 hook、重跑目标流程；Frida 只作为补充论证手段。
---

# AlgorithmAide 联动逆向工作流

适用场景：

- 用户正在做 Android 逆向
- 同时会用 `jadx-ai-mcp` 和 `algorithmaide-mcp`
- 需要从动态线索进入静态分析，再决定下一轮 hook

## 核心原则

- 主动态证据源是 `algorithmAidePro.db`
- `frida.log` 只作为补充论证，不作为主分析面
- 默认先给 agent 短索引和短上下文，不要直接灌整库日志
- 每一轮只追 3 到 5 个候选点，不要一次铺太多 hook

## 前置环境验证

在调用 `add_custom_hooks`、`inject_frida_script`、`run_verified_workflow` 之前，先验证环境。

必须检查：

- `adb` 设备在线
- `su` 可拿到 `uid=0(root)`
- `com.junge.algorithmAidePro` 已安装
- 目标包已安装
- LSPosed CLI 存在：`/data/adb/lspd/bin/cli`
- `su -c '/data/adb/lspd/bin/cli status'` 可正常返回

建议顺序：

1. `adb devices -l`
2. `adb shell su -c id`
3. `adb shell pm path com.junge.algorithmAidePro`
4. `adb shell pm path <targetPackage>`
5. `adb shell su -c 'test -x /data/adb/lspd/bin/cli && echo LSPOSED_CLI_OK'`
6. `adb shell su -c '/data/adb/lspd/bin/cli status'`

如果任一步失败，先停下修环境，不要继续做 hook 推进。

当前这台设备已验证通过：

- 设备在线：`98281FFAZ00761`
- root 正常
- `com.junge.algorithmAidePro` 已安装
- `com.mb.hawkeye` 已安装
- LSPosed CLI 存在
- LSPosed `status` 可读

## 默认工作流

1. 从一个关键词或候选方法开始
   常见来源：
   - `jadx-ai-mcp` 给出的类名、方法名
   - 业务字符串、prefs key、URL、异常文案
   - 上一轮动态日志里看到的命中点

2. 优先使用高层候选点联动接口
   使用 `inspect_hook_candidate`

3. 需要更细控制时，再拆成两步
   - 先用 `search_hook_logs`
   - 再用 `get_hook_log_context`

4. 把候选点交给 `jadx-ai-mcp`
   让它判断：
   - 方法具体在做什么
   - 上下游调用链是什么
   - 参数和返回值是否有业务意义
   - 它是业务逻辑、胶水代码，还是框架噪声

5. 决定下一步
   - 如果值得继续：用 `add_custom_hooks`
   - 如果 AlgorithmAide 自定义 hook 不够：用 `inject_frida_script`

6. 重跑目标流程
   然后回到第 2 步继续迭代

## 候选点判断规则

优先追这些点：

- 命中目标包前缀，例如 `com.xxx.*`
- 在同一业务触发窗口里反复出现
- 附近伴随文件、`SharedPreferences`、SQLite、加解密、网络、反射、root 检测行为
- `details` 里有业务字符串
- `callStack` 能回到目标 App 自己的代码

降低优先级：

- 纯 `android.*`、`java.*`、`androidx.*` 噪声
- `lambda$...`、`$$ExternalSyntheticLambda` 这种胶水层
- 只出现一次、周边没有有效上下文的点

## 主要工具

### `inspect_hook_candidate`

用途：

- 把动态命中自动整理成适合 agent 消化的一次结果
- 一次性返回：
  - 短命中列表
  - 焦点上下文
  - 适合给 `jadx-ai-mcp` 的静态分析线索
  - 一个受控的原始证据包 `jadxTransferPayload`
  - 自动降噪后的 `callStackNormalized` / `appCallPathPreview`
  - 草案级 `add_custom_hooks` 建议

最小调用：

```json
{
  "targetPackage": "com.example.app",
  "query": "runPluginTest",
  "searchLimit": 10
}
```

适合：

- 先让 agent 快速判断“这里有没有继续分析的价值”
- 把动态结果直接转成下一步静态分析入口

### `search_hook_logs`

用途：

- 按关键词全库搜索结构化日志
- 搜索范围默认包含：
  - `CLASS_NAME`
  - `LOG_NAME`
  - `LOG_DETAILS_RAW`
  - `CALL_STACK`

最小调用：

```json
{
  "targetPackage": "com.example.app",
  "query": "runPluginTest",
  "limit": 10
}
```

适合：

- 根据 `jadx-ai-mcp` 给的方法名反查动态命中
- 根据日志字符串反推相关方法

### `get_hook_log_context`

用途：

- 根据 `entryId` 展开短时间窗口上下文
- 看前后到底发生了什么

最小调用：

```json
{
  "targetPackage": "com.example.app",
  "entryId": 471,
  "windowMs": 3000,
  "limitBefore": 5,
  "limitAfter": 5
}
```

适合：

- 判断某个点是不是业务关键路径
- 找它前后的关联方法，准备交给 `jadx-ai-mcp`

### `add_custom_hooks`

用途：

- 把 `jadx-ai-mcp` 确认过的候选方法直接写成算法助手原生 `hookList`
- 并自动执行完整闭环

这个工具已经封装了：

- 写 AlgorithmAide 配置
- 同步 `AppSwitch.json`
- 同步 `logList.json`
- 同步 LSPosed scope
- 可选启动目标 App
- 可选收集最新日志

最小调用：

```json
{
  "targetPackage": "com.example.app",
  "hookEntries": [
    {
      "className": "com.example.app.MainActivity",
      "methodName": "runPluginTest",
      "parameterSign": "Z",
      "constructor": false
    }
  ],
  "launchTargetApp": true,
  "collectLogs": true
}
```

注意：

- `parameterSign` 必须使用 AlgorithmAide 的 JNI/Smali 风格描述符
- 默认是 upsert，不会盲目重复追加
- 只有明确要全量替换时才用 `replaceExisting=true`

### `query_frida_logs`

用途：

- 在短时间窗或短关键词范围内看 `frida.log`
- 只用来补充论证，不承担主分析职责
- 固定只看结构化日志契约 JSON 行

最小调用：

```json
{
  "targetPackage": "com.example.app",
  "query": "Activity.onResume",
  "limit": 20
}
```

### `inject_frida_script`

用途：

- 需要轻量 Frida 探针时，直接注入或启用某个脚本
- 并同步执行环境

这个工具已经封装了：

- `enableScript`
- 可选脚本替换
- 固定预置 `__aaLog` / `__aaLogHit` 结构化日志 helper
- 固定要求脚本至少调用一次结构化 logger
- `AppSwitch.json`
- `logList.json`
- LSPosed scope
- 可选启动目标
- 可选收集日志

最小调用：

```json
{
  "targetPackage": "com.example.app",
  "scriptName": "bezierzhixian.js",
  "launchTargetApp": true,
  "collectLogs": true
}
```

## agent 行为约束

- 不要默认输出整库日志，除非用户明确要求
- 每次给出候选时，都先解释“为什么它可能有价值”
- 动态命中后，优先把方法交给 `jadx-ai-mcp` 判断，再决定是否继续 hook
- 优先少量精准追加 hook，不要大批量盲打
- 如果环境验证失败，先修环境，再继续逆向流程
