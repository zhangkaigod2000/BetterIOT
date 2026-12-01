<template>
  <IconSprite />

  <aside class="app-nav">
    <div class="brand">
      <Icon name="brand" extra="ic-brand" />
      <div class="brand-txt">
        <strong>BetterIOT</strong>
        <span>{{ tr('边缘网关配置端', 'Edge Gateway Console') }}</span>
      </div>
    </div>

    <nav class="nav" :aria-label="tr('主导航', 'Main navigation')">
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
        <span>{{ tr(n.label, n.labelEn) }}</span>
      </RouterLink>
    </nav>

    <div class="nav-foot">
      <div class="nav-kv"><span>{{ tr('服务版本', 'Service version') }}</span><b class="mono">v1.0.1 · .NET 8</b></div>
      <div class="nav-kv"><span>{{ tr('接口', 'API') }}</span><b class="mono">{{ apiBase || tr('同源 /api', 'same-origin /api') }}</b></div>
      <div class="nav-kv">
        <span>{{ tr('界面语言', 'Language') }}</span>
        <span class="seg lang-seg" data-test="lang-switch">
          <button type="button" :class="{ active: !isEn() }" data-test="lang-zh" @click="pickLang('zh')">中文</button>
          <button type="button" :class="{ active: isEn() }" data-test="lang-en" @click="pickLang('en')">EN</button>
        </span>
      </div>
    </div>
  </aside>

  <main class="app-content">
    <header class="topbar">
      <div class="topbar-title">
        <h1 id="view-title">{{ titles.title }}</h1>
        <p id="view-sub">{{ titles.sub }}</p>
      </div>
      <div class="topbar-tools">
        <form class="row" style="gap:6px" v-if="authBlocked" data-test="apikey-form" @submit.prevent="applyKey">
          <input
            class="input mono" style="width:190px" type="password"
            data-test="api-key" v-model="keyInput" :placeholder="tr('该网关已启用 X-API-Key', 'This gateway requires X-API-Key')" :aria-label="tr('API Key', 'API Key')"
          >
          <button class="btn primary" type="submit" data-test="api-key-apply">{{ tr('连接', 'Connect') }}</button>
        </form>
        <div class="seg lang-seg lang-top" data-test="lang-switch-top">
          <button type="button" :class="{ active: !isEn() }" data-test="lang-zh-top" @click="pickLang('zh')">中文</button>
          <button type="button" :class="{ active: isEn() }" data-test="lang-en-top" @click="pickLang('en')">EN</button>
        </div>
        <div class="gw-chip">
          <Icon name="server" />
          <div>
            <b class="mono">EDGE-01</b>
            <span class="mono">{{ webUrl }}</span>
          </div>
        </div>
        <div class="svc-cluster" id="svc-cluster" :title="tr('服务开关状态', 'Service switch status')">
          <span
            v-for="s in services"
            :key="s.key"
            class="svc"
            :class="s.on ? 'on' : 'off'"
            :data-service="s.key"
          ><span class="dot" :class="s.on ? 'ok' : ''"></span>{{ s.label }}</span>
        </div>
        <button class="btn ghost" id="btn-refresh" type="button" data-test="refresh" @click="refresh">
          <Icon name="refresh" /><span>{{ tr('刷新状态', 'Refresh status') }}</span>
        </button>
      </div>
    </header>

    <div id="view" class="view">
      <RouterView v-slot="{ Component }">
        <component :is="Component" />
      </RouterView>
    </div>

    <footer class="page-foot">
      <span>{{ tr('BetterIOT · 工业设备数据采集边缘网关 — Web 配置端（Vue 3，数据来自 BetterIOT.Service 接口）', 'BetterIOT · Industrial data acquisition edge gateway — Web console (Vue 3, data served by BetterIOT.Service)') }}</span>
      <span class="mono">GET /api/devices · PUT /api/devices/{code} · GET /api/status · GET /api/data · GET /api/events</span>
    </footer>
  </main>

  <ToastHost />
  <AssistantWidget />
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import IconSprite from './components/IconSprite.vue'
import Icon from './components/Icon.vue'
import ToastHost from './components/ToastHost.vue'
import AssistantWidget from './components/AssistantWidget.vue'
import { api } from './api/client'
import { actions, state, startPolling, toast } from './store/appStore'
import { isEn, setLang, tr } from './i18n/locale'
import { applyPageTitle, pageTitles } from './router'

const NAV = [
  { key: 'overview', label: '总览', labelEn: 'Overview', icon: 'dashboard', to: '/overview' },
  { key: 'devices', label: '设备管理', labelEn: 'Devices', icon: 'cpu', to: '/devices' },
  { key: 'points', label: '点位配置', labelEn: 'Data Points', icon: 'list', to: '/points' },
  { key: 'drives', label: '驱动与协议库', labelEn: 'Drivers', icon: 'layers', to: '/drives' },
  { key: 'settings', label: '系统参数', labelEn: 'System Settings', icon: 'sliders', to: '/settings' },
  { key: 'data', label: '数据与告警', labelEn: 'Data & Alerts', icon: 'activity', to: '/data' },
  { key: 'mcp', label: 'MCP 配置', labelEn: 'MCP Settings', icon: 'terminal', to: '/mcp' }
]

const route = useRoute()
const apiBase = api.base
const titles = computed(() => pageTitles(route.meta))
const webUrl = computed(() => (state.config && state.config.WebUrl) || 'http://127.0.0.1:5080')

//切换界面语言：写进本机浏览器，并重新生成浏览器标题；后端文本按新的 Accept-Language 重新取
function pickLang(next) {
  if (next === (isEn() ? 'en' : 'zh')) return
  setLang(next)
  applyPageTitle(route.name)
  actions.reloadLocalized()
}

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
    toast('ok', tr('状态已刷新', 'Status refreshed'), tr(`运行中的驱动 ${st.runningDrives.length} 个，本地待上报 ${st.pendingRows} 条`, `${st.runningDrives.length} drivers running, ${st.pendingRows} rows waiting to be reported`))
  } catch (e) {
    toast('err', tr('状态获取失败', 'Status unavailable'), e.message)
  }
}

/* 网关已设置 WebApiKey 时，首次打开页面所有 /api/* 都会 401，
   这里给出一次输入密钥的入口；密钥保存在本机浏览器，之后刷新不用再输。 */
const authBlocked = ref(false)
const keyInput = ref('')

async function applyKey() {
  api.apiKey.set(String(keyInput.value || '').trim())
  try {
    //首屏失败时各视图的 onMounted 已经执行过且不会重试，这里必须把设备清单、驱动清单与 MCP/助手状态一起补齐，
    //否则输入正确密钥后总览的「采集点位总数」、驱动状态表和 MCP 配置页仍然是空的。
    await Promise.all([actions.loadStatus(), actions.loadConfig(), actions.loadDevices(), actions.loadDrives(), actions.loadAssistantStatus(), actions.loadMcpStatus(), actions.loadMcpTools()])
    authBlocked.value = false
    toast('ok', tr('已连接主服务', 'Connected to the gateway'), tr('API Key 已保存在本机浏览器，刷新页面无需重新输入', 'The API key is stored in this browser; you will not be asked again after a refresh'))
  } catch (e) {
    if (e && e.status === 401) toast('err', tr('API Key 不正确', 'Wrong API key'), tr('请重新输入', 'Please try again'))
    else toast('err', tr('无法连接主服务', 'Cannot reach the gateway'), e.message)
  }
}

let stop = null
onMounted(async () => {
  try {
    await Promise.all([actions.loadStatus(), actions.loadConfig()])
  } catch (e) {
    if (e && e.status === 401) authBlocked.value = true
    toast('err', tr('无法连接主服务', 'Cannot reach the gateway'), e.message)
  }
  stop = startPolling(5000, actions.loadStatus)
})
onUnmounted(() => { if (stop) stop() })
</script>
