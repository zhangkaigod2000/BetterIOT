/**
 * 3) 点位配置：ui.selectDevice / ui.pointEdit / ui.render（JSON 预览）/ ui.copyJson / ui.formSave
 */
import {
  F, mountApp, q, qa, sel, click, setInput, setSelect, fieldEl, findToast, toastTexts, settle,
  groupCases, sig, stripRound, POINT_COLS, POINT_BASELINE, kindOf, DEVICE_BY_CODE, clipboardWrites
} from './env.js'
import { validatePointRow } from '../../../src/domain/pointSchema'

const POINT_ARRAY_KEY = { results: 'Results', tags: 'Tags', modbus: 'Commands', dlt645: 'Commands', none: null }

function viewRoot() { return q(document.body, '[data-view="points"]') }
function pointRows() { return qa(document.body, '[data-test="point-row"]') }
function rowFields(row) { return qa(row, '[data-field]') }
function rowValues(row) {
  const out = {}
  rowFields(row).forEach((el) => { out[el.getAttribute('data-field')] = el.type === 'checkbox' ? el.checked : el.value })
  return out
}
function rowErrFields(row) { return qa(row, '.perr').map((el) => el.getAttribute('data-field')) }
/** 标红控件旁边的 .tbl-sub 才是错误文案 */
function rowErrTexts(row) {
  return qa(row, '.perr').map((el) => {
    const next = el.nextElementSibling
    if (next && next.classList.contains('tbl-sub')) return next.textContent.trim()
    const td = el.closest('td')
    const sub = td && q(td, '.tbl-sub')
    return sub ? sub.textContent.trim() : ''
  })
}
function selectEl() { return q(document.body, '[data-test="device-select"]') }
function allCodes() { return F.devices.map((d) => d.DriveCode) }

async function pickDevice(code) {
  const other = allCodes().find((c) => c !== code)
  setSelect(selectEl(), other)
  await settle(10)
  setSelect(selectEl(), code)
  await settle(10)
}

async function assertColumns(root, kind, cols) {
  const ths = qa(root, 'table thead th')
  const dataCols = ths.length ? ths.length - 2 : 0
  if (dataCols !== cols.length) {
    return `表格数据列 ${dataCols} 列，计划要求 ${cols.length} 列（结构 ${kind}）`
  }
  if (kind === 'none') {
    if (pointRows().length || qa(root, '[data-field]').length) return '固定报文协议不应出现点位表或编辑控件'
    return null
  }
  const rows = pointRows()
  if (!rows.length) return null
  click(q(rows[0], '[data-test="row-edit"]'))
  await settle(8)
  const got = rowFields(pointRows()[0]).map((e) => e.getAttribute('data-field')).sort()
  click(q(pointRows()[0], '[data-test="row-cancel"]'))
  await settle(8)
  if (JSON.stringify(got) !== JSON.stringify(cols.slice().sort())) {
    return `编辑行控件为 ${JSON.stringify(got)}，计划要求列 ${JSON.stringify(cols.slice().sort())}`
  }
  return null
}

/* ------------------------------------------------------------------ ui.selectDevice */

export async function runPointsSelectDevice(plans, rec) {
  const direct = plans.filter((p) => p.args.code)
  const switchPlans = plans.filter((p) => p.args.from)

  const dCases = groupCases(direct, (p) => sig({ code: p.args.code }))
  for (const c of dCases) {
    const env = await mountApp('/points?code=' + encodeURIComponent(c.args.code))
    const errs = new Map()
    const root = viewRoot()
    try {
      if (!root) throw new Error('未渲染点位配置视图')
      const s = selectEl()
      if (!s) throw new Error('缺少 data-test="device-select"')
      if (s.value !== c.args.code) throw new Error(`设备选择为 ${JSON.stringify(s.value)}，应定位到 ${c.args.code}`)
      const err = await assertColumns(root, c.args.kind, c.args.cols)
      if (err) throw new Error(err)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
    env.close()
    c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }

  const sCases = groupCases(switchPlans, (p) => sig({ from: p.args.from, to: p.args.to }))
  const byFrom = new Map()
  sCases.forEach((c) => {
    if (!byFrom.has(c.args.from)) byFrom.set(c.args.from, [])
    byFrom.get(c.args.from).push(c)
  })
  for (const [from, list] of byFrom) {
    const env = await mountApp('/points?code=' + encodeURIComponent(from))
    const errs = new Map()
    for (const c of list) {
      try {
        const root = viewRoot()
        if (!root) throw new Error('未渲染点位配置视图')
        setSelect(selectEl(), c.args.to)
        await settle(12)
        if (selectEl().value !== c.args.to) throw new Error(`切换后设备选择为 ${JSON.stringify(selectEl().value)}，应为 ${c.args.to}`)
        const wantCols = POINT_COLS[c.args.kind]
        const err = await assertColumns(root, c.args.kind, wantCols)
        if (err) throw new Error(err)
      } catch (e) {
        c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
      }
    }
    env.close()
    list.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
  }
}

/* ------------------------------------------------------------------ ui.pointEdit */

async function runNewPointCase(c, errs) {
  const { code, kind, col, value } = c.args
  const baseline = POINT_BASELINE[kind]
  click(q(document.body, '[data-test="add-point"]'))
  await settle(8)
  const rows = pointRows()
  const idx = rows.length - 1
  const row = rows[idx]
  if (!row) throw new Error('点击 add-point 后没有出现编辑行')
  const fields = rowFields(row)
  const wantFields = POINT_COLS[kind]
  if (JSON.stringify(fields.map((e) => e.getAttribute('data-field')).sort()) !== JSON.stringify(wantFields.slice().sort())) {
    throw new Error(`编辑行控件 ${JSON.stringify(fields.map((e) => e.getAttribute('data-field')))} 与列结构不一致`)
  }
  fields.forEach((el) => {
    const key = el.getAttribute('data-field')
    const v = key === col ? value : baseline[key]
    if (el.tagName === 'SELECT') {
      el.value = String(v)
      el.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      setInput(el, String(v))
    }
  })
  await settle(6)
  const target = pointRows()[idx]
  const actual = rowValues(target)
  const expected = validatePointRow(actual, kind)
  const countBefore = pointRows().length
  click(q(target, '[data-test="row-save"]'))
  await settle(8)
  const after = pointRows()
  const rowAfter = after[idx]
  if (expected.ok) {
    if (after.length !== countBefore) throw new Error(`校验通过的点位应保留（行数 ${countBefore} → ${after.length}）`)
    if (!rowAfter || rowFields(rowAfter).length) throw new Error('保存成功后该行仍处于编辑态')
    if (rowErrFields(rowAfter).length) throw new Error(`保存成功后仍有标红单元格 ${JSON.stringify(rowErrFields(rowAfter))}`)
    const saved = rowValues(rowAfter)
    const got = qa(rowAfter, 'td').map((td) => td.textContent.trim())
    if (got.join('|').indexOf(String(actual[wantFields[0]] || '').trim()) < 0) {
      // 只要求行内容按列顺序写回（第一列必然非空）
      throw new Error(`保存后行内容未写回：${JSON.stringify(got.slice(0, 3))}`)
    }
    click(q(rowAfter, '[data-test="row-del"]'))
    await settle(8)
  } else {
    if (!rowAfter || !rowFields(rowAfter).length) throw new Error(`校验应失败（${JSON.stringify(expected.errors)}）但行被保存`)
    const gotErr = rowErrFields(rowAfter).sort()
    const wantErr = Object.keys(expected.errors).sort()
    if (JSON.stringify(gotErr) !== JSON.stringify(wantErr)) {
      throw new Error(`标红单元格为 ${JSON.stringify(gotErr)}，validatePointRow 判定应为 ${JSON.stringify(wantErr)}`)
    }
    const texts = rowErrTexts(rowAfter)
    if (texts.some((t) => !t)) throw new Error('标红单元格没有错误文案')
    click(q(rowAfter, '[data-test="row-cancel"]'))
    await settle(8)
    if (pointRows().length !== countBefore - 1) throw new Error('取消新增行后行数未回退')
  }
}

async function runExistingPointCase(c, errs) {
  const { code, kind, index, action } = c.args
  let rows = pointRows()
  if (index >= rows.length) throw new Error(`设备 ${code} 没有第 ${index + 1} 个点位行（当前 ${rows.length} 行）`)
  /* 上一条用例可能把该行留在编辑态（例如校验未通过时不会退出编辑），先复位 */
  if (rowFields(rows[index]).length) {
    const cancel = q(rows[index], '[data-test="row-cancel"]')
    if (cancel) { click(cancel); await settle(8) }
  }
  rows = pointRows()
  const original = qa(rows[index], 'td').map((td) => td.textContent.trim())
  if (action === 'edit') {
    click(q(rows[index], '[data-test="row-edit"]'))
    await settle(8)
    const r = pointRows()[index]
    if (!r || !rowFields(r).length) throw new Error('点击 row-edit 后行未进入编辑态')
    if (!r.classList.contains('editing')) throw new Error('编辑行缺少 .editing 标记')
    click(q(r, '[data-test="row-cancel"]'))
    await settle(8)
    const back = qa(pointRows()[index], 'td').map((td) => td.textContent.trim())
    if (JSON.stringify(back) !== JSON.stringify(original)) throw new Error('取消编辑后未恢复原值')
  } else if (action === 'save') {
    click(q(rows[index], '[data-test="row-edit"]'))
    await settle(8)
    const r = pointRows()[index]
    const actual = rowValues(r)
    const expected = validatePointRow(actual, kind)
    click(q(r, '[data-test="row-save"]'))
    await settle(8)
    const after = pointRows()[index]
    if (expected.ok) {
      if (!after || rowFields(after).length) throw new Error(`校验通过（现有点位）但保存后仍停留在编辑态`)
      if (rowErrFields(after).length) throw new Error(`保存后出现标红 ${JSON.stringify(rowErrFields(after))}`)
    } else if (!after || !rowFields(after).length) {
      throw new Error(`validatePointRow 判定 ${JSON.stringify(expected.errors)}，但行被直接保存`)
    } else if (JSON.stringify(rowErrFields(after).sort()) !== JSON.stringify(Object.keys(expected.errors).sort())) {
      throw new Error(`标红单元格 ${JSON.stringify(rowErrFields(after))} 与校验结论 ${JSON.stringify(Object.keys(expected.errors))} 不一致`)
    }
  } else if (action === 'cancel') {
    click(q(rows[index], '[data-test="row-edit"]'))
    await settle(8)
    const r = pointRows()[index]
    const editable = rowFields(r).filter((el) => el.tagName !== 'SELECT')
    if (!editable.length) throw new Error('编辑行没有可修改的输入控件')
    setInput(editable[0], '已修改-应被撤销')
    await settle(6)
    click(q(pointRows()[index], '[data-test="row-cancel"]'))
    await settle(8)
    const back = qa(pointRows()[index], 'td').map((td) => td.textContent.trim())
    if (JSON.stringify(back) !== JSON.stringify(original)) throw new Error('点击 row-cancel 后未恢复原值')
  } else if (action === 'del') {
    const count = rows.length
    click(q(rows[index], '[data-test="row-del"]'))
    await settle(8)
    if (pointRows().length !== count - 1) throw new Error(`删除后行数 ${pointRows().length}，应为 ${count - 1}`)
    await pickDevice(code)
  } else {
    throw new Error(`未知的点位行操作 ${action}`)
  }
}

export async function runPointsPointEdit(plans, rec) {
  const byCode = new Map()
  plans.forEach((p) => {
    if (!byCode.has(p.args.code)) byCode.set(p.args.code, [])
    byCode.get(p.args.code).push(p)
  })
  for (const [code, list] of byCode) {
    const kind = kindOf(DEVICE_BY_CODE.get(code).DriveType)
    const env = await mountApp('/points?code=' + encodeURIComponent(code))
    const errs = new Map()
    if (kind === 'none') {
      list.forEach((p) => errs.set(p.id, `设备 ${code} 的协议 ${DEVICE_BY_CODE.get(code).DriveType} 无点位表，无法执行 ${p.args.action || p.args.col}`))
      env.close()
      list.forEach((p) => rec.record(p.id, false, errs.get(p.id)))
      continue
    }
    const cases = groupCases(list, (p) => sig(stripRound(p.args)))
    for (const c of cases) {
      try {
        if (c.args.index === 'new') await runNewPointCase(c, errs)
        else await runExistingPointCase(c, errs)
      } catch (e) {
        c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
      }
    }
    env.close()
    list.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}

/* ------------------------------------------------------------------ ui.render（JSON 预览） */

/* 预览 JSON 里的点位条数：ModBusRTU 的表格是把 Commands[].Results 摊平成行，
   所以按 Results 总数比对，而不是 Commands 分组数。 */
function previewPointCount(obj, kind, arrKey) {
  const arr = obj[arrKey]
  if (!Array.isArray(arr)) return null
  if (kind === 'modbus') return arr.reduce((s, c) => s + (Array.isArray(c.Results) ? c.Results.length : 0), 0)
  return arr.length
}

export async function runPointsRender(plans, rec) {
  const byCode = new Map()
  plans.forEach((p) => {
    if (!byCode.has(p.args.code)) byCode.set(p.args.code, [])
    byCode.get(p.args.code).push(p)
  })
  for (const [code, list] of byCode) {
    const env = await mountApp('/points?code=' + encodeURIComponent(code))
    const errs = new Map()
    const kind = list[0].args.kind
    const arrKey = POINT_ARRAY_KEY[kind]
    const d = DEVICE_BY_CODE.get(code)
    const pre = q(document.body, '[data-test="json-preview"]')
    let baseErr = null
    if (!pre) baseErr = '缺少 data-test="json-preview"'
    else {
      const text = pre.textContent
      let obj = null
      try { obj = JSON.parse(text) } catch (e) { baseErr = 'JSON 预览不是合法 JSON：' + (e && e.message) }
      if (obj) {
        if (obj.DriveCode !== code) baseErr = `预览 DriveCode=${JSON.stringify(obj.DriveCode)}，应为 ${code}`
        else if (obj.DriveType !== d.DriveType) baseErr = `预览 DriveType=${JSON.stringify(obj.DriveType)}，应为 ${d.DriveType}`
        else if (Number(obj.CycleTime) !== Number(d.CycleTime)) baseErr = `预览 CycleTime=${JSON.stringify(obj.CycleTime)}，应为 ${d.CycleTime}`
        else if (arrKey) {
          if (!Array.isArray(obj[arrKey])) baseErr = `预览缺少点位数组 ${arrKey}`
          else if (kind === 'modbus' && obj[arrKey].some((c) => !Array.isArray(c.Results) || !c.Results.length)) {
            baseErr = '预览的 ModBusRTU Commands 分组缺少 Results 数组'
          } else if (previewPointCount(obj, kind, arrKey) !== pointRows().length) {
            baseErr = `预览 ${arrKey} 的点位条数 ${previewPointCount(obj, kind, arrKey)}，与表格 ${pointRows().length} 行不一致`
          }
        } else if (obj.Results || obj.Tags || obj.Commands) {
          baseErr = '固定报文协议的预览不应包含 Results / Tags / Commands 数组'
        }
      }
    }
    if (baseErr) list.forEach((p) => errs.set(p.id, baseErr))
    env.close()
    list.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}

/* ------------------------------------------------------------------ ui.copyJson */

export async function runPointsCopyJson(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code }))
  for (const c of cases) {
    const env = await mountApp('/points?code=' + encodeURIComponent(c.args.code))
    const errs = new Map()
    try {
      const btn = q(document.body, '[data-test="copy-json"]')
      if (!btn) throw new Error('缺少 data-test="copy-json"')
      click(btn)
      await settle(8)
      const last = clipboardWrites.slice(-1)[0]
      if (!last) throw new Error('点击复制按钮没有写入剪贴板')
      const obj = JSON.parse(last)
      if (obj.DriveCode !== c.args.code) throw new Error(`复制到剪贴板的 JSON DriveCode=${JSON.stringify(obj.DriveCode)}`)
      if (!findToast('已复制')) throw new Error('复制后没有出现成功 toast')
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
    env.close()
    c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}

/* ------------------------------------------------------------------ ui.formSave（保存整份配置） */

export async function runPointsFormSave(plans, rec) {
  const cases = groupCases(plans, (p) => sig({ code: p.args.code, kind: p.args.kind }))
  for (const c of cases) {
    const env = await mountApp('/points?code=' + encodeURIComponent(c.args.code))
    const errs = new Map()
    const arrKey = POINT_ARRAY_KEY[c.args.kind]
    const d = DEVICE_BY_CODE.get(c.args.code)
    for (const p of c.plans) {
      try {
        const btn = q(document.body, '[data-test="save-points"]')
        if (!btn) throw new Error('缺少 data-test="save-points"')
        const before = env.backend.requests.length
        click(btn)
        await settle(12)
        const added = env.backend.requests.slice(before)
        const put = added.find((r) => r.method === 'PUT' && r.path === '/api/devices/' + c.args.code)
        if (!put) {
          const bad = pointRows().map((r) => rowErrFields(r)).filter((a) => a.length)
          throw new Error(`未发出 PUT /api/devices/${c.args.code}（标红的点位字段：${JSON.stringify(bad)}；提示：${toastTexts().join(' | ') || '无'}）`)
        }
        const body = JSON.parse(put.body)
        if (body.DriveType !== d.DriveType) throw new Error(`请求体 DriveType=${JSON.stringify(body.DriveType)}`)
        if (arrKey && !Array.isArray(body[arrKey])) throw new Error(`请求体缺少该协议的点位数组 ${arrKey}`)
        if (arrKey && previewPointCount(body, c.args.kind, arrKey) !== pointRows().length) {
          throw new Error(`请求体 ${arrKey} 的点位条数 ${previewPointCount(body, c.args.kind, arrKey)}，与表格 ${pointRows().length} 行不一致`)
        }
        if (!arrKey && (body.Results || body.Tags || body.Commands)) throw new Error('固定报文协议不应提交点位数组')
      } catch (e) {
        errs.set(p.id, (e && e.message) || String(e))
      }
    }
    env.close()
    c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}
