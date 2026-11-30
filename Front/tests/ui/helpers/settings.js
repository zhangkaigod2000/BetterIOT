/**
 * 5) 系统参数：ui.formFill / ui.formSave / ui.toggle / ui.render
 * 校验结论以 src/domain/pointSchema.js#validateConfig（与后端 PUT /api/config 同一规则）为契约，
 * 用例验证的是「视图是否真的按契约标红字段 / 发出请求」。
 */
import {
  mountApp, q, qa, sel, click, setInput, setCheckbox, fieldEl, errFields, findToast, settle,
  groupCases, sig, stripRound
} from './env.js'
import { validateConfig } from '../../../src/domain/pointSchema'
import { state } from '../../../src/store/appStore'

const CFG_KEYS = [
  'MQTTEnable', 'MQTTerver', 'MQTTPort', 'ClientId', 'MQTTUsr', 'MQTTPsw', 'Topic_IOTDATA',
  'InfluxEnable', 'InfluxUrl', 'InfluxToken', 'InfluxOrg', 'InfluxBucket',
  'UdpEnable', 'UdpListenPort', 'WebUrl', 'WebApiKey'
]
const BOOL_KEYS = ['MQTTEnable', 'InfluxEnable', 'UdpEnable']
const NUM_KEYS = ['MQTTPort', 'UdpListenPort']

function viewRoot() { return q(document.body, '[data-view="settings"]') }

/** 从 DOM 读回当前表单，按视图提交口径还原 PUT /api/config 请求体 */
function payloadFromDom(root) {
  const out = {}
  CFG_KEYS.forEach((k) => {
    const el = fieldEl(root, k)
    if (!el) throw new Error(`系统参数缺少 data-field="${k}"`)
    if (BOOL_KEYS.indexOf(k) >= 0) out[k] = !!el.checked
    else if (NUM_KEYS.indexOf(k) >= 0) out[k] = Number(el.value === '' ? 0 : el.value)
    else out[k] = String(el.value).trim()
  })
  return out
}

async function resetForm(env) {
  env.backend.restoreConfig()
  /* 上一次保存可能已经把 state.config 改成新值，清空缓存才会真正重新 GET /api/config */
  state.config = null
  const btn = q(document.body, '[data-test="reset-config"]')
  if (!btn) throw new Error('缺少 data-test="reset-config"')
  click(btn)
  await settle(12)
}

function assertSaveOutcome(env, before, expectedOk, wantNote) {
  const added = env.backend.requests.slice(before)
  const put = added.find((r) => r.method === 'PUT' && r.path === '/api/config')
  const gotErr = errFields(document.body).sort()
  if (expectedOk) {
    if (gotErr.length) return `校验应通过，但字段被标红 ${JSON.stringify(gotErr)}`
    if (!put) return '校验通过却没有发出 PUT /api/config'
    if (wantNote && !findToast('需重启服务后生效')) return '保存成功却没有出现「需重启服务后生效」提示'
    return null
  }
  if (!gotErr.length) return '校验应不通过，但没有任何字段被标红'
  if (put) return `校验未通过（${JSON.stringify(gotErr)}）却发出了 PUT /api/config`
  return null
}

/* ------------------------------------------------------------------ ui.formFill */

export async function runSettingsFormFill(plans, rec) {
  const cases = groupCases(plans, (p) => sig(stripRound(p.args)))
  const env = await mountApp('/settings')
  const errs = new Map()
  for (const c of cases) {
    try {
      const root = viewRoot()
      if (!root) throw new Error('未渲染系统参数视图')
      await resetForm(env)
      const fields = c.args.fields || {}
      const key = Object.keys(fields)[0]
      const el = fieldEl(root, key)
      if (!el) throw new Error(`系统参数缺少 data-field="${key}"`)
      setInput(el, String(fields[key]))
      await settle(6)
      const body = payloadFromDom(root)
      const check = validateConfig(body)
      const before = env.backend.requests.length
      click(q(document.body, '[data-test="save-config"]'))
      await settle(10)
      const gotErr = errFields(document.body).sort()
      const wantErr = Object.keys(check.errors).sort()
      if (JSON.stringify(gotErr) !== JSON.stringify(wantErr)) {
        throw new Error(`字段标红 ${JSON.stringify(gotErr)}，validateConfig 判定为 ${JSON.stringify(wantErr)}（${key}=${JSON.stringify(fields[key])}）`)
      }
      const msg = assertSaveOutcome(env, before, check.ok, false)
      if (msg) throw new Error(msg)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.formSave（WebUrl × WebApiKey） */

export async function runSettingsFormSave(plans, rec) {
  const web = plans.filter((p) => p.args.fields && p.args.fields.WebUrl !== undefined)
  const flags = plans.filter((p) => p.args.fields && p.args.fields.MQTTEnable !== undefined)
  const resets = plans.filter((p) => p.args.reset)
  const errs = new Map()
  const record = (list) => list.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))

  const env = await mountApp('/settings')

  const webCases = groupCases(web, (p) => sig(stripRound(p.args)))
  for (const c of webCases) {
    try {
      const root = viewRoot()
      await resetForm(env)
      const f = c.args.fields
      setInput(fieldEl(root, 'WebUrl'), String(f.WebUrl))
      setInput(fieldEl(root, 'WebApiKey'), String(f.WebApiKey))
      await settle(6)
      /* 契约是 validateConfig（WebUrl 必须 http(s):// 开头；非本机监听必须设置 WebApiKey），
         计划自带的 expectOk 只用于交叉核对，不一致时单独上报 */
      const check = validateConfig(payloadFromDom(root))
      const before = env.backend.requests.length
      click(q(document.body, '[data-test="save-config"]'))
      await settle(10)
      const msg = assertSaveOutcome(env, before, check.ok, true)
      if (msg) throw new Error(`${JSON.stringify(f)} → ${msg}`)
      if (c.args.expectOk !== undefined && !!c.args.expectOk !== check.ok) {
        throw new Error(
          `计划期望（expectOk=${JSON.stringify(c.args.expectOk)}）与 validateConfig 判定 ${JSON.stringify(Object.keys(check.errors))} 矛盾（${JSON.stringify(f)}）`
        )
      }
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  record(webCases)

  const flagCases = groupCases(flags, (p) => sig(stripRound(p.args)))
  for (const c of flagCases) {
    try {
      const root = viewRoot()
      await resetForm(env)
      const f = c.args.fields
      ;['MQTTEnable', 'InfluxEnable', 'UdpEnable'].forEach((k) => setCheckbox(fieldEl(root, k), f[k]))
      await settle(6)
      const body = payloadFromDom(root)
      const check = validateConfig(body)
      const before = env.backend.requests.length
      click(q(document.body, '[data-test="save-config"]'))
      await settle(10)
      const msg = assertSaveOutcome(env, before, check.ok, true)
      if (msg) throw new Error(msg)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  record(flagCases)

  const resetCases = groupCases(resets, (p) => sig({ reset: true }))
  for (const c of resetCases) {
    try {
      const root = viewRoot()
      await resetForm(env)
      const original = fieldEl(root, 'MQTTUsr').value
      setInput(fieldEl(root, 'MQTTUsr'), 'tmp-' + (c.plans[0].args.round || 0))
      await settle(4)
      const before = env.backend.requests.length
      click(q(document.body, '[data-test="reset-config"]'))
      await settle(12)
      const added = env.backend.requests.slice(before)
      if (added.some((r) => r.method === 'PUT' && r.path === '/api/config')) throw new Error('点击「放弃修改」却发出了 PUT /api/config')
      const now = fieldEl(root, 'MQTTUsr').value
      if (now !== original) throw new Error(`放弃修改后 MQTTUsr 为 ${JSON.stringify(now)}，应恢复为 ${JSON.stringify(original)}`)
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  record(resetCases)

  env.close()
}

/* ------------------------------------------------------------------ ui.toggle */

export async function runSettingsToggle(plans, rec) {
  const cases = groupCases(plans, (p) => sig(stripRound(p.args)))
  const env = await mountApp('/settings')
  const errs = new Map()
  for (const c of cases) {
    try {
      const root = viewRoot()
      if (!root) throw new Error('未渲染系统参数视图')
      await resetForm(env)
      const f = c.args.flags
      ;['MQTTEnable', 'InfluxEnable', 'UdpEnable'].forEach((k) => {
        setCheckbox(fieldEl(root, k), f[k])
      })
      await settle(8)
      for (const k of ['MQTTEnable', 'InfluxEnable', 'UdpEnable']) {
        const el = fieldEl(root, k)
        if (!!el.checked !== !!f[k]) throw new Error(`${k} 开关状态为 ${el.checked}，应设为 ${f[k]}`)
        const wrap = el.closest('[data-field-wrap]')
        const lbl = wrap && q(wrap, '.lbl')
        const want = f[k] ? '已启用' : '已停用'
        if (!lbl || lbl.textContent.trim() !== want) throw new Error(`${k} 开关文案为 ${JSON.stringify(lbl && lbl.textContent.trim())}，应为「${want}」`)
      }
      const pre = q(document.body, '[data-test="config-preview"]')
      if (!pre) throw new Error('缺少 data-test="config-preview"')
      const text = pre.textContent
      for (const k of ['MQTTEnable', 'InfluxEnable', 'UdpEnable']) {
        const want = `"${k}": ${f[k] ? 'true' : 'false'}`
        if (text.indexOf(want) < 0) throw new Error(`config-preview 未同步 ${want}`)
      }
    } catch (e) {
      c.plans.forEach((p) => errs.set(p.id, (e && e.message) || String(e)))
    }
  }
  env.close()
  cases.forEach((c) => c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id))))
}

/* ------------------------------------------------------------------ ui.render（回填 Config.json） */

export async function runSettingsRender(plans, rec) {
  const env = await mountApp('/settings')
  const errs = new Map()
  for (const p of plans) {
    try {
      await env.goto('/drives')
      await env.goto('/settings')
      const root = viewRoot()
      if (!root) throw new Error('未渲染系统参数视图')
      if (!q(document.body, '[data-test="restart-note"]')) throw new Error('缺少 data-test="restart-note"')
      const cfg = env.backend.state.config
      const missing = []
      const wrong = []
      CFG_KEYS.forEach((k) => {
        const el = fieldEl(root, k)
        if (!el) { missing.push(k); return }
        const want = cfg[k]
        if (BOOL_KEYS.indexOf(k) >= 0) {
          if (!!el.checked !== !!want) wrong.push(`${k}=${el.checked}(应 ${!!want})`)
        } else {
          if (String(el.value) !== String(want === undefined || want === null ? '' : want)) {
            wrong.push(`${k}=${JSON.stringify(el.value)}(应 ${JSON.stringify(String(want))})`)
          }
        }
      })
      if (missing.length) throw new Error(`缺少 ${missing.length} 个 data-field：${missing.join(',')}`)
      if (wrong.length) throw new Error(`字段未正确回填 Config.json：${wrong.join('; ')}`)
    } catch (e) {
      errs.set(p.id, (e && e.message) || String(e))
    }
  }
  env.close()
  plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
}
