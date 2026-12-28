# 变更记录

## 1.7.0

上架后按评审（94 项断言）修的问题：

- **净值改成「当前态」**：一条断言（`claim`）一条记录，翻面 / 降级 / 换位 / 重试都**冲销旧数位**，`net` 由「每条断言的当前数位」重算；`ledger.jsonl` 仍是 append-only 的审计流水。1.6.x 的 state 会自动从账本重放迁移一次。
- `!` / `~` 的「两边」**不再拿竖线 `|` 当分隔符**（它是 shell 管道，单条 `npm view x | grep y` 不能算两边）；只用 `;` / `；` / 换行 / `vs`。
- 证据里有**硬来源信号**（命令 / 路径 / 链接 / 版本号 / 行号 / 输出）时，不再因为措辞里冒出「可能 / 大概」整段被拒。
- 带了 `verdict` / `evidence` 但 `claim` 是空串 → **报错**（以前静默变成只读账本）。只想看账本请一个参数都别传。
- `GET /dsh-logic0/state` **只给本机**：非 loopback 请求回 403（账本里可能有命令输出与路径）。
- `state.json` 写入改成「先写临时文件再 rename」的**原子替换**。
- 工具描述写清是**五步阶梯**（原来漏了第五步「交回 0」）。
- 去掉 `scripts`（`tools/` 不随包发布，安装后 `npm test` 本来也跑不了）。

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
