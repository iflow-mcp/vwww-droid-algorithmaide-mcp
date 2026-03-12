# TODO

## Vision

把 `algorithmaide-mcp` 做成一个真正好用的开源 MCP：

- 对外是稳定、清晰、低心智负担的 MCP 工具集
- 对内是可维护的设备适配层、后端层、编排层
- 验收以“真机可重复闭环”优先，不以猜测型 Provider / UI 假设为准

## Current Focus

当前阶段只聚焦两条主线：

- 真机可靠性：把“能跑通”继续压实到“能重复、能回归、能发现退化”
- 开源可用性：把“作者自己会用”继续压实到“外部用户能判断是否适配、能快速接入”

当前不优先做：

- 失败案例字典
- 分析能力升级
- 更高阶自动推荐闭环

## Current Status

### 已经打实的事实

- [x] 目标包功能配置主源是 `files/config/<pkg>.json`
- [x] `projection=config` 能作为包级配置回读面
- [x] Frida 脚本真实落点是 `/data/system/junge/<pkg>/frida/<script>.js`
- [x] Frida 脚本索引落点是 `/data/system/junge/<pkg>/script_data.json`
- [x] 运行日志主数据源是 `/sdcard/Android/media/<pkg>/database/algorithmAidePro.db`
- [x] Frida 运行日志可从 `/sdcard/Android/media/<pkg>/database/frida.log` 拉取
- [x] LSPosed CLI 可直接改作用域并回读
- [x] `AppSwitch` 当前主持久化已确认在 `/data/system/junge/AppSwitch.json`
- [x] `logList` 当前已确认在 `/data/system/junge/logList.json`
- [x] `AppSwitch.json -> 启动算法助手 -> UI 勾选 -> 目标包注入` 这条实机链已验证通过
- [x] `search_hook_logs` 已能按关键词搜索 `algorithmAidePro.db`
- [x] `get_hook_log_context` 已能按 `entryId` 展开短时间窗上下文
- [x] `add_custom_hooks` 已能自动串起 config / AppSwitch / logList / LSPosed / 启动目标
- [x] `inject_frida_script` 已能把 Frida 脚本启用和环境同步封装成单步工具

### 当前必须接受的边界

- [x] `projection=AppSwitch` 已从 MCP 验收链路中丢弃；当前只保留 `AppSwitch.json` + `logList.json`
- [x] `AppSwitch` 相关写入必须遵守铁律：`force-stop -> 修改 -> 启动 -> 再校验`
- [x] “目标包真的打出日志” 不应作为 `AppSwitch` 是否打开的唯一验收条件
- [x] 主分析面应优先围绕 `algorithmAidePro.db`，`frida.log` 只做补充论证

## Open Source Roadmap

### P0: 把 MCP 做到能稳定干活

- [x] 固化 `AppSwitch` 验收模型
  - 主验收：`AppSwitch.json`
  - 次验收：`logList.json`
- [x] 丢弃 `projection=AppSwitch`
  - 原因：`2026-03-10` 真机复测中，最小闭环成功后依然出现 `AppSwitch.json=true`、`logList.json=true`、Provider=`false`
- [x] 把 `read_target_state` 的输出明确分层
  - `configState`
  - `appSwitchState`
  - `logListState`
  - `providerState`
  - `lsposedState`
- [x] 把 `sync_appswitch_state` 的返回标记为
  - `storageVerified`
  - `runtimeListVerified`
- [x] 完成 `run_verified_workflow` 的最小闭环稳定化
  - `force-stop`
  - 写配置
  - 写 AppSwitch / logList
  - 启动算法助手
  - 同步 LSPosed
  - 按需启动目标
- [x] 把当前工具文案改成对开源用户友好的说明，去掉项目内部语境

### P0.5: 真机可靠性专项

- [x] 增加长期保留的真机 smoke 入口
  - 覆盖 `read_target_state -> add_custom_hooks -> query_agent_logs`
  - 覆盖 `inject_frida_script` 最小闭环
  - 覆盖 `reset_target_config` 回到干净状态
- [x] 增加可重复执行的设备前置检查
  - `adb` 连通性
  - `su` 可用性
  - 算法助手安装状态
  - LSPosed CLI 可用性
  - 目标日志目录可访问性
- [x] 当前迭代先交付一版 CLI smoke/preflight
  - 命令行可直接运行
  - 默认输出结构化 JSON 结果
  - preflight 失败时非 0 退出
  - smoke 失败时标记失败步骤，便于回归
- [x] 明确“真机 smoke 失败”与“工具逻辑失败”的区分
  - 环境未满足时返回可判断的 preflight 信息
  - 避免把设备前置缺失误判为工具退化

### P1: 把 MCP 做到真正好用

- [x] 增加 `add_custom_hooks`
  - 输入 `className`
  - 输入 `methodName`
  - 输入 `parameterSign`
  - 输入 `constructor`
  - 自动编译成算法助手原生 `hookList`
- [x] 增加 `search_hook_logs`
  - 关键词搜索 `CLASS_NAME`
  - 关键词搜索 `LOG_NAME`
  - 关键词搜索 `LOG_DETAILS_RAW`
  - 关键词搜索 `CALL_STACK`
- [x] 增加 `get_hook_log_context`
  - 输入 `entryId`
  - 返回短时间窗前后文
  - 默认只保留必要上下文
- [x] 增加 `query_hook_logs`
  - 最近 N 条
  - 按类名筛选
  - 按方法名筛选
  - 按时间范围筛选
- [x] 增加 `query_frida_logs`
  - 最近 N 条
  - 按关键词筛选
  - 按时间范围筛选
  - 明确作为补充论证面
- [x] 明确 Frida 结构化日志契约
  - `replace_frida_script` / `inject_frida_script` 默认预置 `__aaLog` / `__aaLogHit`
  - 所有脚本写入默认要求至少一次结构化 logger 调用
  - `query_frida_logs` / `query_agent_logs` 默认按契约过滤
- [x] 增加 `inject_frida_script`
  - 启用 `enableScript`
  - 按需替换脚本内容
  - 自动同步 AppSwitch / logList / LSPosed
  - 按需启动目标并收集日志
- [x] 增加统一的 agent-friendly 日志视图
  - 统一 `algorithmAidePro.db` 搜索结果 / 上下文结果 / `frida.log` 补充结果的核心字段
  - 默认只返回短索引、短上下文、短预览
  - 不再以 `fridaLog.html` 和 legacy 文本导出统一化为当前目标
- [x] 增加更好用的 workflow 输入面
  - `configPatch`
  - `hookSpec`
  - `fridaScript`
  - `trigger`

### P1.5: 开源可用性专项

- [x] 增加兼容矩阵文档
  - Android 版本范围
  - Root / Magisk / KernelSU 等前提差异
  - LSPosed 版本与 CLI 假设
  - 宿主机依赖项，例如 `adb` / `sqlite3`
- [x] 增加开源用户的一键上手路径
  - 从安装到最小闭环只保留一条推荐路径
  - 给出最小可工作的 MCP client 配置
  - 给出最小真机验证步骤
- [x] 补充发布前自检清单
  - 文档示例可执行
  - 工具列表与文档一致
  - 最小闭环示例与当前返回格式一致

### P2: 把架构做对

- [x] 继续拆分 `src/lib/adb.js`
  - `device adapters`
  - `algorithm-aide backend`
  - `lsposed backend`
  - `workflow orchestrator`
- [x] 明确内部数据模型
  - `hookEntries[]`
  - `enabledScriptName`
  - `fridaScripts[]`
  - `scopeTargets[]`
  - `launchPlan`
  - `logCollectionPlan`
- [x] 明确稳定返回格式
  - `plannedActions`
  - `executedActions`
  - `artifacts`
  - `verification`
  - `warnings`
  - `nextSuggestedStep`
- [x] profile 增加 schema version
- [x] 加 profile migration

### P3: 把项目做成开源项目

- [x] README 重写成面向外部用户的版本
  - 项目定位
  - 设备前提
  - 安装方式
  - 工具清单
  - 最小闭环示例
- [x] 增加 `docs/architecture.md`
- [x] 增加 `docs/device-model.md`
- [x] 增加 `docs/tool-contracts.md`
- [x] 增加 `docs/troubleshooting.md`
- [x] 把逆向过程文档和用户文档分层
  - 研究记录
  - 用户使用
  - 维护者实现
- [x] 加 `examples/`
  - 开启目标包
  - 加自定义 hook
  - 替换 Frida 脚本
  - 查询日志

## Device Test Plan

### 当前应该长期保留的真机 smoke

- [x] `force-stop -> 写 files/config/<pkg>.json -> 启动 -> projection=config 回读`
- [x] `LSPosed CLI scope set -> scope ls/readback`
- [x] `adb pull algorithmAidePro.db -> 查询 LOG_DATA_V2 最近 N 条`
- [x] `search_hook_logs -> get_hook_log_context -> jadx-ai-mcp -> add_custom_hooks -> 重跑`
- [x] `read_target_state -> add_custom_hooks -> query_agent_logs`
- [x] `inject_frida_script -> 启动目标 -> query_frida_logs`
- [x] `reset_target_config -> read_target_state` 确认回到干净状态
- [x] smoke 前先跑设备 preflight，并把环境缺失与工具失败分开标记
