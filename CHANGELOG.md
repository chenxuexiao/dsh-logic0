# 变更记录

## 1.6.0（首次公开发布）

- 六元对称三进制：`1` / `-1` / `0` / `?` / `!` / `~`，只有 `±1` 进净值
- tryte：6 个数位（`place` 0..5，位权 3^k，值域 −364…+364），溢出多装一个 tryte
- 评估环：先确定 → 再联网发散（标档位）→ 再次评估 → 才动手
- 发散四律：控制 / 利用 / 避幻觉 / 逻辑性
- 工具 `logic0`：`1` 与 `-1` 没有可核对的 `evidence` 直接拒；`?` 要线索、`!` 要两边、`~` 要拆法
- 系统提示段 `logic0/tri-state`：六元定义 + 0 的阶梯 + 「还有 N 条 0 没打掉」
- 只读自检口 `GET /dsh-logic0/state`
- 数据落 `${DSH_HOME:-~/.dsh}/logic0/`（`state.json` + `ledger.jsonl`），包里不带任何数据

### 面向发布版本的兼容处理

- 必需服务只留 `tools`；`systemPrompt` / `webServer` 改成 `ctx.inject([...])` 延迟挂载 —— 缺服务的 profile（headless、或换代后改名）不再永远停在 waiting
- `@deepseek-ai/dsh-tools` 的 `defineTool` 缺席时退回原样传对象
- 去掉往包目录写诊断日志的探针（发布物不写 `node_modules`）
- `peerDependencies: @deepseek-ai/dsh-tools: *`、`engines.node: >=22.19.0`、`engines.dsh: >=0.1.0-rc.6`
