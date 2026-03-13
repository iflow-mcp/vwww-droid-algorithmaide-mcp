# algorithmaide-mcp 中文说明

**特别感谢军哥编写的算法助手pro插件**

`algorithmaide-mcp` 是一个面向真机 Android 逆向场景的 MCP 服务端，用来把 AlgorithmAide、
LSPosed、ADB、Frida 脚本替换和运行日志查询封装成一组更稳定的工具。

它的目标不是“只会改一个 JSON 文件”，而是提供一条可重复的设备闭环：

1. 写入目标包配置
2. 同步 `AppSwitch.json` 和 `logList.json`
3. 同步 LSPosed 作用域
4. 按需替换或启用 Frida 脚本
5. 启动目标 App 并回收日志
6. 用结构化结果继续下一轮分析

## 项目定位

- 面向真实 root Android 设备，不以模拟器假设为前提
- 以已验证的设备路径为准，不依赖 UI 猜测
- 主运行证据面优先使用 `algorithmAidePro.db`
- `frida.log` 作为补充证据，而不是主分析面
- 输出尽量短而结构化，方便 MCP client 或 agent 串下一步

## 设备前提

- 算法助手 Pro APK：关注公众号 **算法助手Plus** 下载
- 本机已安装并可使用 `adb`
- 设备已 root，且 `su` 可正常提权
- 已安装 `com.junge.algorithmAidePro`
- 已安装 `LSPosed_mod`，且 CLI 位于 `/data/adb/lspd/bin/cli`
- 目标 App 已安装在同一台设备上
- 运行环境可访问以下路径：
  - `/sdcard/Android/data/com.junge.algorithmAidePro/files/config`
  - `/data/system/junge`
  - `/sdcard/Android/media/<targetPackage>/database`

兼容边界说明：

- 非 mod LSPosed 因无可用 CLI，当前不可用
- 其他 Android 版本请自行实测，不要默认兼容
- LSPosed_mod 的命令行改作用域能力已内置在本 MCP（`sync_lsposed_scope` 与高层 workflow 会自动调用）

## 安装与启动

```bash
git clone https://github.com/vwww-droid/algorithmaide-mcp.git algorithmaide-mcp
cd algorithmaide-mcp
npm install
```

配置 mcp 文件:

```json
{
  "mcpServers": {
    "algorithmaide": {
      "command": "node",
      "args": [
        "/absolute/path/to/algorithmaide-mcp/bin/algorithmaide-mcp.js"
      ]
    }
  }
}
```

## 常用工具分组

状态与环境：

- `read_target_state`
- `apply_algorithm_aide_config`
- `sync_appswitch_state`
- `sync_lsposed_scope`

Hook 与脚本：

- `add_custom_hooks`
- `replace_frida_script`
- `inject_frida_script`
- `run_verified_workflow`
- `add_r0capture_hooks`
- `reset_target_config`

日志与分析：

- `collect_runtime_logs`
- `search_hook_logs`
- `get_hook_log_context`
- `query_hook_logs`
- `query_frida_logs`
- `query_agent_logs`
- `inspect_hook_candidate`

Profile 与兼容工具：

- `list_hook_packs`
- `save_hook_profile`
- `list_hook_profiles`
- `apply_hook_profile`
- `import_hook_json`
- `collect_exported_logs`

## 最小闭环示例

1. 先读取目标状态。

工具：`read_target_state`

```json
{
  "targetPackage": "com.example.app"
}
```

2. 增加一个自定义 hook，并让工作流自动同步配置、启用态和 LSPosed。

工具：`add_custom_hooks`

```json
{
  "targetPackage": "com.example.app",
  "hookEntries": [
    {
      "className": "com.example.app.MainActivity",
      "methodName": "onCreate",
      "parameterSign": "Landroid/os/Bundle;",
      "constructor": false
    }
  ],
  "launchTargetApp": true,
  "collectLogs": true
}
```

3. 查询统一短日志视图。

工具：`query_agent_logs`

```json
{
  "targetPackage": "com.example.app",
  "query": "MainActivity",
  "limit": 10
}
```

如果你想直接看更完整的调用示例，可以看 [`../examples/README.md`](../examples/README.md)。

## Frida 日志契约

`replace_frida_script` 和 `inject_frida_script` 会自动为脚本预置结构化日志 helper，
并要求脚本至少调用一次以下任一接口：

- `__aaLog({ event, className, methodName, payload, level, extra })`
- `__aaLogHit(className, methodName, payload, extra)`

`frida.log` 中的有效日志会按单行 JSON 写入，核心字段包括：

- `contract="algorithmaide.frida.log"`
- `version=1`
- `timeMs`
- `targetPackage`
- `scriptName`
- `event`
- `className`
- `methodName`
- `payload`

最小示例：

```javascript
Java.perform(function () {
  __aaLogHit("com.example.app.MainActivity", "onCreate", "entered");
});
```

读取侧默认只看符合契约的记录，因此 `query_frida_logs` 和 `query_agent_logs`
会忽略不符合契约的原始文本行。

## 文档导航

- [`README.md`](README.md): 英文文档入口
- [`getting-started.md`](getting-started.md): 推荐接入路径
- [`compatibility.md`](compatibility.md): 当前已验证的兼容矩阵
- [`device-model.md`](device-model.md): 当前已验证的设备路径和状态模型
- [`tool-contracts.md`](tool-contracts.md): MCP 工具输入输出和行为约束
- [`troubleshooting.md`](troubleshooting.md): 常见问题排查
- [`architecture.md`](architecture.md): 维护者视角的内部架构说明
- [`skill.md`](skill.md): 与 `jadx-ai-mcp` 联动的进阶工作流
- [`52pojie-article.md`](52pojie-article.md): 逆向研究记录
- [`../examples/README.md`](../examples/README.md): 示例调用集合

## 开发

运行全部测试：

```bash
npm test
```

单测示例：

```bash
node --test test/new-tools.test.js
```
