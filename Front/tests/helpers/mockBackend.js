/**
 * 内存版 BetterIOT.Service 接口实现（供页面操作测试使用）。
 *
 * 目标不是「模拟一个后端」，而是复刻真实后端可被前端观察到的行为：
 *  - 路由、状态码、错误文案与 ConfigApi.cs 一致
 *  - JSON 键名复刻 ASP.NET Core 的 camelCase 命名策略（MQTTEnable -> mQTTEnable），
 *    这样前端 src/domain/keys.js 的归一化逻辑在测试中是真正被走到的
 *  - 保存设备后自动重启驱动、周期 <100ms 回落到 1000ms、请求体 64KB 上限
 */
import { fixtures } from './fixtures.js'

const MAX_BODY_BYTES = 64 * 1024

/**
 * 复刻 ASP.NET Core 的 camelCase 命名策略（与运行中的 BetterIOT.Service 实测一致）：
 *  - 名称开头连续的大写字母全部转小写；
 *  - 若这段连续大写长度 > 1 且后面紧跟小写字母，则保留该段最后一个大写
 *    （MQTTerver -> mqtTerver，MQTTEnable -> mqttEnable，GTime -> gTime）；
 *  - 单个首字母大写直接转小写（DriveCode -> driveCode）；
 *  - 下划线之后的大写不动（Topic_IOTDATA -> topic_IOTDATA）。
 */
function netCamel(name) {
  const s = String(name)
  const isUpper = (c) => c !== c.toLowerCase() && c === c.toUpperCase()
  let i = 0
  while (i < s.length && isUpper(s[i])) i++
  if (i === 0) return s
  const run = s.slice(0, i)
  const rest = s.slice(i)
  if (run.length > 1 && rest.length && !isUpper(rest[0]) && rest[0] === rest[0].toLowerCase()) {
    return run.slice(0, run.length - 1).toLowerCase() + run.slice(run.length - 1) + rest
  }
  return run.toLowerCase() + rest
}

function mapKeys(obj) {
  if (Array.isArray(obj)) return obj.map(mapKeys)
  if (obj && typeof obj === 'object') {
    const out = {}
    Object.keys(obj).forEach((k) => { out[netCamel(k)] = mapKeys(obj[k]) })
    return out
  }
  return obj
}

function safeCode(code) {
  if (!code) return null
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return null
  return code
}

function clone(v) { return JSON.parse(JSON.stringify(v)) }

export function createMockBackend(seed = {}) {
  const F = fixtures()
  const drives = F.drives
  const initialConfigs = F.deviceConfigs.map(clone)
  const devices = new Map()
  initialConfigs.forEach((cfg) => devices.set(cfg.DriveCode, clone(cfg)))

  const running = new Set(devices.keys())
  const online = new Map()
  devices.forEach((d, code) => online.set(code, new Date(Date.now() - 4000).toISOString()))
  // 与真实环境一致：S7TEST01 没有真实 PLC，运行中但无心跳
  online.delete('S7TEST01')

  const initialConfig = clone(F.config)
  let config = clone(initialConfig)
  let scenarioPending = null

  /* 场景注入（总览 ui.render）：
     running = 前 8-silent 个设备；online = running 的前 len-silent 个（尾部即「运行中·无心跳」）；
     MQTT/Influx/UDP 开关与 pendingRows 直接由场景给出。不传 seed.scenario 时保持默认行为。 */
  if (seed.scenario) {
    const sc = seed.scenario
    const flags = sc.scenario || {}
    running.clear()
    ;(sc.runningDrives || []).forEach((c) => running.add(c))
    online.clear()
    ;(sc.online || []).forEach((c) => {
      if (devices.has(c)) online.set(c, new Date(Date.now() - 4000).toISOString())
    })
    config.MQTTEnable = !!flags.mqtt
    config.InfluxEnable = !!flags.influx
    config.UdpEnable = !!flags.udp
    if (flags.pending !== undefined && flags.pending !== null) scenarioPending = Number(flags.pending)
  }

  const requests = []
  const events = []
  let dataRows = []

  function pushEvent(level, source, code, text) {
    events.unshift({ time: new Date().toISOString(), level, source, code: code || '', text })
    if (events.length > 500) events.length = 500
  }
  pushEvent('info', 'DriveStatusService', '', '驱动启动成功：TestDrive.dll')
  pushEvent('warn', 'DriveStatusService', 'S7TEST01', '驱动进程退出（退出码 1），连接 192.168.3.250:102 超时；进入重启退避 1s')
  pushEvent('info', 'MqttService', '', 'MQTT 已上报 3 条数据 → ' + config.Topic_IOTDATA)
  pushEvent('info', 'InfluxService', '', 'InfluxDB 写入 3 条数据点（bucket=' + config.InfluxBucket + '）')
  pushEvent('error', 'MqttService', '', 'MQTT 连接中断，本地缓存继续累积，恢复后按序补发')

  /* 生成最近 2 小时的数据行（IOTData 形状） */
  ;(function seedRows() {
    const live = []
    devices.forEach((cfg) => {
      const points = cfg.Tags || cfg.Results || (cfg.Commands ? cfg.Commands.flatMap((c) => c.Results || [c]) : [])
      if (points.length) live.push({ cfg, points })
    })
    let t = Date.now()
    let n = 0
    for (let i = 0; i < 500; i++) {
      const d = live[i % live.length]
      const p = d.points[(i * 3) % d.points.length]
      t -= 12000 + Math.random() * 6000
      const val = p.DataType === 'BOOL' ? (Math.random() > .3 ? '1' : '0')
        : p.DataType === 'STRING' ? 'B-2026-1129'
        : (p.Min !== undefined ? (p.Min + Math.random() * (p.Max - p.Min)).toFixed(p.Decimals ?? 2) : (10 + Math.random() * 90).toFixed(2))
      dataRows.push({
        ID: 'd' + n++, DriveCode: d.cfg.DriveCode, DriveType: d.cfg.DriveType,
        DataName: p.Name, DataCode: p.Address, DataValue: val, Unit: p.Unit || '',
        GTime: new Date(t).toISOString(), Sended: i > 12
      })
    }
    dataRows.reverse()
  })()

  function statusBody() {
    return {
      serverTime: new Date().toISOString(),
      mqttEnable: !!config.MQTTEnable,
      influxEnable: !!config.InfluxEnable,
      udpEnable: !!config.UdpEnable,
      udpPort: config.UdpListenPort,
      runningDrives: Array.from(running),
      online: (() => { const o = {}; online.forEach((v, k) => { o[k] = v }); return o })(),
      cachedRows: dataRows.length + 784,
      pendingRows: scenarioPending === null ? dataRows.filter((r) => !r.Sended).length : scenarioPending
    }
  }

  function deviceList() {
    return Array.from(devices.values()).map((cfg) => ({
      DriveCode: cfg.DriveCode, DriveType: cfg.DriveType, ReMark: cfg.ReMark,
      CycleTime: cfg.CycleTime, Running: running.has(cfg.DriveCode),
      LastSeen: online.get(cfg.DriveCode) || null
    }))
  }

  function json(status, body) { return { status, body } }

  function handle(rawUrl, init = {}) {
    const method = (init.method || 'GET').toUpperCase()
    const u = new URL(rawUrl, 'http://127.0.0.1:5080')
    const p = u.pathname
    requests.push({ method, path: p + u.search, body: init.body })

    const body = init.body ? (typeof init.body === 'string' ? init.body : JSON.stringify(init.body)) : null
    if (body && Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
      return json(400, { error: '请求体超过 64KB 上限' })
    }

    if (p === '/api/status' && method === 'GET') return json(200, statusBody())
    if (p === '/api/config' && method === 'GET') return json(200, mapKeys(config))
    if (p === '/api/config' && method === 'PUT') {
      let data
      try { data = JSON.parse(body) } catch (e) { return json(400, { error: '配置格式错误: ' + e.message }) }
      if (!data) return json(400, { error: '配置为空' })
      const merged = Object.assign({}, config, data)
      if (merged.UdpListenPort < 0 || merged.UdpListenPort > 65535) {
        return json(400, { error: 'UdpListenPort 必须在 0-65535 之间' })
      }
      if (!merged.WebUrl) merged.WebUrl = config.WebUrl
      const host = (String(merged.WebUrl).match(/\/\/([^:/]+)/) || [])[1] || ''
      const external = host === '0.0.0.0' || host === '[::]' || host === '[::1]' || (host && host !== '127.0.0.1' && host !== 'localhost')
      if (external && !merged.WebApiKey) {
        return json(400, { error: '对外监听必须设置 WebApiKey，否则任何人都能改配置并读到 MQTT 密码与 InfluxDB token' })
      }
      if (!/^https?:\/\//.test(String(merged.WebUrl))) return json(400, { error: 'WebUrl 必须是 http:// 或 https:// 开头的监听地址' })
      config = merged
      pushEvent('info', 'ConfigApi', '', '主配置已保存（PUT /api/config）')
      return json(200, { ok: true, config: mapKeys(config), note: 'MQTT / InfluxDB / UDP 等运行参数需重启服务后生效' })
    }
    if (p === '/api/drives' && method === 'GET') return json(200, mapKeys(drives))
    if (p === '/api/devices' && method === 'GET') return json(200, mapKeys(deviceList()))

    const m = p.match(/^\/api\/devices\/([^/]+)$/)
    if (m) {
      const code = decodeURIComponent(m[1])
      if (method === 'GET') {
        if (!safeCode(code)) return json(400, { error: '设备编号不合法' })
        if (!devices.has(code)) return json(404, { error: '设备配置不存在' })
        return json(200, devices.get(code))
      }
      if (method === 'PUT') {
        if (!safeCode(code)) return json(400, { error: '设备编号不合法' })
        let data
        try { data = JSON.parse(body) } catch (e) { return json(400, { error: '配置格式错误: ' + e.message }) }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return json(400, { error: '配置必须是一个 JSON 对象' })
        const driveType = data.DriveType
        if (!driveType) return json(400, { error: '配置缺少 DriveType' })
        if (!drives.find((d) => d.DriveType === driveType)) return json(400, { error: 'DriveType 不在 DriveList.json 中: ' + driveType })
        let cycle = Number(data.CycleTime)
        if (!Number.isFinite(cycle) || cycle < 100) cycle = 1000
        const cfg = Object.assign({}, data, { DriveCode: code, DriveType: driveType, CycleTime: cycle })
        const okBody = () => json(200, {
          ok: true,
          started: true,
          device: mapKeys({ DriveCode: code, DriveType: driveType, ReMark: cfg.ReMark, CycleTime: cycle, Running: true, LastSeen: null })
        })
        /* seed.deviceSaveStatus：表单校验矩阵用例（ui.formFill）。保存请求仍按契约发出并记录，
           但用该状态码结束，避免「保存成功后关闭抽屉 + 刷新设备列表」干扰同一次挂载里的下一条用例。
           完整的保存成功链路由 ui.formSave 用例覆盖。 */
        if (seed.deviceSaveStatus) {
          return json(seed.deviceSaveStatus, { ok: false, error: '（测试夹具）校验矩阵不落盘' })
        }
        devices.set(code, cfg)
        running.add(code)
        online.delete(code)
        pushEvent('info', 'ConfigApi', code, '设备配置已保存，驱动自动重启（PUT /api/devices/' + code + '）')
        return okBody()
      }
      if (method === 'DELETE') {
        if (!safeCode(code)) return json(400, { error: '设备编号不合法' })
        if (!devices.has(code)) return json(404, { error: '设备配置不存在' })
        devices.delete(code)
        running.delete(code)
        online.delete(code)
        pushEvent('warn', 'ConfigApi', code, '设备配置已删除，驱动进程已停止（DELETE /api/devices/' + code + '）')
        return json(200, { ok: true })
      }
    }

    const ms = p.match(/^\/api\/devices\/([^/]+)\/(start|stop)$/)
    if (ms && method === 'POST') {
      const code = decodeURIComponent(ms[1])
      if (!devices.has(code)) return json(404, { error: '设备配置不存在' })
      if (ms[2] === 'start') {
        if (running.has(code)) return json(409, { error: '该设备的驱动进程已在运行' })
        running.add(code)
        pushEvent('info', 'DriveStatusService', code, '驱动启动成功')
        return json(200, { ok: true, started: true })
      }
      if (!running.has(code)) return json(409, { error: '该设备当前没有运行中的驱动进程' })
      running.delete(code)
      online.delete(code)
      pushEvent('warn', 'DriveStatusService', code, '驱动进程已停止')
      return json(200, { ok: true, stopped: true })
    }

    if (p === '/api/data' && method === 'GET') {
      let limit = parseInt(u.searchParams.get('limit') || '50', 10)
      if (!Number.isFinite(limit)) limit = 50
      limit = Math.max(1, Math.min(limit, 500))
      const code = u.searchParams.get('code') || ''
      const search = (u.searchParams.get('search') || '').toLowerCase()
      const unsentRaw = u.searchParams.get('unsent')
      const unsent = unsentRaw === 'true' || unsentRaw === '1' ? true : (unsentRaw === 'false' || unsentRaw === '0' ? false : null)
      let rows = dataRows.slice()
      if (code) rows = rows.filter((r) => r.DriveCode === code)
      if (search) rows = rows.filter((r) => String(r.DataName).toLowerCase().includes(search) || String(r.DataCode).toLowerCase().includes(search))
      if (unsent !== null) rows = rows.filter((r) => !r.Sended === unsent)
      const st = statusBody()
      return json(200, mapKeys({
        serverTime: st.serverTime, limit, code, search: u.searchParams.get('search') || '', unsent,
        total: rows.length, cachedRows: st.cachedRows, pendingRows: st.pendingRows, rows: rows.slice(0, limit)
      }))
    }

    if (p === '/api/events' && method === 'GET') {
      let limit = parseInt(u.searchParams.get('limit') || '50', 10)
      if (!Number.isFinite(limit)) limit = 50
      limit = Math.max(1, Math.min(limit, 500))
      const level = (u.searchParams.get('level') || '').toLowerCase()
      let list = events.slice()
      if (level === 'warn') list = list.filter((e) => e.level === 'warn' || e.level === 'error')
      else if (level === 'error') list = list.filter((e) => e.level === 'error')
      return json(200, { serverTime: new Date().toISOString(), total: list.length, capacity: 500, events: list.slice(0, limit) })
    }

    return json(404, { error: '未找到接口 ' + method + ' ' + p })
  }

  async function fetchImpl(url, init = {}) {
    const res = handle(url, init)
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      text: async () => JSON.stringify(res.body),
      json: async () => res.body
    }
  }

  return {
    fetch: fetchImpl,
    requests,
    state: { devices, running, online, get config() { return config }, dataRows, events },
    reset() {
      requests.length = 0
    },
    /** 把 Config.json 恢复到初始种子（供系统参数页逐条用例保持同一基线） */
    restoreConfig() {
      config = clone(initialConfig)
    },
    /** 重新写入某个设备的初始配置（供删除类用例执行后恢复列表） */
    restoreDevice(code) {
      const cfg = initialConfigs.find((d) => d.DriveCode === code)
      if (!cfg) return false
      devices.set(code, clone(cfg))
      running.add(code)
      return true
    },
    /** 记录里是否出现过某个请求 */
    hasRequest(method, pathPrefix) {
      return requests.some((r) => r.method === method && r.path.indexOf(pathPrefix) === 0)
    }
  }
}

export default createMockBackend
