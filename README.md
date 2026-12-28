# dsh-logic0

DeepSeek Harness（Cordis）插件：**推理逻辑 0** —— 先定标、再动手。

每条事实性断言先判断「确不确定」，再拿它去干活：确定对的要拿出来源，确定错的要拿反证，不确定的是待办、不许当结论说出口。

## 功能

装上之后它做三件事：

| 部件 | 干什么 |
|---|---|
| 系统提示段 `logic0/tri-state` | 每个回合把定标规则、`0` 的阶梯、「还有几条 0 没打掉」写进提示 |
| 工具 `logic0` | 把一条断言定成六个元之一并记账；`1` 与 `-1` 没有可核对的来源会被拒 |
| `GET /dsh-logic0/state` | 只读自检：计数、覆盖率、未打掉的 0、净值、阶梯统计（仅本机） |
| `GET /dsh-logic0/metrics` | 本机 metrics（同样的数，另有 `metrics.json` / `metrics.prom` 落盘）（仅本机） |

## 安装

```sh
dsh plugin --profile web add dsh-logic0
```

`web` 换成你要装进的 profile 名。这条命令把参数转发给 profile 目录里的 `pnpm`，所以 pnpm 要在 PATH 上。装完重启宿主。

## 六个定标元

| 元 | 含义 | 什么时候用它 | 硬闸 |
|---|---|---|---|
| `1` | 确定对 | 有可核对的来源：命令输出 / 文件哪行 / 链接 / 实测 | 没来源会被拒 |
| `-1` | 确定错 | 有反证：与哪条事实、哪次实测冲突 | 没反证会被拒 |
| `0` | 未知 | 什么都还没有 —— 待办，要走完下面的阶梯 | 无 |
| `?` | 待核 | 有线索但没核实 | 必须写线索 |
| `!` | 冲突 | 正反两边各有证据 | 必须写两边 |
| `~` | 部分成立 | 有的成立有的没 | 必须写拆法（≥2 条子断言） |

「猜测 / 感觉 / 可能 / 大概 / 应该 / 好像 / 似乎 / 印象 / 差不多 / 也许」这类话不算来源。

`0` / `?` / `!` / `~` 都是待办、不进净值，但动作不同：`0` 走阶梯、`?` 去核那条线索、`!` 不许选边（找判定性实测，或者把两边摆出来交给用户裁决）、`~` 拆开逐条定标。

## 0 的阶梯（顺序即优先级）

1. **深度思考**：列 ≥2 条竞争假设，每条配一个能推翻它的检验
2. **本机核实**：读文件、跑命令、查日志（最快，能核就先核）
3. **联网检索**（发散就发在这一步）：用宿主提供的联网检索工具换角度多搜几个来源；搜到的东西必须标档位，不许冒充事实
4. **学习类工具**：本机若装了文献 / 经验记忆 / 方法类检索工具就用上；没装就跳过
5. 四步走完仍无证据才允许说 `0`，并写清缺哪条证据、需要谁来补

## 发散四律

| 律 | 怎么做 |
|---|---|
| 控制 | 推想 / 假设 / 类比照写，但必须定成 `0` / `?` / `!` / `~`，不许说成事实 |
| 利用 | 发散是资源：别为了显得严谨删掉它，也别顺手写成 `+1` |
| 避幻觉 | 可核对的才进高位（`place` 3..5），未定类压低位（0..2）；猜中了也不算已定 |
| 逻辑性 | 说得出它从哪来、凭什么连得上、什么实测能驳倒它；说不清的不算发散 |

## 评估环

先确定（定标）→ 再联网发散（搜出来的东西标档位）→ 再次评估（拿新证据重新定标，翻面就改）→ 才动手。

## 工具参数

| 参数 | 说明 |
|---|---|
| `claim` | 要定标的那条断言；省略 = 只读当前账本 |
| `verdict` | `1` / `-1` / `0` / `?` / `!` / `~` |
| `evidence` | 来源或反证；`1` 与 `-1` 必填 |
| `source` | 可选：来源类型（命令 / 文件 / 联网 / 插件 / 实测 / 推论） |
| `place` | 可选：数位 0..5，默认 0；越要紧的事放越高位 |
| `step` | 可选：0 的阶梯第几步（1..5），与 `outcome` 一起给，给未决断言记一条阶梯事件 |
| `outcome` | 可选：`done` / `partial` / `skipped` / `not_configured` / `blocked`。**`not_configured` 是「这步要的能力本机没配」，`skipped` 是「有能力但主动跳过」**（写 `skipped` 要给理由），两者分开计 |

## 读数（coverage / 阶梯 / metrics）

工具返回和 `GET /dsh-logic0/state` 都带：`claimsTotal`（断言总数）、`unresolvedCount`（还在数位 0 的全量条数，不受展示上限影响）、`coverage`（已定 ÷ 全部）。所以 `net = 0` 不会再被误读 —— 它可能是「一条都没定过」，也可能是「全进了 0」。

`GET /dsh-logic0/metrics` 给同样的数；同时状态目录里会落 `metrics.json` 与 `metrics.prom`（`dsh_logic0_claims_total`、`dsh_logic0_unresolved_count`、`dsh_logic0_coverage_ratio`、`dsh_logic0_net_value`、`dsh_logic0_ladder_outcome_*`）。

## 账本

`${DSH_HOME:-~/.dsh}/logic0/`：

| 文件 | 装什么 |
|---|---|
| `state.json` | 当前态：每条断言的数位、计数、未打掉的 0、净值、阶梯计数、迁移记录 |
| `ledger.jsonl` | 定标与阶梯事件的审计流水（最近 400 行） |
| `ledger-archive.jsonl` | 被 400 行窗口挤出去的旧行（上限 5000 行）—— 重放时「归档在前、活跃在后」 |
| `migration.log` | 迁移与归档的计数日志（读了多少行 / 重放多少条 / 覆盖多少条） |
| `metrics.json` / `metrics.prom` | 本机 metrics 导出 |

`state.ledger` 记流水账（这些数语义不同，别混）：

| 字段 | 语义 |
|---|---|
| `seq` | 已写流水条数；每条 ledger 记录自带 `seq`，**跨重启单调**（载入时取 `state.ledger.seq` 与磁盘上出现过的最大 `seq` 的较大者，绝不拿旧号重写）。`/state` 顶层叫 `ledgerSeq` |
| `truncateEvents` | 400 行上限**触发截断的次数** |
| `truncatedCount` | **累计被截掉的行数**（不是次数） |
| `archivedCount` | 归档文件**当前**行数（≤ 5000） |
| `archiveDroppedCount` | 被 5000 行**归档上限裁掉**的累计行数 —— 这些早期归档**找不回来了**，但丢了多少有记 |
| `countedSince` | **从这一刻起上面这些计数才算准**。从老账本迁移上来时，更早被截掉多少已无从知道 —— 所以「0」要读成「自 `countedSince` 起没截断过」，不是「历史上从没截断过」 |
| `lastTruncateAt` | 最近一次截断的时间 |

这些数在 `/state` 顶层（`ledgerSeq` / `truncateEvents` / `truncatedCount` / `archivedCount` / `archiveDroppedCount` / `countedSince`）、`/metrics`、`metrics.json`、`metrics.prom`（`dsh_logic0_ledger_seq` / `truncate_events` / `truncated_count` / `archived_count` / `archive_dropped_count`）里都能看到。

**metrics 只用聚合维度**：`metrics.prom` 里现在一个 label 都没有；`dsh_logic0_ladder_outcome_*` 是固定枚举，安全。**别把 `claim_id`、`source` 或 claim 文本做成 label** —— 那会让 Prometheus 基数爆炸。逐条明细看 `/state` 的 `openZeros`，或者直接读 ledger / archive 文件。

**数据文件权限**：`state.json` / `ledger.jsonl` / `ledger-archive.jsonl` / `migration.log` / `metrics.json` / `metrics.prom` 都以 `0600` 创建（POSIX 生效；Windows 继承所在目录的 ACL）。同一台机上别的本地用户读不到。

净值是**当前态**：一条断言一条记录，翻面 / 降级 / 换位 / 重试都会冲销旧数位，`net` 由「每条断言的当前数位」重算 —— 不会重复累加。删掉这个目录就是清空账本。包里不带数据，也不写 `node_modules`，第一次调用才生成。

## 关掉 / 配置

`<profile>/cordis.patch.yml` 里那一行的 `config`：

| 键 | 默认 | 作用 |
|---|---|---|
| `enabled` | `true` | `false` = 装载但不注册任何东西 |
| `promptSection` | `true` | 是否写系统提示段 |
| `order` | `91` | 提示段排序 |
| `route` | `true` | 是否注册 `GET /dsh-logic0/state` |

## 它不做什么

不拦截、不否决任何工具调用。硬闸只有一条：没有可核对的来源就定不了 `±1`。它是制度 + 账本 + 跨步压力，不是不可绕过的强制层。

## 兼容

必需服务只有 `tools`；`systemPrompt` / `webServer` 缺席时会跳过对应部件，工具照常注册，不阻塞宿主。`GET /dsh-logic0/state` 只对本机（loopback）开放，非本机请求回 403。已知实测环境：DSH `0.1.0-rc.6` / Node 24。

## 许可

**MIT + No-Claude 附加条款**，全文见 `LICENSE`：PART A 是 MIT 原文（可自由使用、复制、修改、发布、销售）；PART B 规定不得把本软件以及它写进系统提示的文本用于 Anthropic 的 Claude 系列，也不许任何 Claude 形态对它做改动；违反则许可终止。

与 DeepSeek 官方无关，第三方社区插件。
