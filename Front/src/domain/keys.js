/**
 * 字段名归一化。
 *
 * 后端不同接口的命名风格并不完全一致：
 *  - /api/config、/api/drives、/api/devices 走 ASP.NET Core 的 camelCase 序列化
 *    （MQTTEnable -> mqttEnable、MQTTerver -> mqtTerver、WebApiKey -> webApiKey）
 *  - /api/devices/{code} 直接返回 DriveConfig/*.json 原文（PascalCase）
 *  - PUT 请求使用 PropertyNameCaseInsensitive 反序列化，任意大小写都能绑定
 *
 * 前端统一按仓库里配置文件的真实字段名（PascalCase）工作，
 * 入站数据用本模块归一化，出站数据直接发送规范字段名。
 */

export const CANONICAL_KEYS = [
  // Config.json
  'MQTTEnable', 'ClientId', 'MQTTerver', 'MQTTPort', 'MQTTUsr', 'MQTTPsw', 'Topic_IOTDATA',
  'InfluxEnable', 'InfluxUrl', 'InfluxToken', 'InfluxOrg', 'InfluxBucket',
  'UdpEnable', 'UdpListenPort', 'WebUrl', 'WebApiKey',
  // DriveConfig 基类 / 设备视图
  'DriveCode', 'DriveType', 'ReMark', 'CycleTime', 'Running', 'LastSeen',
  // DriveList.json
  'DriveBrand', 'DriveName', 'Remark', 'Version', 'DrivePath', 'DriveStartFile', 'ConfigClassName',
  // 网络类驱动
  'IP', 'Port', 'PLCModel', 'Network', 'Station', 'Results',
  // 串口类驱动
  'PortName', 'BaudRate', 'Parity', 'DataBits', 'StopBits', 'Timeout',
  // Socket / OPC UA 驱动
  'SocketPort', 'OPCUATCPPath', 'ConnType', 'UserName', 'Passwd', 'CertPath', 'CertKey', 'Nodes', 'NodeID',
  // 点位
  'Name', 'DB', 'Start', 'Len', 'DataType', 'Format', 'Address', 'Unit',
  // ModBusRTU / DLT645
  'Commands', 'Addr', 'GCode', 'StartR', 'ReadLen', 'Expressions', 'DevNO', 'DataAddress', 'ByteCount', 'Xj',
  // TestSimulator
  'Tags', 'Min', 'Max', 'Decimals'
]

const LOOKUP = new Map()
CANONICAL_KEYS.forEach((k) => {
  const lower = k.toLowerCase()
  if (!LOOKUP.has(lower)) LOOKUP.set(lower, [])
  LOOKUP.get(lower).push(k)
})

function upperPositions(name) {
  const pos = []
  for (let i = 0; i < name.length; i++) {
    if (name[i] !== name[i].toLowerCase()) pos.push(i)
  }
  return pos
}

export function canonicalKey(name) {
  if (typeof name !== 'string') return name
  const candidates = LOOKUP.get(name.toLowerCase())
  if (!candidates || candidates.length === 0) return name
  if (candidates.length === 1) return candidates[0]
  //同名只差大小写的规范字段（ConfigBase.ReMark 与 DriveList.Remark 小写后相同）：
  //按输入里大写字母的位置选最接近的一个，reMark -> ReMark、remark -> Remark。
  const upper = upperPositions(name)
  let best = candidates[0]
  let bestScore = -1
  candidates.forEach((c) => {
    let score = 0
    for (let i = 0; i < c.length; i++) {
      const wantUpper = c[i] !== c[i].toLowerCase()
      if (wantUpper === (upper.indexOf(i) >= 0)) score++
    }
    if (score > bestScore) {
      bestScore = score
      best = c
    }
  })
  return best
}

/** 递归归一化对象与数组的键名，未知键原样保留（协议私有字段允许扩展） */
export function normalizeKeys(value) {
  if (Array.isArray(value)) return value.map(normalizeKeys)
  if (value && typeof value === 'object') {
    const out = {}
    Object.keys(value).forEach((k) => { out[canonicalKey(k)] = normalizeKeys(value[k]) })
    return out
  }
  return value
}

/** /api/status、/api/data、/api/events 使用固定的小写字段名，不参与归一化 */
export function pick(obj, names, fallback) {
  for (const n of names) {
    if (obj && Object.prototype.hasOwnProperty.call(obj, n)) return obj[n]
  }
  return fallback
}
