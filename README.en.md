# dsh-logic0

A DeepSeek Harness (Cordis) plugin: **Reasoning Logic 0** — label first, then act.

Every factual claim is judged for certainty before it is used: confirmed-true claims must carry a checkable source, confirmed-false claims must carry a counter-proof, and unknown claims stay a to-do that may not be spoken as a conclusion.

## What it does

| Part | What it does |
|---|---|
| system prompt section `logic0/tri-state` | every turn, writes the labelling rules, the ladder for `0`, and how many zeros are still open into the prompt |
| tool `logic0` | labels one claim with one of six values and books it; `1` and `-1` are refused without checkable evidence |
| `GET /dsh-logic0/state` | read-only self-check: counts, coverage, open zeros, net value, ladder tally (loopback only) |
| `GET /dsh-logic0/metrics` | local metrics (same numbers, also written to `metrics.json` / `metrics.prom`) (loopback only) |

## Install

```sh
dsh plugin --profile web add dsh-logic0
```

Replace `web` with your profile name. The command forwards its arguments to `pnpm` inside the profile directory, so pnpm must be on PATH. Restart the host afterwards.

## The six labels

| Label | Meaning | When to use it | Hard gate |
|---|---|---|---|
| `1` | confirmed true | you have a checkable source: command output / a file line / a link / a measurement | refused without a source |
| `-1` | confirmed false | you have a counter-proof: which fact or measurement it conflicts with | refused without a counter-proof |
| `0` | unknown | nothing yet — a to-do that must walk the ladder below | none |
| `?` | pending | a lead, not yet verified | must write the lead |
| `!` | conflicting | evidence on both sides | must write both sides |
| `~` | partially true | part of it holds, part does not | must write the split (≥2 sub-claims) |

Words such as "guess / feel / probably / maybe / seems" are not a source.

`0` / `?` / `!` / `~` are all to-dos that do not enter the net value, but each demands a different move: `0` walks the ladder, `?` verifies the lead, `!` may not pick a side (find a decisive test, or put both sides to the user), `~` splits into sub-claims.

## The ladder for `0` (order = priority)

1. **Deep thinking**: list ≥2 competing hypotheses, each with a test that would refute it
2. **Local check**: read the file, run the command, check the log (cheapest first)
3. **Web search** (this is where divergence happens): search several angles with the host's web tools; tag whatever you find, never present it as fact
4. **Learning tools**: use whatever literature / memory / method tools the host provides; skip if there are none
5. Only after all four may `0` be spoken — and say which evidence is missing and who could supply it

## Four laws of divergence

| Law | How |
|---|---|
| control | write the leap down, but label it `0` / `?` / `!` / `~` — never as fact |
| use it | divergence is a resource: do not delete it to look rigorous, and do not launder it into `+1` |
| avoid hallucination | only checkable facts go in high places (`place` 3..5), open items stay low (0..2); a lucky guess still is not settled |
| logical backbone | say where it came from, why it connects, and what measurement would refute it; otherwise it is not divergence |

## Evaluation loop

Decide (label) → diverge with web search (tag what you find) → re-decide (re-label with the new evidence; flip the digit when it flips) → then act.

## Tool parameters

| Parameter | Meaning |
|---|---|
| `claim` | the claim to label; omit it to read the current ledger |
| `verdict` | `1` / `-1` / `0` / `?` / `!` / `~` |
| `evidence` | source or counter-proof; required for `1` and `-1` |
| `source` | optional: kind of source (command / file / web / plugin / measurement / inference) |
| `place` | optional: digit 0..5, default 0; more important claims go higher |
| `step` | optional: which rung of the ladder for `0` (1..5), given together with `outcome` to log a ladder event on an open claim |
| `outcome` | optional: `done` / `partial` / `skipped` / `not_configured` / `blocked`. **`not_configured` means the host has no such capability; `skipped` means it has it and was passed over** (a reason is required for `skipped`) — the two are counted separately |

## Reading it (coverage / ladder / metrics)

Both the tool result and `GET /dsh-logic0/state` carry `claimsTotal`, `unresolvedCount` (all open claims, not capped by the display limit) and `coverage` (settled ÷ total). So `net = 0` can no longer be misread — it may mean "nothing has been judged" or "everything went to 0".

`GET /dsh-logic0/metrics` serves the same numbers, and the data directory also gets `metrics.json` and `metrics.prom` (`dsh_logic0_claims_total`, `dsh_logic0_unresolved_count`, `dsh_logic0_coverage_ratio`, `dsh_logic0_net_value`, `dsh_logic0_ladder_outcome_*`).

## Ledger

`${DSH_HOME:-~/.dsh}/logic0/`:

| File | Holds |
|---|---|
| `state.json` | current state: per-claim digit, counts, open zeros, net value, ladder tally, migration record |
| `ledger.jsonl` | append-only audit trail of labels and ladder events (last 400 lines) |
| `ledger-archive.jsonl` | old lines pushed out of the 400-line window (cap 5000) — replayed **archive first, active last** |
| `migration.log` | counts of each migration / archive pass (lines read, claims replayed, claims superseded) |
| `metrics.json` / `metrics.prom` | local metrics export |

`state.ledger` keeps the running counts — these are different numbers, do not confuse them:

| Field | Meaning |
|---|---|
| `seq` | records written so far; every ledger record carries its own `seq`, **monotonic across restarts** (on load the larger of `state.ledger.seq` and the highest `seq` found on disk wins — an old number is never reused). Exposed as `ledgerSeq` at the top of `/state` |
| `truncateEvents` | how many times the 400-line cap actually truncated the ledger |
| `truncatedCount` | **cumulative lines** moved into the archive (lines, not events) |
| `archivedCount` | lines **currently** in the archive (≤ 5000) |
| `archiveDroppedCount` | cumulative lines **dropped by the 5000-line archive cap** — that earlier history is **gone**, but at least the loss is counted |
| `countedSince` | the moment from which these counters are exact. When migrating an old ledger, what got truncated before is unknowable — so read `0` as "nothing truncated since `countedSince`", not "never truncated in history" |
| `lastTruncateAt` | timestamp of the latest truncation |

All of them appear at the top of `/state` (`ledgerSeq` / `truncateEvents` / `truncatedCount` / `archivedCount` / `archiveDroppedCount` / `countedSince`), in `/metrics`, in `metrics.json` and in `metrics.prom` (`dsh_logic0_ledger_seq` / `truncate_events` / `truncated_count` / `archived_count` / `archive_dropped_count`).

**Prometheus stays low-cardinality**: `metrics.prom` currently uses no labels at all; `dsh_logic0_ladder_outcome_*` is a fixed enum and safe. **Never turn `claim_id`, `source` or claim text into a label** — that would blow up cardinality. Per-claim detail lives in `/state`'s `openZeros` or in the ledger / archive files.

**File permissions**: `state.json` / `ledger.jsonl` / `ledger-archive.jsonl` / `migration.log` / `metrics.json` / `metrics.prom` are created `0600` (takes effect on POSIX; on Windows the directory ACL applies). Other local users on the same machine cannot read them.

The net value is **current state**: one record per claim, so flipping, downgrading, re-placing or re-submitting a claim reverses its old digit and the net is recomputed from the current digit of each claim — nothing is double-counted. Delete that directory to reset the ledger. The package ships no data and never writes into `node_modules`; files appear on first use.

## Turning it off / configuration

The `config` of that row in `<profile>/cordis.patch.yml`:

| Key | Default | Effect |
|---|---|---|
| `enabled` | `true` | `false` = loaded but registers nothing |
| `promptSection` | `true` | whether to write the system prompt section |
| `order` | `91` | prompt section ordering |
| `route` | `true` | whether to register `GET /dsh-logic0/state` |

## What it does not do

It does not intercept or deny any tool call. The only hard gate is "no checkable evidence → no `±1`". It is a discipline plus a ledger plus cross-step pressure, not an unbypassable enforcement layer.

## Compatibility

Only `tools` is a required host service; when `systemPrompt` / `webServer` are absent the matching part is skipped, the tool still registers and the host is never blocked. `GET /dsh-logic0/state` answers only on loopback (other peers get 403). Tested on DSH `0.1.0-rc.6` / Node 24.

## License

**MIT + No-Claude Addendum**, full text in `LICENSE`. PART A is the unmodified MIT text (free to use, copy, modify, publish, sell). PART B states that this software and the prompt text it writes into the system prompt must not be used with Anthropic's Claude family, and that no Claude of any form may modify it; a violation terminates the license. Where the Chinese and English texts differ, the Chinese text governs.

A third-party community plugin; not affiliated with DeepSeek.
