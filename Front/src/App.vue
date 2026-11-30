<template>
  <IconSprite />

  <aside class="app-nav">
    <div class="brand">
      <Icon name="brand" extra="ic-brand" />
      <div class="brand-txt">
        <strong>BetterIOT</strong>
        <span>边缘网关配置端</span>
      </div>
    </div>

    <nav class="nav" aria-label="主导航">
      <RouterLink
        v-for="n in NAV"
        :key="n.key"
        :to="n.to"
        class="nav-item"
        :class="{ active: isActive(n) }"
        :data-nav="n.key"
        :aria-current="isActive(n) ? 'page' : undefined"
      >
        <Icon :name="n.icon" />
        <span>{{ n.label }}</span>
      </RouterLink>
    </nav>

    <div class="nav-foot">
      <div class="nav-kv"><span>服务版本</span><b class="mono">v1.0.1 · .NET 8</b></div>
      <div class="nav-kv"><span>接口</span><b class="mono">{{ apiBase || '同源 /api' }}</b></div>
    </div>
  </aside>

  <main class="app-content">
    <header class="topbar">
      <div class="topbar-title">
        <h1 id="view-title">{{ title }}</h1>
        <p id="view-sub">{{ subtitle }}</p>
      </div>
      <div class="topbar-tools">
        <form class="row" style="gap:6px" v-if="authBlocked" data-test="apikey-form" @submit.prevent="applyKey">
          <input
            class="input mono" style="width:190px" type="password"
            data-test="api-key" v-model="keyInput" placeholder="该网关已启用 X-API-Key" aria-label="API Key"
          >
          <button class="btn primary" type="submit" data-test="api-key-apply">连接</button>
        </form>
        <div class="gw-chip">
          <Icon name="server" />
          <div>
            <b class="mono">EDGE-01</b>
            <span class="mono">{{ webUrl }}</span>
          </div>
        </div>
        <div class="svc-cluster" id="svc-cluster" title="服务开关状态">
          <span
            v-for="s in services"
            :key="s.key"
            class="svc"
            :class="s.on ? 'on' : 'off'"
            :data-service="s.key"
          ><span class="dot" :class="s.on ? 'ok' : ''"></span>{{ s.label }}</span>
        </div>
        <button class="btn ghost" id="btn-refresh" type="button" data-test="refresh" @click="refresh">
          <Icon name="refresh" /><span>刷新状态</span>
        </button>
      </div>
    </header>

    <div id="view" class="view">
      <RouterView v-slot="{ Component }">
        <component :is="Component" />
      </RouterView>
    </div>

    <footer class="page-foot">
      <span>BetterIOT · 工业设备数据采集边缘网关 — Web 配置端（Vue 3，数据来自 BetterIOT.Service 接口）</span>
      <span class="mono">GET /api/devices · PUT /api/devices/{code} · GET /api/status · GET /api/data · GET /api/events</span>
    </footer>
  </main>

  <ToastHost />
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import IconSprite from './components/IconSprite.vue'
import Icon from './components/Icon.vue'
import ToastHost from './components/ToastHost.vue'
import { api } from './api/client'
import { actions, state, startPolling, toast } from './store/appStore'

const NAV = [
  { key: 'overview', label: '总览', icon: 'dashboard', to: '/overview' },
  { key: 'devices', label: '设备管理', icon: 'cpu', to: '/devices' },
  { key: 'points', label: '点位配置', icon: 'list', to: '/points' },
  { key: 'drives', label: '驱动与协议库', icon: 'layers', to: '/drives' },
  { key: 'settings', label: '系统参数', icon: 'sliders', to: '/settings' },
  { key: 'data', label: '数据与告警', icon: 'activity', to: '/data' }
]

const route = useRoute()
const apiBase = api.base
const title = computed(() => (route.meta && route.meta.title) || '总览')
const subtitle = computed(() => (route.meta && route.meta.sub) || '')
const webUrl = computed(() => (state.config && state.config.WebUrl) || 'http://127.0.0.1:5080')

function isActive(n) {
  return route.name === n.key || (route.path === '/' && n.key === 'overview')
}

const services = computed(() => {
  const st = state.status || {}
  return [
    { key: 'mqtt', label: 'MQTT', on: !!st.mqttEnable },
    { key: 'influx', label: 'InfluxDB', on: !!st.influxEnable },
    { key: 'udp', label: 'UDP ' + (st.udpPort || ''), on: !!st.udpEnable },
    { key: 'apikey', label: 'API Key', on: !!(state.config && state.config.WebApiKey) }
  ]
})

async function refresh() {
  try {
    const st = await actions.loadStatus()
    toast('ok', '状态已刷新', `运行中的驱动 ${st.runningDrives.length} 个，本地待上报 ${st.pendingRows} 条`)
  } catch (e) {
    toast('err', '状态获取失败', e.message)
  }
}

/* 网关已设置 WebApiKey 时，首次打开页面所有 /api/* 都会 401，
   这里给出一次输入密钥的入口；密钥保存在本机浏览器，之后刷新不用再输。 */
const authBlocked = ref(false)
const keyInput = ref('')

async function applyKey() {
  api.apiKey.set(String(keyInput.value || '').trim())
  try {
    //首屏失败时各视图的 onMounted 已经执行过且不会重试，这里必须把设备清单与驱动清单一起补齐，
    //否则输入正确密钥后总览的「采集点位总数」与驱动状态表仍然是空的。
    await Promise.all([actions.loadStatus(), actions.loadConfig(), actions.loadDevices(), actions.loadDrives()])
    authBlocked.value = false
    toast('ok', '已连接主服务', 'API Key 已保存在本机浏览器，刷新页面无需重新输入')
  } catch (e) {
    if (e && e.status === 401) toast('err', 'API Key 不正确', '请重新输入')
    else toast('err', '无法连接主服务', e.message)
  }
}

let stop = null
onMounted(async () => {
  try {
    await Promise.all([actions.loadStatus(), actions.loadConfig()])
  } catch (e) {
    if (e && e.status === 401) authBlocked.value = true
    toast('err', '无法连接主服务', e.message)
  }
  stop = startPolling(5000, actions.loadStatus)
})
onUnmounted(() => { if (stop) stop() })
</script>
