/**
 * 7) 鉴权首屏（ui.auth）：Config.json 的 WebApiKey 为空 / 已启用时，顶栏 API Key 表单的行为。
 *
 * 挂载 src/App.vue（createAppRouter + createMemoryHistory），并把 globalThis.fetch 换成
 * 「只有请求头 X-API-Key 等于服务端 WebApiKey 才返回 200，否则 401 缺少或错误的 X-API-Key」的鉴权桩
 * （在 tests/helpers/mockBackend.js 外面包一层，其余接口行为与真实后端一致）。
 *
 * 每个场景只挂载一次（需要验证「刷新后仍然保持」的场景再挂载一次），
 * 场景内的每条计划共用同一份观测事实（DOM、请求记录、localStorage、toast）。
 */
import { mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { createAppRouter } from '../../../src/router.js'
import { api } from '../../../src/api/client'
import { createMockBackend } from '../../helpers/mockBackend.js'
import {
  resetState, resetStubs, settle, q, qa, compact, setInput, click, toastTexts, groupCases
} from './env.js'

const KEY_STORE = 'betteriot.apikey'
const AUTH_ERROR_TEXT = '缺少或错误的 X-API-Key'

/* ------------------------------------------------------------------ 鉴权桩 */

export function createAuthBackend(serverKey) {
  const backend = createMockBackend()
  const need = String(serverKey || '')
  if (need) backend.state.config.WebApiKey = need
  const log = []

  const fetch = async (url, init = {}) => {
    const path = String(url)
    const headers = (init && init.headers) || {}
    const given = Object.prototype.hasOwnProperty.call(headers, 'X-API-Key') ? String(headers['X-API-Key']) : null
    const method = (init && init.method) || 'GET'
    if (path.indexOf('/api') === 0 && need && given !== need) {
      log.push({ method, path, key: given, status: 401 })
      return {
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ error: AUTH_ERROR_TEXT }),
        json: async () => ({ error: AUTH_ERROR_TEXT })
      }
    }
    const res = await backend.fetch(url, init)
    log.push({ method, path, key: given, status: res.status })
    return res
  }

  return { fetch, log, backend }
}

/* ------------------------------------------------------------------ localStorage */

function storeGet() {
  try { return globalThis.localStorage.getItem(KEY_STORE) } catch (e) { return null }
}
function storeSet(v) {
  try { globalThis.localStorage.setItem(KEY_STORE, v) } catch (e) { /* 无 localStorage 的环境 */ }
}
function storeClear() {
  try { globalThis.localStorage.removeItem(KEY_STORE) } catch (e) { /* 无 localStorage 的环境 */ }
}

/**
 * 模拟浏览器刷新：应用状态与内存密钥清空，只保留 localStorage ——
 * 与 src/api/client.js 在页面加载时 readStoredKey() 的口径一致。
 */
function simulatePageLoad() {
  const stored = storeGet()
  api.apiKey.value = ''
  storeClear()
  if (stored !== null) { storeSet(stored); api.apiKey.value = stored }
}

/* ------------------------------------------------------------------ 挂载 */

async function mountAuth(opts) {
  const auth = createAuthBackend(opts.serverKey)
  globalThis.fetch = auth.fetch
  const keep = opts.storage === 'keep' ? storeGet() : null
  resetState()
  resetStubs()
  if (keep !== null) { storeSet(keep); api.apiKey.value = keep }
  else if (typeof opts.storedKey === 'string') { api.apiKey.set(opts.storedKey) }
  else { storeClear() }

  document.body.innerHTML = ''
  const router = createAppRouter(createMemoryHistory())
  await router.push('/overview')
  await router.isReady()
  const host = document.createElement('div')
  host.id = 'ui-test-host'
  document.body.appendChild(host)
  const wrapper = mount(App, { attachTo: host, global: { plugins: [router] } })
  await settle()

  return {
    log: auth.log,
    close() {
      try { wrapper.unmount() } catch (e) { /* 已卸载 */ }
      host.remove()
      document.body.innerHTML = ''
    }
  }
}

/* ------------------------------------------------------------------ 观测事实 */

function collectFacts(log, fromIndex) {
  const kpiEls = qa(document.body, '[data-kpi]')
  const values = kpiEls.map((el) => compact((q(el, '.v') || { textContent: '' }).textContent))
  const form = q(document.body, '[data-test="apikey-form"]')
  return {
    formPresent: !!form,
    hasInput: !!(form && q(form, '[data-test="api-key"]')),
    hasButton: !!(form && q(form, '[data-test="api-key-apply"]')),
    kpiCount: kpiEls.length,
    kpiValues: values,
    kpiHasData: kpiEls.length > 0 && values.some((v) => /[1-9]/.test(v)),
    kpiAllZero: kpiEls.length > 0 && !values.some((v) => /[1-9]/.test(v)),
    devicesLoaded: qa(document.body, '[data-test="device-row"]').length > 0,
    toasts: toastTexts(),
    requests: log.slice(fromIndex || 0).filter((r) => r.path.indexOf('/api') === 0),
    storedKey: storeGet()
  }
}

async function runScene(args) {
  const serverKey = String(args.serverKey || '')
  let env = await mountAuth({ serverKey, storedKey: typeof args.storedKey === 'string' ? args.storedKey : null })
  let from = 0

  if (typeof args.input === 'string') {
    const form = q(document.body, '[data-test="apikey-form"]')
    const inputEl = form && q(form, '[data-test="api-key"]')
    const btn = form && q(form, '[data-test="api-key-apply"]')
    if (!inputEl || !btn) {
      const facts = collectFacts(env.log, 0)
      facts.missing = '提交前顶栏没有 [data-test="apikey-form"] / [data-test="api-key"] / [data-test="api-key-apply"]'
      env.close()
      return facts
    }
    setInput(inputEl, args.input)
    from = env.log.length
    click(btn)
    await settle(30)
  }

  if (args.reload) {
    env.close()
    simulatePageLoad()
    from = 0
    env = await mountAuth({ serverKey, storage: 'keep' })
  }

  const facts = collectFacts(env.log, from)
  env.close()
  return facts
}

/* ------------------------------------------------------------------ 断言 */

function badRequests(facts, wantKey, wantStatus) {
  return facts.requests.filter((r) => r.key !== wantKey || r.status !== wantStatus)
}

function assertPlan(facts, plan, args) {
  const serverKey = String(args.serverKey || '')
  const inputKey = String(args.input || '')
  const has = (t) => facts.toasts.some((x) => x.indexOf(t) >= 0)
  switch (plan.args.assert) {
    case 'no-form':
      return facts.formPresent ? '顶栏仍然渲染 [data-test="apikey-form"]' : null
    case 'has-form':
      return facts.formPresent ? null : '顶栏没有渲染 [data-test="apikey-form"]'
    case 'form-controls':
      if (!facts.formPresent) return '顶栏没有 [data-test="apikey-form"]'
      if (!facts.hasInput) return '[data-test="apikey-form"] 内没有 [data-test="api-key"]'
      if (!facts.hasButton) return '[data-test="apikey-form"] 内没有 [data-test="api-key-apply"]'
      return null
    case 'kpi-data':
      if (facts.kpiCount !== 4) return `总览只渲染了 ${facts.kpiCount} 个 [data-kpi] 卡片，应为 4 个`
      return facts.kpiHasData ? null : `KPI 卡片没有真实数据（实际 ${JSON.stringify(facts.kpiValues)}）`
    case 'kpi-zero':
      if (facts.kpiCount !== 4) return `总览只渲染了 ${facts.kpiCount} 个 [data-kpi] 卡片，应为 4 个`
      return facts.kpiAllZero ? null : `KPI 卡片出现了真实数据（实际 ${JSON.stringify(facts.kpiValues)}）`
    case 'devices-loaded':
      return facts.devicesLoaded ? null : '总览没有 [data-test="device-row"] 行（设备列表未加载成功）'
    case 'toast-connected':
      return has('已连接主服务') ? null : `未出现「已连接主服务」提示（实际 toast：${JSON.stringify(facts.toasts)}）`
    case 'toast-wrong':
      return has('API Key 不正确') ? null : `未出现「API Key 不正确」提示（实际 toast：${JSON.stringify(facts.toasts)}）`
    case 'toast-unreachable':
      return has('无法连接主服务') ? null : `未出现「无法连接主服务」提示（实际 toast：${JSON.stringify(facts.toasts)}）`
    case 'req-nokey':
      if (!facts.requests.length) return '首屏没有发出任何 /api/* 请求'
      {
        const bad = badRequests(facts, null, 200)
        return bad.length ? `存在带 X-API-Key 或非 200 的请求：${JSON.stringify(bad.slice(0, 3))}` : null
      }
    case 'req-401-nokey':
      if (!facts.requests.length) return '场景没有发出任何 /api/* 请求'
      {
        const bad = badRequests(facts, null, 401)
        return bad.length ? `存在带 X-API-Key 或非 401 的请求：${JSON.stringify(bad.slice(0, 3))}` : null
      }
    case 'req-key':
      if (!facts.requests.length) return '点击连接 / 刷新之后没有发出 /api/* 请求'
      {
        const bad = badRequests(facts, serverKey, 200)
        return bad.length ? `存在未带 X-API-Key=${serverKey} 或非 200 的请求：${JSON.stringify(bad.slice(0, 3))}` : null
      }
    case 'req-badkey':
      if (!facts.requests.length) return '点击连接之后没有发出 /api/* 请求'
      {
        const bad = badRequests(facts, inputKey, 401)
        return bad.length ? `存在未带 X-API-Key=${inputKey} 或非 401 的请求：${JSON.stringify(bad.slice(0, 3))}` : null
      }
    case 'stored-removed':
      return facts.storedKey === null ? null : `localStorage 的 ${KEY_STORE} 仍存在（值 ${JSON.stringify(facts.storedKey)}）`
    case 'stored-kept':
      return facts.storedKey === serverKey ? null : `localStorage 的 ${KEY_STORE} 为 ${JSON.stringify(facts.storedKey)}，应为 ${serverKey}`
    default:
      return `执行器不认识该断言类型 ${JSON.stringify(plan.args.assert)}`
  }
}

/* ------------------------------------------------------------------ 入口 */

export async function runAuthPlans(plans, rec) {
  const cases = groupCases(plans, (p) => String(p.args.scene))
  for (const c of cases) {
    const errs = new Map()
    let facts = null
    try {
      facts = await runScene(c.args)
    } catch (e) {
      const msg = (e && e.message) || String(e)
      c.plans.forEach((p) => errs.set(p.id, msg))
    }
    if (facts) {
      if (facts.missing) c.plans.forEach((p) => errs.set(p.id, facts.missing))
      else c.plans.forEach((p) => { const e = assertPlan(facts, p, c.args); if (e) errs.set(p.id, e) })
    }
    c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}

export default runAuthPlans
