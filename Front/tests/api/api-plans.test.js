/**
 * 执行测试计划中 type === 'api' 的 1500 条（后端接口契约，真实 HTTP）。
 *
 * 目标服务：deploy.ps1 装配后的 BetterIOT.Service（默认 http://127.0.0.1:5080），
 * 可用 BETTERIOT_API_BASE 覆盖。
 *
 * 这些用例会真实写入 dist/Config.json 与 dist/DriveConfig/*.json，
 * 因此测试开始前备份、结束后恢复，保证跑完测试服务仍处于原始配置状态。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import { plansOf, createRecorder } from '../helpers/results.js'
import { fixtures } from '../helpers/fixtures.js'

const BASE = process.env.BETTERIOT_API_BASE || 'http://127.0.0.1:5080'
const F = fixtures()
const recorder = createRecorder('api')

/**
 * 后端配置了 WebApiKey 时所有 /api 请求都要带 X-API-Key。
 * 用例矩阵里有一条 PUT /api/config {WebApiKey:'test-key-123'}，会真实改变服务要求，
 * 所以这里跟随响应更新，并在最后恢复原始配置。
 */
/**
 * 初始密钥：默认取夹具里的 Config.json 值；
 * 测试远端实例（例如部署在树莓派上的服务）时用 BETTERIOT_API_KEY 指定该实例的 WebApiKey。
 */
let apiKey = process.env.BETTERIOT_API_KEY !== undefined
  ? String(process.env.BETTERIOT_API_KEY || '')
  : String(F.config.WebApiKey || '')

function syncKey(res) {
  const cfg = res && res.json && res.json.config
  if (cfg && Object.prototype.hasOwnProperty.call(cfg, 'webApiKey')) {
    apiKey = String(cfg.webApiKey || '')
  }
}

/**
 * keyOverride：鉴权契约用例需要显式控制请求头。
 *  - undefined：跟随当前 apiKey（默认行为）
 *  - ''：强制不带 X-API-Key
 *  - 其它字符串：带指定的 X-API-Key
 */
function call(method, path, body, keyOverride) {
  return new Promise((resolve) => {
    const u = new URL(BASE + path)
    let data = null
    if (body !== undefined && body !== null) {
      data = typeof body === 'string' ? body : JSON.stringify(body)
    }
    const headers = {}
    if (data !== null) {
      headers['Content-Type'] = 'application/json; charset=utf-8'
      headers['Content-Length'] = Buffer.byteLength(data, 'utf8')
    }
    const useKey = keyOverride === undefined ? apiKey : String(keyOverride || '')
    if (useKey) headers['X-API-Key'] = useKey
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { text += c })
      res.on('end', () => {
        let json = null
        try { json = JSON.parse(text) } catch (e) { json = null }
        const out = { status: res.statusCode || 0, text, json, headers: res.headers }
        syncKey(out)
        resolve(out)
      })
    })
    req.on('error', (e) => resolve({ status: 0, text: '', json: null, error: e.message }))
    req.setTimeout(30000, () => req.destroy(new Error('请求超时')))
    if (data !== null) req.write(data)
    req.end()
  })
}

function run(plan, fn) {
  try {
    fn()
    recorder.record(plan.id, true)
  } catch (e) {
    recorder.record(plan.id, false, e && e.message ? e.message : String(e))
  }
}

function needStatus(res, expectStatus) {
  if (res.status !== expectStatus) {
    throw new Error(`HTTP ${res.status}${res.error ? '（' + res.error + '）' : ''}，期望 ${expectStatus}；响应：${(res.text || '').slice(0, 200)}`)
  }
}

function needFields(res, fields) {
  if (!fields) return
  const obj = res.json
  if (!obj || typeof obj !== 'object') throw new Error('响应不是 JSON 对象')
  fields.forEach((f) => {
    if (!Object.prototype.hasOwnProperty.call(obj, f)) {
      throw new Error(`响应缺少字段 ${f}，实际字段：${Object.keys(obj).join(', ')}`)
    }
  })
}

function needContains(res, contains) {
  if (!contains) return
  if (!Array.isArray(res.json)) throw new Error('响应不是数组')
  const hit = res.json.find((item) => Object.keys(contains).every((k) => String(item[k]) === String(contains[k])))
  if (!hit) throw new Error(`数组中未找到 ${JSON.stringify(contains)}（共 ${res.json.length} 项）`)
}

function needError(res, msg) {
  if (!res.text || res.text.indexOf(msg) < 0) {
    throw new Error(`error 文案未包含「${msg}」，实际：${(res.text || '').slice(0, 200)}`)
  }
}

/** 后端 ReadInt 的实际取值规则：非法 -> 默认值，<1 -> 1，>max -> max */
function effectiveLimit(raw, def, max) {
  const n = Number(raw)
  if (!Number.isFinite(n) || raw === null || raw === undefined || raw === '') return def
  if (n < 1) return 1
  return Math.min(n, max)
}

const ALL = plansOf((p) => p.type === 'api')
const isDataMatrix = (p) => p.args.path && p.args.path.indexOf('/api/data') === 0 && (p.args.limit !== undefined || p.args.unsent !== undefined)
const isEventsMatrix = (p) => p.args.level !== undefined
function subset(fn) {
  return ALL.filter(fn)
}

let configBackup = null
let deviceBackup = new Map()

beforeAll(async () => {
  let res = await call('GET', '/api/config', null)
  if (res.status === 401) {
    res = await call('GET', '/api/config', null, apiKey)
  }
  if (res.status !== 200) throw new Error(`后端未就绪（${BASE}）：HTTP ${res.status}`)
  //备份必须取被测实例当前的真实配置：测试远端网关（例如树莓派）时，
  //本地仓库的 Config.json 与远端并不相同，用本地值恢复会把远端配置改坏。
  configBackup = (res.json && Object.keys(res.json).length) ? res.json : F.config
  for (const d of F.realDevices) {
    const r = await call('GET', '/api/devices/' + encodeURIComponent(d.DriveCode), null)
    if (r.status === 200 && r.json) deviceBackup.set(d.DriveCode, r.text)
  }
})

afterAll(async () => {
  //恢复主配置（同时更新磁盘与内存）
  if (configBackup) {
    const r = await call('PUT', '/api/config', configBackup)
    if (r.status !== 200) console.warn('恢复主配置失败：', r.status, r.text)
  }
  //恢复真实设备配置
  for (const [code, raw] of deviceBackup) {
    const r = await call('PUT', '/api/devices/' + encodeURIComponent(code), raw)
    if (r.status !== 200) console.warn(`恢复设备 ${code} 失败：`, r.status, r.text)
  }
})

describe('接口契约：真实后端 /api（1500 条计划）', () => {
  it('基础接口的状态码与响应字段', async () => {
    const plans = subset((p) => !p.args.auth && !p.args.patch && !p.args.expectError && !p.args.bigBody && !p.args.expectContains
      && p.args.method !== 'sequence' && !isDataMatrix(p) && !isEventsMatrix(p))
    for (const plan of plans) {
      const res = await call(plan.args.method, plan.args.path, plan.args.body)
      run(plan, () => {
        needStatus(res, plan.args.expectStatus)
        needFields(res, plan.args.expectFields)
      })
      //用例矩阵每一轮都会真实删除一次真实设备，为了让后续轮次的 GET 仍然有意义，立即还原夹具
      if (plan.args.method === 'DELETE' && res.status === 200) {
        const code = decodeURIComponent((plan.args.path || '').split('/').pop())
        if (deviceBackup.has(code)) {
          const back = await call('PUT', '/api/devices/' + encodeURIComponent(code), deviceBackup.get(code))
          if (back.status !== 200) console.warn(`还原设备 ${code} 失败：HTTP ${back.status}`)
        }
      }
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('GET /api/drives 覆盖 DriveList.json 的每一个驱动', async () => {
    const plans = subset((p) => p.args.expectContains)
    for (const plan of plans) {
      const res = await call(plan.args.method, plan.args.path, plan.args.body)
      run(plan, () => {
        needStatus(res, plan.args.expectStatus)
        needContains(res, plan.args.expectContains)
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('鉴权契约：WebApiKey 与 X-API-Key（401 文案 / 正确密钥 200 / 立即生效 / 清空后恢复）', async () => {
    const plans = subset((p) => p.args.auth)
    const originalKey = apiKey
    const scenes = new Map()
    plans.forEach((p) => {
      const s = p.args.auth.scene
      if (!scenes.has(s)) scenes.set(s, [])
      scenes.get(s).push(p)
    })
    try {
      for (const s of Array.from(scenes.keys()).sort((a, b) => a - b)) {
        const list = scenes.get(s)
        const key = String(list[0].args.key || '')
        const bad = String(list[0].args.badKey || '')
        const pick = (mode) => list.filter((p) => p.args.auth.mode === mode)
        const errs = new Map()
        const attempt = (plan, fn) => {
          try { fn() } catch (e) { errs.set(plan.id, (e && e.message) || String(e)) }
        }

        /* 1) 设置 WebApiKey —— 请求头跟随当前服务端要求 */
        for (const plan of pick('set')) {
          const res = await call('PUT', plan.args.path, plan.args.body)
          attempt(plan, () => {
            needStatus(res, 200)
            needFields(res, ['ok', 'config', 'note'])
            const saved = String((res.json.config || {}).webApiKey || '')
            if (saved !== key) throw new Error(`保存后 config.webApiKey=${JSON.stringify(saved)}，期望 ${JSON.stringify(key)}`)
            if (res.text.indexOf('重启') < 0) throw new Error('保存成功但未提示需要重启服务')
          })
        }
        /* 2) 不带 X-API-Key —— 401 */
        for (const plan of pick('none')) {
          const res = await call(plan.args.method, plan.args.path, null, '')
          attempt(plan, () => {
            needStatus(res, plan.args.expectStatus)
            needError(res, plan.args.expectError)
          })
        }
        /* 3) 带错误的 X-API-Key —— 401 */
        for (const plan of pick('wrong')) {
          const res = await call(plan.args.method, plan.args.path, null, bad)
          attempt(plan, () => {
            needStatus(res, plan.args.expectStatus)
            needError(res, plan.args.expectError)
          })
        }
        /* 4) 带正确的 X-API-Key —— 200 */
        for (const plan of pick('correct')) {
          const res = await call(plan.args.method, plan.args.path, null, key)
          attempt(plan, () => {
            needStatus(res, plan.args.expectStatus)
            needFields(res, plan.args.expectFields)
            if (plan.args.path.indexOf('/api/config') === 0) {
              const got = String((res.json || {}).webApiKey || '')
              if (got !== key) throw new Error(`GET /api/config 返回 webApiKey=${JSON.stringify(got)}，期望 ${JSON.stringify(key)}`)
            }
          })
        }
        /* 5) 清空 WebApiKey */
        for (const plan of pick('clear')) {
          const res = await call('PUT', plan.args.path, { WebApiKey: '' }, key)
          attempt(plan, () => {
            needStatus(res, 200)
            needFields(res, ['ok', 'config'])
            const saved = String((res.json.config || {}).webApiKey || '')
            if (saved !== '') throw new Error(`清空后 config.webApiKey=${JSON.stringify(saved)}，期望空字符串`)
          })
        }
        /* 6) 清空后不带 key 仍可访问 */
        for (const plan of pick('afterclear')) {
          const res = await call(plan.args.method, plan.args.path, null, '')
          attempt(plan, () => needStatus(res, plan.args.expectStatus))
        }

        list.forEach((plan) => recorder.record(plan.id, !errs.has(plan.id), errs.get(plan.id)))
      }
    } finally {
      /* 把 WebApiKey 恢复为本用例开始前的值（当前 Config.json 里是空字符串），不留下副作用 */
      if (apiKey !== originalKey) {
        const back = await call('PUT', '/api/config', { WebApiKey: originalKey })
        if (back.status !== 200) console.warn(`恢复 WebApiKey 失败：HTTP ${back.status} ${(back.text || '').slice(0, 200)}`)
      }
      const check = await call('GET', '/api/config', null, originalKey || '')
      if (check.status !== 200) console.warn('鉴权用例结束后 /api/config 不可访问：', check.status, (check.text || '').slice(0, 200))
    }
    expect(plans.length).toBeGreaterThanOrEqual(30)
  })

  it('PUT /api/config 参数矩阵（含后端校验文案）', async () => {
    const plans = subset((p) => p.args.patch)
    for (const plan of plans) {
      const res = await call('PUT', '/api/config', plan.args.patch)
      run(plan, () => {
        if (res.status === 200) {
          needFields(res, ['ok', 'config', 'note'])
          if (res.text.indexOf('重启') < 0) throw new Error('保存成功但未提示需要重启服务')
          return
        }
        if (res.status !== 400) throw new Error(`HTTP ${res.status}，期望 200 或 400；响应：${(res.text || '').slice(0, 200)}`)
        if (!res.json || !res.json.error) throw new Error('400 响应缺少 error 文案')
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('设备完整生命周期：创建 → 读取 → 更新 → 停止 → 启动 → 删除', async () => {
    const plans = subset((p) => p.args.method === 'sequence')
    for (const plan of plans) {
      const code = plan.args.code
      const driveType = plan.args.driveType
      const contract = { DriveCode: code, DriveType: driveType, ReMark: '测试生命周期设备', CycleTime: 3000 }
      const res = {
        put1: await call('PUT', '/api/devices/' + encodeURIComponent(code), contract),
        get1: await call('GET', '/api/devices/' + encodeURIComponent(code), null),
        put2: await call('PUT', '/api/devices/' + encodeURIComponent(code), Object.assign({}, contract, { CycleTime: 5000, ReMark: '测试生命周期设备（已更新）' })),
        stop: await call('POST', '/api/devices/' + encodeURIComponent(code) + '/stop', null),
        start: await call('POST', '/api/devices/' + encodeURIComponent(code) + '/start', null),
        del: await call('DELETE', '/api/devices/' + encodeURIComponent(code), null),
        get2: await call('GET', '/api/devices/' + encodeURIComponent(code), null)
      }
      run(plan, () => {
        needStatus(res.put1, 200)
        needStatus(res.get1, 200)
        if (!res.get1.json || res.get1.json.DriveType !== driveType) throw new Error('读取到的 DriveType 与写入不一致')
        needStatus(res.put2, 200)
        if (res.stop.status !== 200 && res.stop.status !== 409) throw new Error(`stop 返回 ${res.stop.status}，应为 200 或 409`)
        if (res.start.status !== 200 && res.start.status !== 409) throw new Error(`start 返回 ${res.start.status}，应为 200 或 409`)
        needStatus(res.del, 200)
        needStatus(res.get2, 404)
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('GET /api/data 的 limit 上限与 code / search / unsent 过滤', async () => {
    const plans = subset(isDataMatrix)
    for (const plan of plans) {
      const res = await call('GET', plan.args.path, null)
      run(plan, () => {
        needStatus(res, plan.args.expectStatus)
        needFields(res, ['serverTime', 'total', 'cachedRows', 'pendingRows', 'rows'])
        const cap = effectiveLimit(plan.args.limit, 50, 500)
        if (res.json.rows.length > cap) throw new Error(`rows ${res.json.rows.length} 条超过上限 ${cap}`)
        if (res.json.rows.length !== res.json.total) throw new Error(`total ${res.json.total} 与 rows ${res.json.rows.length} 不一致`)
        if (plan.args.code) {
          res.json.rows.forEach((r) => {
            if (r.driveCode !== plan.args.code) throw new Error(`出现其它设备的数据：${r.driveCode}`)
          })
        }
        if (plan.args.search) {
          const kw = String(plan.args.search).toLowerCase()
          const hit = res.json.rows.filter((r) => String(r.dataName || '').toLowerCase().indexOf(kw) >= 0 || String(r.dataCode || '').toLowerCase().indexOf(kw) >= 0)
          if (hit.length !== res.json.rows.length) throw new Error(`search=${plan.args.search} 时返回了不匹配的行`)
        }
        if (plan.args.unsent === 'true' || plan.args.unsent === '1') {
          res.json.rows.forEach((r) => { if (r.sended !== false) throw new Error('unsent=true 却返回了已上报的行') })
        }
        if (plan.args.unsent === 'false' || plan.args.unsent === '0') {
          res.json.rows.forEach((r) => { if (r.sended !== true) throw new Error('unsent=false 却返回了未上报的行') })
        }
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('GET /api/events 的级别过滤与容量上限', async () => {
    const plans = subset((p) => p.args.level !== undefined)
    for (const plan of plans) {
      const res = await call('GET', plan.args.path, null)
      run(plan, () => {
        needStatus(res, plan.args.expectStatus)
        needFields(res, ['serverTime', 'total', 'capacity', 'events'])
        const cap = effectiveLimit(plan.args.limit, 50, 500)
        if (res.json.events.length > cap) throw new Error(`events ${res.json.events.length} 条超过上限 ${cap}`)
        if (res.json.capacity !== 500) throw new Error('capacity 应为事件缓冲容量 500')
        const lv = String(plan.args.level || '').toLowerCase()
        res.json.events.forEach((e) => {
          if (lv === 'warn' && e.level !== 'warn' && e.level !== 'error') throw new Error(`level=warn 却返回了 ${e.level} 事件`)
          if (lv === 'error' && e.level !== 'error') throw new Error(`level=error 却返回了 ${e.level} 事件`)
          if (lv !== 'warn' && lv !== 'error' && ['info', 'warn', 'error'].indexOf(e.level) < 0) throw new Error('未知事件级别 ' + e.level)
        })
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('错误路径与错误文案', async () => {
    const plans = subset((p) => p.args.expectError && !p.args.auth)
    for (const plan of plans) {
      const res = await call(plan.args.method, plan.args.path, plan.args.body)
      run(plan, () => {
        needStatus(res, plan.args.expectStatus)
        needError(res, plan.args.expectError)
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('请求体超过 64KB 被拒绝', async () => {
    const plans = subset((p) => p.args.bigBody)
    for (const plan of plans) {
      const kb = plan.args.bigBody
      const body = { DriveType: 'Siemens_PLC_S7Net', DriveCode: 'TEST-BIG', CycleTime: 3000, IP: '192.168.3.20', Port: 102, ReMark: 'x'.repeat(1024 * kb) }
      const res = await call('PUT', plan.args.path, body)
      run(plan, () => {
        const rejected = [400, 411, 413].indexOf(res.status) >= 0 || res.status === 0
        if (!rejected) throw new Error(`HTTP ${res.status}，期望因请求体过大被拒绝`)
      })
      const del = await call('DELETE', '/api/devices/TEST-BIG', null)
      if (del.status !== 200 && del.status !== 404 && del.status !== 0) {
        console.warn(`清理 TEST-BIG 返回 HTTP ${del.status}`)
      }
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('汇总：接口类计划全部执行并落盘', async () => {
    const failed = recorder.failed
    recorder.flush()
    if (recorder.total !== ALL.length) {
      throw new Error(`执行了 ${recorder.total} 条，但计划里有 ${ALL.length} 条接口用例`)
    }
    if (failed.length) {
      const detail = failed.slice(0, 30).map((f) => `${f.id}: ${f.error}`).join('\n')
      throw new Error(`接口类失败 ${failed.length} / ${ALL.length}\n${detail}`)
    }
  })
})
