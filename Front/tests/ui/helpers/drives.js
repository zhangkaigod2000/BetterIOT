/**
 * 4) 驱动与协议库：ui.search / ui.render / ui.rowAction / ui.brandFilter / ui.expand / ui.filter
 */
import {
  F, mountApp, q, qa, sel, click, setInput, setSelect, fieldEl, settle, waitUntil,
  groupCases, sig, expectedDriveMatch, DRIVE_BY_TYPE
} from './env.js'

function viewRoot() { return q(document.body, '[data-view="drives"]') }
function driveRow(type) { return q(document.body, `[data-test="drive-row"]${sel('data-type', type)}`) }
function allDriveRows() { return qa(document.body, '[data-test="drive-row"]') }

/* ------------------------------------------------------------------ ui.search */

export async function runDrivesSearch(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ keyword: p.args.keyword, type: p.args.type }))
  const env = await mountApp('/drives')
  const errs = new Map()
  const input = q(document.body, '[data-test="drive-search"]')
  if (!input) {
    cases.forEach((c) => c.plans.forEach((p) => errs.set(p.id, '缺少 data-test="drive-search"')))
    env.close()
    cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
    return
  }
  for (const c of cases) {
    setInput(input, String(c.args.keyword))
    await settle(6)
    const want = expectedDriveMatch({ DriveType: c.args.type }, c.args.keyword)
    const shown = !!driveRow(c.args.type)
    if (shown !== want) {
      const msg = `搜索「${c.args.keyword}」时驱动 ${c.args.type} ${want ? '应当出现但被隐藏' : '不应出现却可见'}`
      c.plans.forEach((p) => errs.set(p.id, msg))
    }
  }
  env.close()
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.render */

export async function runDrivesRender(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ type: p.args.type }))
  const env = await mountApp('/drives')
  const errs = new Map()
  for (const c of cases) {
    const raw = DRIVE_BY_TYPE.get(c.args.type) || {}
    const row = driveRow(c.args.type)
    let err = null
    if (!row) err = `驱动库没有 data-type="${c.args.type}" 行`
    else {
      const group = row.closest('[data-test="brand-group"]')
      const tds = qa(row, 'td')
      const want = [raw.DriveName || c.args.type, c.args.type, null, raw.ConfigClassName, raw.DriveStartFile, raw.Version]
      if (!group || group.getAttribute('data-brand') !== raw.DriveBrand) {
        err = `驱动 ${c.args.type} 的分组品牌为 ${JSON.stringify(group && group.getAttribute('data-brand'))}，应为 ${raw.DriveBrand}`
      } else {
        for (let i = 0; i < tds.length && !err; i++) {
          const w = want[i]
          if (w === undefined || w === null) continue
          const text = tds[i].textContent.trim()
          if (!text) err = `驱动 ${c.args.type} 的第 ${i + 1} 列为空`
          else if (text.indexOf(String(w)) < 0) err = `驱动 ${c.args.type} 的第 ${i + 1} 列为 ${JSON.stringify(text)}，应包含 ${JSON.stringify(String(w))}`
        }
      }
    }
    if (err) c.plans.forEach((p) => errs.set(p.id, err))
  }
  env.close()
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.rowAction */

export async function runDrivesRowAction(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ type: p.args.type }))
  const env = await mountApp('/drives')
  const errs = new Map()
  for (const c of cases) {
    try {
      const btn = q(document.body, `[data-test="new-device-from-drive"]${sel('data-type', c.args.type)}`)
      if (!btn) throw new Error(`驱动 ${c.args.type} 行没有 data-test="new-device-from-drive"`)
      click(btn)
      await waitUntil(() => env.router.currentRoute.value.path === '/devices')
      const path = env.router.currentRoute.value.path
      if (path !== '/devices') throw new Error(`跳转到了 ${JSON.stringify(path)}，应为 /devices`)
      if (!q(document.body, '[data-view="devices"]')) throw new Error('未渲染设备管理视图')
      const drawer = q(document.body, '[data-test="device-drawer"]')
      if (!drawer) throw new Error('跳转后没有打开新增设备抽屉')
      const got = fieldEl(drawer, 'DriveType')
      if (!got) throw new Error('抽屉没有 data-field="DriveType"')
      if (got.value !== c.args.type) throw new Error(`抽屉 DriveType 预填为 ${JSON.stringify(got.value)}，应为 ${c.args.type}`)
      click(q(document.body, '[data-test="cancel-device"]'))
      await settle(6)
      await env.goto('/drives')
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.brandFilter */

export async function runDrivesBrandFilter(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ brand: p.args.brand }))
  const env = await mountApp('/drives')
  const errs = new Map()
  const select = q(document.body, '[data-test="brand-select"]')
  for (const c of cases) {
    if (!select) { c.plans.forEach((p) => errs.set(p.id, '缺少 data-test="brand-select"')); continue }
    try {
      setSelect(select, c.args.brand)
      await settle(10)
      const groups = qa(document.body, '[data-test="brand-group"]')
      const brands = groups.map((g) => g.getAttribute('data-brand'))
      if (JSON.stringify(brands) !== JSON.stringify([c.args.brand])) {
        throw new Error(`筛选品牌后出现的分组为 ${JSON.stringify(brands)}，只应有 ${c.args.brand}`)
      }
      const want = F.drives.filter((d) => d.DriveBrand === c.args.brand).length
      const got = allDriveRows().length
      if (got !== want) throw new Error(`品牌 ${c.args.brand} 显示 ${got} 个驱动，DriveList.json 中是 ${want} 个`)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.expand */

export async function runDrivesExpand(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ brand: p.args.brand }))
  const env = await mountApp('/drives')
  const errs = new Map()
  for (const c of cases) {
    try {
      const g = q(document.body, `[data-test="brand-group"]${sel('data-brand', c.args.brand)}`)
      if (!g) throw new Error(`没有 data-brand="${c.args.brand}" 的分组`)
      const summary = q(g, 'summary')
      if (!summary) throw new Error('品牌分组没有 summary')
      const initial = g.open
      click(summary)
      await settle(6)
      if (g.open === initial) throw new Error('点击 summary 后 open 属性未切换')
      click(summary)
      await settle(6)
      if (g.open !== initial) throw new Error('再次点击 summary 后 open 没有回到初始状态')
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.filter（清除筛选） */

export async function runDrivesFilter(plans, rec) {
  const env = await mountApp('/drives')
  const errs = new Map()
  try {
    setInput(q(document.body, '[data-test="drive-search"]'), 'zzz-not-exist')
    await settle(8)
    if (allDriveRows().length !== 0) throw new Error('搜索 zzz-not-exist 后仍有驱动行')
    const clear = q(document.body, '[data-test="clear-filters"]')
    if (!clear) throw new Error('没有 data-test="clear-filters"')
    click(clear)
    await settle(10)
    const got = allDriveRows().length
    if (got !== F.drives.length) throw new Error(`清除筛选后恢复 ${got} 行，应为 ${F.drives.length} 行`)
  } catch (e) {
    plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
  }
  env.close()
  plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
}
