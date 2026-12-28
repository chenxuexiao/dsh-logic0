// 真 cordis 联调：用宿主那份 @deepseek-ai/cordis 起一个最小 Context，
// 验证「软依赖 + 延迟挂载」在新旧宿主上都成立（服务后到也能挂上）。
// 用法：node tools/cordis-check.mjs [cordis 安装目录]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { register } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

register('./loader.mjs', import.meta.url) // @deepseek-ai/dsh-tools → 桩

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const CORDIS_DIR = process.argv[2] || 'E:\\deepseekhardness\\dsh-rebuild\\node_modules\\@deepseek-ai\\cordis'

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-logic0-cordis-'))
process.env.DSH_HOME = TMP_HOME

const cordisMod = await import(pathToFileURL(path.join(CORDIS_DIR, 'lib', 'index.js')).href)
const Context = cordisMod.Context || (cordisMod.default && cordisMod.default.Context) || cordisMod.default
if (typeof Context !== 'function') {
  console.log('拿不到 cordis 的 Context（导出：' + Object.keys(cordisMod).join(', ') + '）—— 跳过')
  process.exit(2)
}

const plugin = await import(pathToFileURL(path.join(ROOT, 'lib', 'index.js')).href)

let pass = 0
const fails = []
const ok = (cond, name) => { if (cond) pass += 1; else fails.push(name) }
const settle = async (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))

// ── 场景 A：只有 tools（headless 形态），插件必须照样挂上 ────────────────────
{
  const ctx = new Context()
  const seen = { tool: null, prompts: 0, routes: 0 }
  ctx.provide('tools', { register(tool) { seen.tool = tool; return () => {} } })
  ctx.plugin(plugin)
  await settle()
  ok(seen.tool !== null && seen.tool.name === 'logic0', 'A: 只有 tools 时工具注册上了')

  // 服务后到（就是 0.1.0-rc.6 的启动顺序问题）：延迟挂载必须还能补上
  ctx.provide('systemPrompt', { section(spec) { seen.prompts += 1; return () => {} } })
  ctx.provide('webServer', { register() { seen.routes += 1; return () => {} } })
  await settle()
  ok(seen.prompts === 1, 'A: systemPrompt 后到 → 提示段补挂上了（实际 ' + seen.prompts + '）')
  ok(seen.routes === 1, 'A: webServer 后到 → 只读路由补挂上了（实际 ' + seen.routes + '）')
  ok(seen.tool !== null, 'A: 后到的服务没有影响已注册的工具')
}

// ── 场景 B：三个服务一开始就都在 ──────────────────────────────────────────
{
  const ctx = new Context()
  const seen = { tool: null, prompts: 0, routes: 0 }
  ctx.provide('tools', { register(tool) { seen.tool = tool; return () => {} } })
  ctx.provide('systemPrompt', { section() { seen.prompts += 1; return () => {} } })
  ctx.provide('webServer', { register() { seen.routes += 1; return () => {} } })
  ctx.plugin(plugin, { enabled: true, promptSection: true, order: 91, route: true })
  await settle()
  ok(seen.tool !== null, 'B: 工具注册上了')
  ok(seen.prompts === 1, 'B: 提示段注册上了')
  ok(seen.routes === 1, 'B: 只读路由注册上了')
}

// ── 场景 C：enabled:false ─────────────────────────────────────────────────
{
  const ctx = new Context()
  const seen = { tool: null }
  ctx.provide('tools', { register(tool) { seen.tool = tool; return () => {} } })
  ctx.plugin(plugin, { enabled: false })
  await settle()
  ok(seen.tool === null, 'C: enabled:false 不注册任何东西')
}

try { fs.rmSync(TMP_HOME, { recursive: true, force: true }) } catch (error) { /* 忽略 */ }

console.log('真 cordis 联调：通过 ' + pass + ' 项' + (fails.length === 0 ? '，全部通过' : '，失败 ' + fails.length + ' 项：'))
for (const f of fails) console.log('  ✗ ' + f)
process.exit(fails.length === 0 ? 0 : 1)
