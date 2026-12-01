import { reactive } from 'vue'
import { api } from '../api/client'
import { normalizeKeys } from '../domain/keys'
import { transportOf } from '../domain/pointSchema'

/**
 * 全局状态：所有数据都通过 src/api/client.js 从 BetterIOT.Service 取得，
 * 视图不直接 fetch，方便测试替换 fetch 做接口桩或指向真实后端。
 */
export const state = reactive({
  status: null,
  config: null,
  drives: [],
  devices: [],
  deviceConfigs: {},
  data: { rows: [], total: 0, cachedRows: 0, pendingRows: 0 },
  events: [],
  mcp: null,
  mcpTools: [],
  mcpLogs: { entries: [], files: [], dir: '', logDays: 0 },
  assistant: null,
  toasts: [],
  loading: {},
  error: '',
  lastSync: 0
})

let toastSeq = 0
export function toast(kind, title, text) {
  const id = 't' + (++toastSeq)
  state.toasts.push({ id, kind, title, text: text || '' })
  setTimeout(() => dismissToast(id), 4200)
  return id
}
export function dismissToast(id) {
  const i = state.toasts.findIndex((t) => t.id === id)
  if (i >= 0) state.toasts.splice(i, 1)
}

async function track(key, fn) {
  state.loading[key] = true
  state.error = ''
  try {
    const r = await fn()
    state.lastSync = Date.now()
    return r
  } catch (e) {
    state.error = e.message || String(e)
    throw e
  } finally {
    state.loading[key] = false
  }
}

export const actions = {
  loadStatus: () => track('status', async () => {
    const s = await api.getStatus()
    state.status = s
    return s
  }),

  loadConfig: () => track('config', async () => {
    const c = normalizeKeys(await api.getConfig())
    state.config = c
    api.apiKey.set(c.WebApiKey || '')
    return c
  }),

  saveConfig: (cfg) => track('config', async () => {
    const res = await api.putConfig(cfg)
    state.config = normalizeKeys(res.config || cfg)
    api.apiKey.set((state.config && state.config.WebApiKey) || '')
    return res
  }),

  loadDrives: () => track('drives', async () => {
    const list = normalizeKeys(await api.getDrives())
    state.drives = list.map((d) => Object.assign({}, d, { transport: transportOf(d.DriveType) }))
    return state.drives
  }),

  loadDevices: () => track('devices', async () => {
    const list = normalizeKeys(await api.getDevices())
    state.devices = list
    return list
  }),

  loadDevice: (code) => track('device:' + code, async () => {
    const raw = normalizeKeys(await api.getDevice(code))
    state.deviceConfigs[code] = raw
    return raw
  }),

  saveDevice: (code, model) => track('saveDevice:' + code, async () => {
    const res = await api.putDevice(code, model)
    const list = normalizeKeys(await api.getDevices())
    state.devices = list
    return res
  }),

  deleteDevice: (code) => track('delDevice:' + code, async () => {
    const res = await api.deleteDevice(code)
    state.devices = normalizeKeys(await api.getDevices())
    delete state.deviceConfigs[code]
    return res
  }),

  startDevice: (code) => track('startDevice:' + code, () => api.startDevice(code)),
  stopDevice: (code) => track('stopDevice:' + code, () => api.stopDevice(code)),

  loadData: (params) => track('data', async () => {
    const res = await api.getData(params)
    state.data = { rows: res.rows || [], total: res.total || 0, cachedRows: res.cachedRows || 0, pendingRows: res.pendingRows || 0 }
    return res
  }),

  loadEvents: (params) => track('events', async () => {
    const res = await api.getEvents(params)
    state.events = res.events || []
    return res
  }),

  loadMcpStatus: () => track('mcpStatus', async () => {
    const s = await api.getMcpStatus()
    state.mcp = s
    return s
  }),

  loadMcpTools: () => track('mcpTools', async () => {
    const res = await api.getMcpTools()
    state.mcpTools = res.tools || []
    return res
  }),

  controlMcp: (action, body) => track('mcpControl', async () => {
    const res = await api.controlMcp(Object.assign({ action }, body || {}))
    if (res.status) state.mcp = res.status
    else await actions.loadMcpStatus().catch(() => {})
    return res
  }),

  testMcp: () => track('mcpTest', () => api.testMcp()),

  loadMcpLogs: (params) => track('mcpLogs', async () => {
    const res = await api.getMcpLogs(params)
    state.mcpLogs = { entries: res.entries || [], files: res.files || [], dir: res.dir || '', logDays: res.logDays || 0 }
    return res
  }),

  routeMcp: (question, topK) => track('mcpRoute', () => api.routeMcp(question, topK)),

  loadAssistantStatus: () => track('assistantStatus', async () => {
    const s = await api.getAssistantStatus()
    state.assistant = s
    return s
  }),

  saveAssistantLlm: (body) => track('assistantLlm', async () => {
    const res = await api.saveAssistantLlm(body)
    if (res.status) state.assistant = res.status
    return res
  }),

  testAssistantLlm: (body) => track('assistantLlmTest', () => api.testAssistantLlm(body)),

  /** 切换界面语言后重新取一次「后端生成的界面文本」（MCP 工具目录、助手状态） */
  reloadLocalized: async () => {
    await Promise.all([
      actions.loadMcpTools().catch(() => {}),
      actions.loadMcpStatus().catch(() => {}),
      actions.loadAssistantStatus().catch(() => {})
    ])
  }
}

export function driveMeta(type) {
  return state.drives.find((d) => d.DriveType === type) || null
}

/** 由 /api/status 与设备列表派生的统计，视图与测试共用同一份计算 */
export function derivedStats() {
  const st = state.status || { runningDrives: [], online: {}, cachedRows: 0, pendingRows: 0 }
  const running = st.runningDrives || []
  const online = st.online || {}
  const silent = running.filter((c) => !online[c])
  const points = state.devices.reduce((s, d) => {
    const raw = state.deviceConfigs[d.DriveCode]
    if (!raw) return s
    return s + ((raw.Results || raw.Tags || raw.Commands || []).length ? countPoints(raw) : 0)
  }, 0)
  return {
    devices: state.devices.length,
    drives: state.drives.length,
    points,
    running: running.length,
    online: Object.keys(online).length,
    silent,
    cached: st.cachedRows || 0,
    pending: st.pendingRows || 0
  }
}

function countPoints(raw) {
  if (raw.Tags || raw.Results) return (raw.Tags || raw.Results).length
  if (raw.Commands) {
    return raw.Commands.reduce((s, c) => s + (c.Results && c.Results.length ? c.Results.length : 1), 0)
  }
  return 0
}

export function startPolling(ms, fn) {
  const timer = setInterval(() => { fn().catch(() => {}) }, ms)
  return () => clearInterval(timer)
}
