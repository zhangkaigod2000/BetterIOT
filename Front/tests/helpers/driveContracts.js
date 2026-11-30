/**
 * 驱动契约解析器：从 C# 配置类源码里读出每个驱动真正声明的连接字段与点位集合，
 * 作为前端 transportOf / pointKindOf 的独立判定依据（不依赖前端的启发式规则）。
 *
 * 依据来源：
 *   BetterIOT.Common/DriveConfig/*.cs   各协议配置类
 *   BetterIOT.Common/Base/*.cs          ConfigBase / NetworkDeviceConfigBase
 *   Drive/TestDrive/Program.cs          模拟驱动自己的配置类 SimConfig（DriveList 里写的是 ConfigBase）
 */
import fs from 'node:fs'
import path from 'node:path'
import { REPO } from './fixtures.js'

const CLASS_RE = /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([A-Za-z_][A-Za-z0-9_]*))?/g
const PROP_RE = /\bpublic\s+([A-Za-z_][A-Za-z0-9_]*(?:<[^>]*>)?(?:\[\])?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*get;/g

const BASE_PROPS = ['DriveCode', 'DriveType', 'ReMark', 'CycleTime']

/** DriveList.json 的 ConfigClassName 与驱动实际读取的配置类不一致的例外 */
const CLASS_OVERRIDE = { TestSimulator: 'SimConfig' }

function parseFile(text, out) {
  const classes = []
  CLASS_RE.lastIndex = 0
  let m
  while ((m = CLASS_RE.exec(text)) !== null) {
    classes.push({ name: m[1], base: m[2] || null, at: m.index })
  }
  classes.forEach((c, i) => {
    const block = text.slice(c.at, i + 1 < classes.length ? classes[i + 1].at : text.length)
    const props = new Map()
    PROP_RE.lastIndex = 0
    let p
    while ((p = PROP_RE.exec(block)) !== null) {
      props.set(p[2], p[1])
    }
    if (!out.has(c.name)) out.set(c.name, { name: c.name, base: c.base, props })
  })
}

let cache = null

export function classTable() {
  if (cache) return cache
  cache = new Map()
  const dirs = [
    path.join(REPO, 'BetterIOT.Common', 'DriveConfig'),
    path.join(REPO, 'BetterIOT.Common', 'Base')
  ]
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue
    fs.readdirSync(dir).filter((f) => f.endsWith('.cs')).forEach((f) => parseFile(fs.readFileSync(path.join(dir, f), 'utf8'), cache))
  }
  const testDrive = path.join(REPO, 'Drive', 'TestDrive', 'Program.cs')
  if (fs.existsSync(testDrive)) parseFile(fs.readFileSync(testDrive, 'utf8'), cache)
  return cache
}

function allProps(table, className, seen = new Set()) {
  const cls = table.get(className)
  if (!cls || seen.has(className)) return { props: new Map(), collections: [] }
  seen.add(className)
  const parent = cls.base ? allProps(table, cls.base, seen) : { props: new Map(), collections: [] }
  const props = new Map(parent.props)
  const collections = parent.collections.slice()
  cls.props.forEach((type, name) => {
    if (BASE_PROPS.indexOf(name) >= 0) return
    props.set(name, type)
    const item = /^IEnumerable<([^>]+)>$/.exec(type)
    if (item) collections.push({ name, itemType: item[1] })
  })
  return { props, collections }
}

/** 返回 { transport, pointKind, conn: string[], collections: [{name,itemType}] } */
export function contractOf(driveType, configClassName) {
  const table = classTable()
  const className = CLASS_OVERRIDE[driveType] || configClassName
  const { props, collections } = allProps(table, className)
  const names = Array.from(props.keys())

  let transport = 'none'
  if (names.indexOf('OPCUATCPPath') >= 0) transport = 'opcua'
  else if (names.indexOf('SocketPort') >= 0) transport = 'socket'
  else if (names.indexOf('PortName') >= 0 || names.indexOf('BaudRate') >= 0) transport = 'serial'
  else if (names.indexOf('IP') >= 0 || names.indexOf('Port') >= 0) transport = 'net'

  let pointKind = 'none'
  const has = (n) => collections.find((c) => c.name === n)
  if (has('Nodes')) pointKind = 'nodes'
  else if (has('Tags')) pointKind = 'tags'
  else if (has('Commands')) {
    const cmd = has('Commands')
    const item = table.get(cmd.itemType)
    pointKind = item && item.props.has('Results') ? 'modbus' : 'dlt645'
  } else if (has('Results')) pointKind = 'results'

  return { transport, pointKind, conn: names, collections: collections.map((c) => c.name) }
}

let driveCache = null
/** DriveType -> 契约 */
export function driveContracts() {
  if (driveCache) return driveCache
  const list = JSON.parse(fs.readFileSync(path.join(REPO, 'BetterIOT.Service', 'DriveList.json'), 'utf8').replace(/^\uFEFF/, ''))
  driveCache = new Map()
  list.forEach((d) => driveCache.set(d.DriveType, contractOf(d.DriveType, d.ConfigClassName)))
  return driveCache
}
