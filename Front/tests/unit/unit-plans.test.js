/**
 * 执行测试计划中 type === 'unit' 的 22500 条（前端领域逻辑）。
 *
 * 判定依据不是「实现现在怎么做」，而是独立写出的规则（oracle）：
 *  - 设备表单 / 点位行 / 系统参数：按测试计划里写明的校验规则重新实现一遍
 *  - 接入方式与点位表结构：直接解析 BetterIOT.Common/DriveConfig 的 C# 配置类
 *  - 字段名归一化：按 .NET camelCase 与规范字段名的对照表
 * 两者不一致即为缺陷，记录为失败。
 */
import { describe, it, expect } from 'vitest'
import { plansOf, createRecorder } from '../helpers/results.js'
import { fixtures, countPoints, flattenPoints } from '../helpers/fixtures.js'
import { driveContracts } from '../helpers/driveContracts.js'
import {
  validateDeviceForm, validatePointRow, validateConfig,
  buildDeviceConfig, readDeviceModel, transportOf, pointKindOf,
  POINT_SCHEMA, DATA_TYPES, FORMATS, connFields
} from '../../src/domain/pointSchema'
import { normalizeKeys } from '../../src/domain/keys'
import { fmtTime, fmtDateTime, since } from '../../src/domain/format'

const F = fixtures()
const CONTRACTS = driveContracts()
const recorder = createRecorder('unit')

const CODE_RE = /^[A-Za-z0-9_-]+$/

/** 按协议契约填一份「全部合法」的连接参数，让用例只考察编号与周期 */
function validConn(transport) {
  if (transport === 'net') return { IP: '192.168.3.20', Port: 102 }
  if (transport === 'serial') return { PortName: 'COM9', BaudRate: 9600, Parity: 'None', DataBits: '8', StopBits: 'One' }
  if (transport === 'opcua') return { OPCUATCPPath: 'opc.tcp://192.168.3.20:62547/DataAccessServer', ConnType: '0' }
  if (transport === 'socket') return { SocketPort: 1880 }
  return {}
}

/* ---------- oracle：设备表单 ---------- */
function expectDeviceFormErrors(model) {
  const errors = []
  if (!CODE_RE.test(String(model.DriveCode || ''))) errors.push('DriveCode')
  if (!model.DriveType) errors.push('DriveType')
  const c = Number(model.CycleTime)
  if (!Number.isFinite(c) || c < 100) errors.push('CycleTime')
  return errors.sort()
}

/* ---------- oracle：点位行 ---------- */
const RULES = {
  results: {
    cols: ['Name', 'DB', 'Start', 'Len', 'DataType', 'Format', 'Address', 'Unit'],
    num: { Len: { int: true, min: 1, max: 255 } },
    optional: ['Format', 'Unit']
  },
  tags: {
    cols: ['Name', 'Address', 'Unit', 'Min', 'Max', 'Decimals'],
    num: { Min: { int: false, min: 0 }, Max: { int: false, min: 0 }, Decimals: { int: true, min: 0, max: 6 } },
    optional: ['Unit']
  },
  modbus: {
    cols: ['Name', 'Addr', 'GCode', 'StartR', 'ReadLen', 'Expressions', 'Address', 'Unit'],
    num: { ReadLen: { int: true, min: 1, max: 255 } },
    optional: ['Unit']
  },
  dlt645: {
    cols: ['Name', 'DevNO', 'DataAddress', 'ByteCount', 'Xj', 'Address', 'Unit'],
    num: { ByteCount: { int: true, min: 1, max: 64 } },
    optional: ['Unit']
  },
  nodes: { cols: ['Name', 'NodeID', 'Format', 'Address', 'Unit'], num: {}, optional: ['Format'] },
  none: { cols: [], num: {}, optional: [] }
}

function expectPointErrors(row, kind) {
  const r = RULES[kind] || RULES.results
  const errors = []
  r.cols.forEach((key) => {
    const v = row[key]
    const empty = v === undefined || v === null || String(v).trim() === ''
    const num = r.num[key]
    if (num) {
      if (empty) { errors.push(key); return }
      const n = Number(v)
      if (!Number.isFinite(n)) { errors.push(key); return }
      if (num.int && !Number.isInteger(n)) { errors.push(key); return }
      if (n < num.min) { errors.push(key); return }
      if (num.max !== undefined && n > num.max) { errors.push(key); return }
      return
    }
    if (empty) {
      if (r.optional.indexOf(key) < 0) errors.push(key)
      return
    }
    if (key === 'DataType' && DATA_TYPES.indexOf(String(v).toUpperCase()) < 0) errors.push(key)
    if (key === 'Format' && FORMATS.indexOf(String(v)) < 0) errors.push(key)
  })
  if (kind === 'results' && String(row.DataType).toUpperCase() === 'STRING' && Number(row.Len) < 1) errors.push('Len')
  if (kind === 'tags' && Number(row.Min) >= Number(row.Max)) errors.push('Max')
  return Array.from(new Set(errors)).sort()
}

/* ---------- oracle：系统参数 ---------- */
function expectConfigErrors(cfg) {
  const errors = []
  const port = Number(cfg.UdpListenPort)
  if (!Number.isInteger(port) || port < 0 || port > 65535) errors.push('UdpListenPort')
  if (!cfg.WebUrl || !/^https?:\/\//.test(String(cfg.WebUrl))) errors.push('WebUrl')
  const host = (String(cfg.WebUrl || '').match(/\/\/([^:/]+)/) || [])[1] || ''
  const external = host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]'
  if (external && !cfg.WebApiKey) errors.push('WebApiKey')
  if (cfg.MQTTEnable) {
    if (!cfg.MQTTerver) errors.push('MQTTerver')
    const mp = Number(cfg.MQTTPort)
    if (!Number.isInteger(mp) || mp < 1 || mp > 65535) errors.push('MQTTPort')
    if (!cfg.Topic_IOTDATA) errors.push('Topic_IOTDATA')
    if (!cfg.ClientId) errors.push('ClientId')
  }
  if (cfg.InfluxEnable) {
    if (!/^https?:\/\//.test(String(cfg.InfluxUrl || ''))) errors.push('InfluxUrl')
    if (!cfg.InfluxOrg) errors.push('InfluxOrg')
    if (!cfg.InfluxBucket) errors.push('InfluxBucket')
    if (!cfg.InfluxToken) errors.push('InfluxToken')
  }
  if (cfg.UdpEnable && port < 1) errors.push('UdpListenPort')
  return Array.from(new Set(errors)).sort()
}

/* ---------- oracle：字段名归一化 ---------- */
const KEY_EXPECT = [
  { mqttEnable: 'MQTTEnable', MQTTerver: 'MQTTerver', Topic_IOTDATA: 'Topic_IOTDATA', webUrl: 'WebUrl', WebApiKey: 'WebApiKey', udpListenPort: 'UdpListenPort' },
  { mQTTEnable: 'MQTTEnable', mqtterver: 'MQTTerver', topic_iotdata: 'Topic_IOTDATA', webURL: 'WebUrl', uDPListenPort: 'UdpListenPort' },
  { drivecode: 'DriveCode', drivetype: 'DriveType', reMark: 'ReMark', cycleTime: 'CycleTime' },
  { DriveCode: 'DriveCode', DriveType: 'DriveType', ReMark: 'ReMark', CycleTime: 'CycleTime' },
  { driveBrand: 'DriveBrand', driveStartFile: 'DriveStartFile', configClassName: 'ConfigClassName', remark: 'Remark' },
  { name: 'Name', dB: 'DB', start: 'Start', len: 'Len', dataType: 'DataType', format: 'Format', address: 'Address', unit: 'Unit' },
  { Name: 'Name', DB: 'DB', Start: 'Start', Len: 'Len', DataType: 'DataType', Format: 'Format', Address: 'Address', Unit: 'Unit' },
  { devNO: 'DevNO', dataAddress: 'DataAddress', byteCount: 'ByteCount', xj: 'Xj' },
  { startR: 'StartR', readLen: 'ReadLen', gCode: 'GCode', addr: 'Addr', expressions: 'Expressions' },
  { unknownField: 'unknownField', another: 'another' }
]

function run(plan, fn) {
  try {
    fn()
    recorder.record(plan.id, true)
  } catch (e) {
    recorder.record(plan.id, false, e && e.message ? e.message : String(e))
  }
}

function diffKeys(actual, expected) {
  const a = Array.from(new Set(actual)).sort()
  const b = Array.from(new Set(expected)).sort()
  if (a.join('|') !== b.join('|')) {
    throw new Error(`错误字段集合不一致：期望 [${b.join(', ')}]，实际 [${a.join(', ')}]`)
  }
}

function group(kind) {
  return plansOf((p) => p.type === 'unit' && p.kind === kind)
}

describe('单元：前端领域逻辑（22500 条计划）', () => {
  it('unit.validateDeviceForm：编号 / 协议 / 采集周期 / 连接参数', () => {
    const plans = group('unit.validateDeviceForm')
    for (const plan of plans) {
      run(plan, () => {
        const m = plan.args.model
        const contract = CONTRACTS.get(m.DriveType)
        if (!contract) throw new Error(`DriveType 不在 DriveList.json 中：${m.DriveType}`)
        const model = { DriveCode: m.DriveCode, DriveType: m.DriveType, CycleTime: m.CycleTime, conn: validConn(contract.transport) }
        const res = validateDeviceForm(model)
        const expected = expectDeviceFormErrors(model)
        diffKeys(Object.keys(res.errors), expected)
        if (res.ok !== (expected.length === 0)) throw new Error(`ok 与错误集合不一致：ok=${res.ok}`)
        // 合法输入必须能通过（连接参数按协议契约填写）
        if (expected.length === 0 && !res.ok) throw new Error('按契约填写的连接参数被拒绝')
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('unit.validatePointRow：五种点位结构的列校验', () => {
    const plans = group('unit.validatePointRow')
    for (const plan of plans) {
      run(plan, () => {
        const { pointKind, base, col, value } = plan.args
        const row = col === null ? Object.assign({}, base) : Object.assign({}, base, { [col]: value })
        const res = validatePointRow(row, pointKind)
        const expected = expectPointErrors(row, pointKind)
        diffKeys(Object.keys(res.errors), expected)
        if (res.ok !== (expected.length === 0)) throw new Error(`ok 与错误集合不一致：ok=${res.ok}`)
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('unit.roundTrip：buildDeviceConfig ↔ readDeviceModel 往返一致', () => {
    const plans = group('unit.roundTrip')
    for (const plan of plans) {
      run(plan, () => {
        const raw = F.deviceConfigs.find((c) => c.DriveCode === plan.args.raw.DriveCode)
        if (!raw) throw new Error('找不到设备配置 ' + plan.args.raw.DriveCode)
        const model = readDeviceModel(raw)
        const built = buildDeviceConfig(model)
        const back = readDeviceModel(built)

        if (built.DriveCode !== raw.DriveCode) throw new Error('DriveCode 丢失')
        if (built.DriveType !== raw.DriveType) throw new Error('DriveType 丢失')
        if (built.CycleTime !== raw.CycleTime) throw new Error(`CycleTime 变化 ${raw.CycleTime} -> ${built.CycleTime}`)
        if (countPoints(built) !== countPoints(raw)) throw new Error(`点位数变化 ${countPoints(raw)} -> ${countPoints(built)}`)
        if (back.points.length !== model.points.length) throw new Error(`还原后点位数 ${back.points.length} != ${model.points.length}`)

        const cols = (POINT_SCHEMA[model.pointKind] || POINT_SCHEMA.results).cols.map((c) => c.key)
        const A = flattenPoints(raw).map((p) => cols.map((k) => String(p[k] === undefined ? '' : p[k])).join('\u0001'))
        const B = back.points.map((p) => cols.map((k) => String(p[k] === undefined ? '' : p[k])).join('\u0001'))
        if (A.join('\u0002') !== B.join('\u0002')) {
          throw new Error(`点位内容在往返中被改写：\n期望 ${A.slice(0, 2).join(' / ')}\n实际 ${B.slice(0, 2).join(' / ')}`)
        }
        // 连接参数（IP/Port 或 PortName/BaudRate 等）必须原样保留
        Object.keys(model.conn).forEach((k) => {
          if (String(built[k]) !== String(model.conn[k])) throw new Error(`连接参数 ${k} 丢失`)
        })
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('unit.transportOf：接入方式与 C# 配置类声明的连接字段一致', () => {
    const plans = group('unit.transportOf')
    for (const plan of plans) {
      run(plan, () => {
        const t = plan.args.driveType
        const want = CONTRACTS.get(t)
        if (!want) throw new Error('驱动不在 DriveList.json 中：' + t)
        const got = transportOf(t)
        if (got !== want.transport) throw new Error(`transportOf=${got}，配置类 ${t} 声明的连接字段要求 ${want.transport}（${want.conn.join(', ')}）`)
        const fields = connFields(got).map((f) => f.key)
        if (want.transport !== 'none' && fields.length === 0) throw new Error('该协议有连接参数但表单字段为空')
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('unit.pointKindOf：点位表结构与 C# 配置类的集合属性一致', () => {
    const plans = group('unit.pointKindOf')
    for (const plan of plans) {
      run(plan, () => {
        const t = plan.args.driveType
        const want = CONTRACTS.get(t)
        if (!want) throw new Error('驱动不在 DriveList.json 中：' + t)
        const got = pointKindOf(t)
        if (got !== want.pointKind) throw new Error(`pointKindOf=${got}，配置类声明的集合属性是 [${want.collections.join(', ')}]，应为 ${want.pointKind}`)
        if (!POINT_SCHEMA[got]) throw new Error('POINT_SCHEMA 缺少结构 ' + got)
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('unit.normalizeKeys：后端各种命名风格归一化为仓库里的规范字段名', () => {
    const plans = group('unit.normalizeKeys')
    for (const plan of plans) {
      run(plan, () => {
        const raw = plan.args.raw
        const keys = Object.keys(raw)
        const expectMap = KEY_EXPECT.find((m) => m.keys === undefined && JSON.stringify(Object.keys(m)) === JSON.stringify(keys))
        if (!expectMap) throw new Error('测试内没有该样本的期望映射：' + keys.join(','))
        const out = normalizeKeys(raw)
        Object.keys(expectMap).forEach((from) => {
          const to = expectMap[from]
          if (!Object.prototype.hasOwnProperty.call(out, to)) throw new Error(`${from} 未归一化为 ${to}，实际键：${Object.keys(out).join(',')}`)
        })
        if (Object.keys(out).length !== keys.length) throw new Error(`键数量变化 ${keys.length} -> ${Object.keys(out).length}`)
        if (raw.unknownField !== undefined && out.unknownField !== 1) throw new Error('未知字段被丢弃')
        if (raw.another && out.another && out.another.nestedKey !== 2) throw new Error('嵌套对象未被保留')
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('unit.validateConfig：Config.json 参数校验与后端 PUT /api/config 规则一致', () => {
    const plans = group('unit.validateConfig')
    for (const plan of plans) {
      run(plan, () => {
        const cfg = Object.assign({}, F.config, plan.args.patch)
        const res = validateConfig(cfg)
        const expected = expectConfigErrors(cfg)
        diffKeys(Object.keys(res.errors), expected)
        if (res.ok !== (expected.length === 0)) throw new Error(`ok 与错误集合不一致：ok=${res.ok}`)
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('unit.format：时间与相对时间的输出格式', () => {
    const plans = group('unit.format')
    for (const plan of plans) {
      run(plan, () => {
        const v = plan.args.value
        const valid = Number.isFinite(new Date(v).getTime())
        const t = fmtTime(v)
        const dt = fmtDateTime(v)
        const rel = since(v)
        if (!valid) {
          if (t !== '—' || dt !== '—' || rel !== '—') throw new Error(`非法输入未回落到占位符：${JSON.stringify(t)} / ${JSON.stringify(dt)} / ${JSON.stringify(rel)}`)
          return
        }
        if (!/^\d{2}:\d{2}:\d{2}$/.test(t)) throw new Error('fmtTime 格式错误：' + t)
        if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(dt)) throw new Error('fmtDateTime 格式错误：' + dt)
        // 0 / 空值表示「没有这个时间」，相对时间统一显示占位符
        if (!v) {
          if (rel !== '—') throw new Error('空值应显示占位符，实际 ' + JSON.stringify(rel))
          return
        }
        if (!/^\d+ (秒|分钟|小时)前$/.test(rel)) throw new Error('since 格式错误：' + JSON.stringify(rel))
      })
    }
    expect(plans.length).toBeGreaterThan(0)
  })

  it('汇总：单元类计划全部执行并落盘', () => {
    const all = plansOf((p) => p.type === 'unit')
    const failed = recorder.failed
    recorder.flush()
    if (recorder.total !== all.length) {
      throw new Error(`执行了 ${recorder.total} 条，但计划里有 ${all.length} 条单元用例`)
    }
    if (failed.length) {
      const detail = failed.slice(0, 30).map((f) => `${f.id}: ${f.error}`).join('\n')
      throw new Error(`单元类失败 ${failed.length} / ${all.length}\n${detail}`)
    }
  })
})
