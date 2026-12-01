/**
 * 页面操作测试的运行环境：
 *  - 用 tests/helpers/mockBackend.js 替换 globalThis.fetch（src/api/client.js 全部经由 fetch）
 *  - 用 createMemoryHistory 复用 src/router.js 导出的路由表挂载 App，使 ui.navigate 可断言真实路由
 *  - 为 jsdom 缺失的能力打桩（clipboard / ObjectURL / <a download> 点击 / matchMedia）
 *  - 提供「按场景分组复用挂载」与「逐条记录」的工具
 */
import { mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { createAppRouter } from '../../../src/router.js'
import { state } from '../../../src/store/appStore'
import { api } from '../../../src/api/client'
import { createMockBackend } from '../../helpers/mockBackend.js'
import { fixtures } from '../../helpers/fixtures.js'
import { setLang } from '../../../src/i18n/locale'

export const F = fixtures()

/* ------------------------------------------------------------------ 桩 */

export const downloads = []
export const clipboardWrites = []
let objectUrls = []
let lastBlob = null

export function installBrowserStubs() {
  if (!globalThis.matchMedia) {
    globalThis.matchMedia = () => ({
      matches: false, media: '', onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false }
    })
  }
  try {
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (t) => { clipboardWrites.push(String(t)) },
        readText: async () => clipboardWrites[clipboardWrites.length - 1] || ''
      }
    })
  } catch (e) { /* 某些 jsdom 版本已内置 clipboard */ }

  objectUrls = []
  lastBlob = null
  globalThis.URL.createObjectURL = (blob) => {
    const url = 'blob:mock/' + (objectUrls.length + 1)
    objectUrls.push({ url, blob })
    return url
  }
  globalThis.URL.revokeObjectURL = (url) => { objectUrls = objectUrls.filter((o) => o.url !== url) }

  /* 记录导出 CSV 时构造的 Blob 原文（jsdom 的 Blob.text() 不保证可用） */
  const NativeBlob = globalThis.Blob
  if (NativeBlob) {
    const Wrapped = function (parts, options) {
      const b = new NativeBlob(parts, options)
      lastBlob = { parts: parts, blob: b }
      return b
    }
    Wrapped.prototype = NativeBlob.prototype
    globalThis.Blob = Wrapped
  }

  const anchor = globalThis.HTMLAnchorElement && globalThis.HTMLAnchorElement.prototype
  if (anchor) {
    anchor.click = function () {
      downloads.push({ download: this.getAttribute('download') || '', href: this.getAttribute('href') || '' })
    }
  }
}

export function lastBlobParts() {
  return lastBlob ? lastBlob.parts : null
}

export function resetStubs() {
  downloads.length = 0
  clipboardWrites.length = 0
  objectUrls = []
  lastBlob = null
}

/* ------------------------------------------------------------------ 状态复位 */

export function resetState() {
  //界面文案断言都是中文：每次挂载都把语言复位（双语切换本身的验证在 tests/ui/i18n.test.js）
  setLang('zh')
  state.status = null
  state.config = null
  state.drives = []
  state.devices = []
  state.deviceConfigs = {}
  state.data = { rows: [], total: 0, cachedRows: 0, pendingRows: 0 }
  state.events = []
  state.toasts = []
  state.loading = {}
  state.error = ''
  state.lastSync = 0
  api.apiKey.set('')
}

/* ------------------------------------------------------------------ 挂载 */

/**
 * 排空微任务队列。用 setImmediate（而不是 process.nextTick）让出事件循环，
 * 否则成千上万条用例连成一片的微任务链会饿死 I/O 阶段，
 * 表现为 vitest 的 RPC（resolveId 等）超时。
 */
function anyLoading() {
  return Object.keys(state.loading).some((k) => state.loading[k])
}
function yieldTurn() {
  if (typeof setImmediate === 'function') return new Promise((r) => setImmediate(r))
  return new Promise((r) => process.nextTick(r))
}
export async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    await yieldTurn()
    if (i >= 2 && !anyLoading()) {
      await yieldTurn()
      await yieldTurn()
      return
    }
  }
}

/**
 * 等待某个条件成立（用于「点击后异步路由跳转完成」这类无法直接 await 的交互）。
 * 每轮让出一个宏任务，因此 vite 的懒加载 / 动态 import 也能推进。
 */
export async function waitUntil(cond, maxTurns = 80) {
  for (let i = 0; i < maxTurns; i++) {
    let ok = false
    try { ok = !!cond() } catch (e) { ok = false }
    if (ok) { await settle(3); return true }
    await yieldTurn()
  }
  try { return !!cond() } catch (e) { return false }
}

export async function mountApp(path, opts = {}) {
  const dbg = !!process.env.UI_DEBUG
  const t0 = Date.now()
  const backend = createMockBackend(opts.seed || {})
  const tBackend = Date.now()
  globalThis.fetch = backend.fetch
  resetState()
  resetStubs()
  document.body.innerHTML = ''

  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()
  const tRouter = Date.now()

  const host = document.createElement('div')
  host.id = 'ui-test-host'
  document.body.appendChild(host)
  const wrapper = mount(App, { attachTo: host, global: { plugins: [router] } })
  const tMount = Date.now()
  await settle()
  if (dbg) console.log('  mountApp backend', tBackend - t0, 'router', tRouter - tBackend, 'mount', tMount - tRouter, 'settle', Date.now() - tMount)

  const env = {
    wrapper,
    router,
    backend,
    host,
    get doc() { return document },
    async goto(p) { await router.push(p); await settle() },
    async reload() { await router.replace(router.currentRoute.value.fullPath); await settle() },
    async settle() { await settle() },
    /** 只在启用假定时器时使用：推进挂钟，触发视图里的 setInterval 轮询 */
    tick(ms) {
      if (!opts.advance) throw new Error('未启用假定时器，不能推进挂钟')
      opts.advance(ms)
    },
    close() {
      try { wrapper.unmount() } catch (e) { /* 已卸载 */ }
      host.remove()
      document.body.innerHTML = ''
    }
  }
  return env
}

/* ------------------------------------------------------------------ DOM 工具 */

export function esc(v) {
  return String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}
export function sel(attr, value) {
  return `[${attr}="${esc(value)}"]`
}
export function q(root, selector) { return root.querySelector(selector) }
export function qa(root, selector) { return Array.from(root.querySelectorAll(selector)) }

export function textOf(root, selector) {
  const el = root.querySelector(selector)
  return el ? el.textContent.trim() : null
}
/** 去掉所有空白后比较（KPI 的数值里带 <small> 单位标签） */
export function compact(s) {
  return String(s === undefined || s === null ? '' : s).replace(/\s+/g, '')
}

export function setInput(el, value) {
  if (!el) throw new Error('目标输入控件不存在')
  const win = el.ownerDocument.defaultView
  el.value = value
  el.dispatchEvent(new win.Event('input', { bubbles: true }))
  el.dispatchEvent(new win.Event('change', { bubbles: true }))
}

export function setSelect(el, value) {
  if (!el) throw new Error('目标下拉控件不存在')
  const win = el.ownerDocument.defaultView
  el.value = value
  if (el.value !== String(value)) throw new Error(`控件没有取值「${value}」可选（实际 ${JSON.stringify(el.value)}）`)
  el.dispatchEvent(new win.Event('change', { bubbles: true }))
}

export function setCheckbox(el, want) {
  if (!el) throw new Error('目标开关控件不存在')
  if (el.checked === !!want) return
  /* 直接置值并派发 change：点击 <label> 内的 checkbox 会被 label 的默认行为再派发一次点击，导致二次翻转 */
  el.checked = !!want
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('change', { bubbles: true }))
}

export function click(el) {
  if (!el) throw new Error('目标按钮不存在')
  el.click()
}

export function fieldEl(root, field) {
  return root.querySelector(sel('data-field', field))
}
export function fieldValue(root, field) {
  const el = root.querySelector(sel('data-field', field))
  if (!el) return undefined
  return el.type === 'checkbox' ? el.checked : el.value
}
export function errFields(root) {
  return qa(root, '[data-field-wrap].err').map((el) => el.getAttribute('data-field-wrap'))
}
export function hasErr(root, field) {
  return !!root.querySelector(`[data-field-wrap="${esc(field)}"].err`)
}

export function toastTexts() {
  return qa(document.body, '[data-toast]').map((t) => t.textContent)
}
export function findToast(pattern) {
  return toastTexts().find((t) => t.indexOf(pattern) >= 0) || null
}

/* ------------------------------------------------------------------ 用例分组 */

export function stripRound(args) {
  if (!args) return {}
  const out = {}
  Object.keys(args).forEach((k) => { if (k !== 'round') out[k] = args[k] })
  return out
}
export function sig(v) { return JSON.stringify(v === undefined ? null : v) }

export function groupCases(plans, keyFn) {
  const map = new Map()
  plans.forEach((p) => {
    const k = keyFn(p)
    if (!map.has(k)) map.set(k, { key: k, args: p.args, plans: [] })
    map.get(k).plans.push(p)
  })
  return Array.from(map.values())
}

/**
 * 逐组执行：handler 返回 null 表示该组全部通过；
 * 返回字符串表示该组所有计划失败；返回 Map(planId -> error) 表示逐条失败。
 */
export async function runCases(rec, cases, handler) {
  for (const c of cases) {
    const errs = new Map()
    try {
      const r = await handler(c)
      if (typeof r === 'string') c.plans.forEach((p) => errs.set(p.id, r))
      else if (r instanceof Map) r.forEach((v, k) => { if (v) errs.set(k, v) })
    } catch (e) {
      const msg = (e && e.message) || String(e)
      c.plans.forEach((p) => { if (!errs.has(p.id)) errs.set(p.id, msg) })
    }
    c.plans.forEach((p) => rec.record(p.id, !errs.has(p.id), errs.get(p.id)))
  }
}

/* ------------------------------------------------------------------ 夹具派生（与 generate-plans.mjs 同一口径） */

export const DEVICE_BY_CODE = new Map(F.devices.map((d) => [d.DriveCode, d]))
export const DRIVE_BY_TYPE = new Map(F.drives.map((d) => [d.DriveType, d]))

export const POINT_COLS = {
  results: ['Name', 'DB', 'Start', 'Len', 'DataType', 'Format', 'Address', 'Unit'],
  tags: ['Name', 'Address', 'Unit', 'Min', 'Max', 'Decimals'],
  modbus: ['Name', 'Addr', 'GCode', 'StartR', 'ReadLen', 'Expressions', 'Address', 'Unit'],
  dlt645: ['Name', 'DevNO', 'DataAddress', 'ByteCount', 'Xj', 'Address', 'Unit'],
  none: []
}
export function kindOf(type) {
  if (type === 'TestSimulator') return 'tags'
  if (type === 'ModBusRTU') return 'modbus'
  if (type === 'DLT645_2007') return 'dlt645'
  if (type === 'Haas_CNC_Serial' || type === 'GBxfxy') return 'none'
  return 'results'
}

/** 点位行的合法基线（用于「填 col=值 与其余必填项」） */
export const POINT_BASELINE = {
  results: { Name: '点位测试', DB: 'DB1', Start: '0', Len: '4', DataType: 'FLOAT', Format: 'F2', Address: 'TEMP01', Unit: 'C' },
  tags: { Name: '点位测试', Address: 'TEMP01', Unit: 'C', Min: '0', Max: '100', Decimals: '2' },
  modbus: { Name: '点位测试', Addr: '0x03', GCode: '0x03', StartR: '40001', ReadLen: '2', Expressions: '[0]', Address: 'TEMP01', Unit: 'C' },
  dlt645: { Name: '点位测试', DevNO: '000000000001', DataAddress: '00 01 00 00', ByteCount: '4', Xj: '01', Address: 'TEMP01', Unit: 'kWh' },
  none: {}
}

/** 设备列表搜索 + 状态分段的可见性口径（编号 / 协议 / 描述 全文匹配） */
export function expectedDeviceVisibility(keyword, filter, backend) {
  const kw = String(keyword === undefined ? '' : keyword).trim().toLowerCase()
  return F.devices.filter((d) => {
    const running = backend.state.running.has(d.DriveCode)
    const seen = backend.state.online.get(d.DriveCode) || null
    if (filter === 'running' && !running) return false
    if (filter === 'silent' && !(running && !seen)) return false
    if (filter === 'stopped' && running) return false
    if (!kw) return true
    return (`${d.DriveCode} ${d.DriveType} ${d.ReMark || ''}`).toLowerCase().indexOf(kw) >= 0
  }).map((d) => d.DriveCode)
}

/** 驱动库全文匹配口径（名称 / DriveType / 配置类 / 目录 / 备注） */
export function expectedDriveMatch(d, keyword) {
  const kw = String(keyword === undefined ? '' : keyword).trim().toLowerCase()
  if (!kw) return true
  const raw = DRIVE_BY_TYPE.get(d.DriveType) || {}
  return [raw.DriveName, raw.DriveType, raw.ConfigClassName, raw.DrivePath, raw.Remark]
    .join(' ').toLowerCase().indexOf(kw) >= 0
}

/** /api/data 的服务端过滤口径（与 mockBackend / ConfigApi 一致） */
export function expectedDataRows(backend, code, search) {
  const kw = String(search || '').toLowerCase()
  return backend.state.dataRows.filter((r) => {
    if (code && code !== 'all' && r.DriveCode !== code) return false
    if (kw && String(r.DataName).toLowerCase().indexOf(kw) < 0 && String(r.DataCode).toLowerCase().indexOf(kw) < 0) return false
    return true
  })
}
