/**
 * 测试计划执行记录器。
 *
 * 每条测试计划（BP-xxxxxx）都会记录 pass / fail 与失败原因，
 * 结果写入 tests/results/{category}.json，供汇总报告使用。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setLang } from '../../src/i18n/locale'

/*
 * 测试计划里的断言写的是中文文案（界面文字、相对时间格式、后端错误原文），
 * 而 jsdom 的 navigator.language 默认是 en-US，会把界面切到英文。
 * 三个测试入口都会先 import 本文件，所以在这里把语言固定为中文；
 * 双语本身的验证在 tests/ui/i18n.test.js 里做。
 */
setLang('zh')

const here = path.dirname(fileURLToPath(import.meta.url))
export const RESULTS_DIR = path.join(here, '..', 'results')
export const PLAN_FILE = path.join(here, '..', 'plans', 'test-plan.json')

let cache = null
export function loadPlans() {
  if (cache) return cache
  const raw = fs.readFileSync(PLAN_FILE, 'utf8').replace(/^\uFEFF/, '')
  cache = JSON.parse(raw)
  return cache
}

export function plansOf(predicate) {
  return loadPlans().filter(predicate)
}

export function createRecorder(category) {
  const rows = []
  return {
    record(id, pass, error) {
      rows.push({ id, pass: !!pass, error: pass ? '' : String(error || '').slice(0, 600) })
    },
    get total() { return rows.length },
    get failed() { return rows.filter((r) => !r.pass) },
    flush() {
      if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR, { recursive: true })
      fs.writeFileSync(path.join(RESULTS_DIR, category + '.json'), JSON.stringify(rows))
      return path.join(RESULTS_DIR, category + '.json')
    }
  }
}
