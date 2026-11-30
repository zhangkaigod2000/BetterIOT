/**
 * 1) 总览：ui.render（KPI / 链路节点 / 驱动状态行 / 趋势图）与 ui.navigate。
 * 按「运行场景」分组：80 个场景 = 80 次挂载，同一场景内的所有断言共用一次挂载。
 */
import {
  F, mountApp, q, qa, sel, esc, compact, click, settle, waitUntil, groupCases, runCases, sig, stripRound
} from './env.js'

const KPI_LABEL = { online: '在线驱动 / 已配置' }

function assertKpi(root, plan) {
  const e = plan.args.expect
  const key = KPI_LABEL[e.kpi] || e.kpi
  const el = q(root, `${sel('data-kpi', key)} .v`)
  if (!el) return `未渲染 data-kpi="${key}"`
  const got = compact(el.textContent)
  const want = compact(e.value)
  if (got !== want) return `data-kpi="${key}" 显示 ${JSON.stringify(got)}，计划要求 ${JSON.stringify(want)}`
  return null
}

function assertNode(root, plan) {
  const e = plan.args.expect
  const el = q(root, sel('data-node', e.node))
  if (!el) return `未渲染链路节点 data-node="${e.node}"`
  const has = (c) => el.classList.contains(c)
  const want = e.state || ''
  if (want && !has(want)) return `链路节点「${e.node}」样式类为 ${JSON.stringify(el.className)}，计划要求带 "${want}"`
  const extra = ['bad', 'idle'].filter((c) => c !== want && has(c))
  if (extra.length) return `链路节点「${e.node}」不应为 ${extra.join('/') }（实际类 ${JSON.stringify(el.className)}）`
  if (!want && has('bad')) return `链路节点「${e.node}」不应处于 bad`
  return null
}

const OVERVIEW_COL = { 状态: 2 }

function assertRowState(root, plan) {
  const e = plan.args.expect
  const row = q(root, `[data-test="device-row"]${sel('data-code', e.row)}`)
  if (!row) return `驱动状态表缺少 data-code="${e.row}" 行`
  const td = qa(row, 'td')[OVERVIEW_COL['状态']]
  if (!td) return `设备 ${e.row} 的状态单元格不存在`
  const want = e.silent ? '运行中·无心跳' : (e.running ? '在线' : '已停止')
  const got = td.textContent.trim()
  if (got !== want) return `设备 ${e.row} 状态显示「${got}」，计划要求「${want}」`
  const dot = q(td, '.dot')
  const wantTone = e.silent ? 'danger' : (e.running ? 'ok' : '')
  if (!dot) return `设备 ${e.row} 的状态单元格缺少状态点`
  if (wantTone && !dot.classList.contains(wantTone)) return `设备 ${e.row} 状态点样式不是 ${wantTone}`
  if (!wantTone && (dot.classList.contains('ok') || dot.classList.contains('danger'))) return `设备 ${e.row} 已停止却显示有心跳/异常状态点`
  return null
}

function assertChart(root) {
  const svg = q(root, 'svg.spark')
  const bars = q(root, 'div.bars')
  if (!svg) return '趋势图缺少 svg.spark'
  if (!bars) return '趋势图缺少 div.bars'
  if (bars.children.length <= 0) return '趋势图柱数为 0'
  return null
}

function assertOverviewCase(root, plan) {
  const e = plan.args.expect || {}
  if (e.kpi) return assertKpi(root, plan)
  if (e.node) return assertNode(root, plan)
  if (e.row) return assertRowState(root, plan)
  if (e.chart) return assertChart(root)
  return `计划没有可执行的断言（expect=${JSON.stringify(e)}）`
}

export async function runOverviewRender(plans, rec) {
  /* 按「运行场景」分组：同一场景的 18 条断言共用一次挂载 */
  const cases = groupCases(plans, (p) => sig(p.args.scenario))
  const debug = !!process.env.UI_DEBUG
  for (const c of cases) {
    const t0 = Date.now()
    const env = await mountApp('/overview', { seed: { scenario: c.args.scenario } })
    const t1 = Date.now()
    const errs = new Map()
    const root = q(document.body, '[data-view="overview"]')
    if (!root) {
      c.plans.forEach((p) => errs.set(p.id, '总览视图根 [data-view="overview"] 未渲染'))
    } else {
      c.plans.forEach((p) => {
        const e = assertOverviewCase(root, p)
        if (e) errs.set(p.id, e)
      })
    }
    env.close()
    if (debug) console.log('scenario', c.plans.length, 'mount', t1 - t0, 'assert', Date.now() - t1, 'heapMB', Math.round(process.memoryUsage().heapUsed / 1048576))
    c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}

const GOTO = { '/devices': 'goto-devices', '/data': 'goto-data' }

export async function runOverviewNavigate(plans, rec) {
  const cases = groupCases(plans, (p) => sig(p.args.scenario))
  for (const c of cases) {
    const env = await mountApp('/overview', { seed: { scenario: c.args.scenario } })
    const errs = new Map()
    for (const p of c.plans) {
      const to = p.args.expect && p.args.expect.to
      const btn = q(document.body, sel('data-test', GOTO[to] || ''))
      if (!btn) {
        errs.set(p.id, `总览缺少 data-test="${GOTO[to]}" 入口`)
        continue
      }
      const from = env.router.currentRoute.value.fullPath
      click(btn)
      await waitUntil(() => env.router.currentRoute.value.fullPath !== from, 400)
      const path = env.router.currentRoute.value.path
      const view = q(document.body, `[data-view="${to.replace('/', '')}"]`)
      const page = document.body.dataset.page
      if (path !== to) errs.set(p.id, `点击后路由为 ${JSON.stringify(path)}，计划要求 ${to}`)
      else if (!view) errs.set(p.id, `路由已到 ${to} 但没有渲染 [data-view="${to.replace('/', '')}"]`)
      else if (page !== to.replace('/', '')) errs.set(p.id, `document.body.dataset.page=${JSON.stringify(page)}，应为 ${to.replace('/', '')}`)
      await env.goto('/overview')
    }
    env.close()
    c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}
