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

try { fs.rmSync(TMP_HOME, { recursive: true, force: true }) } catch (error) { /* 忽略 */ }

console.log('通过 ' + pass + ' 项' + (fails.length === 0 ? '，全部通过' : '，失败 ' + fails.length + ' 项：'))
for (const f of fails) console.log('  ✗ ' + f)
process.exit(fails.length === 0 ? 0 : 1)
