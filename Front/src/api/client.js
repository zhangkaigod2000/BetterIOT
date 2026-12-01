/**
 * 后端接口客户端 —— 与 BetterIOT.Service/Web/ConfigApi.cs 中的 Minimal API 一一对应。
 *
 * 同源部署（前端构建产物放在 dist/wwwroot）时 BASE 为空字符串；
 * 独立开发时走 vite.config.js 里的 /api 代理，或设置 VITE_API_BASE=http://127.0.0.1:5080。
 *
 * 所有请求都通过 globalThis.fetch 发出，测试中可以直接替换 fetch 做桩。
 */
const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE) || ''

import { acceptLanguage, tr } from '../i18n/locale'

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
  const headers = Object.assign({ 'Content-Type': 'application/json', 'Accept-Language': acceptLanguage() }, options.headers || {})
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
    const message = (data && (data.error || data.message)) || tr(`请求失败（HTTP ${res.status}）`, `Request failed (HTTP ${res.status})`)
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

/**
 * 大模型方式：POST /api/assistant/chat 以 SSE 返回（event: / data: 两块一行，空行分块）。
 * 后端的事件类型：conversation / meta / delta / tool_call / tool_result / done / error。
 * 这里不依赖 EventSource（EventSource 只能 GET），用 fetch + ReadableStream 自己切块，
 * 这样既能带 X-API-Key，也能用 AbortController 中断。
 */
function emitChunk(chunk, onEvent) {
  let event = 'message'
  let data = ''
  chunk.split('\n').forEach((raw) => {
    const line = raw.replace(/\r$/, '')
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '')
  })
  if (!data) return
  let payload = null
  try { payload = JSON.parse(data) } catch (e) { payload = { raw: data } }
  onEvent(event, payload)
}

async function assistantChat(messages, onEvent, signal) {
  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Accept-Language': acceptLanguage() }
  const key = apiKey.get()
  if (key) headers['X-API-Key'] = key

  const res = await globalThis.fetch(BASE + '/api/assistant/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify({ messages }),
    signal
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let data = null
    try { data = JSON.parse(text) } catch (e) { data = text ? { raw: text } : null }
    throw new ApiError(res.status, (data && (data.error || data.message)) || tr(`助手对话失败（HTTP ${res.status}）`, `Assistant request failed (HTTP ${res.status})`), data)
  }

  const reader = res.body.getReader()
  const decode = new TextDecoder()
  let buf = ''
  let finished = false
  const onEventDone = (event, data) => {
    if (event === 'done' || event === 'error') finished = true
    onEvent(event, data)
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decode.decode(value, { stream: true })
      let i = buf.indexOf('\n\n')
      while (i >= 0) {
        emitChunk(buf.slice(0, i), onEventDone)
        buf = buf.slice(i + 2)
        i = buf.indexOf('\n\n')
      }
    }
  } catch (e) {
    //服务端发完 done 之后关闭连接；个别浏览器/代理会把这一下报成网络错误，已经收到 done 就不算失败
    if (finished) return
    throw e
  }
  if (buf.trim()) emitChunk(buf, onEventDone)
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
  getEvents: (params) => request('/api/events' + qs(params)),

  // MCP 服务：状态、工具目录、启停与自检（MCP 本体在独立端口，控制接口在主服务上）
  getMcpStatus: () => request('/api/mcp/status'),
  getMcpTools: () => request('/api/mcp/tools'),
  controlMcp: (body) => request('/api/mcp/control', { method: 'POST', body }),
  testMcp: () => request('/api/mcp/test', { method: 'POST', body: {} }),
  routeMcp: (question, topK) => request('/api/mcp/route', { method: 'POST', body: { question, top_k: topK || 3 } }),
  // 内置 AI 助手：状态、多套 LLM 配置的保存与连通测试、本地问答、大模型流式对话
  getAssistantStatus: () => request('/api/assistant/status'),
  saveAssistantLlm: (body) => request('/api/assistant/llm/save', { method: 'POST', body }),
  testAssistantLlm: (body) => request('/api/assistant/llm/test', { method: 'POST', body }),
  askAssistant: (question) => request('/api/assistant/ask', { method: 'POST', body: { question } }),
  assistantChat: (messages, onEvent, signal) => assistantChat(messages, onEvent, signal),

  getMcpLogs: (params) => {
    const q = new URLSearchParams()
    if (params && params.limit) q.set('limit', String(params.limit))
    if (params && params.tool) q.set('tool', String(params.tool))
    if (params && params.errors) q.set('errors', '1')
    const query = q.toString()
    return request('/api/mcp/logs' + (query ? '?' + query : ''))
  }
}

export default api
