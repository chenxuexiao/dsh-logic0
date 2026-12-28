# 变更记录

## 1.8.3

清掉 1.8.2 评审留的两条边角（都是「别让丢弃无声」）：

- **归档层也有上限 —— 裁掉的行现在计数**：`ledger-archive.jsonl` 超过 5000 行被裁时，`state.ledger.archiveDroppedCount` 累加被裁行数，`migration.log` 记一条 `{ kind: "archive-trim", dropped, archiveDroppedCount, archiveMax }`；`/state`、`/metrics`、`metrics.json`、`metrics.prom`（`dsh_logic0_archive_dropped_count`）都能看到。**被裁掉的早期归档找不回来了** —— 现在至少知道丢了多少。
- **迁移上来的历史只能当下界，这点写明**：加 `state.ledger.countedSince`（ISO 时间）——计数器（`truncateEvents` / `truncatedCount` / `archiveDroppedCount`）**从这一刻起**才是准的；老账本迁移上来时只知道归档里现有多少行，更早被截掉多少已无从知道。所以「0」要读成「自 `countedSince` 起没截断过」，不是「历史上从没截断过」。
- 发布脚本 `_build/publish.mjs` 的 post-publish 核对改成**不走 `npm view`**（packument 有 CDN 缓存会骗人）：直接查 `GET /<包>/<版本>` 与 `/-/package/<包>/dist-tags`，最多等 90 秒。

## 1.8.2

评审对 1.8.1 提的四条（两条真隐患 + 两条语义没写清）：

- **seq 跨重启单调**：载入 state 后取「`state.ledger.seq` 与磁盘上流水/归档里出现过的最大 `seq`」的较大者 —— state 里的 seq 落后（老版本升级 / 被手改过）也不会拿旧号重写；归档里的旧记录保留原始 `seq`。
- **`truncateEvents` 与 `truncatedCount` 分开**：`truncateEvents` = 截断**事件次数**；`truncatedCount` = 累计被截掉的**行数**；`archivedCount` = 归档**当前**行数（≤ 5000，被 5000 上限裁过时会小于 `truncatedCount`）。三个数都进 `state.ledger`、`/state`、`/metrics`、`metrics.json`、`metrics.prom`（`dsh_logic0_truncate_events` / `truncated_count` / `archived_count`）。
- **Prometheus 低基数**：prom 里只用聚合维度（现在一个 label 都没用）；**不许**把 `claim_id` / `source` / claim 文本做成 label —— 逐条明细看 `/state` 的 `openZeros` 或直接读 ledger 文件。
- **数据文件权限**：`state.json` / `ledger.jsonl` / `ledger-archive.jsonl` / `migration.log` / `metrics.json` / `metrics.prom` 一律以 `0600` 创建（POSIX 生效；Windows 继承目录 ACL）。

## 1.8.1

把「归档 / 截断」的账做全（1.8.0 只做了每截断一次记一条日志，缺累计计数与流水序号）：

- **流水序号 `ledgerSeq`**：每条 `ledger.jsonl` 记录自带 `seq`（自增），`state.ledger.seq` 是已写条数 —— 能从流水里看出缺没缺行。
- **累计截断计数 `truncatedCount`**：`state.ledger` 记 `{ seq, truncatedCount, archivedCount, lastTruncateAt }`；每次 400 行截断就累加 `truncatedCount`、刷新 `archivedCount`，并立刻落盘（1.8.0 的快照只在迁移那一刻写，截断发生在迁移后就看不到）。
- `GET /dsh-logic0/state` 顶层多 `ledgerSeq` / `truncatedCount` / `archivedCount`（外加 `ledgerStats`）；`/metrics`、`metrics.json`、`metrics.prom` 也带（`dsh_logic0_ledger_seq`、`dsh_logic0_truncated_count`、`dsh_logic0_archived_count`）。
- `migration.log` 的 `kind: "archive"` 记录加了 `truncatedCount`（累计），以前只有这一次的 `moved`。
- 迁移时 `state.ledger` 从流水里带出来（`seq` 取最大值、`archivedCount` 取归档行数）。

## 1.8.0

可观测性补强（不改判定的硬闸，只让读数说清自己）：

- **`/state`（和工具返回）补 `claimsTotal` / `unresolvedCount` / `coverage`** —— `net = 0` 不再能被误读成「什么都没定过」：覆盖率 ＝ 已定（±1）÷ 全部断言；未决数是全量，**不受 openZeros 的 24 条展示上限影响**。
- **阶梯事件**：工具加了可选 `step`（1..5）与 `outcome`（`done` / `partial` / `skipped` / `not_configured` / `blocked`）。给定标过的未决断言记一条 `{ kind: "ladder", claim_id, step, outcome, ts }` 进 `ledger.jsonl`；`claim_id` 是断言文本的 FNV-1a 稳定 id。**`not_configured` 与 `skipped` 分开计**：③ 联网检索 / ④ 学习类工具本机没配就写 `not_configured`；要写 `skipped` 必须给理由（evidence），不给会被拒。
- **归档 + 迁移计数日志**：`ledger.jsonl` 超 400 行时，被挤出去的旧行先落 `ledger-archive.jsonl`（上限 5000 行）再截断；重放时「归档在前、活跃在后」，400 行窗口不会污染当前态。迁移写 `migration.log` 并记进 `state.migration`（归档行数 / 活跃行数 / 重放条数 / 覆盖条数 / 坏行数 / 阶梯事件数）。state 缺失或没有 `claims` 时都从账本重建。
- **本机 metrics 导出**：状态文件旁落 `metrics.json` 与 `metrics.prom`（`dsh_logic0_claims_total`、`dsh_logic0_unresolved_count`、`dsh_logic0_coverage_ratio`、`dsh_logic0_net_value`、`dsh_logic0_ladder_outcome_*` …），另开一条 `GET /dsh-logic0/metrics`。`/state` 与 `/metrics` 都只答 loopback（非本机 403）—— 局域网读不到，本机的采集器 / 进程读文件就行。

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
