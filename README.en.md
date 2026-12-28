# dsh-logic0 · Reasoning Logic 0 = six-value balanced ternary

A DeepSeek Harness (Cordis) plugin. It turns "uncertain" into a state you have to act on: every factual claim gets a digit before anything else happens.

Only three digits exist: `+1` / `0` / `−1`, with place weights `3^k` — balanced ternary, not three stacked enums:

- every integer has **exactly one** representation, negation is digit-wise negation, there is **no sign bit**
- `2 = [+1 −1]`, `3 = [+1 0]`, `5 = [+1 −1 −1]`, `−5 = [−1 +1 +1]`
- a **tryte** holds 6 digits (`place` 0..5, weights 3^0..3^5, range −364…+364); the name and width come from the Soviet Setun-70 ternary word (tryte = 6 trit ≈ 9.5 bit). Past ±364 it simply spans another tryte.

`net = Σ digit × 3^place`, rendered as trytes: `0 → [0 0 0 0 0 0]`, `291 → [+1 +1 -1 -1 +1 0]`, `413 → [0 0 0 0 0 +1] [-1 -1 0 +1 0 -1]`.

## Install

```sh
dsh plugin --profile web add dsh-logic0
```

Replace `web` with your profile name (`desktop`, `tui`, …). The command forwards its arguments to `pnpm` inside the profile directory, so **pnpm must be on PATH**.
Manual route: append the `insert` block from this package's `cordis.patch.yml` to `<profile>/cordis.patch.yml` and place the package in `<profile>/node_modules`.

Restart the host to load the module. It then contributes:

- system prompt section `logic0/tri-state` (order 91): the six labels, the ladder for `0`, and "N zeros still open"
- tool `logic0`: books each label with its evidence
- `GET /dsh-logic0/state`: read-only self-check (counts / open zeros / ladder / data paths)

## The six labels

| Label | Meaning | Digit | Hard gate (refused without) |
|---|---|---|---|
| `1` | confirmed true | +1 | `evidence` must be checkable (command output, file line, link, measurement) |
| `-1` | confirmed false | −1 | `evidence` must be a counter-proof |
| `0` | unknown | 0 | none (must walk the ladder) |
| `?` | pending | 0 | a **lead** (who said it / which command / which file line) |
| `!` | conflicting | 0 | **both sides** (`;` or `|` separated, ≥4 chars each) |
| `~` | partially true | 0 | a **split** into ≥2 sub-claims |

Only `1` / `-1` enter the net value. Words like "guess / feel / probably / maybe" do not count as evidence.

## The ladder for `0`

1. **Deep thinking**: list ≥2 competing hypotheses, each with a test that would refute it
2. **Local check**: read the file, run the command, check the log (cheapest first)
3. **Web search** (this is where divergence happens): search several angles with the host's web tools; tag what you find (`?` / `~` / `!` / `0`), never as fact
4. **Learning tools**: use whatever literature / memory / method tools the host provides; skip if none
5. Only after all four may `0` be spoken — and say which evidence is missing and who could supply it

## Four laws of divergence

control (write the leap down, but label it) · use it (do not delete it, do not launder it into `+1`) · avoid hallucination (checkable facts only in high places, `place` 3..5; a lucky guess is not back-filled as `1`) · logical backbone (say where it came from, why it connects, and what measurement would refute it).

The plugin only **warns**, it never blocks: labelling an open item at `place` ≥3 returns a ⚠ note.

## Evaluation loop

**Decide (label) → diverge with web search (tag what you find) → re-decide (upgrade or flip the digit, and write the flip down) → act.**

## Data

`${DSH_HOME:-~/.dsh}/logic0/`: `state.json` (counts, open zeros, `net`) and `ledger.jsonl` (per-claim evidence, last 400 lines).
The package itself ships **no data** and never writes into `node_modules`. Delete that directory to reset the ledger.

## Compatibility

| Item | Status |
|---|---|
| DSH `0.1.0-rc.6` on Windows / Node 24 | **tested** (tool + prompt section + read-only route) |
| Node | `>= 22.19.0` |
| Required host services | `tools` only |
| `systemPrompt` / `webServer` missing (headless profile, or renamed upstream) | **soft degrade**: that part is skipped, the tool still registers, the host is never blocked |
| `defineTool` renamed / removed upstream | falls back to passing the plain object; registration failures are logged only |
| `GET /dsh-logic0/state` needs `webServer.register` (0.2.x may expose a different registration surface) | **unverified** — without that service the route is skipped and logged; tool and prompt section are unaffected |

`npm test` runs 39 assertions (including a 300-case tryte round-trip) without installing the host.

## What it does not do

It does not intercept or deny other tool calls. The only hard gate is "no checkable evidence → no `±1`". It is a discipline plus a ledger plus cross-step pressure, not an unbypassable enforcement layer. No browser-side code, no theme, no UI.

## License

**MIT + No-Claude Addendum** — full text in `LICENSE`. Where the English and Chinese texts differ, the Chinese text of PART B governs.

**PART A — MIT License (unmodified text).** Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to the MIT conditions (the copyright notice and this permission notice must be included in all copies or substantial portions of the Software; the Software is provided "AS IS", without warranty of any kind).

**PART B — No-Claude Addendum (the part that limits Part A):**

1. This license grants **no** right to use this software (source, build output, assets, documentation) or any prompt / system-prompt text / text material in this repository with Anthropic's **Claude** family of models or services — including but not limited to Claude, Claude Code, Claude API, Claude.ai and any derivative product — whether for training, fine-tuning, evaluation, retrieval, inference or generation, or as any part of an input.
2. Clause 1 **overrides** the "without restriction" wording of PART A. Apart from clause 1, PART A's MIT text governs in full (free to use, copy, modify, merge, publish, distribute, sublicense and sell).
3. Rights obtained under this license **terminate automatically** for anyone who violates clause 1.
4. This addendum and PART A form one single license; if the Chinese and English texts differ, the Chinese text governs.
5. This plugin calls no model and no network service (it only reads and writes the ledger under `${DSH_HOME}/logic0/`), so there is no runtime block to add here: follow clause 1 — do not hand it, or the prompt text it writes into the system prompt, to Anthropic's Claude family.
6. **No Claude may modify this software**: no rewriting, refactoring, patching, auto-generated code or text, translation, commit, or any other change — whether made by Claude directly or by a Claude-backed tool (Claude Code, a Claude API agent). Reading is not permitted either (clause 1); changing it is out of the question.

In short: copy, modify, use and sell it freely — keep the license notice; do **not** feed this software or the prompt text it emits to Anthropic's Claude in any form; violate clause 1 and the license ends.

A third-party community plugin; not affiliated with DeepSeek.
