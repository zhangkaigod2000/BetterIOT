/**
 * 6) 数据与告警：ui.paginate / ui.search / ui.pause / ui.export / ui.render
 * 期望行集直接由 mockBackend 的 /api/data 契约推导（后端是数据口径的唯一来源）。
 */
import {
  F, mountApp, q, qa, sel, click, setInput, setSelect, settle, groupCases, sig, compact,
  expectedDataRows, lastBlobParts, downloads
} from './env.js'

const PAGE_SIZE = 15

function pageInfo() {
  const el = q(document.body, '[data-test="page-info"]')
  if (!el) return null
  const m = el.textContent.match(/第\s*(\d+)\s*\/\s*(\d+)\s*页/)
  if (!m) return null
  return { page: Number(m[1]), pages: Number(m[2]) }
}
function rows() { return qa(document.body, '[data-test="data-row"]') }
function dataSearch() { return q(document.body, '[data-test="data-search"]') }
function deviceFilter() { return q(document.body, '[data-test="device-filter"]') }

async function stepTo(target) {
  let guard = 0
  while (guard++ < 80) {
    const cur = pageInfo()
    if (!cur) throw new Error('缺少 data-test="page-info" 或页码无法解析')
    if (cur.page === target) return cur
    const key = cur.page < target ? 'next-page' : 'prev-page'
    const btn = q(document.body, sel('data-test', key))
    if (!btn || btn.disabled) throw new Error(`无法从第 ${cur.page} 页翻到第 ${target} 页`)
    click(btn)
    await settle(3)
  }
  throw new Error('翻页未收敛')
}

async function setFilters(code, keyword) {
  const selEl = deviceFilter()
  if (!selEl) throw new Error('缺少 data-test="device-filter"')
  setSelect(selEl, code || 'all')
  if (keyword !== undefined) setInput(dataSearch(), String(keyword))
  await settle(12)
}

function recordAll(cases, rec, errs) {
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.paginate */

export async function runDataPaginate(plans, rec, opts = {}) {
  const cases = groupCases(plans, (p) => sig({ action: p.args.action, page: p.args.page }))
  const env = await mountApp('/data', opts)
  const errs = new Map()
  if (process.env.UI_DEBUG) {
    console.log('DATA debug requests', env.backend.requests.map((r) => r.method + ' ' + r.path).join(' | '))
    console.log('DATA debug rows', rows().length,
      'emptyState', !!q(document.body, '[data-test="empty-state"]'),
      'pageInfo', !!q(document.body, '[data-test="page-info"]'),
      'viewText', ((q(document.body, '[data-view="data"]') || { textContent: '' }).textContent || '').slice(0, 400))
  }
  const next = cases.filter((c) => c.args.action === 'next').sort((a, b) => a.args.page - b.args.page)
  const prev = cases.filter((c) => c.args.action === 'prev').sort((a, b) => b.args.page - a.args.page)
  try {
    for (const c of next) {
      try {
        const info = await stepTo(c.args.page)
        if (info.page !== c.args.page) throw new Error(`page-info 显示第 ${info.page} 页，应为第 ${c.args.page} 页`)
        if (info.page > info.pages) throw new Error(`页码 ${info.page} 超出总页数 ${info.pages}`)
        if (rows().length > PAGE_SIZE) throw new Error(`第 ${info.page} 页有 ${rows().length} 行，超过每页 ${PAGE_SIZE} 条`)
      } catch (e) { c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e))) }
    }
    const last = pageInfo()
    if (last) await stepTo(last.pages)
    for (const c of prev) {
      try {
        const info = await stepTo(c.args.page)
        if (info.page !== c.args.page) throw new Error(`page-info 显示第 ${info.page} 页，应为第 ${c.args.page} 页`)
        if (rows().length > PAGE_SIZE) throw new Error(`第 ${info.page} 页有 ${rows().length} 行，超过每页 ${PAGE_SIZE} 条`)
      } catch (e) { c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e))) }
    }
  } finally {
    env.close()
  }
  recordAll(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.search */

export async function runDataSearch(plans, rec, opts = {}) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code, keyword: p.args.keyword }))
  const env = await mountApp('/data', opts)
  const errs = new Map()
  try {
    for (const c of cases) {
      try {
        await setFilters(c.args.code, c.args.keyword)
        const want = expectedDataRows(env.backend, c.args.code, c.args.keyword)
        const got = rows()
        const wantShown = Math.min(PAGE_SIZE, want.length)
        if (got.length !== wantShown) {
          throw new Error(`显示 ${got.length} 行，后端按设备 ${c.args.code} + 关键字「${c.args.keyword}」共 ${want.length} 行，首页应显示 ${wantShown} 行`)
        }
        const kw = String(c.args.keyword).trim().toLowerCase()
        for (const r of got) {
          const tds = qa(r, 'td')
          const code = tds[0].textContent.trim()
          if (code !== c.args.code) throw new Error(`可见行设备为 ${JSON.stringify(code)}，与筛选 ${c.args.code} 不符`)
          if (kw && r.textContent.toLowerCase().indexOf(kw) < 0) throw new Error(`可见行不匹配关键字「${c.args.keyword}」`)
        }
        if (want.length && !got.length) throw new Error(`后端有 ${want.length} 行匹配，页面却显示空态`)
        if (!want.length && !q(document.body, '[data-test="empty-state"]')) throw new Error('无匹配数据时未显示 data-test="empty-state"')
      } catch (e) { c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e))) }
    }
  } finally {
    env.close()
  }
  recordAll(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.pause */

export async function runDataPause(plans, rec, opts = {}) {
  const cases = groupCases(plans, (p) => sig({ round: p.args.round }))
  const env = await mountApp('/data', opts)
  const errs = new Map()
  try {
    for (const c of cases) {
      try {
        const btn = q(document.body, '[data-test="pause-toggle"]')
        if (!btn) throw new Error('缺少 data-test="pause-toggle"')
        if (btn.getAttribute('aria-pressed') !== 'false') throw new Error('进入页面时实时推送应处于未暂停状态')
        let before = env.backend.requests.length
        click(btn)
        await settle(4)
        if (btn.getAttribute('aria-pressed') !== 'true') throw new Error('暂停后 aria-pressed 未变为 true')
        env.tick(12000)
        await settle(6)
        const paused = env.backend.requests.slice(before).filter((r) => r.path.indexOf('/api/data') === 0)
        if (paused.length) throw new Error(`暂停后 12 秒内仍发出了 ${paused.length} 次 /api/data 轮询`)
        before = env.backend.requests.length
        click(btn)
        await settle(4)
        if (btn.getAttribute('aria-pressed') !== 'false') throw new Error('继续后 aria-pressed 未恢复 false')
        env.tick(4000)
        await settle(6)
        const resumed = env.backend.requests.slice(before).filter((r) => r.path.indexOf('/api/data') === 0)
        if (!resumed.length) throw new Error('点击「继续」后没有恢复 /api/data 轮询')
      } catch (e) { c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e))) }
    }
  } finally {
    env.close()
  }
  recordAll(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.export */

export async function runDataExport(plans, rec, opts = {}) {
  const cases = groupCases(plans, (p) => sig({ filter: p.args.filter }))
  const env = await mountApp('/data', opts)
  const errs = new Map()
  try {
    for (const c of cases) {
      try {
        const f = c.args.filter
        const isCode = !!f && F.devices.some((d) => d.DriveCode === f)
        await setFilters(isCode ? f : 'all', isCode ? undefined : (f === null ? '' : f))
        const want = expectedDataRows(env.backend, isCode ? f : 'all', isCode ? '' : (f || ''))
        downloads.length = 0
        click(q(document.body, '[data-test="export-csv"]'))
        await settle(8)
        if (!downloads.length) throw new Error('点击 export-csv 没有触发下载')
        const name = downloads[0].download
        if (!/^betteriot-data-/.test(name)) throw new Error(`下载文件名为 ${JSON.stringify(name)}，应以 betteriot-data- 开头`)
        if (!/\.csv$/.test(name)) throw new Error(`下载文件名 ${JSON.stringify(name)} 不是 .csv`)
        const parts = lastBlobParts()
        if (!parts || !parts.length) throw new Error('下载内容为空')
        const text = String(parts[0])
        const head = text.split('\n')[0].replace(/^﻿/, '')
        if (head.split(',')[0] !== 'DriveCode') throw new Error(`CSV 首列为 ${JSON.stringify(head.split(',')[0])}，应为 DriveCode`)
        const lines = text.split('\n').slice(1).filter((l) => l.trim())
        if (lines.length !== want.length) throw new Error(`CSV 有 ${lines.length} 行数据，当前筛选下应有 ${want.length} 行`)
        if (isCode && lines.some((l) => l.split(',')[0] !== f)) throw new Error('CSV 中存在其它设备的数据行')
      } catch (e) { c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e))) }
    }
  } finally {
    env.close()
  }
  recordAll(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.render */

const LEVEL_ALLOWED = { warn: ['warn', 'error'], error: ['error'], all: ['info', 'warn', 'error'] }

export async function runDataRender(plans, rec, opts = {}) {
  const pagePlans = plans.filter((p) => p.args.page)
  const levelPlans = plans.filter((p) => p.args.level)
  const errs = new Map()
  const env = await mountApp('/data', opts)
  try {
    const sorted = groupCases(pagePlans, (p) => sig({ page: p.args.page })).sort((a, b) => a.args.page - b.args.page)
    for (const c of sorted) {
      try {
        await stepTo(c.args.page)
        const first = rows()[0]
        if (!first) throw new Error(`第 ${c.args.page} 页没有 data-test="data-row"`)
        const tds = qa(first, 'td')
        if (tds.length !== 5) throw new Error(`数据行有 ${tds.length} 列，应为 5 列`)
        const empty = []
        tds.forEach((td, i) => { if (!td.textContent.trim()) empty.push(i + 1) })
        if (empty.length) throw new Error(`第 ${c.args.page} 页首行缺少列 ${empty.join(',')}`)
        const want = expectedDataRows(env.backend, 'all', '')
        const expect = want[(c.args.page - 1) * PAGE_SIZE]
        if (expect) {
          if (tds[0].textContent.trim() !== expect.DriveCode) throw new Error(`首行设备为 ${JSON.stringify(tds[0].textContent.trim())}，应为 ${expect.DriveCode}`)
          if (tds[1].textContent.indexOf(expect.DataName) < 0) throw new Error(`首行点位为 ${JSON.stringify(tds[1].textContent.trim())}，应为 ${expect.DataName}`)
          if (tds[2].textContent.indexOf(String(expect.DataValue)) < 0) throw new Error(`首行数值为 ${JSON.stringify(tds[2].textContent.trim())}，应为 ${expect.DataValue}`)
          if (!/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(tds[3].textContent)) throw new Error(`首行采集时间不是 YYYY-MM-DD HH:MM:SS：${JSON.stringify(tds[3].textContent.trim())}`)
          const wantSent = expect.Sended ? '已上报' : '待上报'
          if (tds[4].textContent.indexOf(wantSent) < 0) throw new Error(`首行上报状态为 ${JSON.stringify(tds[4].textContent.trim())}，应为「${wantSent}」`)
        }
      } catch (e) { c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e))) }
    }

    for (const c of groupCases(levelPlans, (p) => sig({ level: p.args.level }))) {
      const level = c.args.level
      const allowed = LEVEL_ALLOWED[level]
      let err = null
      const seg = q(document.body, '[data-test="event-filter"]')
      if (!seg) err = '缺少 data-test="event-filter" 事件级别筛选'
      const opt = seg && q(seg, `[data-level="${level}"]`)
      if (!err && !opt) err = `事件筛选缺少 data-level="${level}" 选项`
      if (!err) {
        click(opt)
        await settle(6)
        if (!opt.classList.contains('active')) err = `点击 data-level="${level}" 后该选项未处于选中态`
        const items = qa(document.body, '[data-test="event-list"] [data-event-level]')
        const wantCount = env.backend.state.events.filter((e) => allowed.indexOf(e.level) >= 0).length
        if (!err && !items.length) err = `按「${level}」筛选后 data-test="event-list" 没有事件条目（后端有 ${wantCount} 条）`
        if (!err && items.length !== wantCount) {
          err = `按「${level}」筛选显示 ${items.length} 条事件，后端该级别共 ${wantCount} 条`
        }
        if (!err) {
          const bad = Array.from(new Set(items.map((i) => i.getAttribute('data-event-level')).filter((l) => allowed.indexOf(l) < 0)))
          if (bad.length) err = `事件列表出现级别 ${bad.join(',')}，与「${level}」过滤不一致`
        }
        if (!err) {
          const cnt = q(document.body, '[data-test="event-count"]')
          if (!cnt) err = '缺少 data-test="event-count" 计数文案'
          else if (compact(cnt.textContent).indexOf('显示' + items.length) < 0) {
            err = `计数文案为 ${JSON.stringify(compact(cnt.textContent))}，未同步当前筛选的 ${items.length} 条`
          }
        }
        click(q(document.body, '[data-test="event-filter"] [data-level="all"]'))
        await settle(4)
      }
      if (err) c.plans.forEach((p) => errs.set(p.id, err))
    }
  } finally {
    env.close()
  }
  plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
}
