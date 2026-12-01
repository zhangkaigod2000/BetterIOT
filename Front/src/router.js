import { createRouter, createWebHashHistory } from 'vue-router'
import { tr } from './i18n/locale'

// 使用 hash 路由：前端构建产物可以直接放进主服务的 wwwroot，
// 也可以双击 index.html 打开，不依赖服务端 fallback。
// 每个页面的标题与副标题都写了中英两份（title / titleEn，sub / subEn），按当前语言取用。
export const routes = [
  { path: '/', redirect: '/overview' },
  { path: '/overview', name: 'overview', component: () => import('./views/OverviewView.vue'), meta: { title: '总览', titleEn: 'Overview', sub: '采集链路与驱动运行状态', subEn: 'Collection pipeline and driver runtime status' } },
  { path: '/devices', name: 'devices', component: () => import('./views/DevicesView.vue'), meta: { title: '设备管理', titleEn: 'Devices', sub: 'DriveConfig/*.json — 新增、修改、启停设备驱动', subEn: 'DriveConfig/*.json — add, edit, start and stop device drivers' } },
  { path: '/points', name: 'points', component: () => import('./views/PointsView.vue'), meta: { title: '点位配置', titleEn: 'Data Points', sub: '按协议维护 Results / Commands / Tags 采集点位', subEn: 'Maintain Results / Commands / Tags points per protocol' } },
  { path: '/drives', name: 'drives', component: () => import('./views/DrivesView.vue'), meta: { title: '驱动与协议库', titleEn: 'Drivers & Protocol Library', sub: 'DriveList.json — 只读驱动清单', subEn: 'DriveList.json — read-only driver library' } },
  { path: '/settings', name: 'settings', component: () => import('./views/SettingsView.vue'), meta: { title: '系统参数', titleEn: 'System Settings', sub: 'Config.json — MQTT / InfluxDB / UDP 发现 / Web 鉴权', subEn: 'Config.json — MQTT / InfluxDB / UDP discovery / Web auth' } },
  { path: '/data', name: 'data', component: () => import('./views/DataView.vue'), meta: { title: '数据与告警', titleEn: 'Data & Alerts', sub: '实时数据流、本地缓存积压与驱动异常记录', subEn: 'Live data stream, local cache backlog and driver faults' } },
  { path: '/mcp', name: 'mcp', component: () => import('./views/McpView.vue'), meta: { title: 'MCP 配置', titleEn: 'MCP Settings', sub: 'Model Context Protocol 服务 — 启停、工具目录与连通自检', subEn: 'Model Context Protocol service — start/stop, tool catalog and connectivity check' } },
  { path: '/:pathMatch(.*)*', redirect: '/overview' }
]

/** 当前语言下的页面标题与副标题 */
export function pageTitles(meta) {
  const m = meta || {}
  return { title: tr(m.title, m.titleEn), sub: tr(m.sub, m.subEn) }
}

export function appTitle() {
  return tr('BetterIOT 边缘网关 Web 配置端', 'BetterIOT Edge Gateway Web Console')
}

/** 切换语言或切换页面后都要重新写一次文档标题 */
export function applyPageTitle(name) {
  const route = routes.find((r) => r.name === name)
  const t = pageTitles(route && route.meta)
  if (globalThis.document) document.title = (t.title ? t.title + ' · ' : '') + appTitle()
}

/** 路由实例工厂：应用用 hash 历史，测试可用 memory 历史复用同一份路由表与 afterEach */
export function createAppRouter(history) {
  const instance = createRouter({
    history,
    routes
  })

  instance.afterEach((to) => {
    if (globalThis.document) document.body.dataset.page = to.name || 'overview'
    applyPageTitle(to.name)
  })

  return instance
}

const router = createAppRouter(createWebHashHistory())

export default router
