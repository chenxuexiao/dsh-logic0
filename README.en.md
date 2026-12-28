# dsh-logic0

A DeepSeek Harness (Cordis) plugin: **Reasoning Logic 0** — label first, then act.

Every factual claim is judged for certainty before it is used: confirmed-true claims must carry a checkable source, confirmed-false claims must carry a counter-proof, and unknown claims stay a to-do that may not be spoken as a conclusion.

## What it does

| Part | What it does |
|---|---|
| system prompt section `logic0/tri-state` | every turn, writes the labelling rules, the ladder for `0`, and how many zeros are still open into the prompt |
| tool `logic0` | labels one claim with one of six values and books it; `1` and `-1` are refused without checkable evidence |
| `GET /dsh-logic0/state` | read-only self-check: counts, open zeros, net value, ladder |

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

## Ledger

`${DSH_HOME:-~/.dsh}/logic0/`: `state.json` (counts, open zeros, net value) and `ledger.jsonl` (append-only audit trail of every label, last 400 lines kept).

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
