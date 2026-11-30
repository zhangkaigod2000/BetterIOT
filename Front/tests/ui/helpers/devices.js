/**
 * 2) 设备管理：ui.render / ui.search / ui.filter / ui.rowAction / ui.drawerClose /
 *    ui.formSave / ui.confirm / ui.formFill（表单校验矩阵）
 */
import {
  F, mountApp, q, qa, sel, click, setInput, setSelect, fieldEl, fieldValue, errFields,
  findToast, toastTexts, settle, waitUntil, groupCases, runCases, sig, stripRound, expectedDeviceVisibility, DEVICE_BY_CODE
} from './env.js'
import { actions } from '../../../src/store/appStore'

const COL_IDX = {
  设备编号: 0, 协议驱动: 1, 接入方式: 2, 状态: 3, 最后心跳: 4, 采集周期: 5, 操作: 6
}

function deviceRow(code) {
  return q(document.body, `[data-test="device-row"]${sel('data-code', code)}`)
}
function visibleCodes() {
  return qa(document.body, '[data-test="device-row"]').map((r) => r.getAttribute('data-code'))
}
async function openEdit(env, code) {
  click(q(document.body, `[data-test="row-edit"]${sel('data-code', code)}`))
  await settle(8)
  return q(document.body, '[data-test="device-drawer"]')
}
async function openAdd(env) {
  click(q(document.body, '[data-test="add-device"]'))
  await settle(6)
  return q(document.body, '[data-test="device-drawer"]')
}
async function closeDrawer() {
  const c = q(document.body, '[data-test="cancel-device"]')
  if (c) { click(c); await settle(6) }
}
function newRequests(backend, from) {
  return backend.requests.slice(from)
}
function hasReq(list, method, prefix) {
  return list.some((r) => r.method === method && r.path.indexOf(prefix) === 0)
}

/* ------------------------------------------------------------------ ui.render */

export async function runDevicesRender(plans, rec) {
  const cases = groupCases(plans, (p) => sig(stripRound(p.args)))
  const env = await mountApp('/devices')
  const errs = new Map()
  for (const c of cases) {
    const { code, column } = c.args
    const d = DEVICE_BY_CODE.get(code)
    const row = deviceRow(code)
    if (!row) { c.plans.forEach((p) => errs.set(p.id, `设备列表没有 data-code="${code}" 行`)); continue }
    const td = qa(row, 'td')[COL_IDX[column]]
    if (!td) { c.plans.forEach((p) => errs.set(p.id, `设备 ${code} 的「${column}」单元格不存在`)); continue }
    const text = td.textContent.trim()
    let err = null
    if (!text) err = `设备 ${code} 的「${column}」单元格为空`
    else if (column === '设备编号' && text.indexOf(code) < 0) err = `「设备编号」单元格未包含 ${code}`
    else if (column === '协议驱动' && text.indexOf(d.DriveType) < 0) err = `「协议驱动」单元格未包含 ${d.DriveType}`
    else if (column === '采集周期' && text.indexOf(String(d.CycleTime)) < 0) err = `「采集周期」单元格未包含 ${d.CycleTime}`
    else if (column === '操作' && !q(row, '[data-test="row-edit"]')) err = '「操作」列没有行操作按钮'
    if (err) c.plans.forEach((p) => errs.set(p.id, err))
  }
  env.close()
  c0(cases, rec, errs)
}

function c0(cases, rec, errs) {
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.search */

export async function runDevicesSearch(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ keyword: p.args.keyword, filter: p.args.filter }))
  const env = await mountApp('/devices')
  const errs = new Map()
  const search = q(document.body, '[data-test="search"]')
  if (!search) {
    cases.forEach((c) => c.plans.forEach((p) => errs.set(p.id, '设备管理缺少 data-test="search"')))
    env.close(); c0(cases, rec, errs); return
  }
  for (const c of cases) {
    const { keyword, filter } = c.args
    setInput(search, String(keyword))
    click(q(document.body, sel('data-test', 'filter-' + filter)))
    await settle(6)
    const want = expectedDeviceVisibility(keyword, filter, env.backend)
    const got = visibleCodes()
    const empty = !!q(document.body, '[data-test="empty-state"]')
    let err = null
    if (JSON.stringify(got.slice().sort()) !== JSON.stringify(want.slice().sort())) {
      err = `搜索「${keyword}」+ 筛选「${filter}」可见行 ${JSON.stringify(got)}，与后端数据一致的应为 ${JSON.stringify(want)}`
    } else if (!want.length && !empty) {
      err = `无匹配结果时未显示 data-test="empty-state"`
    } else if (want.length && empty) {
      err = `有 ${want.length} 条匹配却显示了空态`
    }
    if (err) c.plans.forEach((p) => errs.set(p.id, err))
  }
  env.close()
  c0(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.filter */

export async function runDevicesFilter(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code, filter: p.args.filter }))
  const env = await mountApp('/devices')
  const errs = new Map()
  for (const c of cases) {
    const { code, filter } = c.args
    const btn = q(document.body, sel('data-test', 'filter-' + filter))
    if (!btn) { c.plans.forEach((p) => errs.set(p.id, `缺少 data-test="filter-${filter}"`)); continue }
    click(btn)
    await settle(6)
    const want = expectedDeviceVisibility('', filter, env.backend)
    const shown = visibleCodes().indexOf(code) >= 0
    const shouldShow = want.indexOf(code) >= 0
    if (shown !== shouldShow) {
      c.plans.forEach((p) => errs.set(p.id, `筛选「${filter}」下设备 ${code} ${shouldShow ? '应当可见但被隐藏' : '不应可见但出现了'}`))
    }
  }
  env.close()
  c0(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.rowAction */

async function ensureRunning(env, code, want) {
  await waitRows()
  const row = deviceRow(code)
  if (!row) throw new Error(`设备列表没有 ${code} 行`)
  const start = q(row, '[data-test="row-start"]')
  const stop = q(row, '[data-test="row-stop"]')
  const isRunning = !!stop
  if (want === isRunning) return
  click(want ? start : stop)
  await settle(10)
  const row2 = deviceRow(code)
  if (!row2) throw new Error(`启停后设备 ${code} 行消失（列表未刷新）`)
  if (!!q(row2, '[data-test="row-stop"]') !== want) {
    throw new Error(`启停 ${code} 后行操作按钮未切换（前端未刷新设备列表）`)
  }
}

/* 从 /points 返回 /devices 时视图会重新挂载并重新 GET /api/devices，
   settle() 可能在请求尚未发出时就提前退出，因此显式等待列表出现行。 */
async function waitRows() {
  await waitUntil(() => q(document.body, '[data-test="device-row"]'))
}

export async function runDevicesRowAction(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code, action: p.args.action }))
  const order = { 'row-edit': 0, 'row-points': 1, 'row-delete': 2, 'row-stop': 3, 'row-start': 4 }
  cases.sort((a, b) => (order[a.args.action] || 0) - (order[b.args.action] || 0))
  const env = await mountApp('/devices')
  const errs = new Map()
  for (const c of cases) {
    const { code, action } = c.args
    try {
      await waitRows()
      if (action === 'row-edit') {
        const drawer = await openEdit(env, code)
        if (!drawer) throw new Error('点击 row-edit 后没有出现 data-test="device-drawer"')
        const got = fieldValue(drawer, 'DriveType')
        const want = DEVICE_BY_CODE.get(code).DriveType
        if (got !== want) throw new Error(`抽屉 DriveType 回填为 ${JSON.stringify(got)}，应为 ${want}`)
        await closeDrawer()
      } else if (action === 'row-points') {
        click(q(document.body, `[data-test="row-points"]${sel('data-code', code)}`))
        await waitUntil(() => env.router.currentRoute.value.path === '/points', 400)
        const path = env.router.currentRoute.value.path
        const qc = env.router.currentRoute.value.query.code
        if (path !== '/points') throw new Error(`row-points 跳转到 ${JSON.stringify(path)}，应为 /points`)
        if (qc !== code) throw new Error(`row-points 未带 ?code=${code}（实际 ${JSON.stringify(qc)}）`)
        if (!q(document.body, '[data-view="points"]')) throw new Error('未渲染点位配置视图')
        const selEl = q(document.body, '[data-test="device-select"]')
        if (!selEl || selEl.value !== code) throw new Error(`点位页设备选择未定位到 ${code}`)
        await env.goto('/devices')
      } else if (action === 'row-delete') {
        click(q(document.body, `[data-test="row-delete"]${sel('data-code', code)}`))
        await settle(6)
        const dlg = q(document.body, '[data-test="confirm-dialog"]')
        if (!dlg) throw new Error('点击 row-delete 后没有出现 data-test="confirm-dialog"')
        click(q(document.body, '[data-test="confirm-cancel"]'))
        await settle(6)
        if (q(document.body, '[data-test="confirm-dialog"]')) throw new Error('取消后确认弹窗未关闭')
        if (env.backend.hasRequest('DELETE', '/api/devices/')) throw new Error('取消删除却发出了 DELETE 请求')
      } else if (action === 'row-stop' || action === 'row-start') {
        const want = action === 'row-start'
        await ensureRunning(env, code, !want)
        const row = deviceRow(code)
        const before = env.backend.requests.length
        click(q(row, sel('data-test', action)))
        await settle(10)
        const suffix = action === 'row-start' ? '/start' : '/stop'
        if (!hasReq(newRequests(env.backend, before), 'POST', `/api/devices/${code}${suffix}`)) {
          throw new Error(`点击 ${action} 未发出 POST /api/devices/${code}${suffix}`)
        }
        await ensureRunning(env, code, true)
      } else {
        throw new Error(`未知的行操作 ${action}`)
      }
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  c0(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.drawerClose */

export async function runDevicesDrawerClose(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code, how: p.args.how }))
  const env = await mountApp('/devices')
  const errs = new Map()
  for (const c of cases) {
    const { code, how } = c.args
    const d = DEVICE_BY_CODE.get(code)
    try {
      const drawer = await openEdit(env, code)
      if (!drawer) throw new Error('未出现 data-test="device-drawer"')
      const gotType = fieldValue(drawer, 'DriveType')
      const gotCycle = fieldValue(drawer, 'CycleTime')
      if (gotType !== d.DriveType) throw new Error(`抽屉未回填 DriveType（实际 ${JSON.stringify(gotType)}，应为 ${d.DriveType}）`)
      if (String(gotCycle) !== String(d.CycleTime)) throw new Error(`抽屉未回填 CycleTime（实际 ${JSON.stringify(gotCycle)}，应为 ${d.CycleTime}）`)
      const before = env.backend.requests.length
      if (how === 'close') click(q(document.body, '[data-test="drawer-close"]'))
      else if (how === 'cancel') click(q(document.body, '[data-test="cancel-device"]'))
      else if (how === 'overlay') click(q(document.body, '.overlay.show'))
      else throw new Error(`未知的关闭方式 ${how}`)
      await settle(6)
      if (q(document.body, '[data-test="device-drawer"]')) throw new Error(`通过 ${how} 关闭后抽屉仍在`)
      if (hasReq(newRequests(env.backend, before), 'PUT', '/api/devices/' + code)) throw new Error(`通过 ${how} 关闭抽屉却发出了 PUT /api/devices/${code}`)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  c0(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.formSave */

export async function runDevicesFormSave(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code, remark: p.args.remark }))
  const env = await mountApp('/devices')
  const errs = new Map()
  for (const c of cases) {
    const { code, remark } = c.args
    try {
      const drawer = await openEdit(env, code)
      if (!drawer) throw new Error('未出现设备编辑抽屉')
      setInput(fieldEl(drawer, 'ReMark'), remark)
      await settle(4)
      const before = env.backend.requests.length
      click(q(document.body, '[data-test="save-device"]'))
      await settle(10)
      const added = newRequests(env.backend, before)
      const put = added.find((r) => r.method === 'PUT' && r.path === '/api/devices/' + code)
      if (!put) {
        throw new Error(`未发出 PUT /api/devices/${code}（表单被标红的字段：${JSON.stringify(errFields(document.body))}；提示：${toastTexts().join(' | ') || '无'}）`)
      }
      const body = JSON.parse(put.body)
      if (body.ReMark !== remark) throw new Error(`PUT 请求体 ReMark=${JSON.stringify(body.ReMark)}，与表单写入的 ${JSON.stringify(remark)} 不一致`)
      if (!findToast('驱动已自动重启')) throw new Error('保存成功后没有出现「驱动已自动重启」提示')
      if (errFields(document.body).length) throw new Error(`保存成功后仍有字段错误：${JSON.stringify(errFields(document.body))}`)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  c0(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.confirm */

export async function runDevicesConfirm(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code, action: p.args.action }))
  const order = { cancel: 0, close: 1, ok: 2 }
  cases.sort((a, b) => (order[a.args.action] || 0) - (order[b.args.action] || 0) || String(a.args.code).localeCompare(String(b.args.code)))
  const env = await mountApp('/devices')
  const errs = new Map()
  for (const c of cases) {
    const { code, action } = c.args
    try {
      const row = deviceRow(code)
      if (!row) throw new Error(`设备列表没有 ${code} 行（无法执行删除确认）`)
      click(q(row, '[data-test="row-delete"]'))
      await settle(6)
      const dlg = q(document.body, '[data-test="confirm-dialog"]')
      if (!dlg) throw new Error('未出现 data-test="confirm-dialog"')
      const before = env.backend.requests.length
      click(q(document.body, sel('data-test', 'confirm-' + action)))
      await settle(10)
      const added = newRequests(env.backend, before)
      if (action === 'ok') {
        if (!hasReq(added, 'DELETE', '/api/devices/' + code)) throw new Error('确认删除后未发出 DELETE 请求')
        if (deviceRow(code)) throw new Error('删除成功后列表未刷新，设备行仍在')
        env.backend.restoreDevice(code)
        await actions.loadDevices()
        await settle(8)
      } else {
        if (hasReq(added, 'DELETE', '/api/devices/')) throw new Error(`${action} 却发出了 DELETE 请求`)
        if (q(document.body, '[data-test="confirm-dialog"]')) throw new Error(`${action} 后确认弹窗未关闭`)
      }
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  c0(cases, rec, errs)
}

/* ------------------------------------------------------------------ ui.formFill */

export function formFillBucket(plan) {
  const f = plan.args.fields || {}
  if (f.DriveCode === 'TEST-CYCLE') return 'cycle'
  if (f.DriveCode === 'TEST-IP') return 'ip'
  if (f.DriveCode === 'TEST-PORT') return 'port'
  if (f.DriveCode === 'TEST-BAUD' || f.DriveCode === 'TEST-COM') return 'serial'
  return 'matrix'
}

function testedField(plan) {
  const g = plan.goal || ''
  if (g.indexOf('设备编号') >= 0) return 'DriveCode'
  if (g.indexOf('采集周期') >= 0) return 'CycleTime'
  if (g.indexOf('波特率') >= 0) return 'conn.BaudRate'
  if (g.indexOf('串口名') >= 0) return 'conn.PortName'
  if (g.indexOf('IP') >= 0) return 'conn.IP'
  if (g.indexOf('端口') >= 0) return 'conn.Port'
  return null
}

/** 计划自己声明的期望（旧版 test-plan.json 里 expectOk 有几处与规则矛盾，用于单独上报） */
function planExpectedErrors(plan) {
  const a = plan.args
  if (Array.isArray(a.expectErrors) && a.expectErrors.length) return a.expectErrors.slice().sort()
  if (a.expectOk) return []
  const f = testedField(plan)
  return f ? [f] : []
}

/**
 * 校验规则本身（不依赖前端实现）：
 *  编号 ^[A-Za-z0-9_-]+$（提交前 trim）；协议必选；周期为数字且 >= 100ms；
 *  网络类：IP 必填且为 IPv4（视图提交前会 trim），端口必须是 1-65535 的整数；
 *  串口类：串口名必填，波特率必须是 > 0 的整数。
 * 输入按 DOM 实际取值判定（number 输入框会按 HTML 规则净化非法文本）。
 */
function ruleExpectedErrors(actual, hasNet, hasSerial) {
  const errors = {}
  if (!/^[A-Za-z0-9_-]+$/.test(String(actual.DriveCode || '').trim())) errors.DriveCode = 1
  if (!actual.DriveType) errors.DriveType = 1
  const cycle = Number(actual.CycleTime)
  if (!Number.isFinite(cycle) || cycle < 100) errors.CycleTime = 1
  if (hasNet) {
    const ip = String(actual['conn.IP'] || '').trim()
    if (!ip || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) errors['conn.IP'] = 1
    const raw = String(actual['conn.Port'] || '')
    const port = Number(raw)
    if (!raw || !Number.isInteger(port) || port < 1 || port > 65535) errors['conn.Port'] = 1
  }
  if (hasSerial) {
    if (!String(actual['conn.PortName'] || '').trim()) errors['conn.PortName'] = 1
    const raw = String(actual['conn.BaudRate'] || '').trim()
    const baud = Number(raw)
    if (!raw || !Number.isInteger(baud) || baud <= 0) errors['conn.BaudRate'] = 1
  }
  return Object.keys(errors).sort()
}

async function fillDeviceForm(fields) {
  const drawer = q(document.body, '[data-test="device-drawer"]')
  if (!drawer) throw new Error('新增设备抽屉未打开')
  const readForm = () => {
    const o = {}
    qa(drawer, '[data-field]').forEach((el) => { o[el.getAttribute('data-field')] = el.type === 'checkbox' ? el.checked : el.value })
    return o
  }
  const missing = []
  let cur = readForm()
  /* 只写入与当前表单不同的值：同一抽屉里连续跑上千条用例 */
  if (fields.DriveType !== undefined && cur.DriveType !== fields.DriveType) {
    setSelect(fieldEl(drawer, 'DriveType'), fields.DriveType)
    await settle(3)
    cur = readForm()
  }
  if (fields.DriveCode !== undefined && String(cur.DriveCode) !== String(fields.DriveCode)) {
    setInput(fieldEl(drawer, 'DriveCode'), String(fields.DriveCode))
  }
  if (fields.CycleTime !== undefined && String(cur.CycleTime) !== String(fields.CycleTime)) {
    setInput(fieldEl(drawer, 'CycleTime'), String(fields.CycleTime))
  }
  await settle(3)
  Object.keys(fields).filter((k) => k.indexOf('conn.') === 0).forEach((k) => {
    const el = fieldEl(drawer, k)
    if (!el) { missing.push(k); return }
    if (String(el.value) !== String(fields[k])) setInput(el, String(fields[k]))
  })
  await settle(3)
  const actual = readForm()
  const hasNet = !!fieldEl(drawer, 'conn.IP')
  const hasSerial = !!fieldEl(drawer, 'conn.PortName')
  return { drawer, missing, actual, hasNet, hasSerial }
}

/** 把校验矩阵按 DriveType 分片（保留全部计划，含重复轮次），便于拆成多个 it() 控制单条耗时 */
export function formFillChunks(plans, size = 1200) {
  const groups = new Map()
  plans.forEach((p) => {
    const s = sig(stripRound(p.args))
    if (!groups.has(s)) groups.set(s, [])
    groups.get(s).push(p)
  })
  const byType = new Map()
  groups.forEach((list) => {
    const t = ((list[0].args || {}).fields || {}).DriveType || ''
    if (!byType.has(t)) byType.set(t, [])
    byType.get(t).push(list)
  })
  const out = []
  byType.forEach((groupList) => {
    for (let i = 0; i < groupList.length; i += size) {
      out.push([].concat.apply([], groupList.slice(i, i + size)))
    }
  })
  return out
}

export async function runDevicesFormFill(plans, rec) {
  const cases = groupCases(plans, (p) => sig(stripRound(p.args)))
  cases.sort((a, b) => String((a.args.fields || {}).DriveType || '').localeCompare(String((b.args.fields || {}).DriveType || '')))
  const env = await mountApp('/devices', { seed: { deviceSaveStatus: 400 } })
  const errs = new Map()
  const drawer = await openAdd(env)
  if (!drawer) {
    cases.forEach((c) => c.plans.forEach((p) => errs.set(p.id, '点击 add-device 后没有出现设备抽屉')))
    env.close()
    c0(cases, rec, errs)
    return
  }
  for (const c of cases) {
    const a = c.args
    try {
      if (!q(document.body, '[data-test="device-drawer"]')) {
        const reopened = await openAdd(env)
        if (!reopened) throw new Error('设备抽屉意外关闭后无法重新打开')
      }
      const { missing, actual, hasNet, hasSerial } = await fillDeviceForm(a.fields || {})
      if (missing.length) {
        throw new Error(`表单未渲染 ${missing.map((m) => `data-field="${m}"`).join(', ')}（该 DriveType 按接入方式被判定为网络类，连接参数是 IP / 端口）`)
      }
      const want = ruleExpectedErrors(actual, hasNet, hasSerial)
      const before = env.backend.requests.length
      click(q(document.body, '[data-test="save-device"]'))
      await settle(6)
      const added = newRequests(env.backend, before)
      const got = errFields(document.body).sort()
      let err = null
      if (JSON.stringify(got) !== JSON.stringify(want)) {
        err = `字段标红为 ${JSON.stringify(got)}，按校验规则应为 ${JSON.stringify(want)}（表单实际取值 ${JSON.stringify(actual)}）`
      } else if (!want.length) {
        const code = String((a.fields || {}).DriveCode || '').trim()
        if (!hasReq(added, 'PUT', '/api/devices/')) err = `校验应通过并可保存，但未发出 PUT /api/devices/${code}`
        const saveBtn = q(document.body, '[data-test="save-device"]')
        if (!err && saveBtn && saveBtn.disabled) err = '校验应通过但保存按钮被禁用'
      } else if (hasReq(added, 'PUT', '/api/devices/')) {
        err = `校验未通过（${JSON.stringify(want)}）却发出了 PUT 请求`
      }
      if (!err) {
        const planWant = planExpectedErrors(c.plans[0])
        if (JSON.stringify(planWant) !== JSON.stringify(want)) {
          err = `计划期望（expectOk=${JSON.stringify(a.expectOk)}, expectErrors=${JSON.stringify(a.expectErrors || [])}）与校验规则推导 ${JSON.stringify(want)} 矛盾`
        }
      }
      if (err) throw new Error(err)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  c0(cases, rec, errs)
}
