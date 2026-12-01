/**
 * 汇总 50000 条测试计划的执行结果，生成 tests/TEST-REPORT.md。
 * 用法： node tests/report.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const plans = JSON.parse(fs.readFileSync(path.join(here, 'plans', 'test-plan.json'), 'utf8').replace(/^\uFEFF/, ''))
const resultsDir = path.join(here, 'results')

const byId = new Map()
const files = fs.existsSync(resultsDir) ? fs.readdirSync(resultsDir).filter((f) => f.endsWith('.json')) : []
files.forEach((f) => {
  JSON.parse(fs.readFileSync(path.join(resultsDir, f), 'utf8')).forEach((r) => {
    byId.set(r.id, { id: r.id, pass: !!r.pass, error: r.error || '', category: path.basename(f, '.json') })
  })
})

const executed = plans.filter((p) => byId.has(p.id)).map((p) => ({ plan: p, result: byId.get(p.id) }))
const missing = plans.filter((p) => !byId.has(p.id))
const failed = executed.filter((e) => !e.result.pass)

function tally(rows, keyFn) {
  const out = new Map()
  rows.forEach((e) => {
    const k = keyFn(e.plan)
    if (!out.has(k)) out.set(k, { total: 0, pass: 0, fail: 0 })
    const t = out.get(k)
    t.total++
    if (e.result.pass) t.pass++
    else t.fail++
  })
  return out
}

const pct = (n, d) => (d === 0 ? '0.00' : ((n / d) * 100).toFixed(2)) + '%'
const byType = tally(executed, (p) => p.type)
const byModule = tally(executed, (p) => p.module)
const byKind = tally(executed, (p) => p.kind)

const uiTotal = (byType.get('ui') || { total: 0 }).total
const lines = []
lines.push('# BetterIOT Web 配置端 测试执行报告')
lines.push('')
lines.push(`- 测试计划总数：**${plans.length}**（生成器：\`Front/tests/plans/generate-plans.mjs\`）`)
//接口契约类计划打的是真实后端，记录本次被测实例，便于区分本机与远端（如 192.168.8.203）的结果
lines.push(`- 被测后端（api 类计划）：**${process.env.BETTERIOT_API_BASE || 'http://127.0.0.1:5080'}**`)
lines.push(`- 已执行：**${executed.length}** 条；未执行：**${missing.length}** 条`)
lines.push(`- 通过：**${executed.length - failed.length}** 条（${pct(executed.length - failed.length, executed.length || 1)}）`)
lines.push(`- 失败：**${failed.length}** 条`)
lines.push(`- 页面操作类（type=ui）：${uiTotal} 条，占计划总数 ${pct(uiTotal, plans.length)}（要求 ≥ 50%）`)
lines.push('')
lines.push('## 按测试类型')
lines.push('')
lines.push('| 类型 | 说明 | 计划 | 通过 | 失败 | 通过率 |')
lines.push('| --- | --- | ---: | ---: | ---: | ---: |')
const TYPE_CN = { ui: '页面操作（Vue 组件 + jsdom 真实交互）', api: '后端接口契约（真实 HTTP 调用）', unit: '前端领域逻辑（校验/转换/归一化）' }
;[...byType.entries()].sort((a, b) => b[1].total - a[1].total).forEach(([t, v]) => {
  lines.push(`| ${t} | ${TYPE_CN[t] || t} | ${v.total} | ${v.pass} | ${v.fail} | ${pct(v.pass, v.total)} |`)
})
lines.push('')
lines.push('## 按功能模块')
lines.push('')
lines.push('| 模块 | 计划 | 通过 | 失败 | 通过率 |')
lines.push('| --- | ---: | ---: | ---: | ---: |')
;[...byModule.entries()].sort((a, b) => b[1].total - a[1].total).forEach(([m, v]) => {
  lines.push(`| ${m} | ${v.total} | ${v.pass} | ${v.fail} | ${pct(v.pass, v.total)} |`)
})
lines.push('')
lines.push('## 按用例种类')
lines.push('')
lines.push('| 种类 | 计划 | 通过 | 失败 |')
lines.push('| --- | ---: | ---: | ---: |')
;[...byKind.entries()].sort((a, b) => b[1].total - a[1].total).forEach(([k, v]) => {
  lines.push(`| ${k} | ${v.total} | ${v.pass} | ${v.fail} |`)
})
lines.push('')
lines.push('## 失败明细')
lines.push('')
if (!failed.length) {
  lines.push('无失败用例。')
} else {
  lines.push('| 编号 | 模块 | 种类 | 测试目标 | 失败原因 |')
  lines.push('| --- | --- | --- | --- | --- |')
  failed.slice(0, 200).forEach((e) => {
    const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
    lines.push(`| ${e.plan.id} | ${e.plan.module} | ${e.plan.kind} | ${esc(e.plan.goal)} | ${esc(e.result.error)} |`)
  })
  if (failed.length > 200) lines.push(`| … | … | … | 其余 ${failed.length - 200} 条见 tests/results/*.json | |`)
}
lines.push('')
const out = path.join(here, 'TEST-REPORT.md')
fs.writeFileSync(out, lines.join('\n'))
console.log('plans=' + plans.length, 'executed=' + executed.length, 'pass=' + (executed.length - failed.length), 'fail=' + failed.length, 'missing=' + missing.length)
console.log('report ->', out)
