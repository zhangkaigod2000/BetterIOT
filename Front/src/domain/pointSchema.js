/**
 * 各协议驱动的点位表结构与配置文件构造规则。
 * 与 BetterIOT.Common/DriveConfig 下的配置类字段一一对应：
 *   S7NetConfig.Results / NetworkDeviceConfigBase.Results -> Results
 *   ModBusRTUConfig.Commands[].Results                    -> Commands
 *   DLT645Config.Commands                                 -> Commands
 *   TestSimulator 的 Tags                                -> Tags
 *   HaasCncConfig                                        -> 固定报文，无点位
 */

export const DATA_TYPES = ['BOOL', 'SHORT', 'USHORT', 'INT', 'FLOAT', 'DOUBLE', 'LONG', 'ULONG', 'STRING']
export const FORMATS = ['', 'F0', 'F1', 'F2', 'F3', 'F4']

export const POINT_SCHEMA = {
  results: {
    label: 'Results（Hsl / S7Net 类驱动）',
    key: 'Results',
    cols: [
      { key: 'Name', label: '名称 Name', w: '18%' },
      { key: 'DB', label: '数据块 DB', w: '9%' },
      { key: 'Start', label: '起始位 Start', w: '10%' },
      { key: 'Len', label: '长度 Len', num: true, int: true },
      { key: 'DataType', label: '数据类型 DataType', type: 'select', options: DATA_TYPES },
      { key: 'Format', label: '格式 Format', type: 'select', options: FORMATS, w: '9%', optional: true },
      { key: 'Address', label: '上报地址 Address' },
      { key: 'Unit', label: '单位 Unit', w: '8%', optional: true }
    ]
  },
  tags: {
    label: 'Tags（TestSimulator 模拟驱动）',
    key: 'Tags',
    cols: [
      { key: 'Name', label: '名称 Name', w: '20%' },
      { key: 'Address', label: '数据代码 Address', w: '14%' },
      { key: 'Unit', label: '单位 Unit', w: '10%', optional: true },
      { key: 'Min', label: '下限 Min', num: true, allowZero: true, type: 'number' },
      { key: 'Max', label: '上限 Max', num: true, allowZero: true, type: 'number' },
      { key: 'Decimals', label: '小数位', num: true, int: true, type: 'number', allowZero: true }
    ]
  },
  modbus: {
    label: 'Commands → Results（ModBusRTU）',
    key: 'Commands',
    cols: [
      { key: 'Name', label: '结果名称 Name', w: '16%' },
      { key: 'Addr', label: '从站地址 Addr', w: '9%' },
      { key: 'GCode', label: '功能码 GCode', w: '9%' },
      { key: 'StartR', label: '起始寄存器 StartR', w: '11%' },
      { key: 'ReadLen', label: '读取长度 ReadLen', num: true, int: true },
      { key: 'Expressions', label: '换算表达式 Expressions' },
      { key: 'Address', label: '上报地址 Address', w: '12%' },
      { key: 'Unit', label: '单位 Unit', w: '8%', optional: true }
    ]
  },
  dlt645: {
    label: 'Commands（DLT645 2007 电表数据标识）',
    key: 'Commands',
    cols: [
      { key: 'Name', label: '名称 Name', w: '18%' },
      { key: 'DevNO', label: '表地址 DevNO', w: '14%' },
      { key: 'DataAddress', label: '数据标识 DataAddress', w: '14%' },
      { key: 'ByteCount', label: '字节数 ByteCount', num: true, int: true },
      { key: 'Xj', label: '项次 Xj', w: '8%' },
      { key: 'Address', label: '上报地址 Address' },
      { key: 'Unit', label: '单位 Unit', w: '8%', optional: true }
    ]
  },
  nodes: {
    label: 'Nodes（OPC UA 节点）',
    key: 'Nodes',
    cols: [
      { key: 'Name', label: '名称 Name', w: '18%' },
      { key: 'NodeID', label: '节点 NodeID', w: '26%', mono: true, ph: 'ns=2;s=Devices/温度' },
      { key: 'Format', label: '格式 Format', type: 'select', options: FORMATS, w: '9%', optional: true },
      { key: 'Address', label: '上报地址 Address', w: '16%' },
      { key: 'Unit', label: '单位 Unit', w: '8%', optional: true }
    ]
  },
  none: { label: '该协议为固定报文，无需配置点位', key: null, cols: [] }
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
  { key: 'IP', label: 'IP 地址', mono: true, ph: '192.168.3.250', required: true },
  { key: 'Port', label: '端口', mono: true, ph: '102', type: 'number', required: true },
  { key: 'PLCModel', label: '机型 / 网络参数（可选）', mono: true, ph: 'S1500', hint: '如西门子 PLCModel、三菱 Network/Station 等，按驱动配置类填写' }
]
export const SERIAL_FIELDS = [
  { key: 'PortName', label: '串口', mono: true, ph: 'COM3', required: true },
  { key: 'BaudRate', label: '波特率', mono: true, ph: '9600', type: 'number', required: true },
  { key: 'Parity', label: '校验', type: 'select', options: ['None', 'Even', 'Odd'], required: true },
  { key: 'DataBits', label: '数据位', type: 'select', options: ['7', '8'], required: true },
  { key: 'StopBits', label: '停止位', type: 'select', options: ['One', 'Two'], required: true },
  { key: 'Timeout', label: '超时（ms，可选）', mono: true, ph: '3000', type: 'number' }
]

export const SOCKET_FIELDS = [
  { key: 'SocketPort', label: 'Socket 端口', mono: true, ph: '1880', type: 'number', required: true }
]
export const OPCUA_FIELDS = [
  { key: 'OPCUATCPPath', label: 'OPC UA 连接地址', mono: true, ph: 'opc.tcp://192.168.3.20:62547/DataAccessServer', required: true },
  { key: 'ConnType', label: '连接方式', type: 'select', options: ['0', '1', '2'], required: true, hint: '0 匿名 / 1 账号密码 / 2 证书' },
  { key: 'UserName', label: '用户名', mono: true },
  { key: 'Passwd', label: '密码', mono: true },
  { key: 'CertPath', label: '证书路径', mono: true },
  { key: 'CertKey', label: '证书密钥', mono: true }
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
      if (empty) { errors[c.key] = '不能为空'; return }
      const n = Number(v)
      if (!Number.isFinite(n)) { errors[c.key] = '必须是数字'; return }
      if (c.int && !Number.isInteger(n)) { errors[c.key] = '必须是整数'; return }
      const min = c.allowZero ? 0 : 1
      if (n < min) { errors[c.key] = c.int ? `必须是大于 0 的整数` : `必须不小于 ${min}`; return }
      if (c.key === 'Decimals' && n > 6) errors[c.key] = '小数位需在 0-6'
      if ((c.key === 'Len' || c.key === 'ReadLen') && n > 255) errors[c.key] = '单次读取长度不应超过 255'
      if (c.key === 'ByteCount' && n > 64) errors[c.key] = '字节数不应超过 64'
      return
    }

    //Format 与 Unit 允许留空：状态量、报警码这类点位本来就没有单位
    if (empty && !c.optional) errors[c.key] = '不能为空'
    if (c.key === 'DataType' && DATA_TYPES.indexOf(String(v).toUpperCase()) < 0) errors[c.key] = '不支持的数据类型'
    if (c.key === 'Format' && !empty && FORMATS.indexOf(String(v)) < 0) errors[c.key] = '不支持的格式'
  })
  if (kind === 'results' && String(row.DataType).toUpperCase() === 'STRING' && Number(row.Len) < 1) errors.Len = '字符串点位需要给出长度'
  if (kind === 'tags' && Number(row.Min) >= Number(row.Max)) errors.Max = '上限必须大于下限'
  return { ok: Object.keys(errors).length === 0, errors }
}

/** 设备表单校验（编号、协议、周期、连接参数） */
export function validateDeviceForm(model) {
  const errors = {}
  if (!/^[A-Za-z0-9_-]+$/.test(String(model.DriveCode || ''))) errors.DriveCode = '仅允许字母、数字、下划线、连字符'
  if (!model.DriveType) errors.DriveType = '必须选择 DriveList.json 中的驱动'
  const cycle = Number(model.CycleTime)
  if (!Number.isFinite(cycle) || cycle < 100) errors.CycleTime = '采集周期不能小于 100ms'
  connFields(transportOf(model.DriveType)).forEach((f) => {
    const v = (model.conn || {})[f.key]
    const empty = v === undefined || v === null || String(v).trim() === ''
    if (f.required && empty) { errors['conn.' + f.key] = '不能为空'; return }
    if (f.type === 'number' && !empty) {
      const n = Number(v)
      if (!Number.isInteger(n)) { errors['conn.' + f.key] = '必须是整数'; return }
      if ((f.key === 'Port' || f.key === 'SocketPort') && (n < 1 || n > 65535)) { errors['conn.' + f.key] = '端口需在 1-65535 之间'; return }
      if (f.key === 'BaudRate' && n < 1) { errors['conn.BaudRate'] = '波特率必须大于 0'; return }
      if (f.key === 'Timeout' && n < 0) { errors['conn.Timeout'] = '超时不能为负数'; return }
    }
    if (f.key === 'IP' && !empty && !/^\d{1,3}(\.\d{1,3}){3}$/.test(String(v))) errors['conn.IP'] = '应为 IPv4 地址'
  })
  return { ok: Object.keys(errors).length === 0, errors }
}

/** Config.json 参数校验，规则与后端 PUT /api/config 一致 */
export function validateConfig(cfg) {
  const errors = {}
  const port = Number(cfg.UdpListenPort)
  if (!Number.isInteger(port) || port < 0 || port > 65535) errors.UdpListenPort = 'UdpListenPort 必须在 0-65535 之间'
  if (!cfg.WebUrl || !/^https?:\/\//.test(cfg.WebUrl)) errors.WebUrl = 'WebUrl 必须是 http:// 或 https:// 开头的监听地址'
  const host = ((String(cfg.WebUrl || '').match(/\/\/([^:/]+)/) || [])[1] || '')
  const external = host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]'
  if (external && !cfg.WebApiKey) errors.WebApiKey = '对外监听必须设置 WebApiKey，否则任何人都能改配置并读到 MQTT 密码与 InfluxDB token'
  if (cfg.MQTTEnable) {
    if (!cfg.MQTTerver) errors.MQTTerver = '启用 MQTT 时必须填写服务器地址'
    if (!Number.isInteger(Number(cfg.MQTTPort)) || Number(cfg.MQTTPort) < 1 || Number(cfg.MQTTPort) > 65535) errors.MQTTPort = '端口需在 1-65535'
    if (!cfg.Topic_IOTDATA) errors.Topic_IOTDATA = '上报主题不能为空'
    if (!cfg.ClientId) errors.ClientId = 'ClientId 不能为空'
  }
  if (cfg.InfluxEnable) {
    if (!/^https?:\/\//.test(String(cfg.InfluxUrl || ''))) errors.InfluxUrl = 'InfluxUrl 需以 http:// 或 https:// 开头'
    if (!cfg.InfluxOrg) errors.InfluxOrg = 'InfluxOrg 不能为空'
    if (!cfg.InfluxBucket) errors.InfluxBucket = 'InfluxBucket 不能为空'
    if (!cfg.InfluxToken) errors.InfluxToken = 'InfluxToken 不能为空'
  }
  if (cfg.UdpEnable && port < 1) errors.UdpListenPort = '启用 UDP 发现时必须指定端口'
  return { ok: Object.keys(errors).length === 0, errors }
}
