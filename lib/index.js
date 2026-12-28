// ─────────────────────────────────────────────────────────────────────────────
// dsh-logic0 · 推理逻辑 0 = 对称三进制（平衡三进制：数位 −1 / 0 / +1，位权 3^k）
// ─────────────────────────────────────────────────────────────────────────────
// 1 确定对 / -1 确定错 / 0 未知 —— 不是三个枚举堆在一起，而是平衡三进制的三个数位：
// 每个整数唯一表示、正负互为逐位取反、没有单独的符号位，0 是中性位（不偏向任何一边）。
// 账本按数位记账：net = Σ 数位 × 3^place，用平衡三进制显示（toBalanced）。
//
// 六元 · 三进制元结构 = tryte：一个 tryte 装 6 个数位（place 0..5，位权 3^place），
// 值域 −364…+364；名字与字长来自前苏联 Setun-70 的三进制「字」tryte ＝ 6 trit（≈9.5 bit）。
// net 按 tryte 显示（tryteText）：291 → [+1 +1 -1 -1 +1 0]；超出 ±364 就多装几个 tryte。
//
// 三件事都在「让 0 变成必须动手的状态」上：
//   1. 系统提示段（每步可见）：三值定义 + 0 的四步阶梯 + 「还有 N 条 0 没打掉」
//   2. 工具 logic0：定标登记进账本；1 / -1 **不给来源就拒**（硬闸，防凭感觉定标）
//   3. 账本落盘：${DSH_HOME}/logic0/state.json（计数与未打掉的 0）+ ledger.jsonl（逐条证据）
//
// 不做拦截层：deny 别的工具调用会把正常干活卡死，收益不明。真正落地的硬闸是
// 「1/-1 无来源被拒」+ 系统提示里的未决 0 计数（跨步压力）。
//
// 可靠性：全程 try/catch，注册/路由失败只记日志，绝不阻塞宿主启动。
// 模块形态：export { apply, inject }（Cordis 插件入口）。
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as dshTools from '@deepseek-ai/dsh-tools'
// 换代兼容：defineTool 若被改名 / 移除，就退回原样传对象（registration 自己会报错，不会拖死整包 import）
const defineTool = typeof dshTools.defineTool === 'function' ? dshTools.defineTool : (spec) => spec

// 数据落盘：${DSH_HOME:-~/.dsh}/logic0/ —— 不写 node_modules（重装会没、也常被只读），包里不带任何数据
const DATA_DIR = (function () {
  const env = String(process.env.DSH_HOME || '').trim()
  return path.join(env !== '' ? env : path.join(os.homedir(), '.dsh'), 'logic0')
})()
const STATE_FILE = path.join(DATA_DIR, 'state.json')
const LEDGER_FILE = path.join(DATA_DIR, 'ledger.jsonl')
// 伴生文件跟 state / ledger 同目录 —— 换 DSH_HOME 时自动跟着走，不用各自拼路径
const DATA_ROOT = path.dirname(STATE_FILE)
const ARCHIVE_FILE = path.join(DATA_ROOT, 'ledger-archive.jsonl')
const MIGRATION_LOG = path.join(DATA_ROOT, 'migration.log')
const METRICS_FILE = path.join(DATA_ROOT, 'metrics.json')
const METRICS_PROM = path.join(DATA_ROOT, 'metrics.prom')
const ROUTE = '/dsh-logic0'

const LEDGER_MAX = 400
const OPEN_ZERO_MAX = 24
const ARCHIVE_MAX = 5000
const LADDER_STEP_MAX = 5
/** 阶梯结果：not_configured ≠ skipped —— 一个是「这步要的能力本机没配」，一个是「有能力但主动跳过」。 */
const LADDER_OUTCOMES = ['done', 'partial', 'skipped', 'not_configured', 'blocked']
// 六元 · 三进制元结构（tryte）：一个 tryte = 6 个数位（place 0..5，位权 3^place），值域 −364…+364。
// 出处：前苏联 Setun-70 的三进制「字」＝ tryte = 6 trit（≈9.5 bit），见 computer-museum.ru/english/setun.htm。
// 本插件只借它的字长：账本净值按 tryte 显示，一条断言压在哪一位由 place 说。
const TRIT_COUNT = 6
const PLACE_MAX = TRIT_COUNT - 1
const TRYTE_MAX = (Math.pow(3, TRIT_COUNT) - 1) / 2
const DEFAULTS = { enabled: true, promptSection: true, order: 91, route: true }

// 六元 · 三进制元结构：六个定标元，每个投一个数位（+1 / −1 / 0）。
// 前三元是老的三值；后三元都是数位 0，但把「待办」分成三种动作 ——
// ? 有线索没核实（去核那条线索）、! 正反各有证据（不许选边，找判定性实测）、~ 部分成立（拆开逐条定）。
/** 平衡三进制的数位：+1 进净值正、−1 进净值负、0 不进净值（待办）；每个元带自己的硬闸与下一步。 */
const VERDICTS = [
  { id: '1', digit: 1, label: '确定对（已证实 · 数位 +1）', rule: '1 必须给来源：命令输出 / 文件哪行 / 哪条链接 / 哪次实测', next: '已定：可以引用、可以当别人的证据。' },
  { id: '-1', digit: -1, label: '确定错（已证伪 · 数位 −1）', rule: '-1 必须给反证：与哪条事实、哪次实测冲突', next: '已定：可以推翻、可以当反证。' },
  { id: '0', digit: 0, label: '未知（数位 0 · 什么都没有）', rule: '0 不是结论而是待办：五步阶梯走完才允许说出口', next: '走五步阶梯：深度思考 → 本机核实 → 联网 → 学习插件 → 交回 0。' },
  { id: '?', digit: 0, label: '待核（数位 0 · 有线索没核实）', rule: '? 必须写线索：谁说过的 / 哪条命令 / 哪个文件哪行 —— 线索不是证据，但不许空着', next: '直接去②本机核实：读那个文件、跑那条命令。有线索就不必把五步走完。' },
  { id: '!', digit: 0, label: '冲突（数位 0 · 正反各有证据）', rule: '! 必须写两边：正反两条证据用 ; 或 ； 分开，各 ≥4 字', next: '不许选边：找一条能定胜负的实测，或者把两边摆出来交给用户裁决。' },
  { id: '~', digit: 0, label: '部分成立（数位 0 · 有的成立有的没）', rule: '~ 必须写拆法：拆成 ≥2 条子断言，用 ; 或 ； 分开', next: '拆成子断言逐条定标：一条断言一个数位。' },
]

/** 0 的阶梯：顺序即优先级。 */
const LADDER = [
  '①深度思考：列 ≥2 条竞争假设，每条各配一条能推翻它的反例 / 证伪测试',
  '②本机核实：读文件、跑一条命令、查日志（最快，能核实就先用）',
  '③联网检索（发散就发在这一步）：用宿主提供的联网检索工具（web_search 等）换角度多搜几个来源；搜到的东西必须标档位（? / ~ / ! / 0），不许冒充事实',
  '④调用学习类工具补知识：本机若装了文献 / 经验记忆 / 方法类检索工具（如 skill、文献检索、历史教训）就用上它们；没装就跳过这一步',
  '⑤四步走完仍无证据 → 才允许交回 0，并写清缺哪一条证据、需要谁来补；禁止用「可能 / 大概」蒙过去',
]

/** 只写推测词不算证据（前提是整段里没有硬来源信号）。 */
const FAKE_EVIDENCE = /猜测|猜的|猜一下|感觉|可能|大概|应该|好像|似乎|印象|差不多|八成|也许/

/** 硬来源信号：命令 / 路径 / 链接 / 版本号 / 行号 / 输出 —— 命中就当它是有出处的。 */
const HARD_SOURCE = /https?:\/\/|`|\b(?:npm|node|git|gh|curl|pwsh|powershell|cmd|python|pnpm)\b|[A-Za-z]:\\|(?:^|\s)[\w.-]+\/[\w./-]+|\.(?:js|mjs|json|md|yml|yaml|log|txt|csv)\b|第?\s*\d+\s*行|\bline\s*\d+|===|→|\b\d+\.\d+/

function normalizeVerdict(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase()
  if (text === '1' || text === 'yes' || text === 'true' || text === '+1' || text === '确定对' || text === '对') return '1'
  if (text === '-1' || text === '−1' || text === 'no' || text === 'false' || text === '确定错' || text === '错') return '-1'
  if (text === '0' || text === 'unknown' || text === '未知') return '0'
  if (text === '?' || text === '？' || text === 'pending' || text === '待核') return '?'
  if (text === '!' || text === '！' || text === 'conflict' || text === '冲突' || text === '证据冲突') return '!'
  if (text === '~' || text === '～' || text === 'partial' || text === '部分' || text === '部分成立') return '~'
  return ''
}

/** 元 → counts 里的键。 */
const COUNT_KEY = { '1': 'one', '-1': 'neg', '0': 'zero', '?': 'pending', '!': 'conflict', '~': 'partial' }

/**
 * 冲突 / 部分成立都得写「两边」：按 ; ； 换行 vs 分隔，每段至少 4 个非空白字。
 * 竖线不切 —— 「|」是 shell 管道，单条 `npm view x | grep y` 不能被当成两边。
 * 只有一段就还是一条普通的 1 / -1 / 0 —— 那不是这两个元。
 */
function evidenceParts(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw)
  const chunks = text.split(/[;；\n]|\bvs\b/i)
  let parts = 0
  for (let i = 0; i < chunks.length; i++) {
    if (chunks[i].replace(/\s+/g, '').length >= 4) parts += 1
  }
  return parts
}

function verdictInfo(id) {
  for (let i = 0; i < VERDICTS.length; i++) {
    if (VERDICTS[i].id === id) return VERDICTS[i]
  }
  return undefined
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    return fallback
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // 原子替换：先写临时文件再 rename —— 两个实例同写也不会留下半截文件
    const tmp = file + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
    try { fs.chmodSync(file, 0o600) } catch (error) { /* Windows 上忽略 */ }
    return true
  } catch (error) {
    return false
  }
}

/** 断言的稳定 id（FNV-1a 32 位 → base36）：同一个 claim 文本永远同一个 id，阶梯事件就挂它。 */
function claimId(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return 'c' + (h >>> 0).toString(36)
}

/** 阶梯计数表：outcome 分格存，不许把 not_configured 并进 skipped。 */
function ladderTally() {
  const t = { total: 0, outcomes: {}, steps: {} }
  for (let i = 0; i < LADDER_OUTCOMES.length; i++) t.outcomes[LADDER_OUTCOMES[i]] = 0
  for (let i = 1; i <= LADDER_STEP_MAX; i++) t.steps[i] = 0
  return t
}

/**
 * 流水记账（这些数别混）：
 *   seq                 已写条数 —— 每条 ledger 记录自带 seq，能看出缺没缺行（跨重启单调）
 *   truncateEvents      截断**事件次数**
 *   truncatedCount      累计被截进归档的**行数**（行，不是次数）
 *   archivedCount       归档文件**当前**行数（≤ ARCHIVE_MAX）
 *   archiveDroppedCount 被 ARCHIVE_MAX 上限**从归档里裁掉**的累计行数 —— 这些早期归档找不回来了
 *   countedSince        从这一刻起计数才算准；更早的历史（迁移上来的）只能当下界
 */
function ledgerTally() {
  return { seq: 0, truncateEvents: 0, truncatedCount: 0, archivedCount: 0, archiveDroppedCount: 0, lastTruncateAt: null, countedSince: null }
}

/** 磁盘上出现过的最大 seq（只看流水/归档的末尾几行就够，seq 单调递增）。 */
function lastSeqOnDisk() {
  let max = 0
  const files = [LEDGER_FILE, ARCHIVE_FILE]
  for (let f = 0; f < files.length; f++) {
    let text = ''
    try { text = fs.readFileSync(files[f], 'utf8').trim() } catch (error) { continue }
    if (text === '') continue
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 3; i--) {
      try {
        const item = JSON.parse(lines[i])
        if (item && Number.isInteger(item.seq) && item.seq > max) max = item.seq
      } catch (error) { /* 坏行跳过 */ }
    }
  }
  return max
}

/**
 * ledger.jsonl 是审计流水；当前态从流水重放：同一条 claim 以**最后一条**为准（翻面/降级都冲销旧的）。
 * 只在 state 里没有 claims 映射（1.6.x 及更早写的 state）时用作迁移。
 */
function claimsFromLedger() {
  const claims = {}
  const ladder = ladderTally()
  const stats = { archiveLines: 0, ledgerLines: 0, replayed: 0, superseded: 0, badLines: 0, ladderEvents: 0, maxSeq: 0 }
  // 归档在前、活跃在后：截断移走的旧行也照样重放，不然当前态会被 400 行窗口污染
  const files = [ARCHIVE_FILE, LEDGER_FILE]
  try {
    for (let f = 0; f < files.length; f++) {
      let body = ''
      try { body = fs.readFileSync(files[f], 'utf8') } catch (error) { continue }
      const lines = body.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim()
        if (line === '') continue
        if (f === 0) stats.archiveLines += 1
        else stats.ledgerLines += 1
        let item = null
        try { item = JSON.parse(line) } catch (error) { item = null }
        if (item === null || typeof item !== 'object') { stats.badLines += 1; continue }
        if (Number.isInteger(item.seq) && item.seq > stats.maxSeq) stats.maxSeq = item.seq
        if (item.kind === 'ladder') {
          const st = Number(item.step)
          const oc = String(item.outcome || '')
          stats.ladderEvents += 1
          ladder.total += 1
          if (LADDER_OUTCOMES.indexOf(oc) !== -1) ladder.outcomes[oc] += 1
          if (Number.isInteger(st) && st >= 1 && st <= LADDER_STEP_MAX) ladder.steps[st] += 1
          continue
        }
        const text = String(item.claim || '').replace(/\s+/g, ' ').trim()
        if (text === '') { stats.badLines += 1; continue }
        const verdict = verdictInfo(String(item.verdict || '')) !== undefined ? String(item.verdict) : '0'
        const info = verdictInfo(verdict)
        const rawPlace = Number(item.place)
        const place = Number.isInteger(rawPlace) && rawPlace >= 0 && rawPlace <= PLACE_MAX ? rawPlace : 0
        if (claims[text] !== undefined) stats.superseded += 1
        claims[text] = { id: claimId(text), verdict: verdict, digit: info.digit, place: place, at: String(item.ts || '') }
      }
    }
  } catch (error) { /* 没账本就当空 */ }
  stats.replayed = Object.keys(claims).length
  return { claims: claims, ladder: ladder, stats: stats }
}

function clip(text, max) {
  const value = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim()
  return value.length <= max ? value : value.slice(0, max) + '…'
}

/** 平衡三进制的数位数组（低位在前）。0 → [0]。 */
function balancedDigits(value) {
  let n = Math.trunc(Number(value) || 0)
  const digits = []
  while (n !== 0) {
    const rem = ((n % 3) + 3) % 3
    if (rem === 2) {
      digits.push(-1)
      n = (n + 1) / 3
    } else {
      digits.push(rem)
      n = (n - rem) / 3
    }
  }
  if (digits.length === 0) digits.push(0)
  return digits
}

function digitText(digit) {
  return digit === 1 ? '+1' : digit === -1 ? '-1' : '0'
}

/** 平衡三进制：整数 → 数位串（−1 / 0 / +1，高位在前）。2 → "+1 -1"。pad = 最少位数（高位补 0）。 */
function toBalanced(value, pad) {
  const digits = balancedDigits(value)
  const want = Number.isInteger(pad) && pad > 0 ? pad : 0
  while (digits.length < want) digits.push(0)
  const out = []
  for (let i = digits.length - 1; i >= 0; i--) out.push(digitText(digits[i]))
  return out.join(' ')
}

/**
 * 六元 · 三进制元结构 = tryte：前苏联 Setun-70 把三进制的「字」定成 6 个 trit（≈9.5 bit），叫 tryte。
 * 这里把净值按 6 位一组显示（高位在前，高位补 0）；超出 ±364 就多装几个 tryte（Setun-70 也是变长 tryte）。
 */
function tryteText(value) {
  const digits = balancedDigits(value)
  while (digits.length % TRIT_COUNT !== 0) digits.push(0)
  const parts = []
  for (let end = digits.length; end > 0; end -= TRIT_COUNT) {
    const chunk = digits.slice(end - TRIT_COUNT, end).reverse()
    parts.push('[' + chunk.map(digitText).join(' ') + ']')
  }
  return parts.join(' ')
}

function tryteCountOf(value) {
  return tryteText(value).split('[').length - 1
}

function sendJson(res, status, body) {
  try {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(body))
  } catch (error) { /* 忽略 */ }
}

function apply(ctx, userConfig) {
  const cfg = Object.assign({}, DEFAULTS, userConfig && typeof userConfig === 'object' ? userConfig : {})

  function log(message) {
    try {
      if (ctx && ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('[dsh-logic0] ' + message)
    } catch (error) { /* 忽略 */ }
    try { console.error('[dsh-logic0]', message) } catch (error) { /* 忽略 */ }
  }

  // ── 账本状态（1.7.0 当前态模型）────────────────────────────────────────────
  // claims：一条断言一条记录 —— 翻面 / 降级 / 换位 / 重试都覆盖旧记录，不再累加；
  // counts / zeros / net 全由 claims 重算；ledger.jsonl 仍是 append-only 的审计流水。
  const ZERO_COUNTS = () => ({ one: 0, neg: 0, zero: 0, pending: 0, conflict: 0, partial: 0 })
  const state = { counts: ZERO_COUNTS(), zeros: [], net: 0, claims: {}, migration: null, ladder: ladderTally(), ledger: ledgerTally() }

  function recompute() {
    const counts = ZERO_COUNTS()
    const zeros = []
    let net = 0
    const texts = Object.keys(state.claims)
    for (let i = 0; i < texts.length; i++) {
      const rec = state.claims[texts[i]]
      const verdict = verdictInfo(rec.verdict) !== undefined ? rec.verdict : '0'
      const info = verdictInfo(verdict)
      counts[COUNT_KEY[verdict]] += 1
      const place = Number.isInteger(rec.place) && rec.place >= 0 && rec.place <= PLACE_MAX ? rec.place : 0
      if (info.digit !== 0) net += info.digit * Math.pow(3, place)
      else if (zeros.length < OPEN_ZERO_MAX) zeros.push({ claim: texts[i], kind: verdict, at: String(rec.at || '') })
    }
    state.counts = counts
    state.zeros = zeros
    state.net = net
  }

  const savedRaw = readJson(STATE_FILE, null)
  // state 不在（老 state 被删 / 第一次迁移 / 换了数据目录）也从账本 + 归档重建，别把历史净值当 0
  const saved = savedRaw !== null && typeof savedRaw === 'object' ? savedRaw : {}
  {
    if (saved.claims && typeof saved.claims === 'object' && !Array.isArray(saved.claims)) {
      const keys = Object.keys(saved.claims)
      for (let i = 0; i < keys.length; i++) {
        const rec = saved.claims[keys[i]]
        if (!rec || typeof rec !== 'object') continue
        const verdict = verdictInfo(String(rec.verdict || '')) !== undefined ? String(rec.verdict) : '0'
        const rawPlace = Number(rec.place)
        const place = Number.isInteger(rawPlace) && rawPlace >= 0 && rawPlace <= PLACE_MAX ? rawPlace : 0
        state.claims[keys[i]] = { id: typeof rec.id === 'string' && rec.id !== '' ? rec.id : claimId(keys[i]), verdict: verdict, digit: verdictInfo(verdict).digit, place: place, at: String(rec.at || '') }
      }
      if (saved.migration && typeof saved.migration === 'object') state.migration = saved.migration
      if (saved.ladder && typeof saved.ladder === 'object') state.ladder = Object.assign(ladderTally(), saved.ladder)
      if (saved.ledger && typeof saved.ledger === 'object') state.ledger = Object.assign(ledgerTally(), saved.ledger)
      // seq 跨重启单调：就算 state 里的 seq 落后（老版本升级 / 手改过），也以磁盘上出现过的最大 seq 为准
      const diskSeq = lastSeqOnDisk()
      if (diskSeq > state.ledger.seq) state.ledger.seq = diskSeq
      if (!state.ledger.countedSince) state.ledger.countedSince = new Date().toISOString()
      recompute()
    } else {
      // 1.6.x 及更早：state 里没有 claims → 从账本 + 归档重放（同一条 claim 以最后一条为准）
      const replay = claimsFromLedger()
      state.claims = replay.claims
      state.ladder = replay.ladder
      state.ledger.seq = replay.stats.maxSeq || 0
      state.ledger.archivedCount = replay.stats.archiveLines
      state.ledger.truncatedCount = replay.stats.archiveLines
      // 迁移上来的历史：记账之前被截过多少行已无从知道 —— 这些计数只当「自 countedSince 起」的下界
      state.ledger.countedSince = new Date().toISOString()
      if (replay.stats.replayed > 0 || replay.stats.ladderEvents > 0 || replay.stats.ledgerLines > 0 || replay.stats.archiveLines > 0) state.migration = {
        at: new Date().toISOString(),
        kind: 'ledger-replay',
        archiveLines: replay.stats.archiveLines,
        ledgerLines: replay.stats.ledgerLines,
        replayed: replay.stats.replayed,
        superseded: replay.stats.superseded,
        badLines: replay.stats.badLines,
        ladderEvents: replay.stats.ladderEvents,
      }
      if (Object.keys(state.claims).length > 0) {
        recompute()
      } else if (typeof saved.net === 'number') {
        // 没账本可重放：照旧认老 state 的数字，别把已有的净值清零
        state.net = Number(saved.net) || 0
        if (saved.counts && typeof saved.counts === 'object') {
          const ckeys = Object.keys(state.counts)
          for (let i = 0; i < ckeys.length; i++) state.counts[ckeys[i]] = Number(saved.counts[ckeys[i]]) || 0
        }
        if (Array.isArray(saved.zeros)) {
          for (let i = 0; i < saved.zeros.length && state.zeros.length < OPEN_ZERO_MAX; i++) {
            const item = saved.zeros[i]
            if (item && typeof item.claim === 'string' && item.claim !== '') {
              state.zeros.push({
                claim: clip(item.claim, 160),
                kind: typeof item.kind === 'string' && verdictInfo(item.kind) !== undefined ? item.kind : '0',
                at: String(item.at || ''),
              })
            }
          }
        }
      }
    }
  }

  // 迁移完立刻落盘并记一条计数日志：迁移结果要能被 metrics / 日志看到，不能只活在内存里
  if (state.migration) {
    persist()
    appendLogFile(MIGRATION_LOG, state.migration)
  }

  /** 覆盖率：settled = 有数位（±1）的断言；unresolved = 数位 0（全量，不受 openZeros 展示上限影响）。 */
  function coverageOf() {
    const keys = Object.keys(state.claims)
    let settled = 0
    for (let i = 0; i < keys.length; i++) {
      const rec = state.claims[keys[i]]
      if (rec && rec.digit !== 0) settled += 1
    }
    const total = keys.length
    return {
      settled: settled,
      unresolved: total - settled,
      total: total,
      ratio: total === 0 ? null : Math.round((settled / total) * 1000) / 1000,
    }
  }

  function coverageText() {
    const cov = coverageOf()
    if (cov.total === 0) return '0/0（账本还空着，net 0 不代表什么都定过了）'
    return Math.round((cov.settled / cov.total) * 100) + '%（已定 ' + cov.settled + ' / 未决 ' + cov.unresolved + ' / 共 ' + cov.total + ' 条）'
  }

  function appendLogFile(file, record) {
    try {
      fs.mkdirSync(DATA_ROOT, { recursive: true })
      fs.appendFileSync(file, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 })
    } catch (error) { /* 忽略 */ }
  }

  /** 本机 metrics 导出：状态文件旁边落 metrics.json + metrics.prom，局域网读不到 /state 也能看。 */
  function writeMetrics() {
    const cov = coverageOf()
    const payload = {
      updatedAt: new Date().toISOString(),
      version: '1.8.3',
      claimsTotal: cov.total,
      settledCount: cov.settled,
      unresolvedCount: cov.unresolved,
      coverageRatio: cov.ratio,
      netValue: state.net,
      tryte: tryteText(state.net),
      counts: state.counts,
      ladder: state.ladder,
      ledger: state.ledger,
      migration: state.migration,
      pid: process.pid,
      metricsFile: METRICS_FILE,
    }
    if (!writeJson(METRICS_FILE, payload)) return
    try {
      // Prometheus 只允许聚合维度：现在一个 label 都没用，别把 claim_id / source / claim 文本做成 label（基数会炸）。
      // 逐条明细看 /state 的 openZeros 或直接读 ledger 文件。
      const lines = []
      const gauge = (name, value, help) => {
        lines.push('# HELP dsh_logic0_' + name + ' ' + help)
        lines.push('# TYPE dsh_logic0_' + name + ' gauge')
        lines.push('dsh_logic0_' + name + ' ' + value)
      }
      gauge('claims_total', cov.total, 'claims tracked (current state)')
      gauge('settled_count', cov.settled, 'claims with digit +1 or -1')
      gauge('unresolved_count', cov.unresolved, 'claims still at digit 0')
      gauge('coverage_ratio', cov.ratio === null ? 0 : cov.ratio, 'settled / total')
      gauge('net_value', state.net, 'net = sum of digit * 3^place over current claims')
      gauge('ledger_seq', state.ledger.seq, 'ledger records written so far (seq of the last record)')
      gauge('truncate_events', state.ledger.truncateEvents, 'times the ledger was truncated at the 400-line cap')
      gauge('truncated_count', state.ledger.truncatedCount, 'cumulative ledger lines moved into ledger-archive.jsonl')
      gauge('archived_count', state.ledger.archivedCount, 'lines currently in ledger-archive.jsonl')
      gauge('archive_dropped_count', state.ledger.archiveDroppedCount, 'archive lines dropped by the 5000-line archive cap (gone forever)')
      for (let i = 0; i < LADDER_OUTCOMES.length; i++) {
        const oc = LADDER_OUTCOMES[i]
        gauge('ladder_outcome_' + oc, state.ladder.outcomes[oc] || 0, 'ladder events with outcome ' + oc)
      }
      fs.mkdirSync(DATA_ROOT, { recursive: true })
      fs.writeFileSync(METRICS_PROM, lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 })
      try { fs.chmodSync(METRICS_PROM, 0o600) } catch (error) { /* Windows 上忽略 */ }
    } catch (error) { /* 忽略 */ }
  }

  function persist() {
    const ok = writeJson(STATE_FILE, {
      counts: state.counts,
      zeros: state.zeros,
      net: state.net,
      claims: state.claims,
      ladder: state.ladder,
      ledger: state.ledger,
      migration: state.migration,
      updatedAt: Date.now(),
    })
    writeMetrics()
    return ok
  }

  function appendLedger(record) {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true })
      state.ledger.seq += 1
      record.seq = state.ledger.seq
      fs.appendFileSync(LEDGER_FILE, JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 })
      const lines = fs.readFileSync(LEDGER_FILE, 'utf8').split('\n').filter((line) => line.trim() !== '')
      if (lines.length > LEDGER_MAX) {
        // 截断前先归档：移出去的旧行留进 ledger-archive.jsonl，重放时「归档在前、活跃在后」
        const moved = lines.slice(0, lines.length - LEDGER_MAX)
        fs.appendFileSync(ARCHIVE_FILE, moved.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 })
        fs.writeFileSync(LEDGER_FILE, lines.slice(lines.length - LEDGER_MAX).join('\n') + '\n', { encoding: 'utf8', mode: 0o600 })
        let archived = fs.readFileSync(ARCHIVE_FILE, 'utf8').split('\n').filter((line) => line.trim() !== '')
        if (archived.length > ARCHIVE_MAX) {
          const droppedByCap = archived.length - ARCHIVE_MAX
          archived = archived.slice(droppedByCap)
          fs.writeFileSync(ARCHIVE_FILE, archived.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 })
          // 归档层也有上限：裁掉的行同样要留痕，别让「无声丢弃」在归档层重演一次
          state.ledger.archiveDroppedCount += droppedByCap
          appendLogFile(MIGRATION_LOG, { ts: new Date().toISOString(), kind: 'archive-trim', dropped: droppedByCap, archiveDroppedCount: state.ledger.archiveDroppedCount, archiveMax: ARCHIVE_MAX })
        }
        // 累计计数：state 里能看到「一共截了多少行 / 归档现在多少行 / 最近一次什么时候」
        state.ledger.truncateEvents += 1
        state.ledger.truncatedCount += moved.length
        state.ledger.archivedCount = archived.length
        state.ledger.lastTruncateAt = new Date().toISOString()
        appendLogFile(MIGRATION_LOG, { ts: state.ledger.lastTruncateAt, kind: 'archive', truncateEvents: state.ledger.truncateEvents, moved: moved.length, truncatedCount: state.ledger.truncatedCount, archiveLines: archived.length, archiveDroppedCount: state.ledger.archiveDroppedCount, ledgerMax: LEDGER_MAX, archiveMax: ARCHIVE_MAX })
        persist()
      }
    } catch (error) {
      log('写账本失败：' + String((error && error.message) || error))
    }
  }

  /** 阶梯事件：给一条**已定标**的未决断言记「第几步、结果如何」。不改数位、不进净值。 */
  function recordLadder(text, step, outcome, evidence) {
    const rec = state.claims[text]
    if (rec === undefined) {
      throw new Error('阶梯事件要挂在已有的断言上：先把这条 claim 定标（0 或 ? / ! / ~），再记 step / outcome。')
    }
    if (rec.digit !== 0) {
      throw new Error('这条断言已经是定下来的 ' + rec.verdict + '（数位 ±1），阶梯只给未决断言记。翻面请直接重新定标。')
    }
    if (outcome === 'skipped' && step >= 3 && clip(evidence, 120) === '') {
      throw new Error('③ 联网检索 / ④ 学习类工具 是本机能力：本机没配就写 not_configured，要写 skipped 就得给理由（evidence）；not_configured 与 skipped 不是一回事。')
    }
    const ts = new Date().toISOString()
    const id = rec.id || claimId(text)
    rec.id = id
    rec.ladder = { step: step, outcome: outcome, at: ts }
    state.ladder.total += 1
    state.ladder.outcomes[outcome] = (state.ladder.outcomes[outcome] || 0) + 1
    state.ladder.steps[step] = (state.ladder.steps[step] || 0) + 1
    persist()
    appendLedger({ kind: 'ladder', ts: ts, claim_id: id, step: step, outcome: outcome, claim: clip(text, 60), note: clip(evidence, 160) })
  }

  function countsLine() {
    return '1=' + state.counts.one + ' / -1=' + state.counts.neg + ' / 0=' + state.counts.zero +
      ' / ?=' + state.counts.pending + ' / !=' + state.counts.conflict + ' / ~=' + state.counts.partial
  }

  function openZeroLine() {
    if (state.zeros.length === 0) return ''
    const shown = state.zeros.slice(0, 3).map((item) => '[' + (item.kind || '0') + ']「' + clip(item.claim, 40) + '」').join('、')
    return '未打掉的 0（' + state.zeros.length + ' 条）：' + shown
  }

  /** 定标：返回 { ok, verdict, ... } 或抛错（硬闸按元分派）。place = 数位（位权 3^place）。 */
  function mark(claim, verdict, evidence, source, place) {
    const info = verdictInfo(verdict)
    if (info === undefined) throw new Error('verdict 只能是六元之一：1 / -1 / 0 / ? / ! / ~')
    const text = clip(claim, 160)
    if (text === '') throw new Error('claim 不能为空：要定标的是哪一条断言？')

    const proof = clip(evidence, 300)
    if (info.digit !== 0) {
      if (proof === '') {
        throw new Error(info.id + '（' + info.label + '）必须给 evidence：' + info.rule + '。没有来源就只能定 0。')
      }
      if (FAKE_EVIDENCE.test(proof) && !HARD_SOURCE.test(proof)) {
        throw new Error('evidence 里只有推测词（猜测 / 感觉 / 可能 / 大概…）：那不是来源。给可核对的东西 —— 命令输出、文件路径哪行、链接、实测结果；给不出来就定 0。')
      }
    } else if (verdict === '?') {
      if (proof === '') {
        throw new Error('?（待核）必须写线索：谁说过的 / 哪条命令 / 哪个文件哪行 —— 线索不是证据，但不许空着。什么都没有就定 0。')
      }
    } else if (verdict === '!' || verdict === '~') {
      if (evidenceParts(evidence) < 2) {
        throw new Error(info.id + '（' + info.label + '）必须写两边：' + info.rule + '。只有一段就还是一条普通的 1 / -1 / 0。')
      }
    }

    const digit = info.digit
    const weight = Math.pow(3, place)
    // 当前态：覆盖这条 claim 的旧记录（翻面 / 降级 / 换位 / 重试都冲销旧的），再整表重算
    const prev = state.claims[text]
    state.claims[text] = { id: claimId(text), verdict: verdict, digit: digit, place: place, at: new Date().toISOString() }
    if (prev && prev.ladder) state.claims[text].ladder = prev.ladder
    recompute()

    persist()
    appendLedger({
      ts: new Date().toISOString(),
      claim: text,
      verdict: verdict,
      digit: digit,
      evidence: proof,
      source: clip(source, 40),
      place: place,
      weight: weight,
    })
    return info
  }

  // ── agent 侧：工具 logic0 ─────────────────────────────────────────────────
  function registerTool() {
    try {
      const tool = defineTool({
        name: 'logic0',
        description:
          '「推理逻辑 0」六元对称三进制定标工具（dsh-logic0）：把一条事实性断言定成六个元之一 —— 1=确定对（已证实，须给来源）/ -1=确定错（已证伪，须给反证）/ 0=未知（什么都没有）/ ?=待核（有线索没核实，须写线索）/ !=冲突（正反各有证据，须写两边）/ ~=部分成立（须拆成 ≥2 条子断言）。' +
          '1 与 -1 没有可核对的 evidence 会被拒（推测词不算证据）；0 会返回必须走完的五步阶梯：深度思考 → 本机核实 → 联网检索 → 学习类工具 → 交回 0（写清缺哪条证据、谁来补）；没走完不许把 0 当结论。' +
          '? / ! / ~ 都是数位 0、不进净值，但各有硬闸与下一步。发散四律：推想 / 假设 / 类比 / 脑洞照写但必须定成 0 / ? / ! / ~（不许写成 1）；发散类只压低位 place 0..2，可核对的才准进高位 3..5；且发散必须有逻辑骨架 —— 说得出从哪来、凭什么连得上、什么实测能驳倒它，说不清的不算发散（意大利面拌混凝土）。评估环：先确定（定标）→ 再联网发散（搜出来的东西标档位）→ 再次评估（重新定标，翻面就改，禁止悄悄改口）。不传 claim 则只读当前账本与未打掉的 0。',
        parameters: {
          claim: { type: 'string', description: '要定标的那条断言（一句话）；省略 = 只读账本' },
          verdict: { type: 'string', enum: ['1', '-1', '0', '?', '!', '~'], description: '1=确定对 / -1=确定错 / 0=未知 / ?=待核 / !=冲突 / ~=部分成立' },
          evidence: { type: 'string', description: '来源或反证：命令输出 / 文件路径哪行 / 链接 / 实测结果。1 与 -1 必填，0 可留空' },
          source: { type: 'string', description: '可选：来源类型（命令 / 文件 / 联网 / 插件 / 实测 / 推论）' },
          place: { type: 'integer', description: '可选：数位（位权 3^place），默认 0 = 个位；一个 tryte = 6 个数位（六元），所以只有 0..5，越要紧的事放越高位（place 5 = 243），越界会被拒' },
          step: { type: 'integer', description: '可选：0 的阶梯第几步（1..5，1=深度思考 2=本机核实 3=联网检索 4=学习类工具 5=交回 0）；与 outcome 一起给，给一条已定标的未决断言记阶梯事件' },
          outcome: { type: 'string', enum: ['done', 'partial', 'skipped', 'not_configured', 'blocked'], description: '可选：那一步的结果 —— done 做了 / partial 做了但没结论 / skipped 有能力但主动跳过（要给理由）/ not_configured 这步要的能力本机没配（≠ skipped，不许写成 skipped）/ blocked 被挡住' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean', required: true },
              verdict: { type: 'string', required: true },
              label: { type: 'string', required: true },
              rule: { type: 'string', required: true },
              steps: { type: 'string', required: true },
              openZeros: { type: 'integer', required: true },
              counts: { type: 'string', required: true },
              net: { type: 'string', required: true },
              tryte: { type: 'string', required: true },
              tryteCount: { type: 'integer', required: true },
              netValue: { type: 'integer', required: true },
              claimsTotal: { type: 'integer', required: true },
              unresolvedCount: { type: 'integer', required: true },
              coverage: { type: 'string', required: true },
              note: { type: 'string', required: true },
            },
          },
          render: (args, value) => [
            {
              type: 'text',
              text: (value.verdict === ''
                ? '对称三进制账本（六元 · tryte）：' + value.counts + ' · 净值 ' + value.tryte + '（= ' + value.netValue + '）'
                : '定标 ' + value.verdict + '（' + value.label + '）· ' + value.counts + ' · 净值 ' + value.tryte + '（= ' + value.netValue + '）') +
                ' · 覆盖 ' + value.coverage +
                (value.note === '' ? '' : ' · ' + value.note) +
                (value.steps === '' ? '' : ('\n' + value.steps)),
            },
          ],
        },
        isConcurrencySafe: () => true,
        async execute(args) {
          const rawClaim = String((args && args.claim) || '').trim()
          const openZeros = state.zeros.length
          const counts = countsLine()
          const openLine = openZeroLine()

          if (rawClaim === '') {
            const touched = args && (
              (args.verdict !== undefined && args.verdict !== null && String(args.verdict).trim() !== '') ||
              (args.evidence !== undefined && args.evidence !== null && String(args.evidence).trim() !== '') ||
              (args.step !== undefined && args.step !== null && args.step !== '') ||
              (args.outcome !== undefined && args.outcome !== null && String(args.outcome).trim() !== '')
            )
            if (touched) {
              throw new Error('claim 不能为空：带了 verdict / evidence 就得说清是哪一条断言。只想看账本就一个参数都别传。')
            }
            return {
              ok: true,
              verdict: '',
              label: '',
              rule: '',
              steps: LADDER.join('\n'),
              openZeros: openZeros,
              counts: counts,
              net: toBalanced(state.net),
              tryte: tryteText(state.net),
              tryteCount: tryteCountOf(state.net),
              netValue: state.net,
              claimsTotal: coverageOf().total,
              unresolvedCount: coverageOf().unresolved,
              coverage: coverageText(),
              note: state.zeros.length === 0 ? '没有未打掉的 0' : openLine,
            }
          }

          // 阶梯事件参数（可选）：step 1..5 + outcome，必须一起给
          const stepGiven = args && args.step !== undefined && args.step !== null && args.step !== ''
          const outcome = String((args && args.outcome) || '').trim().toLowerCase()
          const rawStep = Number(args && args.step)
          if (stepGiven !== (outcome !== '')) {
            throw new Error('step 与 outcome 要一起给：第几步（1..5）+ 那一步的结果。')
          }
          if (stepGiven) {
            if (!Number.isInteger(rawStep) || rawStep < 1 || rawStep > LADDER_STEP_MAX) {
              throw new Error('step 只能是 1..' + LADDER_STEP_MAX + '（1 深度思考 / 2 本机核实 / 3 联网检索 / 4 学习类工具 / 5 交回 0）')
            }
            if (LADDER_OUTCOMES.indexOf(outcome) === -1) {
              throw new Error('outcome 只能是：' + LADDER_OUTCOMES.join(' / ') + ' —— not_configured（本机没配这步的能力）≠ skipped（有能力但主动跳过）')
            }
          }

          const verdict = normalizeVerdict(args && args.verdict)
          if (verdict === '' && !stepGiven) {
            throw new Error('verdict 必须是六元之一：1 / -1 / 0 / ? / ! / ~（1=确定对，-1=确定错，0=未知，?=待核，!=冲突，~=部分成立）；只记阶梯事件就给 step + outcome。')
          }

          const rawPlace = Number(args && args.place)
          if (args && args.place !== undefined && args.place !== null && args.place !== '') {
            if (!Number.isInteger(rawPlace) || rawPlace < 0 || rawPlace > PLACE_MAX) {
              throw new Error('place 只能是 0..' + PLACE_MAX + ' —— 一个 tryte 只有 ' + TRIT_COUNT + ' 个数位（六元），位权 3^0..3^' + PLACE_MAX + '（最大一位 = ' + Math.pow(3, PLACE_MAX) + '）')
            }
          }
          if (verdict === '') {
            recordLadder(clip(rawClaim, 160), rawStep, outcome, args && args.evidence)
            const cov0 = coverageOf()
            return {
              ok: true,
              verdict: '',
              label: '',
              rule: '',
              steps: '',
              openZeros: state.zeros.length,
              counts: countsLine(),
              net: toBalanced(state.net),
              tryte: tryteText(state.net),
              tryteCount: tryteCountOf(state.net),
              netValue: state.net,
              claimsTotal: cov0.total,
              unresolvedCount: cov0.unresolved,
              coverage: coverageText(),
              note: '已记阶梯事件：step ' + rawStep + ' → ' + outcome + '（不改数位、不进净值）。',
            }
          }

          const place = Number.isInteger(rawPlace) && rawPlace >= 0 && rawPlace <= PLACE_MAX ? rawPlace : 0
          const info = mark(rawClaim, verdict, args && args.evidence, args && args.source, place)
          if (stepGiven) recordLadder(clip(rawClaim, 160), rawStep, outcome, args && args.evidence)
          const steps = verdict === '0' ? LADDER.join('\n') : (info.digit === 0 ? info.next : '')
          const note = info.digit === 0
            ? ((verdict === '0'
              ? '已记为 0：上面五步没走完，不许把它当成 1 或 -1 说出口；打掉后再调一次本工具改写成 1 或 -1。'
              : '已记为 ' + verdict + '（' + info.label + '）：数位仍是 0、不进净值 —— ' + info.next) +
              (place >= 3 ? ' ⚠ 发散/未定类占了 place ' + place + '（位权 ' + Math.pow(3, place) + '）：高位留给已定的 ±1，发散压低位 0..2，不然 tryte 读出来是歪的。' : ''))
            : '已登记（未打掉的 0 剩 ' + state.zeros.length + ' 条）。' + (state.zeros.length === 0 ? '' : openLine)
          return {
            ok: true,
            verdict: info.id,
            label: info.label,
            rule: info.rule,
            steps: steps,
            openZeros: state.zeros.length,
            counts: countsLine(),
            net: toBalanced(state.net),
            tryte: tryteText(state.net),
            tryteCount: tryteCountOf(state.net),
            netValue: state.net,
            claimsTotal: coverageOf().total,
            unresolvedCount: coverageOf().unresolved,
            coverage: coverageText(),
            note: note,
          }
        },
      })
      const dispose = ctx.tools.register(tool)
      log('logic0 工具已注册（1/-1 无来源会被拒）')
      return dispose
    } catch (error) {
      log('注册 logic0 工具失败：' + String((error && error.message) || error))
      return undefined
    }
  }

  // ── agent 侧：系统提示段（每步生效）───────────────────────────────────────
  function registerPromptSection(scope) {
    try {
      const prompt = (scope || ctx).get('systemPrompt')
      if (prompt === undefined || prompt === null || typeof prompt.section !== 'function') {
        log('systemPrompt 不可用 —— 三值逻辑不会写进系统提示')
        return undefined
      }
      return prompt.section({
        name: 'logic0/tri-state',
        order: cfg.order,
        text: () => {
          const tail = state.zeros.length === 0 ? '' : (' ' + openZeroLine() + ' —— 这些 0 先按上面的阶梯打掉，再回答别的。')
          return (
            '【推理逻辑 0 · 六元对称三进制（dsh-logic0）】先定标、后动手：动手之前先判断要依赖的断言「确不确定」，再动手。六个定标元各投一个数位：+1 确定对（须给来源）｜−1 确定错（须给反证）｜0 未知（什么都没有）｜? 待核（有线索没核实，须写线索）｜! 冲突（正反各有证据，须写两边）｜~ 部分成立（须拆成 ≥2 条子断言）。' +
            '只有 ±1 进净值：净值 = Σ 数位 × 3^place，按 tryte 显示（logic0 返回 tryte）—— 六元 · 一个 tryte ＝ 6 个数位（place 0..5，位权 3^0..3^5，值域 −364…+364；名字与字长来自前苏联 Setun-70 的三进制字 tryte ＝ 6 trit ≈ 9.5 bit），越要紧的事放越高的位（place 5 = 243），超了 ±364 就多装几个 tryte。' +
            '0 / ? / ! / ~ 都是数位 0＝待办，但动作不同：0 走五步阶梯（' + LADDER.join('；') + '）；? 直接去核那条线索；! 不许选边（找判定性实测或请用户裁决）；~ 拆开逐条定标，一条断言一个数位。' +
            '发散四律：① 控制 —— 推想 / 假设 / 类比 / 脑洞照写，但必须定成 0 / ? / ! / ~ 中的一元，不许说成事实；② 利用 —— 发散是资源：别为了显得严谨把它删掉，也别顺手写成 +1；③ 避幻觉 —— 可核对的才准进高位（place 3..5，位权 27 以上），发散/未定类压低位（place 0..2）；猜中了也不能回填成 1，要拿可核对的来源重新定一次；④ 逻辑性 —— 发散必须有逻辑骨架：说得出它从哪来、凭什么连得上（前提 / 类比依据 / 反例测试），每一步都要能被证伪（说得出「什么实测能驳倒它」）；说不清的不算发散，那是意大利面拌混凝土，删掉别混进来。' +
            '评估环：先确定（定标 —— 这事成不成、断言确不确定）→ 再联网发散（web_search 换角度多搜几个来源；发散出来的东西必须标档位：? / ~ / ! / 0，不许冒充事实）→ 再次评估（拿新证据重新定标：该升级的升级、该翻面的翻面并把旧数位改成 −1 写明，禁止悄悄改口）→ 才动手。' +
            '红线：先给结论再补证据、把「看起来对」写成 +1、把 0 当 ±1 用、前提一变结论翻面却只报好听的那一半 —— 都算违规；1/-1 无来源会被拒。' + tail
          )
        },
      })
    } catch (error) {
      log('注册提示段失败：' + String((error && error.message) || error))
      return undefined
    }
  }

  // ── 只读旁路：GET /dsh-logic0/state ──────────────────────────────────────
  function registerRoutes(scope) {
    try {
      const ws = (scope || ctx).get('webServer')
      if (ws === undefined || ws === null || typeof ws.register !== 'function') {
        log('webServer 不可用 —— 只读自检口不注册（不影响工具与提示段）')
        return undefined
      }
      return ws.register({
        kind: 'prefix',
        path: ROUTE,
        handler: async (req, res) => {
          try {
            // 只给本机：账本里可能有命令输出与路径，同网段设备不该能读
            const remote = String((req.socket && req.socket.remoteAddress) || '')
            const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
            if (!local) {
              sendJson(res, 403, { ok: false, error: '只读自检口只给本机（localhost）用' })
              return
            }
            const url = new URL(req.url || '/', 'http://x')
            const sub = decodeURIComponent(url.pathname).slice(ROUTE.length)
            const method = String(req.method || 'GET').toUpperCase()
            if ((method === 'GET' || method === 'HEAD') && sub === '/state') {
              const cov = coverageOf()
              sendJson(res, 200, {
                ok: true,
                version: '1.8.3',
                counts: state.counts,
                net: toBalanced(state.net),
                tryte: tryteText(state.net),
                tryteCount: tryteCountOf(state.net),
                tritCount: TRIT_COUNT,
                tryteMax: TRYTE_MAX,
                netValue: state.net,
                claimsTotal: cov.total,
                unresolvedCount: cov.unresolved,
                coverage: cov,
                openZeros: state.zeros.slice(0, OPEN_ZERO_MAX),
                ladder: LADDER,
                ladderOutcomes: LADDER_OUTCOMES,
                ladderStats: state.ladder,
                verdicts: VERDICTS,
                migration: state.migration,
                ledgerSeq: state.ledger.seq,
                truncateEvents: state.ledger.truncateEvents,
                truncatedCount: state.ledger.truncatedCount,
                archivedCount: state.ledger.archivedCount,
                archiveDroppedCount: state.ledger.archiveDroppedCount,
                countedSince: state.ledger.countedSince,
                ledgerStats: state.ledger,
                ledger: LEDGER_FILE,
                archive: ARCHIVE_FILE,
                stateFile: STATE_FILE,
                metricsFile: METRICS_FILE,
                metricsProm: METRICS_PROM,
              })
              return
            }
            if ((method === 'GET' || method === 'HEAD') && sub === '/metrics') {
              const cov = coverageOf()
              sendJson(res, 200, {
                ok: true,
                version: '1.8.3',
                claimsTotal: cov.total,
                settledCount: cov.settled,
                unresolvedCount: cov.unresolved,
                coverageRatio: cov.ratio,
                netValue: state.net,
                tryte: tryteText(state.net),
                counts: state.counts,
                ladderStats: state.ladder,
                ledgerSeq: state.ledger.seq,
                truncateEvents: state.ledger.truncateEvents,
                truncatedCount: state.ledger.truncatedCount,
                archivedCount: state.ledger.archivedCount,
                archiveDroppedCount: state.ledger.archiveDroppedCount,
                countedSince: state.ledger.countedSince,
                migration: state.migration,
                metricsFile: METRICS_FILE,
              })
              return
            }
            sendJson(res, 404, { ok: false, error: 'not found' })
          } catch (error) {
            sendJson(res, 500, { ok: false, error: String((error && error.message) || error) })
          }
        },
      })
    } catch (error) {
      log('注册路由失败：' + String((error && error.message) || error))
      return undefined
    }
  }

  if (cfg.enabled === false) {
    log('已装载但 enabled=false —— 不注册工具 / 提示段 / 路由')
    return
  }

  const disposers = []
  const dTool = registerTool()
  if (typeof dTool === 'function') disposers.push(dTool)

  /**
   * 可选能力挂载：服务出现才挂，缺了就跳过（工具与提示段照跑）。
   * ctx.inject([service], sub => …) 等到服务就绪再回调；宿主没有 ctx.inject 就当场试一次。
   */
  function mountOptional(service, register) {
    const run = (scope) => {
      try {
        const dispose = register(scope)
        if (typeof dispose === 'function' && scope && typeof scope.effect === 'function') {
          scope.effect(() => dispose)
        }
      } catch (error) {
        log('挂载可选能力 ' + service + ' 失败：' + String((error && error.message) || error))
      }
    }
    if (ctx && typeof ctx.inject === 'function') {
      try {
        const fiber = ctx.inject([service], run)
        if (fiber && typeof fiber.then === 'function') {
          fiber.then(undefined, (error) => {
            log('等可选服务 ' + service + ' 失败（跳过，不影响工具与提示段）：' + String((error && error.message) || error))
          })
        }
        return
      } catch (error) {
        log('ctx.inject 不可用（' + String((error && error.message) || error) + '）→ 直接试挂一次')
      }
    }
    run(ctx)
  }

  if (cfg.promptSection !== false) mountOptional('systemPrompt', registerPromptSection)
  if (cfg.route !== false) mountOptional('webServer', registerRoutes)
  log('已装载：工具 logic0 + 提示段 logic0/tri-state（order ' + cfg.order + '）· 账本 ' + LEDGER_FILE)

  return () => {
    try { persist() } catch (error) { /* 忽略 */ }
    for (let i = 0; i < disposers.length; i++) {
      try { disposers[i]() } catch (error) { /* 忽略 */ }
    }
  }
}

// 只把「工具」列成必需服务。cordis 4.x 的 inject 只有「必需」一种语义（没有 optional 字段，
// 见 @deepseek-ai/cordis lib/types/registry.d.ts）—— 把 webServer / systemPrompt 也写进去，
// 缺其中一个的 profile（headless、或换代后改名）会永远停在 waiting，连工具都不出现。
// 那两个改成 ctx.inject([...]) 延迟挂载（见 apply 里的 mountOptional）。
const inject = ['tools']

export { apply, inject }
