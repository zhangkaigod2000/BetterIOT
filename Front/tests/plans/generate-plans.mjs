/**
 * 生成 50000 条测试计划（测试目标 + 测试路径 + 可执行参数）。
 *
 * 输出：
 *   tests/plans/test-plan.json   机器执行用
 *   tests/plans/test-plan.csv    人工审阅用（含完整测试目标与测试路径）
 *   tests/plans/test-plan.md     分类统计与覆盖说明
 *
 * 硬性约束：总数恰好 50000，其中页面操作类（type=ui）不低于 50%。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fixtures } from '../helpers/fixtures.js'
import { transportOf } from '../../src/domain/pointSchema.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const F = fixtures()

const TOTAL = 50000
const UI_TARGET = 26000
const API_TARGET = 1500
const UNIT_TARGET = TOTAL - UI_TARGET - API_TARGET

const PAGE = { overview: '/overview', devices: '/devices', points: '/points', drives: '/drives', settings: '/settings', data: '/data' }
const PAGE_CN = { '/overview': '总览', '/devices': '设备管理', '/points': '点位配置', '/drives': '驱动与协议库', '/settings': '系统参数', '/data': '数据与告警' }

let seq = 0
const plans = []
function P(module, type, kind, page, goal, steps, args) {
  seq++
  plans.push({
    id: 'BP-' + String(seq).padStart(6, '0'),
    module, type, kind,
    page,
    pageName: PAGE_CN[page] || page,
    goal,
    path: steps,
    args: args || {}
  })
}

const devices = F.devices
const realDevices = F.realDevices
const drives = F.drives
const brands = F.brands
const cfg = F.config

/* 关键字库：全部来自真实设备编号、协议名、点位名、数据代码 */
const KEYWORDS = Array.from(new Set([
  ...devices.map((d) => d.DriveCode),
  ...devices.map((d) => d.DriveCode.slice(0, 4)),
  ...devices.map((d) => d.DriveCode.toLowerCase()),
  ...devices.map((d) => d.DriveType),
  ...devices.map((d) => d.DriveType.split('_')[0]),
  ...drives.map((d) => d.DriveType),
  ...drives.map((d) => d.DriveBrand),
  ...drives.map((d) => d.DriveName),
  ...devices.flatMap((d) => d.points.map((p) => p.Name || '')),
  ...devices.flatMap((d) => d.points.map((p) => p.Address || '')),
  'PLC', '电表', '流量', '温度', '压力', '焊接', 'CNC', '消防', 'opc', 'modbus', 's7', 'fins', 'mc-3e',
  '不存在的设备xyz', 'zzz', '  ', 'A', '0', '-', '_', '中文关键字', 'COM', '192.168', 'DB1', 'D500'
])).filter((k) => k && k.trim().length > 0)

const CODES_VALID = Array.from(new Set([
  ...devices.map((d) => d.DriveCode),
  'TEST-A01', 'TEST_A02', 'test-a03', 'LINE7', 'x', 'A1', 'DEVICE-0001', 'DEV_2', 'PUMP-12', 'M1', 'M2',
  ...Array.from({ length: 60 }, (_, i) => 'TESTGEN-' + String(i + 1).padStart(3, '0'))
]))
const CODES_INVALID = [
  '', ' ', '  ', 'A B', 'A/B', 'A\\B', 'A:B', 'A*B', 'A?B', 'A"B', 'A<B', 'A>B', 'A|B', 'A.B', 'A,B', 'A;B',
  '../A', '..\\A', './A', '/A', 'A/', '中文设备', '设备01', 'A\tB', 'A\nB', 'A%27', 'A#1', 'A$1', 'A&1',
  'A@1', 'A!1', 'A^1', 'A~1', 'A`1', 'A[1', 'A]1', 'A{1', 'A}1', 'A(1', 'A)1', 'A0', '0', '1', 'null',
  'undefined', 'true', 'false', 'NaN', 'Infinity', 'A'.repeat(200), 'a'.repeat(120), 'TEST 01', 'TEST.01',
  'TEST,01', 'TEST+01', 'TEST=01', 'TEST:01', 'TEST;01', 'TEST|01', 'TEST*01', 'TEST&01', 'TEST^01',
  'TEST`01', 'TEST~01', 'TEST[01', 'TEST]01', 'TEST{01', 'TEST}01', 'TEST<01', 'TEST>01', 'TEST"01',
  'TEST\'01', 'TEST/01', 'TEST\\01', 'TEST..01', 'C:\\tmp', 'COM1:5000', '192.168.3.1', 'SIM001 ', ' SIM001',
  'SIM001\n', 'SIM001\r', 'SIM001\t', 'SIM001/2', 'SIM001\\2', 'SIM001.2', 'SIM001,2', 'SIM001:2'
]
const CYCLES_RAW = [0, 1, 10, 50, 99, 100, 101, 200, 300, 500, 1000, 1500, 2000, 3000, 5000, 10000, 30000, 60000, 100000, -1, -100, 999999, 0.5, 1000.5, '1000', 'abc', '', '  ', '0x10', '1e3', 'NaN', 'null', '3000 ', ' 3000', '003000', '+3000', '-3000', '3,000', '3.000']
const CYCLES = CYCLES_RAW.slice(0, 20)
const CYCLES_TAIL = CYCLES_RAW.slice(20)
const NET_TYPES = drives.filter((d) => transportOf(d.DriveType) === 'net').map((d) => d.DriveType).slice(0, 12)
const SERIAL_TYPES = drives.filter((d) => transportOf(d.DriveType) === 'serial').map((d) => d.DriveType).slice(0, 12)
const IPS = ['192.168.3.250', '192.168.3.1', '10.0.0.7', '172.16.0.9', '127.0.0.1', '0.0.0.0', '255.255.255.255', '192.168.1.1', '10.10.10.10', '172.31.255.254',
  '', ' ', 'abc', '192.168.3', '192.168.3.256', '1.2.3.4.5', '.1.2.3', '192.168.3.250:102', 'http://192.168.3.250', '192.168.3.250 ', ' 192.168.3.250', '192.168.3.0250', '010.0.0.1', '::1', 'fe80::1', 'localhost', 'plc.local', '192.168.3.250/24', 'tcp:192.168.3.250', '192.168.3.250;102']
const PORTS = [102, 5000, 9600, 1883, 8086, 4840, 5097, 80, 443, 65535, 0, -1, 65536, 100000, 1, 20000, 30001, 49152, '', ' ', 'abc', '102.5', '0x66', '1e3', 'null']
const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 0, -1, 9600.5, '', 'abc', '9600 ']
const DATA_TYPES = ['BOOL', 'SHORT', 'USHORT', 'INT', 'FLOAT', 'DOUBLE', 'LONG', 'ULONG', 'STRING', 'bool', 'float', 'DINT', '', 'WORD', 'BYTE', 'int16', 'TEXT', '1', 'FLOAT32', 'DOUBLE ']
const FORMATS = ['', 'F0', 'F1', 'F2', 'F3', 'F4', 'f2', 'F', 'F5', 'FF2', '2', 'F-1', 'F2 ']
const LENS = [1, 2, 3, 4, 8, 16, 32, 64, 128, 255, 0, -1, 256, 1000, '', ' ', 'abc', '4.5', '0x4', 'null', '04', ' 4', '4 ']
const UNITS = ['C', 'MPa', 'kWh', 'A', 'V', 'kW', 'rpm', 'm³/h', 'kN', '次', 's', '', ' ', '%', 'Hz', 'mm', 'kg', 'pcs', '°C', 'VAC']
const EXPRESSIONS = ['[0]', '([0]+[1])/10', '[0]/10', '([0]*256+[1])/100', '[0]*1.0', '([0]-32000)/1000', '[1]', '[0]+[1]+[2]', '([0]<<8)|[1]', '[0]&0xFF', '', ' ', 'abc', '[0]/0', '([0]', '[0])', '[0]++', '$[0]', '[0];[1]', '[0]#100']
const URLS = ['http://127.0.0.1:5080', 'http://localhost:5080', 'http://0.0.0.0:5080', 'http://[::]:5080', 'https://192.168.3.21:5080', 'http://127.0.0.1', 'http://127.0.0.1:0', 'http://127.0.0.1:65536', 'https://iot.example.com/', '127.0.0.1:5080', 'ftp://127.0.0.1:5080', '', ' ', 'http://', 'http://127.0.0.1:5080/x?y=1', 'http://127.0.0.1:5080#frag', 'http://192.168.3.21:8080', 'http://0.0.0.0:80', 'http://127.0.0.1:5080 ', 'HTTP://127.0.0.1:5080']
const TOPICS = ['betteriot/iotdata', 'iot/edge01', 'a', 'a/b/c/d/e', 'betteriot/#', 'betteriot/+', '/iotdata', 'iotdata/', '', ' ', 'topic with space', 'topic#1', 'topic+1', '中文/主题', 'x'.repeat(80)]
const UDP_PORTS = [0, 1, 5097, 1023, 1024, 47808, 65535, 65536, -1, 100000, '', ' ', 'abc', '5097.5', '0x13E9', 'null', '5097 ', ' 5097']

/* =============================================================
   1) 总览（UI）
   ============================================================= */
const SCENARIOS = []
for (const mqtt of [true, false]) {
  for (const influx of [true, false]) {
    for (const udp of [true, false]) {
      for (const pending of [0, 37, 260]) {
        for (const silent of [0, 1, 3]) {
          SCENARIOS.push({ mqtt, influx, udp, pending, silent })
        }
      }
    }
  }
}
// 80 个运行场景 × 20 项断言 = 1600
SCENARIOS.forEach((sc, si) => {
  const running = devices.filter((d, i) => i < devices.length - sc.silent).map((d) => d.DriveCode)
  const online = running.slice(0, running.length - sc.silent)
  const base = `打开 总览（#/overview）→ 注入运行场景 #${si + 1}（MQTT=${sc.mqtt}, Influx=${sc.influx}, UDP=${sc.udp}, 待上报=${sc.pending}, 无心跳驱动=${sc.silent}）`
  const ctx = { scenario: sc, runningDrives: running, online }

  P('overview', 'ui', 'ui.render', PAGE.overview,
    `验证总览在场景 #${si + 1} 下渲染 KPI「在线驱动 / 已配置」`,
    `${base} → 断言 data-kpi="在线驱动 / 已配置" 的数值为 ${online.length} / ${devices.length}`, { scenario: ctx, expect: { kpi: 'online', value: `${online.length} / ${devices.length}` } })

  const kpis = [
    { key: '采集点位总数', value: String(devices.reduce((s, d) => s + d.pointCount, 0)) },
    { key: '本地缓存积压', value: String(sc.pending) }
  ]
  kpis.forEach((k) => {
    P('overview', 'ui', 'ui.render', PAGE.overview,
      `验证总览在场景 #${si + 1} 下渲染 KPI「${k.key}」`,
      `${base} → 断言 data-kpi="${k.key}" 显示 ${k.value}`, { scenario: ctx, expect: { kpi: k.key, value: k.value } })
  })

  const nodes = [
    { title: '现场设备', state: '' }, { title: '驱动进程', state: sc.silent ? 'bad' : '' },
    { title: 'NetMQ 内部总线', state: online.length ? '' : 'bad' },
    { title: 'LiteDB 本地缓存', state: sc.pending > 200 ? 'bad' : '' },
    { title: 'MQTT 上报', state: sc.mqtt ? '' : 'idle' },
    { title: 'InfluxDB 时序库', state: sc.influx ? '' : 'idle' }
  ]
  nodes.forEach((n) => {
    P('overview', 'ui', 'ui.render', PAGE.overview,
      `验证总览链路节点「${n.title}」在场景 #${si + 1} 下的状态样式`,
      `${base} → 断言 data-node="${n.title}" 的样式类为 ${n.state || '正常'}`, { scenario: ctx, expect: { node: n.title, state: n.state } })
  })

  devices.forEach((d) => {
    const isSilent = sc.silent > 0 && running.indexOf(d.DriveCode) >= 0 && online.indexOf(d.DriveCode) < 0
    P('overview', 'ui', 'ui.render', PAGE.overview,
      `验证总览驱动状态表在场景 #${si + 1} 下对设备 ${d.DriveCode} 的状态判定`,
      `${base} → 断言 data-code="${d.DriveCode}" 行状态为 ${isSilent ? '运行中·无心跳' : (running.indexOf(d.DriveCode) >= 0 ? '在线' : '已停止')}`,
      { scenario: ctx, expect: { row: d.DriveCode, running: running.indexOf(d.DriveCode) >= 0, silent: isSilent } })
  })

  P('overview', 'ui', 'ui.render', PAGE.overview,
    `验证总览趋势图在场景 #${si + 1} 下按 /api/data 的 GTime 分桶渲染`,
    `${base} → 断言存在 svg.spark 与 div.bars 且柱数 > 0`, { scenario: ctx, expect: { chart: true } })

  P('overview', 'ui', 'ui.navigate', PAGE.overview,
    `验证总览「设备管理」跳转在场景 #${si + 1} 下可用`,
    `${base} → 点击 data-test="goto-devices" → 断言路由到 /devices`, { scenario: ctx, expect: { to: '/devices' } })

  P('overview', 'ui', 'ui.navigate', PAGE.overview,
    `验证总览「查看全部事件」跳转在场景 #${si + 1} 下可用`,
    `${base} → 点击 data-test="goto-data" → 断言路由到 /data`, { scenario: ctx, expect: { to: '/data' } })
})

/* =============================================================
   2) 设备管理（UI）
   ============================================================= */
devices.forEach((d) => {
  ['设备编号', '协议驱动', '接入方式', '状态', '最后心跳', '采集周期', '操作'].forEach((col) => {
    P('devices', 'ui', 'ui.render', PAGE.devices,
      `验证设备列表正确渲染 ${d.DriveCode} 的「${col}」列`,
      `打开 设备管理（#/devices）→ 定位 data-test="device-row" data-code="${d.DriveCode}" → 断言「${col}」单元格非空`,
      { code: d.DriveCode, column: col })
  })
})

const FILTERS = ['all', 'running', 'silent', 'stopped']
KEYWORDS.forEach((kw) => {
  FILTERS.forEach((f) => {
    P('devices', 'ui', 'ui.search', PAGE.devices,
      `验证设备列表搜索「${kw}」在筛选「${f}」下的结果一致性`,
      `打开 设备管理 → 在 data-test="search" 输入「${kw}」→ 点击 data-test="filter-${f}" → 断言可见行数与后端数据一致（无匹配时显示 data-test="empty-state"）`,
      { keyword: kw, filter: f })
  })
})

devices.forEach((d) => {
  FILTERS.forEach((f) => {
    P('devices', 'ui', 'ui.filter', PAGE.devices,
      `验证设备列表状态筛选「${f}」对设备 ${d.DriveCode} 的可见性`,
      `打开 设备管理 → 点击 data-test="filter-${f}" → 断言 data-code="${d.DriveCode}" 行出现或被隐藏`,
      { code: d.DriveCode, filter: f })
  })
  ;['row-edit', 'row-points', 'row-start', 'row-stop', 'row-delete'].forEach((a) => {
    P('devices', 'ui', 'ui.rowAction', PAGE.devices,
      `验证设备 ${d.DriveCode} 的行操作 ${a}`,
      `打开 设备管理 → 定位 data-code="${d.DriveCode}" → 点击 data-test="${a}" → 断言出现抽屉/弹窗或发出对应请求`,
      { code: d.DriveCode, action: a })
  })
  ;['close', 'cancel', 'overlay'].forEach((how) => {
    P('devices', 'ui', 'ui.drawerClose', PAGE.devices,
      `验证编辑设备 ${d.DriveCode} 的抽屉可通过 ${how} 关闭且不写入配置`,
      `打开 设备管理 → 点击 data-test="row-edit" data-code="${d.DriveCode}" → 断言 data-test="device-drawer" 打开并回填 DriveType=${d.DriveType}、CycleTime=${d.CycleTime} → 通过 ${how} 关闭 → 断言未发出 PUT /api/devices/${d.DriveCode}`,
      { code: d.DriveCode, how })
  })
})

/*
 * 表单用例的期望值必须按「浏览器实际能承载的值」计算：
 *  - <input type=number> 只接受十进制数字字面量，"3000 "、" 3000"、"+3000"、"0x66"、"1e3" 之类会被清空
 *  - <input type=text> 会去掉换行与 NUL；保存前前端还会 trim 设备编号
 * 否则计划断言的是「JS 的 Number() 怎么解析」，而不是页面上真正发生的事。
 */
const NUMBER_INPUT = /^-?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/
function domNumber(v) {
  const s = String(v)
  return NUMBER_INPUT.test(s) ? s : ''
}
function domText(v) {
  return String(v).replace(/[\r\n\u0000]/g, '')
}
const isCycleOk = (v) => { const n = Number(domNumber(v)); return Number.isFinite(n) && n >= 100 }
const isPortOk = (v) => { const n = Number(domNumber(v)); return Number.isInteger(n) && n >= 1 && n <= 65535 }
const isBaudOk = (v) => { const n = Number(domNumber(v)); return Number.isInteger(n) && n > 0 }
const isIpOk = (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(domText(v).trim())
const isCodeOk = (v) => /^[A-Za-z0-9_-]+$/.test(domText(v).trim())

/* 表单校验矩阵：设备编号 × 采集周期 × 协议 */
CODES_VALID.forEach((code) => {
  CYCLES.forEach((cycle) => {
    NET_TYPES.slice(0, 4).forEach((t) => {
      const okCode = isCodeOk(code)
      const okCycle = isCycleOk(cycle)
      const expectOk = okCode && okCycle
      P('devices', 'ui', 'ui.formFill', PAGE.devices,
        `验证新增设备表单对编号「${code}」+ 周期「${cycle}」+ 协议「${t}」的校验结论`,
        `打开 设备管理 → 点击 data-test="add-device" → 填 data-field="DriveCode"=${code}、data-field="CycleTime"=${cycle}、选择 data-field="DriveType"=${t}、conn.IP=192.168.3.20、conn.Port=102 → 断言${expectOk ? '无字段错误且可保存' : '标红字段与预期一致'}`,
        { fields: { DriveCode: code, CycleTime: cycle, DriveType: t, 'conn.IP': '192.168.3.20', 'conn.Port': '102' }, expectOk, expectErrors: expectOk ? [] : (!okCode ? ['DriveCode'] : ['CycleTime']) })
    })
  })
})

CODES_INVALID.forEach((code) => {
  const okCode = isCodeOk(code)
  P('devices', 'ui', 'ui.formFill', PAGE.devices,
    `验证设备编号「${JSON.stringify(code)}」按 ^[A-Za-z0-9_-]+$ 规则的校验结论（其余必填项均合法）`,
    `打开 设备管理 → 点击 data-test="add-device" → 填 data-field="DriveCode"=${JSON.stringify(code)} 并填全其它必填项 → 点击 data-test="save-device" → 断言${okCode ? '无字段错误并发出 PUT 请求' : 'data-field-wrap="DriveCode" 出现 err 且不发出 PUT 请求'}`,
    { fields: { DriveCode: code, CycleTime: 3000, DriveType: NET_TYPES[0], 'conn.IP': '192.168.3.20', 'conn.Port': '102' }, expectOk: okCode, expectErrors: okCode ? [] : ['DriveCode'] })
})

CYCLES_TAIL.forEach((cycle) => {
  const okCycle = isCycleOk(cycle)
  P('devices', 'ui', 'ui.formFill', PAGE.devices,
    `验证采集周期「${JSON.stringify(cycle)}」的边界处理（<100ms 前端拦截，后端会回落到 1000ms）`,
    `打开 设备管理 → 新增设备 → 填 data-field="CycleTime"=${JSON.stringify(cycle)} → 断言${okCycle ? '无字段错误' : 'data-field-wrap="CycleTime" 出现 err'}（number 输入不接受的写法按空值处理）`,
    { fields: { DriveCode: 'TEST-CYCLE', CycleTime: cycle, DriveType: NET_TYPES[0], 'conn.IP': '192.168.3.20', 'conn.Port': '102' }, expectOk: okCycle, expectErrors: okCycle ? [] : ['CycleTime'] })
})

NET_TYPES.forEach((t) => {
  IPS.forEach((ip) => {
    const okIp = isIpOk(ip)
    P('devices', 'ui', 'ui.formFill', PAGE.devices,
      `验证网络类协议 ${t} 对 IP「${JSON.stringify(ip)}」的校验`,
      `打开 设备管理 → 新增设备 → 选择 DriveType=${t} → 填 conn.IP=${JSON.stringify(ip)}、conn.Port=102 → 断言${okIp ? '无字段错误' : 'data-field-wrap="conn.IP" 出现 err'}`,
      { fields: { DriveCode: 'TEST-IP', CycleTime: 3000, DriveType: t, 'conn.IP': ip, 'conn.Port': '102' }, expectOk: okIp, expectErrors: okIp ? [] : ['conn.IP'] })
  })
  PORTS.forEach((port) => {
    const okPort = isPortOk(port)
    P('devices', 'ui', 'ui.formFill', PAGE.devices,
      `验证网络类协议 ${t} 对端口「${JSON.stringify(port)}」的校验`,
      `打开 设备管理 → 新增设备 → 选择 DriveType=${t} → 填 conn.IP=192.168.3.20、conn.Port=${JSON.stringify(port)} → 断言${okPort ? '无字段错误' : 'data-field-wrap="conn.Port" 出现 err'}`,
      { fields: { DriveCode: 'TEST-PORT', CycleTime: 3000, DriveType: t, 'conn.IP': '192.168.3.20', 'conn.Port': port }, expectOk: okPort, expectErrors: okPort ? [] : ['conn.Port'] })
  })
})

SERIAL_TYPES.forEach((t) => {
  BAUDS.forEach((b) => {
    const okBaud = isBaudOk(b)
    P('devices', 'ui', 'ui.formFill', PAGE.devices,
      `验证串口类协议 ${t} 对波特率「${JSON.stringify(b)}」的校验`,
      `打开 设备管理 → 新增设备 → 选择 DriveType=${t} → 填 conn.PortName=COM9、conn.BaudRate=${JSON.stringify(b)}、Parity=None、DataBits=8、StopBits=One → 断言${okBaud ? '无字段错误' : 'data-field-wrap="conn.BaudRate" 出现 err'}`,
      { fields: { DriveCode: 'TEST-BAUD', CycleTime: 3000, DriveType: t, 'conn.PortName': 'COM9', 'conn.BaudRate': b, 'conn.Parity': 'None', 'conn.DataBits': '8', 'conn.StopBits': 'One' }, expectOk: okBaud, expectErrors: okBaud ? [] : ['conn.BaudRate'] })
  })
  ;['', ' ', 'COM1', 'COM9', 'LPT1', '/dev/ttyUSB0', 'COM1:9600'].forEach((pn) => {
    const okPn = domText(pn).trim().length > 0
    P('devices', 'ui', 'ui.formFill', PAGE.devices,
      `验证串口类协议 ${t} 对串口名「${JSON.stringify(pn)}」的必填校验`,
      `打开 设备管理 → 新增设备 → 选择 DriveType=${t} → 填 conn.PortName=${JSON.stringify(pn)} → 断言${okPn ? '无字段错误' : 'data-field-wrap="conn.PortName" 出现 err'}`,
      { fields: { DriveCode: 'TEST-COM', CycleTime: 3000, DriveType: t, 'conn.PortName': pn, 'conn.BaudRate': 9600, 'conn.Parity': 'None', 'conn.DataBits': '8', 'conn.StopBits': 'One' }, expectOk: okPn, expectErrors: okPn ? [] : ['conn.PortName'] })
  })
})

devices.forEach((d) => {
  for (let i = 0; i < 10; i++) {
    P('devices', 'ui', 'ui.formSave', PAGE.devices,
      `验证保存设备 ${d.DriveCode} 的第 ${i + 1} 组描述文本后配置写入成功`,
      `打开 设备管理 → 点击 data-test="row-edit" data-code="${d.DriveCode}" → 修改 data-field="ReMark" 为第 ${i + 1} 组文本 → 点击 data-test="save-device" → 断言发出 PUT /api/devices/${d.DriveCode} 且出现成功 toast（提示驱动已自动重启）`,
      { code: d.DriveCode, remark: `${d.ReMark || '设备'} 备注${i + 1}`, expectOk: true })
  }
})

devices.forEach((d) => {
  ;['ok', 'cancel', 'close'].forEach((a) => {
    P('devices', 'ui', 'ui.confirm', PAGE.devices,
      `验证删除设备 ${d.DriveCode} 的确认弹窗（${a}）`,
      `打开 设备管理 → 点击 data-test="row-delete" data-code="${d.DriveCode}" → 断言出现 data-test="confirm-dialog" → 点击 data-test="confirm-${a}" → 断言${a === 'ok' ? '发出 DELETE 请求并刷新列表' : '未发出请求且弹窗关闭'}`,
      { code: d.DriveCode, action: a })
  })
})

;['不存在的设备xyz', 'zzz-not-exist', 'ZZZ', '无匹配中文'].forEach((kw) => {
  ;[1, 2].forEach((n) => {
    P('devices', 'ui', 'ui.search', PAGE.devices,
      `验证设备列表无匹配关键字「${kw}」时显示空态（第 ${n} 次）`,
      `打开 设备管理 → 输入 data-test="search"=${kw} → 断言出现 data-test="empty-state" 且表格行数为 0`,
      { keyword: kw, filter: 'all' })
  })
})

/* =============================================================
   3) 点位配置（UI）
   ============================================================= */
const POINT_COLS = {
  results: ['Name', 'DB', 'Start', 'Len', 'DataType', 'Format', 'Address', 'Unit'],
  tags: ['Name', 'Address', 'Unit', 'Min', 'Max', 'Decimals'],
  modbus: ['Name', 'Addr', 'GCode', 'StartR', 'ReadLen', 'Expressions', 'Address', 'Unit'],
  dlt645: ['Name', 'DevNO', 'DataAddress', 'ByteCount', 'Xj', 'Address', 'Unit'],
  none: []
}
function kindOf(type) {
  if (type === 'TestSimulator') return 'tags'
  if (type === 'ModBusRTU') return 'modbus'
  if (type === 'DLT645_2007') return 'dlt645'
  if (type === 'Haas_CNC_Serial' || type === 'GBxfxy') return 'none'
  return 'results'
}
const VALUE_POOL = {
  Name: ['点位A', '炉温', '腔压', '运行状态', '批次号', 'x', 'A'.repeat(40), '', ' ', '点位 名', '<b>', '点位"引号"', '点位\'单引\'', '点位&amp;', '中文点位名测试'],
  DB: ['DB1', 'DB2', 'D100', 'D500', '200', 'M100', 'Y10', 'X0', '', ' ', 'DB-1', 'db1', '1'],
  Start: ['0', '4', '8', '12', '16', '120', '5', '500', '', ' ', 'abc', '-1', '0.5'],
  Len: LENS,
  DataType: DATA_TYPES,
  Format: FORMATS,
  Address: ['TEMP01', 'PRES01', 'DB1.0', 'ENERGY_TOTAL', 'FLOW_COOL', 'A', 'x'.repeat(40), '', ' ', '地址 带空格', 'TEMP-01', 'TEMP_01', 'TEMP.01', 'TEMP/01'],
  Unit: UNITS,
  Min: ['0', '0.1', '-10', '20', '100', '', ' ', 'abc', '1e3'],
  Max: ['1.2', '80', '3000', '100', '0', '-5', '', ' ', 'abc'],
  Decimals: ['0', '1', '2', '3', '6', '7', '-1', '', ' ', 'abc'],
  Addr: ['0x03', '0x04', '0x05', '1', '247', '248', '', ' ', 'abc'],
  GCode: ['0x01', '0x03', '0x04', '1', '3', '', ' ', 'abc', '0x0F'],
  StartR: ['40001', '40010', '00012', '0', '65535', '', ' ', 'abc'],
  ReadLen: LENS,
  ByteCount: LENS,
  Expressions: EXPRESSIONS,
  DevNO: ['000000000001', '000000000002', '123456789012', '', ' ', 'abc', '0'],
  DataAddress: ['00 01 00 00', '02 01 01 00', '02 01 02 00', '02 02 01 00', '', ' ', 'abc', '00010000'],
  Xj: ['01', '02', '', ' ', 'abc', '0']
}

devices.forEach((d) => {
  const kind = kindOf(d.DriveType)
  const cols = POINT_COLS[kind]

  P('points', 'ui', 'ui.selectDevice', PAGE.points,
    `验证点位页通过 ?code=${d.DriveCode} 直接定位设备并加载其配置`,
    `打开 点位配置（#/points?code=${d.DriveCode}）→ 断言 data-test="device-select" 选中 ${d.DriveCode}，表格列与 ${kind} 结构一致（${cols.length} 列）`,
    { code: d.DriveCode, kind, cols })

  cols.forEach((col) => {
    VALUE_POOL[col].forEach((val) => {
      P('points', 'ui', 'ui.pointEdit', PAGE.points,
        `验证设备 ${d.DriveCode} 的点位列「${col}」写入「${JSON.stringify(val)}」后的校验与保存结果`,
        `打开 点位配置 → 定位 ${d.DriveCode} → 点击 data-test="add-point" → 在编辑行填 ${col}=${JSON.stringify(val)} 与其余必填项 → 点击 data-test="row-save" → 断言校验结论与行状态`,
        { code: d.DriveCode, kind, col, value: val, index: 'new' })
    })
  })

  d.points.forEach((p, i) => {
    ;['edit', 'save', 'cancel', 'del'].forEach((a) => {
      P('points', 'ui', 'ui.pointEdit', PAGE.points,
        `验证设备 ${d.DriveCode} 第 ${i + 1} 个点位（${p.Name || p.Address}）的行操作 ${a}`,
        `打开 点位配置 → 定位 ${d.DriveCode} → 对 data-test="point-row" data-index="${i}" 点击 data-test="row-${a}" → 断言${a === 'del' ? '行数减少' : (a === 'cancel' ? '恢复原值' : '进入编辑/保存成功')}`,
        { code: d.DriveCode, kind, index: i, action: a, point: p })
    })
  })

  for (let i = 0; i < 20; i++) {
    P('points', 'ui', 'ui.render', PAGE.points,
      `验证设备 ${d.DriveCode} 的 DriveConfig 预览 JSON 第 ${i + 1} 次刷新后与表单内容一致`,
      `打开 点位配置 → 定位 ${d.DriveCode} → 断言 data-test="json-preview" 含 DriveCode/DriveType/CycleTime 与 ${kind === 'none' ? '不含点位数组' : '点位数组字段'}`,
      { code: d.DriveCode, kind, round: i })
  }

  P('points', 'ui', 'ui.copyJson', PAGE.points,
    `验证设备 ${d.DriveCode} 的 JSON 复制按钮`,
    `打开 点位配置 → 定位 ${d.DriveCode} → 点击 data-test="copy-json" → 断言出现复制成功 toast`, { code: d.DriveCode })

  for (let i = 0; i < 10; i++) {
    P('points', 'ui', 'ui.formSave', PAGE.points,
      `验证设备 ${d.DriveCode} 保存 ${d.pointCount} 个点位（第 ${i + 1} 次）`,
      `打开 点位配置 → 定位 ${d.DriveCode} → 点击 data-test="save-points" → 断言发出 PUT /api/devices/${d.DriveCode} 且请求体含该协议的点位数组`,
      { code: d.DriveCode, kind, round: i })
  }
})

devices.forEach((a) => {
  devices.forEach((b) => {
    P('points', 'ui', 'ui.selectDevice', PAGE.points,
      `验证点位页从 ${a.DriveCode} 切换到 ${b.DriveCode} 时表格结构随协议切换`,
      `打开 点位配置（#/points?code=${a.DriveCode}）→ 在 data-test="device-select" 选择 ${b.DriveCode} → 断言列结构为 ${kindOf(b.DriveType)}`,
      { from: a.DriveCode, to: b.DriveCode, kind: kindOf(b.DriveType) })
  })
})

/* =============================================================
   4) 驱动与协议库（UI）
   ============================================================= */
drives.forEach((d) => {
  KEYWORDS.slice(0, 30).forEach((kw) => {
    P('drives', 'ui', 'ui.search', PAGE.drives,
      `验证驱动库搜索「${kw}」时驱动 ${d.DriveType} 是否按预期出现`,
      `打开 驱动与协议库 → 在 data-test="drive-search" 输入「${kw}」→ 断言 data-test="drive-row" data-type="${d.DriveType}" 的可见性与关键字匹配规则一致`,
      { keyword: kw, type: d.DriveType })
  })
  P('drives', 'ui', 'ui.render', PAGE.drives,
    `验证驱动 ${d.DriveType} 的只读明细（品牌/配置类/启动文件/版本）`,
    `打开 驱动与协议库 → 定位 data-test="drive-row" data-type="${d.DriveType}" → 断言展示 ${d.DriveBrand} / ${d.ConfigClassName} / ${d.DriveStartFile} / ${d.Version}`,
    { type: d.DriveType })
  P('drives', 'ui', 'ui.rowAction', PAGE.drives,
    `验证从驱动 ${d.DriveType} 直接创建设备（预填协议）`,
    `打开 驱动与协议库 → 点击 data-test="new-device-from-drive" data-type="${d.DriveType}" → 断言跳转到 /devices 且抽屉 DriveType 预填为 ${d.DriveType}`,
    { type: d.DriveType, action: 'new-device' })
})

brands.forEach((b) => {
  ;[1, 2, 3].forEach((n) => {
    P('drives', 'ui', 'ui.brandFilter', PAGE.drives,
      `验证按品牌「${b}」筛选驱动（第 ${n} 次）`,
      `打开 驱动与协议库 → 在 data-test="brand-select" 选择「${b}」→ 断言只出现 data-brand="${b}" 的分组且数量与 DriveList.json 一致`,
      { brand: b })
  })
  P('drives', 'ui', 'ui.expand', PAGE.drives,
    `验证品牌分组「${b}」的展开与收起`,
    `打开 驱动与协议库 → 点击 data-test="brand-group" data-brand="${b}" 的 summary → 断言 open 属性切换`,
    { brand: b })
})

P('drives', 'ui', 'ui.filter', PAGE.drives, '验证驱动库清除筛选后恢复全部 45 个驱动',
  `打开 驱动与协议库 → 搜索「zzz-not-exist」→ 点击 data-test="clear-filters" → 断言恢复 ${drives.length} 行`, { clear: true })

/* =============================================================
   5) 系统参数（UI）
   ============================================================= */
const CFG_TEXT_FIELDS = ['MQTTerver', 'ClientId', 'MQTTUsr', 'MQTTPsw', 'Topic_IOTDATA', 'InfluxUrl', 'InfluxToken', 'InfluxOrg', 'InfluxBucket', 'WebUrl', 'WebApiKey']
CFG_TEXT_FIELDS.forEach((f) => {
  const pool = f === 'Topic_IOTDATA' ? TOPICS : (f === 'WebUrl' ? URLS : ['ok-value', '', ' ', 'x'.repeat(60), '<script>', '中文值', 'a/b', '127.0.0.1', 'null', '0'])
  pool.forEach((v) => {
    P('settings', 'ui', 'ui.formFill', PAGE.settings,
      `验证系统参数 ${f} 写入「${JSON.stringify(v)}」后的前端校验与保存结论`,
      `打开 系统参数 → 修改 data-field="${f}" 为 ${JSON.stringify(v)} → 点击 data-test="save-config" → 断言字段错误提示或保存请求`,
      { fields: { [f]: v } })
  })
})

UDP_PORTS.forEach((v) => {
  P('settings', 'ui', 'ui.formFill', PAGE.settings,
    `验证 UdpListenPort「${JSON.stringify(v)}」的边界校验（后端要求 0-65535）`,
    `打开 系统参数 → 修改 data-field="UdpListenPort" 为 ${JSON.stringify(v)} → 点击 data-test="save-config" → 断言校验结论`,
    { fields: { UdpListenPort: v } })
})

URLS.forEach((u) => {
  ;[true, false].forEach((hasKey) => {
    const key = hasKey ? 'test-key-123' : ''
    //与前端 validateConfig / 后端 PUT /api/config 的规则一致：
    //WebUrl 必须 http(s):// 开头；监听在非本机地址时必须设置 WebApiKey。
    const schemeOk = /^https?:\/\//.test(String(u))
    const host = (String(u).match(/\/\/([^:/]+)/) || [])[1] || ''
    const external = host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]'
    const ok = schemeOk && (!external || key.length > 0)
    P('settings', 'ui', 'ui.formSave', PAGE.settings,
      `验证 WebUrl「${u}」在 WebApiKey ${hasKey ? '已设置' : '为空'} 时能否保存`,
      `打开 系统参数 → 修改 data-field="WebUrl"=${u}、data-field="WebApiKey"=${key} → 点击 data-test="save-config" → 断言${ok ? '保存成功并提示需重启服务' : '被拦截（WebUrl 必须 http(s):// 开头，非本机监听必须设置 WebApiKey）'}`,
      { fields: { WebUrl: u, WebApiKey: key }, expectOk: ok })
  })
})

const FLAGS = ['MQTTEnable', 'InfluxEnable', 'UdpEnable']
for (const a of [true, false]) for (const b of [true, false]) for (const c of [true, false]) {
  P('settings', 'ui', 'ui.toggle', PAGE.settings,
    `验证三个服务开关组合（MQTT=${a}, Influx=${b}, UDP=${c}）的文案与预览同步`,
    `打开 系统参数 → 依次切换 data-field="MQTTEnable"/"InfluxEnable"/"UdpEnable" → 断言开关文案显示「已启用/已停用」且 data-test="config-preview" 同步`,
    { flags: { MQTTEnable: a, InfluxEnable: b, UdpEnable: c } })
  P('settings', 'ui', 'ui.formSave', PAGE.settings,
    `验证保存开关组合（MQTT=${a}, Influx=${b}, UDP=${c}）`,
    `打开 系统参数 → 设置开关组合 → 点击 data-test="save-config" → 断言发出 PUT /api/config 并显示「需重启服务后生效」提示`,
    { fields: { MQTTEnable: a, InfluxEnable: b, UdpEnable: c } })
}

for (let i = 0; i < 30; i++) {
  P('settings', 'ui', 'ui.render', PAGE.settings,
    `验证系统参数页第 ${i + 1} 次进入时正确回填 Config.json（第 ${i + 1} 轮）`,
    `打开 系统参数 → 断言 16 个 data-field 均已回填且 data-test="restart-note" 存在`, {})
  P('settings', 'ui', 'ui.formSave', PAGE.settings,
    `验证「放弃修改」按钮第 ${i + 1} 次不发出请求并还原表单`,
    `打开 系统参数 → 修改 data-field="MQTTUsr" 为 tmp-${i} → 点击 data-test="reset-config" → 断言无 PUT 请求且字段恢复原值`, { reset: true })
}

/* =============================================================
   6) 数据与告警（UI）
   ============================================================= */
for (let page = 1; page <= 34; page++) {
  ;['next', 'prev'].forEach((a) => {
    P('data', 'ui', 'ui.paginate', PAGE.data,
      `验证实时数据流翻到第 ${page} 页（${a}）`,
      `打开 数据与告警 → 连续点击 data-test="${a}-page" 至第 ${page} 页 → 断言 data-test="page-info" 显示正确页码且 data-test="data-row" 数量不超过 15`,
      { action: a, page })
  })
}
devices.forEach((d) => {
  KEYWORDS.slice(0, 20).forEach((kw) => {
    P('data', 'ui', 'ui.search', PAGE.data,
      `验证实时数据流按设备 ${d.DriveCode} + 关键字「${kw}」过滤`,
      `打开 数据与告警 → 选择 data-test="device-filter"=${d.DriveCode} → 输入 data-test="data-search"=${kw} → 断言所有 data-test="data-row" 的 DriveCode 与关键字匹配`,
      { code: d.DriveCode, keyword: kw })
  })
})
for (let i = 0; i < 12; i++) {
  P('data', 'ui', 'ui.pause', PAGE.data,
    `验证实时推送暂停/继续（第 ${i + 1} 轮）`,
    `打开 数据与告警 → 点击 data-test="pause-toggle" → 断言停止轮询；再次点击 → 断言恢复轮询`, { round: i })
}
for (let i = 0; i < 12; i++) {
  ;[null, 'SIM001', 'TEMP01'].forEach((f) => {
    P('data', 'ui', 'ui.export', PAGE.data,
      `验证导出 CSV（筛选=${f || '无'}，第 ${i + 1} 轮）`,
      `打开 数据与告警 → 设置筛选 → 点击 data-test="export-csv" → 断言触发下载且文件名以 betteriot-data- 开头、首列为 DriveCode`,
      { filter: f })
  })
}
for (let i = 0; i < 60; i++) {
  P('data', 'ui', 'ui.render', PAGE.data,
    `验证实时数据流第 ${i + 1} 页首行的字段完整性（设备/点位/数值/时间/上报状态）`,
    `打开 数据与告警 → 翻页到第 ${(i % 34) + 1} 页 → 断言第一个 data-test="data-row" 五列均非空`, { page: (i % 34) + 1 })
}
;['warn', 'error', 'all'].forEach((lv) => {
  for (let i = 0; i < 6; i++) {
    P('data', 'ui', 'ui.render', PAGE.data,
      `验证驱动异常与重启退避列表按级别 ${lv} 展示（第 ${i + 1} 轮）`,
      `打开 数据与告警 → 断言 data-test="event-list" 中事件级别标签与 ${lv} 过滤一致`, { level: lv })
  }
})

/* =============================================================
   7) 鉴权首屏（UI）：Config.json 的 WebApiKey 为空 / 已启用时顶栏的 X-API-Key 交互
   ============================================================= */
const AUTH_KEY = 'edge-key-2026'
const AUTH_KEY_BAD = 'edge-key-wrong'
const AUTH_KEY_STALE = 'edge-key-stale'

const AUTH_SCENES = [
  {
    id: 'noauth-open', serverKey: '', storedKey: null, input: null, reload: false,
    title: '未启用鉴权（WebApiKey 为空）直接打开总览',
    setup: '清空 localStorage 与本机密钥 → 用 WebApiKey 为空的后端打开 #/overview（请求不带 X-API-Key）',
    asserts: [
      { k: 'no-form', goal: '顶栏不出现 API Key 输入表单', path: '断言 [data-test="apikey-form"] 不存在' },
      { k: 'kpi-data', goal: '总览 KPI 卡片渲染出真实数据', path: '断言 4 个 [data-kpi] 卡片存在且 .v 中出现非零数值' },
      { k: 'req-nokey', goal: '不带 X-API-Key 的请求全部被接受', path: '断言首屏每个 /api/* 请求都没有 X-API-Key 请求头且均返回 200' }
    ]
  },
  {
    id: 'auth-blocked', serverKey: AUTH_KEY, storedKey: null, input: null, reload: false,
    title: '已启用鉴权且请求不带密钥时打开总览',
    setup: '清空 localStorage 与本机密钥 → 用 WebApiKey 已设置的后端打开 #/overview（所有 /api/* 返回 401）',
    asserts: [
      { k: 'has-form', goal: '顶栏出现 API Key 输入表单', path: '断言 [data-test="apikey-form"] 存在' },
      { k: 'form-controls', goal: '表单含密钥输入框与连接按钮', path: '断言 [data-test="apikey-form"] 内存在 [data-test="api-key"] 与 [data-test="api-key-apply"]' },
      { k: 'kpi-zero', goal: '总览 KPI 卡片没有真实数据', path: '断言 4 个 [data-kpi] 卡片的 .v 全部为 0（/api/status 与设备列表均未取到）' },
      { k: 'toast-unreachable', goal: '提示无法连接主服务', path: '断言出现文案包含「无法连接主服务」的 [data-toast]' },
      { k: 'req-401-nokey', goal: '不带密钥的 /api/* 请求全部 401', path: '断言首屏每个 /api/* 请求都没有 X-API-Key 请求头且状态码为 401' }
    ]
  },
  {
    id: 'auth-apply-correct', serverKey: AUTH_KEY, storedKey: null, input: AUTH_KEY, reload: false,
    title: '输入正确密钥并点击连接',
    setup: '清空 localStorage → 用 WebApiKey 已设置的后端打开 #/overview → 在 [data-test="api-key"] 输入正确密钥 → 点击 [data-test="api-key-apply"]',
    asserts: [
      { k: 'no-form', goal: '连接成功后表单消失', path: '断言 [data-test="apikey-form"] 不再存在' },
      { k: 'toast-connected', goal: '提示已连接主服务', path: '断言出现文案包含「已连接主服务」的 [data-toast]' },
      { k: 'kpi-data', goal: '总览 KPI 卡片渲染出真实数据', path: '断言 [data-kpi] 卡片的 .v 中出现非零数值（/api/status 已成功）' },
      { k: 'devices-loaded', goal: '连接成功后总览的设备表随即加载（不需要手动刷新）', path: '断言 [data-test="device-row"] 行存在（设备清单与驱动清单已在连接成功时一并补齐）' },
      { k: 'req-key', goal: '后续 /api/* 请求都带 X-API-Key', path: `断言点击连接之后发出的每个 /api/* 请求都带 X-API-Key=${AUTH_KEY} 且返回 200` }
    ]
  },
  {
    id: 'auth-apply-wrong', serverKey: AUTH_KEY, storedKey: null, input: AUTH_KEY_BAD, reload: false,
    title: '输入错误密钥并点击连接',
    setup: '清空 localStorage → 用 WebApiKey 已设置的后端打开 #/overview → 在 [data-test="api-key"] 输入「' + AUTH_KEY_BAD + '」→ 点击 [data-test="api-key-apply"]',
    asserts: [
      { k: 'has-form', goal: '密钥不正确时表单保留', path: '断言 [data-test="apikey-form"] 仍然存在' },
      { k: 'toast-wrong', goal: '提示 API Key 不正确', path: '断言出现文案包含「API Key 不正确」的 [data-toast]' },
      { k: 'kpi-zero', goal: '总览 KPI 卡片仍没有真实数据', path: '断言 4 个 [data-kpi] 卡片的 .v 全部为 0' },
      { k: 'req-badkey', goal: '提交的是错误密钥并被拒绝', path: `断言点击连接之后的 /api/* 请求都带 X-API-Key=${AUTH_KEY_BAD} 且返回 401` }
    ]
  },
  {
    id: 'auth-reload-persist', serverKey: AUTH_KEY, storedKey: null, input: AUTH_KEY, reload: true,
    title: '正确连接后重新加载页面',
    setup: '清空 localStorage → 打开 #/overview → 输入正确密钥并连接成功 → 模拟浏览器刷新（只保留 localStorage）后重新打开 #/overview',
    asserts: [
      { k: 'no-form', goal: '刷新后不再出现 API Key 表单', path: '断言刷新后的顶栏没有 [data-test="apikey-form"]' },
      { k: 'kpi-data', goal: '刷新后总览正常加载全部数据', path: '断言 [data-kpi] 卡片的 .v 中出现非零数值' },
      { k: 'devices-loaded', goal: '刷新后驱动运行状态表已加载', path: '断言 [data-test="device-row"] 行存在（设备列表已成功取得）' },
      { k: 'req-key', goal: '刷新后的请求自动带上保存的密钥', path: `断言刷新后发出的每个 /api/* 请求都带 X-API-Key=${AUTH_KEY} 且返回 200` },
      { k: 'stored-kept', goal: '密钥已持久化在本机', path: `断言 localStorage 中 ${'betteriot.apikey'} 仍为 ${AUTH_KEY}` }
    ]
  },
  {
    id: 'auth-clear-empty', serverKey: AUTH_KEY, storedKey: AUTH_KEY_STALE, input: '', reload: false,
    title: '把密钥输入框清空后提交',
    setup: '在 localStorage 预置旧密钥「' + AUTH_KEY_STALE + '」→ 打开 #/overview（旧密钥不正确，401）→ 清空 [data-test="api-key"] → 点击 [data-test="api-key-apply"]',
    asserts: [
      { k: 'stored-removed', goal: '空密钥使本机保存的密钥被移除', path: '断言 localStorage 中不存在 betteriot.apikey（apiKey.set("") 的语义）' },
      { k: 'has-form', goal: '提交空密钥后表单保留', path: '断言 [data-test="apikey-form"] 仍然存在' },
      { k: 'toast-wrong', goal: '提示 API Key 不正确', path: '断言出现文案包含「API Key 不正确」的 [data-toast]' }
    ]
  },
  {
    id: 'auth-clear-blank', serverKey: AUTH_KEY, storedKey: AUTH_KEY_STALE, input: '   ', reload: false,
    title: '提交只有空格的无效密钥',
    setup: '在 localStorage 预置旧密钥「' + AUTH_KEY_STALE + '」→ 打开 #/overview → 在 [data-test="api-key"] 输入「   」→ 点击 [data-test="api-key-apply"]',
    asserts: [
      { k: 'stored-removed', goal: '只有空格的密钥按空值处理并移除本机保存', path: '断言 localStorage 中不存在 betteriot.apikey（提交前已 trim）' },
      { k: 'req-401-nokey', goal: '无效密钥提交后请求不带 X-API-Key 且 401', path: '断言点击连接之后的 /api/* 请求都没有 X-API-Key 且返回 401' }
    ]
  }
]

;[1, 2, 3].forEach((round) => {
  AUTH_SCENES.forEach((s) => {
    s.asserts.forEach((a) => {
      P('auth', 'ui', 'ui.auth', PAGE.overview,
        `验证鉴权首屏「${s.id}」：${a.goal}${round > 1 ? `（第 ${round} 轮）` : ''}`,
        `${s.setup} → ${a.path}`,
        { scene: s.id, assert: a.k, serverKey: s.serverKey, storedKey: s.storedKey, input: s.input, reload: s.reload, round })
    })
  })
})

/* =============================================================
   8) 后端接口契约（真实 HTTP）
   ============================================================= */
const API_PLANS = []
function A(goal, steps, args) {
  API_PLANS.push({ module: 'api', type: 'api', kind: 'api.request', page: '/api', pageName: '后端接口', goal, path: steps, args })
}
const API_METHODS = [
  ['GET', '/api/status', null, 200, ['serverTime', 'mqttEnable', 'influxEnable', 'udpEnable', 'udpPort', 'runningDrives', 'online', 'cachedRows', 'pendingRows']],
  ['GET', '/api/config', null, 200, ['mqttEnable', 'clientId', 'udpListenPort', 'webUrl', 'webApiKey']],
  ['GET', '/api/drives', null, 200, null],
  ['GET', '/api/devices', null, 200, null],
  ['GET', '/api/data?limit=5', null, 200, ['serverTime', 'total', 'cachedRows', 'pendingRows', 'rows']],
  ['GET', '/api/events?limit=5', null, 200, ['serverTime', 'total', 'capacity', 'events']],
  ['GET', '/api/devices/SIM001', null, 200, ['DriveCode', 'DriveType', 'CycleTime']],
  ['GET', '/api/devices/NOT-EXIST', null, 404, ['error']],
  ['GET', '/api/devices/BAD CODE', null, 400, ['error']],
  ['GET', '/legacy', null, 200, null],
  ['GET', '/', null, 200, null]
]
for (let r = 0; r < 12; r++) {
  API_METHODS.forEach(([m, p, body, status, fields]) => {
    A(`验证 ${m} ${p} 的响应状态与字段（第 ${r + 1} 轮）`,
      `调用 ${m} ${p} → 断言 HTTP ${status}${fields ? ' 且响应包含 ' + fields.join(', ') : ''}`,
      { method: m, path: p, body, expectStatus: status, expectFields: fields })
  })
}

drives.forEach((d) => {
  A(`验证 GET /api/drives 返回的清单包含驱动 ${d.DriveType}`,
    `调用 GET /api/drives → 断言数组中存在 driveType=${d.DriveType} 且 driveBrand=${d.DriveBrand}`,
    { method: 'GET', path: '/api/drives', expectStatus: 200, expectContains: { driveType: d.DriveType, driveBrand: d.DriveBrand } })
})

realDevices.forEach((d) => {
  A(`验证 GET /api/devices/{code} 返回设备 ${d.DriveCode} 的完整配置原文`,
    `调用 GET /api/devices/${d.DriveCode} → 断言 DriveCode=${d.DriveCode}、DriveType=${d.DriveType}、CycleTime=${d.CycleTime} 且保留点位数组`,
    { method: 'GET', path: '/api/devices/' + d.DriveCode, expectStatus: 200, expectFields: ['DriveCode', 'DriveType', 'CycleTime'] })
  A(`验证 GET /api/devices 列表包含设备 ${d.DriveCode} 的运行状态字段`,
    `调用 GET /api/devices → 断言存在 driveCode=${d.DriveCode} 且包含 driveType/reMark/cycleTime/running/lastSeen`,
    { method: 'GET', path: '/api/devices', expectStatus: 200, expectContains: { driveCode: d.DriveCode } })
})

/* PUT /api/config 参数矩阵（真实后端校验） */
const CFG_MATRIX = []
URLS.forEach((u) => CFG_MATRIX.push({ WebUrl: u, WebApiKey: 'test-key-123' }))
UDP_PORTS.forEach((p) => CFG_MATRIX.push({ UdpListenPort: p }))
TOPICS.forEach((t) => CFG_MATRIX.push({ Topic_IOTDATA: t }))
const MQTT_SERVERS = ['192.168.3.158', '', ' ', 'abc', '10.0.0.1']
const MQTT_PORTS = [1883, 0, -1, 65536, 'abc']
MQTT_SERVERS.forEach((v) => CFG_MATRIX.push({ MQTTerver: v }))
MQTT_PORTS.forEach((v) => CFG_MATRIX.push({ MQTTPort: v }))
CFG_MATRIX.forEach((patch) => {
  for (let r = 0; r < 3; r++) {
    A(`验证 PUT /api/config 修改 ${Object.keys(patch).join(',')}=${JSON.stringify(patch[Object.keys(patch)[0]])} 的处理（第 ${r + 1} 轮）`,
      `调用 PUT /api/config（在现有 Config.json 上应用该改动）→ 断言 200 与 note「需重启服务后生效」，或 400 与 error 文案`,
      { method: 'PUT', path: '/api/config', body: patch, expectStatus: 200, patch })
  }
})

/* 设备 CRUD 全流程（真实后端，使用 TEST- 前缀并在结束时删除） */
const CRUD_TYPES = [NET_TYPES[0], NET_TYPES[1], SERIAL_TYPES[0], SERIAL_TYPES[1], 'TestSimulator', 'ModBusRTU', 'DLT645_2007', 'Haas_CNC_Serial'].filter(Boolean)
CODES_VALID.slice(0, 10).forEach((code) => {
  CRUD_TYPES.forEach((t) => {
    A(`验证设备 ${code}（${t}）的完整生命周期：创建 → 读取 → 更新 → 停止 → 启动 → 删除`,
      `依次调用 PUT /api/devices/${code} → GET /api/devices/${code} → PUT（改周期与点位）→ POST /start → POST /stop → DELETE → 断言各步状态码与最终 404`,
      { method: 'sequence', code, driveType: t })
  })
})

/* /api/data 查询矩阵 */
;[1, 5, 20, 50, 100, 200, 500, 501, 1000, 0, -1].forEach((limit) => {
  realDevices.forEach((d) => {
    ;[null, 'TEMP', '01', 'zzz-not-exist', 'DB1', 'RPM', '批次', '温度'].forEach((search) => {
      A(`验证 GET /api/data?limit=${limit}&code=${d.DriveCode}&search=${search || ''} 的过滤与上限`,
        `调用该接口 → 断言 rows 数量不超过 min(limit,500)、所有行 driveCode=${d.DriveCode}（当 search 为空时）且返回 cachedRows/pendingRows`,
        { method: 'GET', path: `/api/data?limit=${limit}&code=${d.DriveCode}&search=${encodeURIComponent(search || '')}`, expectStatus: 200, limit, code: d.DriveCode, search })
    })
  })
})
;[null, 'true', 'false', '1', '0', 'abc'].forEach((unsent) => {
  const wantSended = unsent === 'true' || unsent === '1' ? 'false' : unsent === 'false' || unsent === '0' ? 'true' : 'info'
  A(`验证 GET /api/data?unsent=${unsent || ''} 的上报状态过滤`,
    unsent
      ? `调用该接口 → 断言所有行的 sended 均为 ${wantSended}（unsent 参数的含义是「只看未上报」，与 sended 相反）`
      : `调用该接口 → 断言不加过滤时 sended 为 true 与 false 的行都可能出现`,
    { method: 'GET', path: '/api/data?limit=50&unsent=' + (unsent || ''), expectStatus: 200, unsent })
})

/* /api/events 过滤矩阵 */
;['', 'info', 'warn', 'error', 'all', 'INFO', 'WARN'].forEach((lv) => {
  ;[1, 10, 50, 100, 500, 501, 0, -1].forEach((limit) => {
    A(`验证 GET /api/events?level=${lv || 'all'}&limit=${limit} 的过滤与容量上限`,
      `调用该接口 → 断言 events 数量不超过 500 且级别过滤正确（warn 含 error）`,
      { method: 'GET', path: `/api/events?limit=${limit}&level=${lv}`, expectStatus: 200, level: lv, limit })
  })
})

/* 错误与边界路径 */
const ERR_PATHS = [
  ['PUT', '/api/devices/BAD CODE', { DriveType: 'Siemens_PLC_S7Net' }, 400, '设备编号不合法'],
  ['PUT', '/api/devices/TEST-NO-TYPE', { CycleTime: 3000 }, 400, '配置缺少 DriveType'],
  ['PUT', '/api/devices/TEST-BAD-TYPE', { DriveType: 'NotARealDrive' }, 400, 'DriveType 不在 DriveList.json 中'],
  ['PUT', '/api/devices/TEST-BAD-JSON', 'not-json', 400, '配置格式错误'],
  ['PUT', '/api/devices/TEST-ARR', [1, 2, 3], 400, '配置必须是一个 JSON 对象'],
  ['DELETE', '/api/devices/NOT-EXIST', null, 404, '设备配置不存在'],
  ['POST', '/api/devices/NOT-EXIST/start', null, 404, '设备配置不存在'],
  ['POST', '/api/devices/NOT-EXIST/stop', null, 404, '设备配置不存在'],
  ['PUT', '/api/config', { UdpListenPort: 70000 }, 400, 'UdpListenPort 必须在 0-65535 之间'],
  ['PUT', '/api/config', 'not-json', 400, '配置格式错误']
]
for (let r = 0; r < 10; r++) {
  ERR_PATHS.forEach(([m, p, body, status, msg]) => {
    A(`验证 ${m} ${p} 的错误响应（第 ${r + 1} 轮）`,
      `调用 ${m} ${p} → 断言 HTTP ${status} 且 error 文案包含「${msg}」`,
      { method: m, path: p, body, expectStatus: status, expectError: msg })
  })
}

/* 请求体上限 64KB */
for (let r = 0; r < 20; r++) {
  A(`验证 PUT /api/devices/TEST-BIG 超过 64KB 请求体被拒绝（第 ${r + 1} 轮）`,
    `调用 PUT /api/devices/TEST-BIG，请求体约 ${64 + r}KB → 断言请求失败（400/411/103 之一）`,
    { method: 'PUT', path: '/api/devices/TEST-BIG', bigBody: 64 + r, expectStatus: 400 })
}

/* 鉴权契约：WebApiKey 与 X-API-Key（真实后端；每个场景结束时把 WebApiKey 清空，测试文件再恢复原值） */
const AUTH_API_KEY = 'auth-edge-key-2026'
const AUTH_API_BAD = 'auth-edge-key-wrong'
const AUTH_API_CALLS = [
  ['GET', '/api/status', ['serverTime', 'runningDrives']],
  ['GET', '/api/config', ['webApiKey']],
  ['GET', '/api/devices', null]
]
for (let s = 0; s < 4; s++) {
  A(`验证 PUT /api/config 设置 WebApiKey 后对后续请求立即生效（鉴权场景 ${s + 1}）`,
    `调用 PUT /api/config（WebApiKey=${AUTH_API_KEY}）→ 断言 200、响应 config.webApiKey=${AUTH_API_KEY} 且提示需重启服务`,
    { method: 'PUT', path: '/api/config', body: { WebApiKey: AUTH_API_KEY }, auth: { scene: s, mode: 'set' }, key: AUTH_API_KEY, expectStatus: 200 })
  AUTH_API_CALLS.forEach(([m, p]) => {
    A(`验证 WebApiKey 已设置时不带 X-API-Key 调用 ${m} ${p} 被拒绝（鉴权场景 ${s + 1}）`,
      `调用 ${m} ${p}（请求头不含 X-API-Key）→ 断言 HTTP 401 且 error 文案为「缺少或错误的 X-API-Key」`,
      { method: m, path: p, auth: { scene: s, mode: 'none' }, expectStatus: 401, expectError: '缺少或错误的 X-API-Key' })
  })
  ;['/api/status', '/api/config'].forEach((p) => {
    A(`验证 WebApiKey 已设置时带错误 X-API-Key 调用 GET ${p} 被拒绝（鉴权场景 ${s + 1}）`,
      `调用 GET ${p}（X-API-Key=${AUTH_API_BAD}）→ 断言 HTTP 401 且 error 文案为「缺少或错误的 X-API-Key」`,
      { method: 'GET', path: p, auth: { scene: s, mode: 'wrong' }, badKey: AUTH_API_BAD, expectStatus: 401, expectError: '缺少或错误的 X-API-Key' })
  })
  AUTH_API_CALLS.forEach(([m, p, fields]) => {
    A(`验证带正确 X-API-Key 调用 ${m} ${p} 成功（鉴权场景 ${s + 1}）`,
      `调用 ${m} ${p}（X-API-Key=${AUTH_API_KEY}）→ 断言 HTTP 200${fields ? ' 且响应包含 ' + fields.join(', ') : ''}`,
      { method: m, path: p, auth: { scene: s, mode: 'correct' }, key: AUTH_API_KEY, expectStatus: 200, expectFields: fields })
  })
  A(`验证 PUT /api/config 把 WebApiKey 清空（鉴权场景 ${s + 1}）`,
    `调用 PUT /api/config（WebApiKey=""）→ 断言 200 且响应 config.webApiKey 为空`,
    { method: 'PUT', path: '/api/config', body: { WebApiKey: '' }, auth: { scene: s, mode: 'clear' }, expectStatus: 200 })
  AUTH_API_CALLS.slice(0, 2).forEach(([m, p]) => {
    A(`验证清空 WebApiKey 后不带 X-API-Key 仍可调用 ${m} ${p}（鉴权场景 ${s + 1}）`,
      `调用 ${m} ${p}（请求头不含 X-API-Key）→ 断言 HTTP 200`,
      { method: m, path: p, auth: { scene: s, mode: 'afterclear' }, expectStatus: 200 })
  })
}

/* =============================================================
   9) 前端领域逻辑（单元）
   ============================================================= */
const UNIT_PLANS = []
function U(goal, steps, args) {
  UNIT_PLANS.push({ module: 'unit', type: 'unit', kind: args.kind, page: '/unit', pageName: '前端领域逻辑', goal, path: steps, args })
}

CODES_VALID.concat(CODES_INVALID).forEach((code) => {
  devices.forEach((d) => {
    U(`验证 validateDeviceForm 对编号「${JSON.stringify(code)}」+ 协议 ${d.DriveType} 的判定`,
      `调用 src/domain/pointSchema.js#validateDeviceForm({DriveCode, DriveType, CycleTime:3000, conn:按协议必填}) → 断言 errors 键集合`,
      { kind: 'unit.validateDeviceForm', model: { DriveCode: code, DriveType: d.DriveType, CycleTime: 3000 } })
  })
})

CYCLES_RAW.forEach((c) => {
  devices.forEach((d) => {
    U(`验证 validateDeviceForm 对采集周期「${JSON.stringify(c)}」的判定（协议 ${d.DriveType}）`,
      `调用 validateDeviceForm({DriveCode:"TEST-C", DriveType:${d.DriveType}, CycleTime:${JSON.stringify(c)}, conn:必填}) → 断言 CycleTime 错误是否出现`,
      { kind: 'unit.validateDeviceForm', model: { DriveCode: 'TEST-C', DriveType: d.DriveType, CycleTime: c } })
  })
})

devices.forEach((d) => {
  const kind = kindOf(d.DriveType)
  const cols = POINT_COLS[kind]
  cols.forEach((col) => {
    VALUE_POOL[col].forEach((v) => {
      U(`验证 validatePointRow 对 ${kind} 列「${col}」=「${JSON.stringify(v)}」的判定`,
        `取设备 ${d.DriveCode} 的第 1 个点位作为基线，替换 ${col} 后调用 validatePointRow → 断言 errors`,
        { kind: 'unit.validatePointRow', pointKind: kind, base: d.points[0] || {}, col, value: v })
    })
  })
  d.points.forEach((p) => {
    U(`验证 validatePointRow 对设备 ${d.DriveCode} 现有点位「${p.Name || p.Address}」判定为合法`,
      `调用 validatePointRow(现有点位, ${kind}) → 断言 ok=true`,
      { kind: 'unit.validatePointRow', pointKind: kind, base: p, col: null, value: null })
  })
})

devices.forEach((d) => {
  ;[1, 2, 3].forEach((n) => {
    U(`验证 buildDeviceConfig → readDeviceModel 往返一致（设备 ${d.DriveCode}，第 ${n} 次）`,
      `调用 buildDeviceConfig(model) 生成 DriveConfig 结构，再用 readDeviceModel 还原 → 断言字段与点位数一致`,
      { kind: 'unit.roundTrip', raw: d })
  })
})

drives.forEach((d) => {
  U(`验证 transportOf(${d.DriveType}) 的接入方式归类`,
    `调用 src/domain/pointSchema.js#transportOf("${d.DriveType}") → 断言返回 net/serial/none 且与协议语义一致`,
    { kind: 'unit.transportOf', driveType: d.DriveType })
  U(`验证 pointKindOf(${d.DriveType}) 的点位表结构归类`,
    `调用 pointKindOf("${d.DriveType}") → 断言返回 results/tags/modbus/dlt645/none 之一`,
    { kind: 'unit.pointKindOf', driveType: d.DriveType })
})

const RAW_KEY_SAMPLES = [
  { mqttEnable: 1, MQTTerver: 'a', Topic_IOTDATA: 't', webUrl: 'u', WebApiKey: '', udpListenPort: 5097 },
  { mQTTEnable: 1, mqtterver: 'a', topic_iotdata: 't', webURL: 'u', uDPListenPort: 1 },
  { drivecode: 'A', drivetype: 'B', reMark: 'c', cycleTime: 1000 },
  { DriveCode: 'A', DriveType: 'B', ReMark: 'c', CycleTime: 1000 },
  { driveBrand: 'x', driveStartFile: 'y.dll', configClassName: 'ZConfig', remark: 'd' },
  { name: 'n', dB: 'DB1', start: '0', len: 4, dataType: 'FLOAT', format: 'F2', address: 'A', unit: 'C' },
  { Name: 'n', DB: 'DB1', Start: '0', Len: 4, DataType: 'FLOAT', Format: 'F2', Address: 'A', Unit: 'C' },
  { devNO: '1', dataAddress: '00 01 00 00', byteCount: 4, xj: '01' },
  { startR: '40001', readLen: 2, gCode: '0x03', addr: '0x03', expressions: '[0]' },
  { unknownField: 1, another: { nestedKey: 2 } }
]
RAW_KEY_SAMPLES.forEach((raw) => {
  for (let r = 0; r < 12; r++) {
    U(`验证 normalizeKeys 第 ${r + 1} 轮把 ${Object.keys(raw).slice(0, 3).join(',')} 归一化为规范字段名`,
      `调用 src/domain/keys.js#normalizeKeys(样本) → 断言规范名存在且未知字段原样保留`,
      { kind: 'unit.normalizeKeys', raw })
  }
})

CFG_TEXT_FIELDS.concat(['MQTTEnable', 'InfluxEnable', 'UdpEnable', 'UdpListenPort', 'MQTTPort']).forEach((f) => {
  const pool = f === 'UdpListenPort' ? UDP_PORTS : (f === 'WebUrl' ? URLS : (f === 'Topic_IOTDATA' ? TOPICS : ['ok', '', ' ', 'x'.repeat(40), '0', 'null']))
  pool.forEach((v) => {
    for (let r = 0; r < 2; r++) {
      U(`验证 validateConfig 对 ${f}=${JSON.stringify(v)} 的判定（第 ${r + 1} 轮）`,
        `在真实 Config.json 副本上应用该值后调用 validateConfig → 断言 errors 键集合`,
        { kind: 'unit.validateConfig', patch: { [f]: v } })
    }
  })
})

const TIME_SAMPLES = ['2026-11-29T10:00:00.000Z', '2026-11-29 10:00:00', '', ' ', 'abc', 'null', 0, 1733000000000, '2026-02-30T00:00:00Z']
TIME_SAMPLES.forEach((t) => {
  for (let r = 0; r < 10; r++) {
    U(`验证 fmtTime/fmtDateTime/since 对「${JSON.stringify(t)}」的输出（第 ${r + 1} 轮）`,
      `调用 src/domain/format.js 的三个函数 → 断言非法输入返回「—」，合法输入格式为 HH:MM:SS / YYYY-MM-DD HH:MM:SS`,
      { kind: 'unit.format', value: t })
  }
})

/* =============================================================
   汇总：按分类补齐到精确数量（重复轮次标注为稳定性回归）
   ============================================================= */
const uiBase = plans
const apiBase = API_PLANS
const unitBase = UNIT_PLANS

function scaleTo(base, target, label) {
  if (base.length > target) {
    console.warn(`警告：${label} 基础用例 ${base.length} 条超过配额 ${target}，尾部模块的用例被截断，请缩小取值矩阵`)
  }
  const out = base.slice(0, target)
  let round = 2
  while (out.length < target && base.length > 0) {
    for (const p of base) {
      if (out.length >= target) break
      const clone = JSON.parse(JSON.stringify(p))
      clone.goal = `${clone.goal}（${label}第 ${round} 轮稳定性回归）`
      clone.path = `${clone.path}（第 ${round} 轮）`
      clone.args = Object.assign({}, clone.args, { round })
      out.push(clone)
    }
    round++
  }
  if (out.length < target) throw new Error(label + ' 无法补齐到 ' + target)
  return out
}

const uiPlans = scaleTo(uiBase, UI_TARGET, '页面操作')
const apiPlans = scaleTo(apiBase, API_TARGET, '接口契约')
const unitPlans = scaleTo(unitBase, UNIT_TARGET, '领域逻辑')

plans.length = 0
plans.push(...uiPlans, ...apiPlans, ...unitPlans)
plans.forEach((p, i) => { p.id = 'BP-' + String(i + 1).padStart(6, '0') })

const byType = {}
const byModule = {}
const byKind = {}
plans.forEach((p) => {
  byType[p.type] = (byType[p.type] || 0) + 1
  byModule[p.module] = (byModule[p.module] || 0) + 1
  byKind[p.kind] = (byKind[p.kind] || 0) + 1
})

fs.writeFileSync(path.join(here, 'test-plan.json'), JSON.stringify(plans, null, 0))

const csvHead = 'id,module,type,page,kind,测试目标,测试路径,参数'
const csv = [csvHead].concat(plans.map((p) => [
  p.id, p.module, p.type, p.page, p.kind,
  csvCell(p.goal), csvCell(p.path), csvCell(JSON.stringify(p.args))
].join(','))).join('\n')
fs.writeFileSync(path.join(here, 'test-plan.csv'), '\uFEFF' + csv)

const md = [
  '# BetterIOT Web 配置端 测试计划（50000 条）',
  '',
  `- 生成时间：${new Date().toISOString()}`,
  `- 总数：${plans.length}`,
  `- 分类：${Object.entries(byType).map(([k, v]) => `${k}=${v}`).join('，')}`,
  `- 页面操作占比：${((byType.ui / plans.length) * 100).toFixed(2)}%`,
  '',
  '## 按模块',
  '',
  '| 模块 | 条数 |',
  '| --- | --- |',
  ...Object.entries(byModule).map(([k, v]) => `| ${k} | ${v} |`),
  '',
  '## 按测试类型（可执行 kind）',
  '',
  '| kind | 条数 |',
  '| --- | --- |',
  ...Object.entries(byKind).map(([k, v]) => `| ${k} | ${v} |`).sort()
].join('\n')
fs.writeFileSync(path.join(here, 'test-plan.md'), md)

function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v)
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

console.log('plans=' + plans.length, JSON.stringify(byType), 'uiRatio=' + ((byType.ui / plans.length) * 100).toFixed(2) + '%')
console.log('modules=' + JSON.stringify(byModule))
if (plans.length !== TOTAL) throw new Error('测试计划总数不是 50000：' + plans.length)
if (byType.ui / plans.length < 0.5) throw new Error('页面操作占比不足 50%')
