/**
 * 26000 条 type === 'ui' 测试计划的执行器。
 *
 * 组织方式：按 kind 分组，每个 kind 一个 it()；
 * 数量大或跨页面的 kind（ui.render / ui.search / ui.formFill / ui.formSave）再按 module 拆分，
 * 但每条计划都逐条 record() 到 tests/results/ui.json。
 *
 * 挂载策略：绝不按条挂载。总览按 80 个运行场景各挂载一次；
 * 设备表单的 15012 条 formFill 共用一个已打开的抽屉，通过 DOM 输入事件切换字段值；
 * 设备列表 / 驱动库 / 系统参数 / 数据页各自只挂载一次，用例之间只切换筛选与表单取值。
 */
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { createRecorder, plansOf } from '../helpers/results.js'
import { installBrowserStubs } from './helpers/env.js'
import { routes } from '../../src/router.js'
import {
  runOverviewRender, runOverviewNavigate
} from './helpers/overview.js'
import {
  runDevicesRender, runDevicesSearch, runDevicesFilter, runDevicesRowAction,
  runDevicesDrawerClose, runDevicesFormSave, runDevicesConfirm, runDevicesFormFill, formFillBucket, formFillChunks
} from './helpers/devices.js'
import {
  runPointsSelectDevice, runPointsPointEdit, runPointsRender, runPointsCopyJson, runPointsFormSave
} from './helpers/points.js'
import {
  runDrivesSearch, runDrivesRender, runDrivesRowAction, runDrivesBrandFilter, runDrivesExpand, runDrivesFilter
} from './helpers/drives.js'
import {
  runSettingsFormFill, runSettingsFormSave, runSettingsToggle, runSettingsRender
} from './helpers/settings.js'
import {
  runDataPaginate, runDataSearch, runDataPause, runDataExport, runDataRender
} from './helpers/data.js'
import { runAuthPlans } from './helpers/auth.js'

installBrowserStubs()

const recorder = createRecorder('ui')
const ALL = plansOf((p) => p.type === 'ui')
const done = new Set()
const rec = {
  record(id, pass, error) {
    done.add(id)
    recorder.record(id, pass, error)
  }
}

function ofKind(kind, module) {
  return ALL.filter((p) => p.kind === kind && (module === undefined || p.module === module))
}

beforeAll(async () => {
  installBrowserStubs()
  /* 预先把路由里的懒加载视图解析好，避免成千上万条用例运行期间再走 vite 的模块加载 RPC，
     否则「点击后跳转」这类用例会因为首次加载慢而误判为「路由没有变化」 */
  await Promise.all(
    routes.map((r) => (typeof r.component === 'function' ? r.component() : Promise.resolve()))
  )
})

/* ---------------------------------------------------------------- 1) 总览 */

describe('ui.render — 总览 80 个运行场景', () => {
  it('KPI / 链路节点 / 驱动状态行 / 趋势图', async () => {
    await runOverviewRender(ofKind('ui.render', 'overview'), rec)
  })
})

describe('ui.navigate — 总览跳转', () => {
  it('goto-devices / goto-data 落到目标路由', async () => {
    await runOverviewNavigate(ofKind('ui.navigate', 'overview'), rec)
  })
})

/* ---------------------------------------------------------------- 2) 设备管理 */

describe('ui.render — 设备列表', () => {
  it('8 个设备 × 7 列', async () => {
    await runDevicesRender(ofKind('ui.render', 'devices'), rec)
  })
})

describe('ui.search — 设备列表', () => {
  it('关键字 × 状态筛选的可见行与后端一致', async () => {
    await runDevicesSearch(ofKind('ui.search', 'devices'), rec)
  })
})

describe('ui.filter — 设备状态分段', () => {
  it('all / running / silent / stopped 对每个设备的可见性', async () => {
    await runDevicesFilter(ofKind('ui.filter', 'devices'), rec)
  })
})

describe('ui.rowAction — 行操作', () => {
  it('编辑 / 点位 / 删除 / 启动 / 停止', async () => {
    await runDevicesRowAction(ofKind('ui.rowAction', 'devices'), rec)
    await runDrivesRowAction(ofKind('ui.rowAction', 'drives'), rec)
  })
})

describe('ui.drawerClose — 设备抽屉', () => {
  it('close / cancel / overlay 关闭且不写入配置', async () => {
    await runDevicesDrawerClose(ofKind('ui.drawerClose'), rec)
  })
})

describe('ui.formSave — 设备描述', () => {
  it('PUT /api/devices/{code} 且提示驱动已自动重启', async () => {
    await runDevicesFormSave(ofKind('ui.formSave', 'devices'), rec)
  })
})

describe('ui.confirm — 删除设备', () => {
  it('ok / cancel / close', async () => {
    await runDevicesConfirm(ofKind('ui.confirm'), rec)
  })
})

describe('ui.formFill — 新增设备校验矩阵', () => {
  const pick = (name) => ofKind('ui.formFill', 'devices').filter((p) => formFillBucket(p) === name)
  const chunks = formFillChunks(pick('matrix'), 1200)
  chunks.forEach((ch, i) => {
    it(`编号 × 周期 × 协议矩阵 分片 ${i + 1}/${chunks.length}`, async () => {
      await runDevicesFormFill(ch, rec)
    })
  })
  it('采集周期边界', async () => { await runDevicesFormFill(pick('cycle'), rec) })
  it('网络类 IP 校验', async () => { await runDevicesFormFill(pick('ip'), rec) })
  it('网络类 端口校验', async () => { await runDevicesFormFill(pick('port'), rec) })
  it('串口类 波特率 / 串口名校验', async () => { await runDevicesFormFill(pick('serial'), rec) })
})

/* ---------------------------------------------------------------- 3) 点位配置 */

describe('ui.selectDevice — 点位页定位与切换设备', () => {
  it('?code= 直接定位 + 8×8 切换后列结构随协议变化', async () => {
    await runPointsSelectDevice(ofKind('ui.selectDevice'), rec)
  })
})

describe('ui.pointEdit — 点位列写入与行操作', () => {
  it('新增行校验矩阵 + 现有点位 edit/save/cancel/del', async () => {
    await runPointsPointEdit(ofKind('ui.pointEdit'), rec)
  })
})

describe('ui.render — DriveConfig JSON 预览', () => {
  it('预览与表单内容一致', async () => {
    await runPointsRender(ofKind('ui.render', 'points'), rec)
  })
})

describe('ui.copyJson — 复制 JSON', () => {
  it('写入剪贴板并提示成功', async () => {
    await runPointsCopyJson(ofKind('ui.copyJson'), rec)
  })
})

describe('ui.formSave — 保存整份设备配置', () => {
  it('PUT /api/devices/{code} 且请求体含该协议的点位数组', async () => {
    await runPointsFormSave(ofKind('ui.formSave', 'points'), rec)
  })
})

/* ---------------------------------------------------------------- 4) 驱动与协议库 */

describe('ui.render — 驱动只读明细', () => {
  it('品牌 / 配置类 / 启动文件 / 版本', async () => {
    await runDrivesRender(ofKind('ui.render', 'drives'), rec)
  })
})

describe('ui.search — 驱动库', () => {
  it('45 个驱动 × 30 个关键字的可见性', async () => {
    await runDrivesSearch(ofKind('ui.search', 'drives'), rec)
  })
})

describe('ui.brandFilter — 品牌筛选', () => {
  it('只出现该品牌分组且数量与 DriveList.json 一致', async () => {
    await runDrivesBrandFilter(ofKind('ui.brandFilter'), rec)
  })
})

describe('ui.expand — 品牌分组展开', () => {
  it('summary 点击切换 open', async () => {
    await runDrivesExpand(ofKind('ui.expand'), rec)
  })
})

describe('ui.filter — 驱动库清除筛选', () => {
  it('恢复全部 45 个驱动', async () => {
    await runDrivesFilter(ofKind('ui.filter', 'drives'), rec)
  })
})

/* ---------------------------------------------------------------- 5) 系统参数 */

describe('ui.render — 系统参数回填', () => {
  it('30 次进入页面均正确回填 Config.json', async () => {
    await runSettingsRender(ofKind('ui.render', 'settings'), rec)
  })
})

describe('ui.formFill — 系统参数', () => {
  it('16 个字段取值后的前端校验与保存结论', async () => {
    await runSettingsFormFill(ofKind('ui.formFill', 'settings'), rec)
  })
})

describe('ui.formSave — 系统参数', () => {
  it('WebUrl × WebApiKey 矩阵、开关组合保存、放弃修改', async () => {
    await runSettingsFormSave(ofKind('ui.formSave', 'settings'), rec)
  })
})

describe('ui.toggle — 服务开关', () => {
  it('8 种开关组合的文案与预览同步', async () => {
    await runSettingsToggle(ofKind('ui.toggle'), rec)
  })
})

/* ---------------------------------------------------------------- 6) 数据与告警 */

describe('ui.paginate — 实时数据流翻页', () => {
  it('第 1-34 页（next / prev）页码正确且每页不超过 15 行', async () => {
    await runDataPaginate(ofKind('ui.paginate'), rec)
  })
})

describe('ui.search — 实时数据流', () => {
  it('设备 + 关键字过滤后的每一行都与后端一致', async () => {
    await runDataSearch(ofKind('ui.search', 'data'), rec)
  })
})

describe('ui.pause — 暂停 / 继续实时推送', () => {
  it('12 轮暂停后停止轮询、继续后恢复轮询', async () => {
    /* 只假化挂钟定时器，保留 setImmediate：settle() 靠它让出事件循环 */
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    try {
      await runDataPause(ofKind('ui.pause'), rec, { advance: (ms) => vi.advanceTimersByTime(ms) })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ui.export — 导出 CSV', () => {
  it('文件名 betteriot-data- 前缀、首列 DriveCode、行数与筛选一致', async () => {
    await runDataExport(ofKind('ui.export'), rec)
  })
})

describe('ui.render — 数据行字段完整性与事件级别', () => {
  it('第 1-34 页首行五列非空 + 事件级别过滤', async () => {
    await runDataRender(ofKind('ui.render', 'data'), rec)
  })
})

/* ---------------------------------------------------------------- 7) 鉴权首屏 */

describe('ui.auth — WebApiKey 为空 / 已启用时的 API Key 表单', () => {
  it('未启用鉴权正常渲染；启用鉴权出现表单；正确密钥连接成功；错误密钥保留表单；刷新后密钥持久化；空密钥清除本机保存', async () => {
    await runAuthPlans(ofKind('ui.auth'), rec)
  })
})

/* ---------------------------------------------------------------- 汇总 */

describe('汇总', () => {
  it('全部 26000 条 ui 计划均已执行并记录', () => {
    const missing = ALL.filter((p) => !done.has(p.id))
    missing.forEach((p) => rec.record(p.id, false, '执行器未覆盖该计划'))
    const file = recorder.flush()
    expect(recorder.total, `结果文件 ${file}`).toBe(ALL.length)
    const sample = recorder.failed.slice(0, 30).map((f) => {
      const p = ALL.find((x) => x.id === f.id)
      return `${f.id} [${f.kind || (p && p.kind)}] ${(p && p.goal) || ''} → ${f.error}`
    }).join('\n')
    expect(recorder.failed.length, `失败 ${recorder.failed.length} 条：\n${sample}`).toBe(0)
  })
})
