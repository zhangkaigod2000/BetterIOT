import { createRouter, createWebHashHistory } from 'vue-router'

// 使用 hash 路由：前端构建产物可以直接放进主服务的 wwwroot，
// 也可以双击 index.html 打开，不依赖服务端 fallback。
export const routes = [
  { path: '/', redirect: '/overview' },
  { path: '/overview', name: 'overview', component: () => import('./views/OverviewView.vue'), meta: { title: '总览', sub: '采集链路与驱动运行状态' } },
  { path: '/devices', name: 'devices', component: () => import('./views/DevicesView.vue'), meta: { title: '设备管理', sub: 'DriveConfig/*.json — 新增、修改、启停设备驱动' } },
  { path: '/points', name: 'points', component: () => import('./views/PointsView.vue'), meta: { title: '点位配置', sub: '按协议维护 Results / Commands / Tags 采集点位' } },
  { path: '/drives', name: 'drives', component: () => import('./views/DrivesView.vue'), meta: { title: '驱动与协议库', sub: 'DriveList.json — 只读驱动清单' } },
  { path: '/settings', name: 'settings', component: () => import('./views/SettingsView.vue'), meta: { title: '系统参数', sub: 'Config.json — MQTT / InfluxDB / UDP 发现 / Web 鉴权' } },
  { path: '/data', name: 'data', component: () => import('./views/DataView.vue'), meta: { title: '数据与告警', sub: '实时数据流、本地缓存积压与驱动异常记录' } },
  { path: '/:pathMatch(.*)*', redirect: '/overview' }
]

/** 路由实例工厂：应用用 hash 历史，测试可用 memory 历史复用同一份路由表与 afterEach */
export function createAppRouter(history) {
  const instance = createRouter({
    history,
    routes
  })

  instance.afterEach((to) => {
    const meta = to.meta || {}
    document.body.dataset.page = to.name || 'overview'
    document.title = (meta.title ? meta.title + ' · ' : '') + 'BetterIOT 边缘网关 Web 配置端'
  })

  return instance
}

const router = createAppRouter(createWebHashHistory())

export default router
