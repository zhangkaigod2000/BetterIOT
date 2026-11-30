/**
 * 测试夹具：直接读取仓库里真实的配置，保证测试计划针对的是真实数据。
 *  - BetterIOT.Service/DriveList.json      45 个驱动
 *  - BetterIOT.Service/DriveConfig/*.json  设备与点位
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(here, '..', '..', '..')

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

export function loadDrives() {
  return readJson(path.join(REPO, 'BetterIOT.Service', 'DriveList.json'))
}

export function loadDeviceConfigs() {
  const dir = path.join(REPO, 'BetterIOT.Service', 'DriveConfig')
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(dir, f)))
}

export function loadConfig() {
  return readJson(path.join(REPO, 'BetterIOT.Service', 'Config.json'))
}

export function countPoints(cfg) {
  if (cfg.Tags) return cfg.Tags.length
  if (cfg.Results) return cfg.Results.length
  if (cfg.Commands) {
    return cfg.Commands.reduce((s, c) => s + (c.Results && c.Results.length ? c.Results.length : 1), 0)
  }
  return 0
}

/** 把设备配置摊平成「可编辑点位行」，供测试计划按列生成用例 */
export function flattenPoints(cfg) {
  if (cfg.Tags) return cfg.Tags.map((p) => Object.assign({}, p))
  if (cfg.Results) return cfg.Results.map((p) => Object.assign({}, p))
  if (cfg.Commands) {
    const out = []
    cfg.Commands.forEach((c) => {
      if (c.Results && c.Results.length) {
        c.Results.forEach((r) => out.push(Object.assign({ Addr: c.Addr, GCode: c.GCode, StartR: c.StartR, ReadLen: c.ReadLen }, r)))
      } else {
        out.push(Object.assign({}, c))
      }
    })
    return out
  }
  return []
}

/**
 * UI 覆盖夹具：仓库里真实只有 SIM001 / S7TEST01 两个设备，
 * 而点位表结构有 5 种（Results / Tags / Modbus Commands→Results / DLT645 Commands / 固定报文）。
 * 为了让页面操作测试覆盖全部协议形态，这里按 BetterIOT.Common/DriveConfig 中真实的配置类
 * 补充 6 个测试设备（只存在于测试内存中，不会写入仓库或 dist）。
 */
export function coverageDeviceConfigs(real) {
  const extra = [
    {
      DriveCode: 'TEST-MODBUS-07', DriveType: 'ModBusRTU', ReMark: 'RS485 流量计与温控仪表（测试夹具）',
      CycleTime: 3000, PortName: 'COM4', BaudRate: 9600, Parity: 'None', DataBits: 8, StopBits: 'One',
      Commands: [
        { Addr: '0x03', GCode: '0x03', StartR: '40001', ReadLen: 2, Results: [{ Name: '冷却水瞬时流量', Expressions: '([0]+[1])/10', Address: 'FLOW_COOL', Unit: 'm³/h' }] },
        { Addr: '0x04', GCode: '0x03', StartR: '40010', ReadLen: 1, Results: [{ Name: '设定温度', Expressions: '[0]/10', Address: 'TEMP_SET', Unit: 'C' }, { Name: '实际温度', Expressions: '[0]/10', Address: 'TEMP_ACT', Unit: 'C' }] },
        { Addr: '0x05', GCode: '0x01', StartR: '00012', ReadLen: 1, Results: [{ Name: '运行状态', Expressions: '[0]', Address: 'RUN_FLAG', Unit: '' }] }
      ]
    },
    {
      DriveCode: 'TEST-METER-A1', DriveType: 'DLT645_2007', ReMark: 'DLT645-2007 电表（测试夹具）',
      CycleTime: 10000, PortName: 'COM3', BaudRate: 2400, Parity: 'Even', DataBits: 8, StopBits: 'One',
      Commands: [
        { DevNO: '000000000001', Name: '正向有功总电量', DataAddress: '00 01 00 00', ByteCount: 4, Xj: '01', Address: 'ENERGY_TOTAL', Unit: 'kWh' },
        { DevNO: '000000000001', Name: 'A 相电压', DataAddress: '02 01 01 00', ByteCount: 2, Xj: '01', Address: 'VOLT_A', Unit: 'V' },
        { DevNO: '000000000001', Name: '总有功功率', DataAddress: '02 02 01 00', ByteCount: 4, Xj: '01', Address: 'POWER_TOTAL', Unit: 'kW' }
      ]
    },
    {
      DriveCode: 'TEST-CNC-HAAS', DriveType: 'Haas_CNC_Serial', ReMark: 'Haas CNC 串口（测试夹具，固定报文无点位）',
      CycleTime: 2000, PortName: 'COM2', BaudRate: 9600, Parity: 'None', DataBits: 8, StopBits: 'One', Timeout: 3000
    },
    {
      DriveCode: 'TEST-WELD-MEL', DriveType: 'Mitsubishi_PLC_Melsec_Binary', ReMark: '三菱 MC 协议（测试夹具）',
      CycleTime: 2000, IP: '192.168.3.41', Port: 5000, Network: 0, Station: 1,
      Results: [
        { Name: '焊接电流', DB: 'D500', Start: '0', Len: 4, DataType: 'FLOAT', Format: 'F1', Address: 'WELD_CURR', Unit: 'A' },
        { Name: '工位节拍', DB: 'D510', Start: '0', Len: 4, DataType: 'INT', Format: '', Address: 'CYCLE_TIME', Unit: 's' },
        { Name: '报警代码', DB: 'D520', Start: '0', Len: 2, DataType: 'SHORT', Format: '', Address: 'ALARM_CODE', Unit: '' }
      ]
    },
    {
      DriveCode: 'TEST-PRESS-OMR', DriveType: 'Omron_PLC_FinsTcp', ReMark: '欧姆龙 FinsTcp（测试夹具）',
      CycleTime: 5000, IP: '192.168.3.62', Port: 9600, IoControl: '0', CpuNetwork: '9', NodeId: '1',
      Results: [
        { Name: '冲压压力', DB: 'D100', Start: '0', Len: 4, DataType: 'FLOAT', Format: 'F1', Address: 'PRESS_MAIN', Unit: 'kN' },
        { Name: '安全门状态', DB: '200', Start: '5', Len: 1, DataType: 'BOOL', Format: '', Address: 'SAFETY_DOOR', Unit: '' }
      ]
    },
    {
      //GBxfxyConfig 只声明 SocketPort，没有 IP/Port
      DriveCode: 'TEST-FIRE-GBX', DriveType: 'GBxfxy', ReMark: '消防远程监控协议（测试夹具，固定报文无点位）',
      CycleTime: 5000, SocketPort: 1880
    }
  ]
  return real.concat(extra)
}

export function fixtures() {
  const drives = loadDrives()
  const realConfigs = loadDeviceConfigs()
  const configs = coverageDeviceConfigs(realConfigs)
  return {
    drives,
    deviceConfigs: configs,
    realDeviceConfigs: realConfigs,
    devices: configs.map((d) => ({
      DriveCode: d.DriveCode,
      DriveType: d.DriveType,
      ReMark: d.ReMark || '',
      CycleTime: d.CycleTime,
      points: flattenPoints(d),
      pointCount: countPoints(d)
    })),
    realDevices: realConfigs.map((d) => ({
      DriveCode: d.DriveCode,
      DriveType: d.DriveType,
      ReMark: d.ReMark || '',
      CycleTime: d.CycleTime,
      points: flattenPoints(d),
      pointCount: countPoints(d)
    })),
    brands: Array.from(new Set(drives.map((d) => d.DriveBrand))).sort(),
    types: drives.map((d) => d.DriveType),
    config: loadConfig()
  }
}

export default fixtures
