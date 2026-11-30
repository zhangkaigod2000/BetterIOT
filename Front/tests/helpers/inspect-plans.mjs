import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const raw = fs.readFileSync(path.join(here, '..', 'plans', 'test-plan.json'), 'utf8').replace(/^\uFEFF/, '')
const plans = JSON.parse(raw)

const byKind = {}
for (const p of plans) {
  const k = p.kind
  if (!byKind[k]) byKind[k] = { count: 0, modules: {}, argKeys: {}, sample: p }
  byKind[k].count++
  byKind[k].modules[p.module] = (byKind[k].modules[p.module] || 0) + 1
  for (const key of Object.keys(p.args || {})) byKind[k].argKeys[key] = (byKind[k].argKeys[key] || 0) + 1
}

const out = { total: plans.length, kinds: {} }
for (const [k, v] of Object.entries(byKind)) {
  out.kinds[k] = { count: v.count, modules: v.modules, argKeys: v.argKeys, sample: v.sample }
}
fs.writeFileSync(path.join(here, '_kinds.json'), JSON.stringify(out, null, 1))
console.log('total', plans.length, 'kinds', Object.keys(byKind).length)
for (const [k, v] of Object.entries(byKind)) console.log(k, v.count, JSON.stringify(v.modules))
