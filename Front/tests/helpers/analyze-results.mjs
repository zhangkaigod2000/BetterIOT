import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const plans = JSON.parse(fs.readFileSync(path.join(here, '..', 'plans', 'test-plan.json'), 'utf8').replace(/^\uFEFF/, '')).filter(Boolean)
const res = JSON.parse(fs.readFileSync(path.join(here, '..', 'results', (process.argv[2] || 'unit') + '.json'), 'utf8'))
const byId = new Map(plans.map((p) => [p.id, p]))
const failed = res.filter((r) => !r.pass)
const byKind = {}
failed.forEach((f) => {
  const p = byId.get(f.id)
  const k = p ? p.kind : '?'
  byKind[k] = byKind[k] || { n: 0, samples: [] }
  byKind[k].n++
  if (byKind[k].samples.length < 6) byKind[k].samples.push({ id: f.id, error: f.error, args: p ? p.args : null })
})
console.log('total', res.length, 'failed', failed.length)
for (const [k, v] of Object.entries(byKind)) {
  console.log('\n===', k, v.n)
  v.samples.forEach((s) => {
    const a = { ...(s.args || {}) }
    delete a.round
    console.log(s.id, '|', s.error, '|', JSON.stringify(a).slice(0, 500))
  })
}
