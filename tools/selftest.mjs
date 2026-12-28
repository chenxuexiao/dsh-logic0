// dsh-logic0 自测：不装宿主、不起服务，用假 ctx 把插件跑一遍。
// node tools/selftest.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { register } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

// @deepseek-ai/dsh-tools 由宿主提供，自测用同目录的桩顶上
register('./loader.mjs', import.meta.url)

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIB = path.join(ROOT, 'lib', 'index.js')

// 账本要落 $DSH_HOME/logic0/ → 用临时目录，别碰真机数据
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-logic0-test-'))
process.env.DSH_HOME = TMP_HOME

let pass = 0
const fails = []
function ok(cond, name) {
  if (cond) { pass += 1; return true }
  fails.push(name)
  return false
}
async function throws(fn, name) {
  try { await fn() } catch (error) { pass += 1; return true }
  fails.push(name + '（本该抛错却通过了）')
  return false
}

const mod = await import(pathToFileURL(LIB).href)
const { apply, inject } = mod

ok(Array.isArray(inject) && inject.length === 1 && inject[0] === 'tools', 'inject 只含 tools（软依赖）')

/** 假 ctx：tools / systemPrompt / webServer 都在。 */
const seen = { tool: null, prompts: [], routes: [] }
function makeCtx({ withOptional = true } = {}) {
  const services = {
    systemPrompt: { section(spec) { seen.prompts.push(spec); return () => {} } },
    webServer: { register(spec) { seen.routes.push(spec); return () => {} } },
  }
  const ctx = {
    logger: { warn() {} },
    tools: { register(tool) { seen.tool = tool; return () => {} } },
    get(name) { return withOptional ? services[name] : undefined },
    inject(names, callback) {
      if (!withOptional) return { then() {} } // 服务缺席 = 永远不回调
      const scope = { get: (n) => services[n], effect: (fn) => { fn() } }
      callback(scope)
      return { then() {} }
    },
  }
  return ctx
}

// ── 1. 服务全在：三件都挂上 ────────────────────────────────────────────────
const dispose = apply(makeCtx(), {})
ok(typeof dispose === 'function', 'apply 返回 disposer')
ok(seen.tool !== null && seen.tool.name === 'logic0', '工具 logic0 注册上了')
ok(seen.prompts.length === 1 && seen.prompts[0].name === 'logic0/tri-state', '提示段 logic0/tri-state 注册上了')
ok(seen.routes.length === 1 && seen.routes[0].path === '/dsh-logic0', '只读自检路由注册上了')
ok(typeof seen.prompts[0].text === 'function' && seen.prompts[0].text().includes('对称三进制'), '提示段有文本')

// ── 2. 可选服务缺席（headless / 换代改名）：工具照样在 ─────────────────────
seen.tool = null
let crashed = null
try { apply(makeCtx({ withOptional: false }), {}) } catch (error) { crashed = error }
ok(crashed === null, 'webServer / systemPrompt 缺席时不抛错')
ok(seen.tool !== null, '可选服务缺席时工具仍然注册')

// ── 3. 定标硬闸 ────────────────────────────────────────────────────────────
const tool = seen.tool
const run = (args) => tool.execute(args || {})

let r = await run({})
ok(r.ok === true && r.verdict === '' && typeof r.tryte === 'string', '不传 claim = 只读账本')

await throws(() => run({ claim: '天是蓝的', verdict: '1' }), '1 没有 evidence 被拒')
await throws(() => run({ claim: '天是蓝的', verdict: '1', evidence: '我感觉是这样' }), '1 只有推测词被拒')
await throws(() => run({ claim: '天是蓝的', verdict: '0', place: 6 }), 'place 越界（6）被拒')
await throws(() => run({ claim: '天是蓝的', verdict: '?' }), '? 没有线索被拒')
await throws(() => run({ claim: '天是蓝的', verdict: '!' }), '! 只有一段被拒')

r = await run({ claim: '天是蓝的', verdict: '1', evidence: '实测：正午实测瑞利散射', source: '实测' })
ok(r.ok === true && r.verdict === '1' && r.netValue === 1, '1 + 来源 → net +1')
r = await run({ claim: '月亮绕地球转', verdict: '1', evidence: '同一来源复核', place: 3 })
ok(r.netValue === 28, 'place 3 → 位权 27（1 + 27 = 28）')
r = await run({ claim: '水往低处流', verdict: '0' })
ok(r.openZeros === 1 && r.steps !== '', '0 记成待办并回阶梯')
r = await run({ claim: '有争议的那条', verdict: '!', evidence: 'A 组实验说成立；B 组实验说不成立' })
ok(r.verdict === '!' && r.netValue === 28, '! 两段证据 → 进货但不入净值')

// ── 3b. 当前态模型（1.7.0）：翻面 / 降级 / 重试 都冲销旧数位 ─────────────────
const base = (await run({})).netValue
ok(base === 28, '基数 28（天是蓝的@0 + 月亮绕地球转@3）')
r = await run({ claim: '翻面用断言', verdict: '1', evidence: '实测：命令输出 x', place: 5 })
ok(r.netValue === base + 243, '1@place5 → +243')
r = await run({ claim: '翻面用断言', verdict: '-1', evidence: '反证：同一实测推翻', place: 0 })
ok(r.netValue === base - 1, '翻面 1@5 → -1@0：旧的 243 被冲销（净 = 基数 −1）')
r = await run({ claim: '翻面用断言', verdict: '-1', evidence: '反证：再提交一次', place: 0 })
ok(r.netValue === base - 1, '同一断言重复提交 → 不重复累加（幂等）')
r = await run({ claim: '降级用断言', verdict: '1', evidence: '实测：命令输出 y', place: 3 })
ok(r.netValue === base - 1 + 27, '1@place3 → +27')
r = await run({ claim: '降级用断言', verdict: '0' })
ok(r.netValue === base - 1, '降级成 0 → 27 被冲销')
ok(r.openZeros >= 2, '降级后进了未打掉的 0')

// ── 3c. 证据校验（1.7.0）───────────────────────────────────────────────────
await throws(() => run({ claim: '管道那条', verdict: '!', evidence: 'npm view dsh-logic0 | grep version' }), '! 只一条带管道的命令 → 不算两边被拒')
r = await run({ claim: '带推测词的实测', verdict: '1', evidence: 'npm view dsh-logic0 version → 1.7.0（可能是缓存）' })
ok(r.ok === true && r.verdict === '1', '硬来源 + 推测词 → 不再整段拒')
await throws(() => run({ claim: '   ', verdict: '1', evidence: '实测：某种来源' }), 'claim 空白但带了 verdict → 报错（不再静默只读）')
r = await run({ claim: '', verdict: '', evidence: '' })
ok(r.ok === true && r.verdict === '', '一个参数都不传 → 仍然只读账本')

// ── 4. tryte 往返：解析回去必须等于 netValue ───────────────────────────────
function parseTryte(text) {
  const digits = []
  for (const token of String(text).match(/[+-]?\d/g) || []) {
    const d = Number(token)
    if (![-1, 0, 1].includes(d)) return null
    digits.push(d)
  }
  let value = 0
  for (let i = 0; i < digits.length; i++) value += digits[i] * Math.pow(3, digits.length - 1 - i)
  return value
}
let roundTripOk = 0
let digitsOk = 0
let total = 0
let seed = 20261228
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
for (let i = 0; i < 300; i++) {
  const verdict = rnd() < 0.5 ? '1' : '-1'
  const place = Math.floor(rnd() * 6)
  const res = await run({
    claim: '往返测试断言 #' + i,
    verdict,
    evidence: '自测生成（命令 node tools/selftest.mjs）',
    place,
  })
  total += 1
  if (parseTryte(res.tryte) === res.netValue) roundTripOk += 1
  if ((String(res.tryte).match(/[+-]?\d/g) || []).every((t) => [-1, 0, 1].includes(Number(t)))) digitsOk += 1
  if (!Number.isInteger(res.netValue)) ok(false, 'netValue 是整数 #' + i)
}
ok(total === 300 && roundTripOk === 300, 'tryte 往返 300/300 无误差（实际 ' + roundTripOk + '/' + total + '）')
ok(digitsOk === 300, 'tryte 每个数位都在 {-1, 0, 1}（实际 ' + digitsOk + '/' + total + '）')

// ── 5. 数据落在 $DSH_HOME/logic0/，包里不留任何用户数据 ────────────────────
const dataDir = path.join(TMP_HOME, 'logic0')
ok(fs.existsSync(path.join(dataDir, 'state.json')), '状态写进 $DSH_HOME/logic0/state.json')
ok(fs.existsSync(path.join(dataDir, 'ledger.jsonl')), '账本写进 $DSH_HOME/logic0/ledger.jsonl')
for (const leak of ['state.json', '.state.json', 'ledger.jsonl', 'reload.log']) {
  ok(!fs.existsSync(path.join(ROOT, leak)), '包目录里没有 ' + leak)
}

// ── 6. 源码没有私人痕迹 / 只上架「定标 + 联网发散」框架 ────────────────────
const source = fs.readFileSync(LIB, 'utf8')
for (const word of ['主人', '分析员', '米娅', 'reload.log', 'art_study', 'cnki_search', 'neuro_recall', 'qwen_ask', 'bridge_submit']) {
  ok(!source.includes(word), '源码不含「' + word + '」')
}
ok(source.includes('web_search'), '联网检索（web_search）仍在 0 的阶梯里')
ok(source.includes('评估环') && source.includes('发散四律'), '评估环 + 发散四律都在')

// ── 7. 关掉能力不留副作用 ────────────────────────────────────────────────
let disposed = false
try { dispose(); disposed = true } catch (error) { /* 忽略 */ }
ok(disposed, 'disposer 能正常收尾')
let offCrashed = null
try { apply(makeCtx(), { enabled: false }) } catch (error) { offCrashed = error }
ok(offCrashed === null, 'enabled:false 时不抛错')

// ── 8. coverage / claimsTotal / unresolvedCount（v1.8.0）────────────────────
r = await run({})
ok(r.claimsTotal >= 300, 'claimsTotal 有值（实际 ' + r.claimsTotal + '）')
ok(Number.isInteger(r.unresolvedCount) && r.unresolvedCount >= 2, 'unresolvedCount 是整数（实际 ' + r.unresolvedCount + '）')
ok(typeof r.coverage === 'string' && r.coverage.includes('%'), 'coverage 是百分比字符串（实际 ' + r.coverage + '）')
ok(r.claimsTotal - r.unresolvedCount <= r.claimsTotal, '已定 + 未决 ≤ 总数（口径自洽）')

// ── 9. 阶梯事件：{claim_id, step, outcome, ts}，not_configured ≠ skipped ─────
r = await run({ claim: '水往低处流', step: 4, outcome: 'not_configured' })
ok(r.ok === true && r.note.includes('not_configured'), '阶梯事件：step 4 → not_configured 记上了')
const ledgerLines = fs.readFileSync(path.join(dataDir, 'ledger.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '')
const ladderRec = ledgerLines.map((l) => { try { return JSON.parse(l) } catch (e) { return null } }).filter((x) => x && x.kind === 'ladder').pop()
ok(!!ladderRec && typeof ladderRec.claim_id === 'string' && ladderRec.step === 4 && ladderRec.outcome === 'not_configured' && typeof ladderRec.ts === 'string', 'ledger 里的阶梯事件含 claim_id / step / outcome / ts')
await throws(() => run({ claim: '水往低处流', step: 3, outcome: 'skipped' }), '③ 写 skipped 没理由 → 被拒（该写 not_configured）')
r = await run({ claim: '水往低处流', step: 3, outcome: 'skipped', evidence: '本轮没查：证据已有，跳过' })
ok(r.ok === true, '③ 写 skipped 带理由 → 放行')
ok((await run({ claim: '水往低处流', step: 1, outcome: 'done' })).ok === true, '阶梯 done 也记')
await throws(() => run({ claim: '水往低处流', step: 2 }), 'step 不给 outcome → 被拒')
await throws(() => run({ claim: '天是蓝的', step: 3, outcome: 'done' }), '已定 ±1 的断言不能记阶梯，被拒')
await throws(() => run({ claim: '不存在的断言', step: 1, outcome: 'done' }), '未定标的断言不能记阶梯，被拒')
const beforeNet = (await run({})).netValue
r = await run({ claim: '水往低处流', step: 5, outcome: 'blocked' })
ok(r.netValue === beforeNet, '阶梯事件不改净值')

// ── 10. 本机 metrics 导出 + /state /metrics 路由（loopback only）────────────
ok(fs.existsSync(path.join(dataDir, 'metrics.json')), 'metrics.json 落在数据目录')
ok(fs.existsSync(path.join(dataDir, 'metrics.prom')), 'metrics.prom 落在数据目录')
const prom = fs.readFileSync(path.join(dataDir, 'metrics.prom'), 'utf8')
ok(prom.includes('dsh_logic0_claims_total') && prom.includes('dsh_logic0_ladder_outcome_not_configured'), 'prom 里有 claims_total 与 ladder_outcome_not_configured')
const metricsJson = JSON.parse(fs.readFileSync(path.join(dataDir, 'metrics.json'), 'utf8'))
ok(metricsJson.ladder && metricsJson.ladder.outcomes.not_configured >= 1 && metricsJson.ladder.outcomes.skipped >= 1, 'metrics.json 里 not_configured 与 skipped 分开计数')
ok(metricsJson.claimsTotal === r.claimsTotal, 'metrics.json 的 claimsTotal 与工具返回一致')

function callRoute(route, pathname, remote) {
  return new Promise((resolve) => {
    const req = { url: pathname, method: 'GET', socket: { remoteAddress: remote } }
    const res = {
      statusCode: 0,
      setHeader() {},
      end(body) { resolve({ status: this.statusCode, body: body }) },
    }
    route.handler(req, res)
  })
}
// 路由的闭包里带的是「那一次 apply 的 state」—— 前面换过 ctx，所以要重新 apply 一次拿当前实例的路由
const routesBefore = seen.routes.length
apply(makeCtx(), {})
const liveRoute = seen.routes[seen.routes.length - 1]
ok(seen.routes.length === routesBefore + 1, '新 apply 又挂了一条只读路由')
const stateRes = await callRoute(liveRoute, '/dsh-logic0/state', '127.0.0.1')
const stateJson = JSON.parse(stateRes.body)
ok(stateRes.status === 200 && stateJson.coverage && stateJson.claimsTotal === metricsJson.claimsTotal, '/state 200 且带 coverage / claimsTotal（' + stateJson.claimsTotal + ' vs ' + metricsJson.claimsTotal + '）')
const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
ok(stateJson.version === pkgVersion && stateJson.ladderOutcomes.includes('not_configured'), '/state 带版本（' + stateJson.version + '）与 ladderOutcomes')
ok(typeof stateJson.ledgerSeq === 'number' && typeof stateJson.truncatedCount === 'number' && typeof stateJson.archivedCount === 'number', '/state 带 ledgerSeq / truncatedCount / archivedCount')
const metricsRes = await callRoute(liveRoute, '/dsh-logic0/metrics', '127.0.0.1')
ok(metricsRes.status === 200 && JSON.parse(metricsRes.body).unresolvedCount === metricsJson.unresolvedCount, '/metrics 200 且数对得上')
const remoteRes = await callRoute(liveRoute, '/dsh-logic0/state', '10.0.0.5')
ok(remoteRes.status === 403, '非本机 → 403（metrics 也走同一道 loopback 闸）')
const remoteMetrics = await callRoute(liveRoute, '/dsh-logic0/metrics', '10.0.0.5')
ok(remoteMetrics.status === 403, '/metrics 非本机 → 403')

// ── 11. 迁移：归档在前、活跃在后（截断不污染当前态）─────────────────────────
const HOME2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-logic0-migrate-'))
const dir2 = path.join(HOME2, 'logic0')
fs.mkdirSync(dir2, { recursive: true })
fs.writeFileSync(path.join(dir2, 'ledger-archive.jsonl'), [
  JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', claim: '归档里的老断言', verdict: '1', digit: 1, evidence: '实测：x', place: 0, weight: 1 }),
  JSON.stringify({ ts: '2026-01-01T00:00:01.000Z', kind: 'ladder', claim_id: 'c1', step: 3, outcome: 'not_configured', claim: '归档里的老断言' }),
].join('\n') + '\n', 'utf8')
fs.writeFileSync(path.join(dir2, 'ledger.jsonl'), [
  JSON.stringify({ ts: '2026-01-02T00:00:00.000Z', claim: '归档里的老断言', verdict: '-1', digit: -1, evidence: '反证：y', place: 1, weight: 3 }),
].join('\n') + '\n', 'utf8')
process.env.DSH_HOME = HOME2
const mod2 = await import(pathToFileURL(LIB).href + '?migrate=1')
let tool2 = null
const routes2 = []
void routes2
mod2.apply({
  logger: { warn() {} },
  tools: { register(t) { tool2 = t; return () => {} } },
  get: () => undefined,
  inject: () => ({ then() {} }),
}, {})
const mig = await tool2.execute({})
ok(mig.netValue === -3, '归档在前 + 活跃在后：旧 +1 被新的 -1@place1 覆盖（净 −3，实际 ' + mig.netValue + '）')
ok(mig.claimsTotal === 1, '同一条 claim 只算一条（归档里的阶梯事件不进当前态）')
const migState = JSON.parse(fs.readFileSync(path.join(dir2, 'state.json'), 'utf8'))
ok(migState.migration && migState.migration.archiveLines === 2 && migState.migration.ledgerLines === 1, '迁移计数日志：归档 2 行 / 活跃 1 行')
ok(migState.migration && migState.migration.ladderEvents === 1, '迁移计数日志记了阶梯事件条数')
ok(migState.ladder && migState.ladder.outcomes.not_configured === 1, '阶梯计数随迁移一起恢复')
process.env.DSH_HOME = TMP_HOME

// ── 12. 400 行截断前归档 + 累计计数（v1.8.1）────────────────────────────────
const HOME3 = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-logic0-trunc-'))
const dir3 = path.join(HOME3, 'logic0')
fs.mkdirSync(dir3, { recursive: true })
const seed3 = []
for (let i = 0; i < 405; i++) seed3.push(JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', claim: '历史 #' + i, verdict: '0', digit: 0, evidence: '', source: '', place: 0, weight: 1 }))
fs.writeFileSync(path.join(dir3, 'ledger.jsonl'), seed3.join('\n') + '\n', 'utf8')
process.env.DSH_HOME = HOME3
const mod3 = await import(pathToFileURL(LIB).href + '?trunc=1')
let tool3 = null
mod3.apply({
  logger: { warn() {} },
  tools: { register(t) { tool3 = t; return () => {} } },
  get: () => undefined,
  inject: () => ({ then() {} }),
}, {})
await tool3.execute({ claim: '触发截断的断言', verdict: '1', evidence: '实测：node tools/selftest.mjs', place: 0 })
const after3 = fs.readFileSync(path.join(dir3, 'ledger.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '')
const arch3 = fs.readFileSync(path.join(dir3, 'ledger-archive.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '')
ok(after3.length === 400, 'ledger 截到 400 行（实际 ' + after3.length + '）')
ok(arch3.length === 6, '被截掉的 6 行进归档（实际 ' + arch3.length + '）')
const st3 = JSON.parse(fs.readFileSync(path.join(dir3, 'state.json'), 'utf8'))
ok(st3.ledger && st3.ledger.truncatedCount === 6 && st3.ledger.archivedCount === 6 && st3.ledger.seq === 1, 'state.ledger 记了 ledgerSeq / truncatedCount / archivedCount（' + JSON.stringify(st3.ledger) + '）')
ok(JSON.parse(after3[after3.length - 1]).seq === 1, '新写入的 ledger 记录带 seq=1')
const mlog3 = fs.readFileSync(path.join(dir3, 'migration.log'), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l))
ok(mlog3.some((r) => r.kind === 'archive' && r.moved === 6 && r.truncatedCount === 6), 'migration.log 的 archive 记录带 moved 与累计 truncatedCount')
const prom3 = fs.readFileSync(path.join(dir3, 'metrics.prom'), 'utf8')
ok(prom3.includes('dsh_logic0_truncated_count 6') && prom3.includes('dsh_logic0_ledger_seq 1'), 'prom 里有 truncated_count / ledger_seq')
ok(st3.ledger && st3.ledger.truncateEvents === 1, 'truncateEvents = 截断次数 1（与行数 6 分开）')
ok(prom3.includes('dsh_logic0_truncate_events 1'), 'prom 里有 truncate_events')

// ── 13. seq 跨重启单调（v1.8.2）：同一 DSH_HOME 再挂一次，下一条 seq 必须接着走 ──
const mod4 = await import(pathToFileURL(LIB).href + '?restart=1')
let tool4 = null
mod4.apply({
  logger: { warn() {} },
  tools: { register(t) { tool4 = t; return () => {} } },
  get: () => undefined,
  inject: () => ({ then() {} }),
}, {})
await tool4.execute({ claim: '重启后的断言', verdict: '0' })
const after4 = fs.readFileSync(path.join(dir3, 'ledger.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '')
const last4 = JSON.parse(after4[after4.length - 1])
ok(last4.seq === 2, '重启后 seq 接着上次（= 2，实际 ' + last4.seq + '）—— 不从 1 重来')
const st4 = JSON.parse(fs.readFileSync(path.join(dir3, 'state.json'), 'utf8'))
ok(st4.ledger && st4.ledger.seq === 2, 'state.ledger.seq 跟着变成 2（实际 ' + (st4.ledger && st4.ledger.seq) + '）')

// ── 14. state 里的 seq 落后于磁盘时以磁盘为准（v1.8.2，防重号）──
const st4bad = JSON.parse(fs.readFileSync(path.join(dir3, 'state.json'), 'utf8'))
st4bad.ledger.seq = 0
fs.writeFileSync(path.join(dir3, 'state.json'), JSON.stringify(st4bad), 'utf8')
const mod5 = await import(pathToFileURL(LIB).href + '?restart=2')
let tool5 = null
mod5.apply({
  logger: { warn() {} },
  tools: { register(t) { tool5 = t; return () => {} } },
  get: () => undefined,
  inject: () => ({ then() {} }),
}, {})
await tool5.execute({ claim: 'seq 被手改后的断言', verdict: '0' })
const after5 = fs.readFileSync(path.join(dir3, 'ledger.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '')
const last5 = JSON.parse(after5[after5.length - 1])
ok(last5.seq === 3, 'state.seq 被改成 0 时，磁盘最大 seq 兜底 → 新记录 seq=3（实际 ' + last5.seq + '）')

// ── 15. 归档层的二次丢弃也要计数（v1.8.3）：归档 5003 行 + 触发一次截断 → 裁掉 4 行要留痕 ──
const HOME4 = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-logic0-archdrop-'))
const dir4 = path.join(HOME4, 'logic0')
fs.mkdirSync(dir4, { recursive: true })
const archSeed = []
for (let i = 0; i < 5003; i++) archSeed.push(JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', claim: '归档历史 #' + i, verdict: '0', digit: 0, evidence: '', source: '', place: 0, weight: 1, seq: i + 1 }))
fs.writeFileSync(path.join(dir4, 'ledger-archive.jsonl'), archSeed.join('\n') + '\n', 'utf8')
const ledSeed = []
for (let i = 0; i < 400; i++) ledSeed.push(JSON.stringify({ ts: '2026-01-02T00:00:00.000Z', claim: '活跃历史 #' + i, verdict: '0', digit: 0, evidence: '', source: '', place: 0, weight: 1, seq: 6000 + i }))
fs.writeFileSync(path.join(dir4, 'ledger.jsonl'), ledSeed.join('\n') + '\n', 'utf8')
process.env.DSH_HOME = HOME4
const mod6 = await import(pathToFileURL(LIB).href + '?archdrop=1')
let tool6 = null
mod6.apply({
  logger: { warn() {} },
  tools: { register(t) { tool6 = t; return () => {} } },
  get: () => undefined,
  inject: () => ({ then() {} }),
}, {})
await tool6.execute({ claim: '触发归档裁剪的断言', verdict: '0' })
const arch4 = fs.readFileSync(path.join(dir4, 'ledger-archive.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '')
const st6 = JSON.parse(fs.readFileSync(path.join(dir4, 'state.json'), 'utf8'))
ok(arch4.length === 5000, '归档被裁回 5000 行上限（实际 ' + arch4.length + '）')
ok(st6.ledger && st6.ledger.archiveDroppedCount === 4, 'archiveDroppedCount 记了被裁掉的 4 行（实际 ' + (st6.ledger && st6.ledger.archiveDroppedCount) + '）')
const mlog6 = fs.readFileSync(path.join(dir4, 'migration.log'), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l))
ok(mlog6.some((r) => r.kind === 'archive-trim' && r.dropped === 4 && r.archiveDroppedCount === 4), 'migration.log 有 kind=archive-trim 记录（dropped 4）')
ok(typeof st6.ledger.countedSince === 'string' && st6.ledger.countedSince.length > 10, 'countedSince 标了「自此刻起计数算准」（' + st6.ledger.countedSince + '）')
const prom6 = fs.readFileSync(path.join(dir4, 'metrics.prom'), 'utf8')
ok(prom6.includes('dsh_logic0_archive_dropped_count 4'), 'prom 有 archive_dropped_count 4')
process.env.DSH_HOME = TMP_HOME

try { fs.rmSync(TMP_HOME, { recursive: true, force: true }) } catch (error) { /* 忽略 */ }
try { fs.rmSync(HOME2, { recursive: true, force: true }) } catch (error) { /* 忽略 */ }
try { fs.rmSync(HOME3, { recursive: true, force: true }) } catch (error) { /* 忽略 */ }
try { fs.rmSync(HOME4, { recursive: true, force: true }) } catch (error) { /* 忽略 */ }

console.log('通过 ' + pass + ' 项' + (fails.length === 0 ? '，全部通过' : '，失败 ' + fails.length + ' 项：'))
for (const f of fails) console.log('  ✗ ' + f)
process.exit(fails.length === 0 ? 0 : 1)
