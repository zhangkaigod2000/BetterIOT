/**
 * 后端接口客户端 —— 与 BetterIOT.Service/Web/ConfigApi.cs 中的 Minimal API 一一对应。
 *
 * 同源部署（前端构建产物放在 dist/wwwroot）时 BASE 为空字符串；
 * 独立开发时走 vite.config.js 里的 /api 代理，或设置 VITE_API_BASE=http://127.0.0.1:5080。
 *
 * 所有请求都通过 globalThis.fetch 发出，测试中可以直接替换 fetch 做桩。
 */
const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE) || ''

export class ApiError extends Error {
  constructor(status, message, payload) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.payload = payload
  }
}

function qs(params) {
  if (!params) return ''
  const search = new URLSearchParams()
  Object.keys(params).forEach((k) => {
    const v = params[k]
    if (v === undefined || v === null || v === '') return
    search.append(k, String(v))
  })
  const s = search.toString()
  return s ? '?' + s : ''
}

async function request(path, options = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {})
  const key = apiKey.get()
  if (key) headers['X-API-Key'] = key

  const res = await globalThis.fetch(BASE + path, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  })

  const text = await res.text()
  let data = null
  if (text) {
    try { data = JSON.parse(text) } catch (e) { data = { raw: text } }
  }
  if (!res.ok) {
    const message = (data && (data.error || data.message)) || `请求失败（HTTP ${res.status}）`
    throw new ApiError(res.status, message, data)
  }
  return data
}

/**
 * WebApiKey：系统参数页保存后写入，并保存在本机浏览器里。
 * 服务端已经启用鉴权时，第一次打开页面的 /api/config 也会 401，
 * 此时顶栏会出现密钥输入框；输入一次以后刷新页面就不再需要重复输入。
 */
const KEY_STORE = 'betteriot.apikey'

function readStoredKey() {
  try {
    return (globalThis.localStorage && globalThis.localStorage.getItem(KEY_STORE)) || ''
  } catch (e) {
    return ''
  }
}

const apiKey = {
  value: readStoredKey(),
  get() { return this.value },
  set(v) {
    this.value = v || ''
    try {
      if (!globalThis.localStorage) return
      if (this.value) globalThis.localStorage.setItem(KEY_STORE, this.value)
      else globalThis.localStorage.removeItem(KEY_STORE)
    } catch (e) {
      /* 隐私模式或无 localStorage 的测试环境：只在内存中保持 */
    }
  }
}

export const api = {
  apiKey,
  base: BASE,

  getConfig: () => request('/api/config'),
  putConfig: (config) => request('/api/config', { method: 'PUT', body: config }),

  getDrives: () => request('/api/drives'),

  getDevices: () => request('/api/devices'),
  getDevice: (code) => request('/api/devices/' + encodeURIComponent(code)),
  putDevice: (code, config) => request('/api/devices/' + encodeURIComponent(code), { method: 'PUT', body: config }),
  deleteDevice: (code) => request('/api/devices/' + encodeURIComponent(code), { method: 'DELETE' }),
  startDevice: (code) => request('/api/devices/' + encodeURIComponent(code) + '/start', { method: 'POST' }),
  stopDevice: (code) => request('/api/devices/' + encodeURIComponent(code) + '/stop', { method: 'POST' }),

  getStatus: () => request('/api/status'),
  getData: (params) => request('/api/data' + qs(params)),
  getEvents: (params) => request('/api/events' + qs(params))
}

export default api
