/**
 * 各协议驱动的点位表结构与配置文件构造规则。
 * 与 BetterIOT.Common/DriveConfig 下的配置类字段一一对应：
 *   S7NetConfig.Results / NetworkDeviceConfigBase.Results -> Results
 *   ModBusRTUConfig.Commands[].Results                    -> Commands
 *   DLT645Config.Commands                                 -> Commands
 *   TestSimulator 的 Tags                                -> Tags
 *   HaasCncConfig                                        -> 固定报文，无点位
 */

import { tr } from '../i18n/locale'

export const DATA_TYPES = ['BOOL', 'SHORT', 'USHORT', 'INT', 'FLOAT', 'DOUBLE', 'LONG', 'ULONG', 'STRING']
export const FORMATS = ['', 'F0', 'F1', 'F2', 'F3', 'F4']

export const POINT_SCHEMA = {
  results: {
    get label() { return tr('Results（Hsl / S7Net 类驱动）', 'Results (Hsl / S7Net drivers)') },
    key: 'Results',
    cols: [
      { key: 'Name', get label() { return tr('名称 Name', 'Name') }, w: '18%' },
      { key: 'DB', get label() { return tr('数据块 DB', 'DB block') }, w: '9%' },
      { key: 'Start', get label() { return tr('起始位 Start', 'Start offset') }, w: '10%' },
      { key: 'Len', get label() { return tr('长度 Len', 'Length') }, num: true, int: true },
      { key: 'DataType', get label() { return tr('数据类型 DataType', 'Data type') }, type: 'select', options: DATA_TYPES },
      { key: 'Format', get label() { return tr('格式 Format', 'Format') }, type: 'select', options: FORMATS, w: '9%', optional: true },
      { key: 'Address', get label() { return tr('上报地址 Address', 'Report address') } },
      { key: 'Unit', get label() { return tr('单位 Unit', 'Unit') }, w: '8%', optional: true }
    ]
  },
  tags: {
    get label() { return tr('Tags（TestSimulator 模拟驱动）', 'Tags (TestSimulator mock driver)') },
    key: 'Tags',
    cols: [
      { key: 'Name', get label() { return tr('名称 Name', 'Name') }, w: '20%' },
      { key: 'Address', get label() { return tr('数据代码 Address', 'Data code') }, w: '14%' },
      { key: 'Unit', get label() { return tr('单位 Unit', 'Unit') }, w: '10%', optional: true },
      { key: 'Min', get label() { return tr('下限 Min', 'Minimum') }, num: true, allowZero: true, type: 'number' },
      { key: 'Max', get label() { return tr('上限 Max', 'Maximum') }, num: true, allowZero: true, type: 'number' },
      { key: 'Decimals', get label() { return tr('小数位', 'Decimals') }, num: true, int: true, type: 'number', allowZero: true }
    ]
  },
  modbus: {
    get label() { return tr('Commands → Results（ModBusRTU）', 'Commands → Results (ModBusRTU)') },
    key: 'Commands',
    cols: [
      { key: 'Name', get label() { return tr('结果名称 Name', 'Result name') }, w: '16%' },
      { key: 'Addr', get label() { return tr('从站地址 Addr', 'Slave address') }, w: '9%' },
      { key: 'GCode', get label() { return tr('功能码 GCode', 'Function code') }, w: '9%' },
      { key: 'StartR', get label() { return tr('起始寄存器 StartR', 'Starting register') }, w: '11%' },
      { key: 'ReadLen', get label() { return tr('读取长度 ReadLen', 'Read length') }, num: true, int: true },
      { key: 'Expressions', get label() { return tr('换算表达式 Expressions', 'Conversion expression') } },
      { key: 'Address', get label() { return tr('上报地址 Address', 'Report address') }, w: '12%' },
      { key: 'Unit', get label() { return tr('单位 Unit', 'Unit') }, w: '8%', optional: true }
    ]
  },
  dlt645: {
    get label() { return tr('Commands（DLT645 2007 电表数据标识）', 'Commands (DLT645 2007 meter data identifiers)') },
    key: 'Commands',
    cols: [
      { key: 'Name', get label() { return tr('名称 Name', 'Name') }, w: '18%' },
      { key: 'DevNO', get label() { return tr('表地址 DevNO', 'Meter address') }, w: '14%' },
      { key: 'DataAddress', get label() { return tr('数据标识 DataAddress', 'Data identifier') }, w: '14%' },
      { key: 'ByteCount', get label() { return tr('字节数 ByteCount', 'Byte count') }, num: true, int: true },
      { key: 'Xj', get label() { return tr('项次 Xj', 'Item index') }, w: '8%' },
      { key: 'Address', get label() { return tr('上报地址 Address', 'Report address') } },
      { key: 'Unit', get label() { return tr('单位 Unit', 'Unit') }, w: '8%', optional: true }
    ]
  },
  nodes: {
    get label() { return tr('Nodes（OPC UA 节点）', 'Nodes (OPC UA nodes)') },
    key: 'Nodes',
    cols: [
      { key: 'Name', get label() { return tr('名称 Name', 'Name') }, w: '18%' },
      { key: 'NodeID', get label() { return tr('节点 NodeID', 'Node ID') }, w: '26%', mono: true, get ph() { return tr('ns=2;s=Devices/温度', 'ns=2;s=Devices/Temperature') } },
      { key: 'Format', get label() { return tr('格式 Format', 'Format') }, type: 'select', options: FORMATS, w: '9%', optional: true },
      { key: 'Address', get label() { return tr('上报地址 Address', 'Report address') }, w: '16%' },
      { key: 'Unit', get label() { return tr('单位 Unit', 'Unit') }, w: '8%', optional: true }
    ]
  },
  none: { get label() { return tr('该协议为固定报文，无需配置点位', 'This protocol uses fixed frames and needs no data points') }, key: null, cols: [] }
}

/** 由 DriveType 推断点位表结构（与驱动读取配置的方式一致） */
export function pointKindOf(driveType) {
  if (!driveType) return 'results'
  if (driveType === 'TestSimulator') return 'tags'
  if (driveType === 'ModBusRTU') return 'modbus'
  if (driveType === 'DLT645_2007') return 'dlt645'
  if (driveType === 'Haas_CNC_Serial') return 'none'
  if (driveType === 'GBxfxy') return 'none'
  //OPCUAConfig 的点位是 Nodes（NodeID），不是 Results
  if (/OPCUA/i.test(driveType)) return 'nodes'
  const meta = NETWORK_LIKE.find((p) => driveType.indexOf(p) >= 0)
  if (meta) return 'results'
  if (SERIAL_LIKE.find((p) => driveType.indexOf(p) >= 0)) return 'results'
  return 'results'
}

const NETWORK_LIKE = ['Siemens', 'Mitsubishi', 'Omron', 'Panasonic', 'Keyence', 'LSIS', 'AllenBradley', 'FATEK', 'Fuji', 'OPCUA', 'FetchWrite']
const SERIAL_LIKE = ['Melsec_Serial', 'Mewtocol', 'HostLink', 'ProgramPort', 'SPB', 'Nano_ASCII', 'MicroCip', 'MPI', 'PPI']

/** 连接参数表单字段：网络类与串口类不同 */
export const NET_FIELDS = [
  { key: 'IP', get label() { return tr('IP 地址', 'IP address') }, mono: true, ph: '192.168.3.250', required: true },
  { key: 'Port', get label() { return tr('端口', 'Port') }, mono: true, ph: '102', type: 'number', required: true },
  { key: 'PLCModel', get label() { return tr('机型 / 网络参数（可选）', 'Model / network parameters (optional)') }, mono: true, ph: 'S1500', get hint() { return tr('如西门子 PLCModel、三菱 Network/Station 等，按驱动配置类填写', 'e.g. Siemens PLCModel, Mitsubishi Network/Station, filled in per the driver configuration class') } }
]
export const SERIAL_FIELDS = [
  { key: 'PortName', get label() { return tr('串口', 'Serial port') }, mono: true, ph: 'COM3', required: true },
  { key: 'BaudRate', get label() { return tr('波特率', 'Baud rate') }, mono: true, ph: '9600', type: 'number', required: true },
  { key: 'Parity', get label() { return tr('校验', 'Parity') }, type: 'select', options: ['None', 'Even', 'Odd'], required: true },
  { key: 'DataBits', get label() { return tr('数据位', 'Data bits') }, type: 'select', options: ['7', '8'], required: true },
  { key: 'StopBits', get label() { return tr('停止位', 'Stop bits') }, type: 'select', options: ['One', 'Two'], required: true },
  { key: 'Timeout', get label() { return tr('超时（ms，可选）', 'Timeout (ms, optional)') }, mono: true, ph: '3000', type: 'number' }
]

export const SOCKET_FIELDS = [
  { key: 'SocketPort', get label() { return tr('Socket 端口', 'Socket port') }, mono: true, ph: '1880', type: 'number', required: true }
]
export const OPCUA_FIELDS = [
  { key: 'OPCUATCPPath', get label() { return tr('OPC UA 连接地址', 'OPC UA endpoint URL') }, mono: true, ph: 'opc.tcp://192.168.3.20:62547/DataAccessServer', required: true },
  { key: 'ConnType', get label() { return tr('连接方式', 'Connection type') }, type: 'select', options: ['0', '1', '2'], required: true, get hint() { return tr('0 匿名 / 1 账号密码 / 2 证书', '0 anonymous / 1 user name & password / 2 certificate') } },
  { key: 'UserName', get label() { return tr('用户名', 'User name') }, mono: true },
  { key: 'Passwd', get label() { return tr('密码', 'Password') }, mono: true },
  { key: 'CertPath', get label() { return tr('证书路径', 'Certificate path') }, mono: true },
  { key: 'CertKey', get label() { return tr('证书密钥', 'Certificate key') }, mono: true }
]

export function connFields(transport) {
  if (transport === 'net') return NET_FIELDS
  if (transport === 'serial') return SERIAL_FIELDS
  if (transport === 'opcua') return OPCUA_FIELDS
  if (transport === 'socket') return SOCKET_FIELDS
  return []
}

/**
 * 由驱动类型推断接入方式。
 * 归类依据是 BetterIOT.Common/DriveConfig 下该驱动 ConfigClassName 声明的连接字段
 * （IP/Port → 网络；PortName/BaudRate → 串口；OPCUATCPPath → OPC UA；SocketPort → Socket；无 → 无连接参数），
 * 名称里的 Serial/Net 字样并不可靠（MicroCip 走 TCP，XGBC_net 走串口），所以有两处显式例外。
 */
export function transportOf(driveType) {
  if (!driveType) return 'none'
  if (driveType === 'TestSimulator') return 'none'
  if (/OPCUA/i.test(driveType)) return 'opcua'
  if (driveType === 'GBxfxy') return 'socket'
  if (/MicroCip/i.test(driveType)) return 'net'
  if (/XGBC_net$/i.test(driveType)) return 'serial'
  if (/OverTcp|Net|Tcp|Udp|FetchWrite|FastEnet|CipNet/i.test(driveType)) return 'net'
  if (/Serial|ProgramPort|SPB|MicroCip|MPI|PPI|Mewtocol|HostLink|Links|3C|Nano_ASCII|DLT645|ModBusRTU/i.test(driveType)) return 'serial'
  return 'net'
}

/**
 * 生成写入 DriveConfig/{code}.json 的配置对象。
 * 基础字段与后端 ConfigBase 一致，其余字段按协议保留。
 */
export function buildDeviceConfig(model) {
  const out = {
    DriveCode: model.DriveCode,
    DriveType: model.DriveType,
    ReMark: model.ReMark || '',
    CycleTime: Number(model.CycleTime)
  }
  Object.keys(model.conn || {}).forEach((k) => {
    const v = model.conn[k]
    if (v === '' || v === undefined || v === null) return
    out[k] = v
  })
  const kind = model.pointKind || pointKindOf(model.DriveType)
  const schema = POINT_SCHEMA[kind] || POINT_SCHEMA.results
  if (!schema.key) return out

  if (kind === 'modbus') {
    const groups = []
    ;(model.points || []).forEach((p) => {
      const gk = [p.Addr, p.GCode, p.StartR, p.ReadLen].join('|')
      let g = groups.find((x) => x.k === gk)
      if (!g) {
        g = { k: gk, cmd: { Addr: p.Addr, GCode: p.GCode, StartR: p.StartR, ReadLen: Number(p.ReadLen), Results: [] } }
        groups.push(g)
      }
      g.cmd.Results.push({ Name: p.Name, Expressions: p.Expressions || '[0]', Address: p.Address, Unit: p.Unit || '' })
    })
    out.Commands = groups.map((g) => g.cmd)
  } else if (kind === 'dlt645') {
    out.Commands = (model.points || []).map((p) => ({
      DevNO: p.DevNO, Name: p.Name, DataAddress: p.DataAddress,
      ByteCount: Number(p.ByteCount), Xj: p.Xj, Address: p.Address, Unit: p.Unit || ''
    }))
  } else if (kind === 'tags') {
    out.Tags = (model.points || []).map((p) => ({
      Name: p.Name, Address: p.Address, Unit: p.Unit || '',
      Min: Number(p.Min), Max: Number(p.Max), Decimals: Number(p.Decimals || 0)
    }))
  } else if (kind === 'nodes') {
    out.Nodes = (model.points || []).map((p) => ({
      Name: p.Name, NodeID: p.NodeID, Format: p.Format || '',
      Address: p.Address, Unit: p.Unit || ''
    }))
  } else {
    out.Results = (model.points || []).map((p) => ({
      Name: p.Name, DB: p.DB || '', Start: String(p.Start === undefined ? '' : p.Start),
      Len: Number(p.Len), DataType: p.DataType, Format: p.Format || '',
      Address: p.Address, Unit: p.Unit || ''
    }))
  }
  return out
}

/** 从配置文件原文还原前端编辑模型 */
export function readDeviceModel(raw) {
  const kind = raw.Tags ? 'tags' : raw.Nodes ? 'nodes' : raw.Commands ? (raw.Commands[0] && raw.Commands[0].Results ? 'modbus' : 'dlt645') : raw.Results ? 'results' : pointKindOf(raw.DriveType)
  const schema = POINT_SCHEMA[kind] || POINT_SCHEMA.results
  let points = []
  if (kind === 'modbus') {
    ;(raw.Commands || []).forEach((c) => {
      ;(c.Results || []).forEach((r) => {
        points.push({ Name: r.Name, Addr: c.Addr, GCode: c.GCode, StartR: c.StartR, ReadLen: c.ReadLen, Expressions: r.Expressions, Address: r.Address, Unit: r.Unit })
      })
    })
  } else {
    const src = raw[schema.key] || []
    points = src.map((p) => Object.assign({}, p))
  }
  const conn = {}
  const base = ['DriveCode', 'DriveType', 'ReMark', 'CycleTime', schema.key, 'Tags', 'Results', 'Commands', 'Nodes'].filter(Boolean)
  Object.keys(raw).forEach((k) => { if (base.indexOf(k) < 0) conn[k] = raw[k] })
  return {
    DriveCode: raw.DriveCode, DriveType: raw.DriveType, ReMark: raw.ReMark || '',
    CycleTime: raw.CycleTime, pointKind: kind, conn, points
  }
}

/** 点位行校验：返回 { ok, errors: {列: 文案} } */
export function validatePointRow(row, kind) {
  const schema = POINT_SCHEMA[kind] || POINT_SCHEMA.results
  const errors = {}
  schema.cols.forEach((c) => {
    const v = row[c.key]
    const empty = v === undefined || v === null || String(v).trim() === ''

    if (c.num) {
      if (empty) { errors[c.key] = tr('不能为空', 'This field is required'); return }
      const n = Number(v)
      if (!Number.isFinite(n)) { errors[c.key] = tr('必须是数字', 'Must be a number'); return }
      if (c.int && !Number.isInteger(n)) { errors[c.key] = tr('必须是整数', 'Must be an integer'); return }
      const min = c.allowZero ? 0 : 1
      if (n < min) { errors[c.key] = c.int ? tr('必须是大于 0 的整数', 'Must be an integer greater than 0') : tr(`必须不小于 ${min}`, `Must be at least ${min}`); return }
      if (c.key === 'Decimals' && n > 6) errors[c.key] = tr('小数位需在 0-6', 'Decimals must be between 0 and 6')
      if ((c.key === 'Len' || c.key === 'ReadLen') && n > 255) errors[c.key] = tr('单次读取长度不应超过 255', 'A single read length should not exceed 255')
      if (c.key === 'ByteCount' && n > 64) errors[c.key] = tr('字节数不应超过 64', 'Byte count should not exceed 64')
      return
    }

    //Format 与 Unit 允许留空：状态量、报警码这类点位本来就没有单位
    if (empty && !c.optional) errors[c.key] = tr('不能为空', 'This field is required')
    if (c.key === 'DataType' && DATA_TYPES.indexOf(String(v).toUpperCase()) < 0) errors[c.key] = tr('不支持的数据类型', 'Unsupported data type')
    if (c.key === 'Format' && !empty && FORMATS.indexOf(String(v)) < 0) errors[c.key] = tr('不支持的格式', 'Unsupported format')
  })
  if (kind === 'results' && String(row.DataType).toUpperCase() === 'STRING' && Number(row.Len) < 1) errors.Len = tr('字符串点位需要给出长度', 'A string point needs a length')
  if (kind === 'tags' && Number(row.Min) >= Number(row.Max)) errors.Max = tr('上限必须大于下限', 'Maximum must be greater than minimum')
  return { ok: Object.keys(errors).length === 0, errors }
}

/** 设备表单校验（编号、协议、周期、连接参数） */
export function validateDeviceForm(model) {
  const errors = {}
  if (!/^[A-Za-z0-9_-]+$/.test(String(model.DriveCode || ''))) errors.DriveCode = tr('仅允许字母、数字、下划线、连字符', 'Only letters, digits, underscores and hyphens are allowed')
  if (!model.DriveType) errors.DriveType = tr('必须选择 DriveList.json 中的驱动', 'You must select a driver from DriveList.json')
  const cycle = Number(model.CycleTime)
  if (!Number.isFinite(cycle) || cycle < 100) errors.CycleTime = tr('采集周期不能小于 100ms', 'The polling cycle cannot be below 100 ms')
  connFields(transportOf(model.DriveType)).forEach((f) => {
    const v = (model.conn || {})[f.key]
    const empty = v === undefined || v === null || String(v).trim() === ''
    if (f.required && empty) { errors['conn.' + f.key] = tr('不能为空', 'This field is required'); return }
    if (f.type === 'number' && !empty) {
      const n = Number(v)
      if (!Number.isInteger(n)) { errors['conn.' + f.key] = tr('必须是整数', 'Must be an integer'); return }
      if ((f.key === 'Port' || f.key === 'SocketPort') && (n < 1 || n > 65535)) { errors['conn.' + f.key] = tr('端口需在 1-65535 之间', 'The port must be between 1 and 65535'); return }
      if (f.key === 'BaudRate' && n < 1) { errors['conn.BaudRate'] = tr('波特率必须大于 0', 'The baud rate must be greater than 0'); return }
      if (f.key === 'Timeout' && n < 0) { errors['conn.Timeout'] = tr('超时不能为负数', 'The timeout cannot be negative'); return }
    }
    if (f.key === 'IP' && !empty && !/^\d{1,3}(\.\d{1,3}){3}$/.test(String(v))) errors['conn.IP'] = tr('应为 IPv4 地址', 'Must be an IPv4 address')
  })
  return { ok: Object.keys(errors).length === 0, errors }
}

/** Config.json 参数校验，规则与后端 PUT /api/config 一致 */
export function validateConfig(cfg) {
  const errors = {}
  const port = Number(cfg.UdpListenPort)
  if (!Number.isInteger(port) || port < 0 || port > 65535) errors.UdpListenPort = tr('UdpListenPort 必须在 0-65535 之间', 'UdpListenPort must be between 0 and 65535')
  if (!cfg.WebUrl || !/^https?:\/\//.test(cfg.WebUrl)) errors.WebUrl = tr('WebUrl 必须是 http:// 或 https:// 开头的监听地址', 'WebUrl must be a listen address starting with http:// or https://')
  const host = ((String(cfg.WebUrl || '').match(/\/\/([^:/]+)/) || [])[1] || '')
  const external = host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]'
  if (external && !cfg.WebApiKey) errors.WebApiKey = tr('对外监听必须设置 WebApiKey，否则任何人都能改配置并读到 MQTT 密码与 InfluxDB token', 'An externally exposed listener must set WebApiKey, otherwise anyone can change the configuration and read the MQTT password and the InfluxDB token')
  if (cfg.MQTTEnable) {
    if (!cfg.MQTTerver) errors.MQTTerver = tr('启用 MQTT 时必须填写服务器地址', 'A server address is required when MQTT is enabled')
    if (!Number.isInteger(Number(cfg.MQTTPort)) || Number(cfg.MQTTPort) < 1 || Number(cfg.MQTTPort) > 65535) errors.MQTTPort = tr('端口需在 1-65535', 'The port must be between 1 and 65535')
    if (!cfg.Topic_IOTDATA) errors.Topic_IOTDATA = tr('上报主题不能为空', 'The report topic is required')
    if (!cfg.ClientId) errors.ClientId = tr('ClientId 不能为空', 'ClientId is required')
  }
  if (cfg.InfluxEnable) {
    if (!/^https?:\/\//.test(String(cfg.InfluxUrl || ''))) errors.InfluxUrl = tr('InfluxUrl 需以 http:// 或 https:// 开头', 'InfluxUrl must start with http:// or https://')
    if (!cfg.InfluxOrg) errors.InfluxOrg = tr('InfluxOrg 不能为空', 'InfluxOrg is required')
    if (!cfg.InfluxBucket) errors.InfluxBucket = tr('InfluxBucket 不能为空', 'InfluxBucket is required')
    if (!cfg.InfluxToken) errors.InfluxToken = tr('InfluxToken 不能为空', 'InfluxToken is required')
  }
  if (cfg.UdpEnable && port < 1) errors.UdpListenPort = tr('启用 UDP 发现时必须指定端口', 'A port is required when UDP discovery is enabled')
  return { ok: Object.keys(errors).length === 0, errors }
}
