<template>
  <section class="stack" data-view="overview">
    <!-- ===== KPI：全部由 /api/status 与设备列表派生，随 App 的 5 秒状态轮询自动刷新 ===== -->
    <div class="grid grid-kpi">
      <KpiCard
        label="在线驱动 / 已配置"
        :display="kpiDrives"
        :footer="kpiDrivesFoot"
        :tone="stats.silent.length ? 'warn' : ''"
      />
      <KpiCard
        label="采集点位总数"
        :display="num(stats.points)"
        :footer="stats.devices + ' 个设备 · ' + stats.drives + ' 个可用驱动'"
      />
      <KpiCard
        label="MQTT 上报速率"
        :display="rateNow + '<small>行/分钟</small>'"
        :footer="'Topic ' + (config.Topic_IOTDATA || '未配置')"
        :tone="config.MQTTEnable ? '' : 'danger'"
      />
      <KpiCard
        label="本地缓存积压"
        :display="num(stats.pending)"
        :footer="'缓存总量 ' + num(stats.cached) + ' 行（iot.db）'"
        :tone="stats.pending > 200 ? 'danger' : (stats.pending > 20 ? 'warn' : '')"
      />
    </div>

    <!-- ===== 采集链路健康 ===== -->
    <div class="card">
      <div class="card-hd">
        <h2><Icon name="network" />采集链路健康</h2>
        <span class="sub mono">serverTime {{ fmtDateTime(status.serverTime) }}</span>
      </div>
      <div class="card-bd"><PipelineFlow :nodes="nodes" /></div>
    </div>

    <!-- ===== 趋势：按 /api/data 返回行的 GTime 分桶统计 ===== -->
    <div class="grid grid-2e">
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="gauge" />近期上报速率</h2>
          <span class="sub">行 / 分钟（GET /api/data 按 GTime 分桶）</span>
        </div>
        <div class="card-bd">
          <TrendChart mode="spark" :values="rateSeries" aria-label="每分钟上报速率趋势" />
          <div class="row" style="justify-content:space-between;margin-top:8px">
            <span class="tbl-sub mono">{{ bucketLabel(-BUCKETS + 1) }}</span>
            <span class="tbl-sub">当前 {{ rateNow }} 行/分钟</span>
            <span class="tbl-sub mono">{{ bucketLabel(0) }}</span>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="database" />未上报积压</h2>
          <span class="sub">每 1 分钟窗口 · 待上报 {{ num(stats.pending) }} 条</span>
        </div>
        <div class="card-bd">
          <TrendChart mode="bars" :values="backlogSeries" aria-label="本地缓存未上报积压" />
          <div class="row" style="justify-content:space-between;margin-top:8px">
            <span class="tbl-sub">窗口峰值 {{ num(backlogPeak) }} 条</span>
            <span class="tbl-sub">断网期间只累积、不丢弃</span>
          </div>
        </div>
      </div>
    </div>

    <!-- ===== 驱动运行状态 + 最近事件 ===== -->
    <div class="grid grid-2">
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="cpu" />驱动运行状态</h2>
          <button class="btn sm ghost" type="button" data-test="goto-devices" @click="router.push({ name: 'devices' })">
            <Icon name="cpu" extra="ic-sm" /><span>设备管理</span>
          </button>
        </div>
        <div v-if="loadingDevices" class="card-bd">
          <div class="skeleton skel-row" v-for="i in 5" :key="i"></div>
        </div>
        <div v-else-if="!state.devices.length" class="empty" data-test="empty-state">
          <Icon name="cpu" extra="ic-lg" />
          <p>还没有任何设备配置，先到设备管理创建设备</p>
          <button class="btn primary" type="button" @click="router.push({ name: 'devices' })">
            <Icon name="plus" /><span>新增设备</span>
          </button>
        </div>
        <div v-else class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>设备编号</th><th>协议驱动</th><th>状态</th>
                <th class="num">最后心跳</th><th class="num">点位</th><th class="num">周期</th><th class="num">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in state.devices" :key="d.DriveCode" data-test="device-row" :data-code="d.DriveCode">
                <td class="code">
                  <b>{{ d.DriveCode }}</b>
                  <div class="tbl-sub">{{ d.ReMark || '' }}</div>
                </td>
                <td>
                  {{ metaName(d.DriveType) }}
                  <div class="tbl-sub mono">{{ d.DriveType }}</div>
                </td>
                <td>
                  <span class="dot" :class="stateOf(d).tone"></span> {{ stateOf(d).text }}
                </td>
                <td class="num">{{ lastSeenOf(d) ? since(lastSeenOf(d)) : '—' }}</td>
                <td class="num">{{ pointCount(state.deviceConfigs[d.DriveCode]) }}</td>
                <td class="num">{{ d.CycleTime }} ms</td>
                <td class="acts">
                  <button
                    class="btn sm ghost" type="button"
                    data-test="row-points" :data-code="d.DriveCode"
                    @click="router.push({ name: 'points', query: { code: d.DriveCode } })"
                  >
                    <Icon name="list" extra="ic-sm" /><span>点位</span>
                  </button>
                  <button
                    v-if="isRunning(d)"
                    class="btn sm ghost" type="button"
                    data-test="row-stop" :data-code="d.DriveCode"
                    :disabled="!!busy[d.DriveCode]"
                    @click="toggle(d, false)"
                  >
                    <Icon name="stop" extra="ic-sm" /><span>停止</span>
                  </button>
                  <button
                    v-else
                    class="btn sm ghost" type="button"
                    data-test="row-start" :data-code="d.DriveCode"
                    :disabled="!!busy[d.DriveCode]"
                    @click="toggle(d, true)"
                  >
                    <Icon name="play" extra="ic-sm" /><span>启动</span>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-hd">
          <h2><Icon name="alert" />最近事件</h2>
          <button class="btn sm ghost" type="button" data-test="goto-data" @click="router.push({ name: 'data' })">
            <span>查看全部</span><Icon name="chevron-right" extra="ic-sm" />
          </button>
        </div>
        <div class="card-bd">
          <EventTimeline :items="state.events.slice(0, 6)" empty-text="暂无事件记录" />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, watch } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import KpiCard from '../components/KpiCard.vue'
import PipelineFlow from '../components/PipelineFlow.vue'
import TrendChart from '../components/TrendChart.vue'
import EventTimeline from '../components/EventTimeline.vue'
import { actions, derivedStats, driveMeta, state } from '../store/appStore'
import { fmtDateTime, num, since } from '../domain/format'

const router = useRouter()
const BUCKETS = 20

const status = computed(() => state.status || {})
const config = computed(() => state.config || {})
const stats = computed(() => derivedStats())
const loadingDevices = computed(() => !state.devices.length && !!state.loading.devices)

const busy = reactive({})

/* ---------- KPI 文案 ---------- */
const kpiDrives = computed(() => stats.value.online + '<small>/ ' + stats.value.devices + '</small>')
const kpiDrivesFoot = computed(() =>
  stats.value.silent.length
    ? stats.value.silent.length + ' 个驱动无心跳，已进入重启退避'
    : '全部驱动有心跳'
)

/* ---------- 采集链路节点状态：无心跳驱动 → bad，服务未启用 → idle ---------- */
const nodes = computed(() => {
  const st = stats.value
  const cfg = config.value
  return [
    {
      icon: 'cpu', title: '现场设备', detail: 'PLC / 仪表 / CNC / 电表',
      value: st.devices + ' 个已配置设备', state: st.running ? '' : 'bad'
    },
    {
      icon: 'terminal', title: '驱动进程', detail: '每设备一个独立进程，按 DriveConfig 拉起',
      value: '运行中 ' + st.running + ' · 静默 ' + st.silent.length, state: st.silent.length ? 'bad' : ''
    },
    {
      icon: 'network', title: 'NetMQ 内部总线', detail: '127.0.0.1:1200 发布 / 1201 订阅',
      value: '心跳设备 ' + st.online + ' 个', state: st.online ? '' : 'bad'
    },
    {
      icon: 'database', title: 'LiteDB 本地缓存', detail: 'iot.db，断网续传',
      value: num(st.cached) + ' 行 · 待上报 ' + num(st.pending), state: st.pending > 200 ? 'bad' : ''
    },
    {
      icon: 'upload', title: 'MQTT 上报',
      detail: (cfg.MQTTerver || '未配置') + ':' + (cfg.MQTTPort || '-') + ' → ' + (cfg.Topic_IOTDATA || '-'),
      value: cfg.MQTTEnable ? rateNow.value + ' 行/分钟' : '未启用', state: cfg.MQTTEnable ? '' : 'idle'
    },
    {
      icon: 'activity', title: 'InfluxDB 时序库',
      detail: (cfg.InfluxOrg || '-') + ' / ' + (cfg.InfluxBucket || '-'),
      value: cfg.InfluxEnable ? '写入正常' : '未启用', state: cfg.InfluxEnable ? '' : 'idle'
    }
  ]
})

/* ---------- 趋势：把 /api/data 的行按 GTime 归入分钟桶 ---------- */
const buckets = computed(() => {
  const rate = new Map()
  const backlog = new Map()
  ;(state.data.rows || []).forEach((r) => {
    const t = new Date(r.gTime).getTime()
    if (!Number.isFinite(t)) return
    const key = Math.floor(t / 60000)
    rate.set(key, (rate.get(key) || 0) + 1)
    if (!r.sended) backlog.set(key, (backlog.get(key) || 0) + 1)
  })
  return { rate, backlog }
})

function seriesOf(map) {
  const end = Math.floor(Date.now() / 60000)
  const out = []
  for (let i = BUCKETS - 1; i >= 0; i--) out.push(map.get(end - i) || 0)
  return out
}

const rateSeries = computed(() => seriesOf(buckets.value.rate))
const backlogSeries = computed(() => seriesOf(buckets.value.backlog))
const backlogPeak = computed(() => Math.max(0, ...backlogSeries.value))
const rateNow = computed(() => buckets.value.rate.get(Math.floor(Date.now() / 60000)) || 0)

function bucketLabel(offset) {
  const d = new Date(Date.now() + offset * 60000)
  const p = (n) => (n < 10 ? '0' + n : '' + n)
  return p(d.getHours()) + ':' + p(d.getMinutes())
}

/* ---------- 驱动运行状态表 ---------- */
function isRunning(d) {
  const running = status.value.runningDrives || []
  return !!d.Running || running.indexOf(d.DriveCode) >= 0
}

function lastSeenOf(d) {
  const online = status.value.online || {}
  return online[d.DriveCode] || d.LastSeen || null
}

function stateOf(d) {
  if (!isRunning(d)) return { tone: '', text: '已停止' }
  return lastSeenOf(d) ? { tone: 'ok', text: '在线' } : { tone: 'danger', text: '运行中·无心跳' }
}

function metaName(type) {
  const m = driveMeta(type)
  return m ? m.DriveName : type
}

/** 与 appStore.derivedStats 相同的计数口径（未导出该内部函数，这里按同一规则统计） */
function pointCount(raw) {
  if (!raw) return 0
  if (raw.Tags || raw.Results) return (raw.Tags || raw.Results).length
  if (raw.Commands) return raw.Commands.reduce((s, c) => s + (c.Results && c.Results.length ? c.Results.length : 1), 0)
  return 0
}

async function toggle(d, start) {
  busy[d.DriveCode] = true
  try {
    if (start) await actions.startDevice(d.DriveCode)
    else await actions.stopDevice(d.DriveCode)
    await actions.loadStatus()
  } catch (e) {
    // 启停被拒绝（例如驱动目录不存在）时只提示，不改变列表
  } finally {
    busy[d.DriveCode] = false
  }
}

/* ---------- 数据装载：状态与系统参数由 App 统一轮询，这里只补设备/配置/数据/事件 ---------- */
async function loadAll() {
  try {
    const devices = await actions.loadDevices()
    await Promise.all(devices.map((d) => actions.loadDevice(d.DriveCode).catch(() => null)))
    await actions.loadData({ limit: 500 })
    await actions.loadEvents({ limit: 6 })
  } catch (e) {
    /* 接口错误由 store.state.error 与顶栏刷新按钮统一反馈 */
  }
}

// 跟随 App 的 5 秒状态轮询刷新趋势与事件（不自行起定时器）
watch(() => state.status, () => {
  actions.loadData({ limit: 500 }).catch(() => null)
  actions.loadEvents({ limit: 6 }).catch(() => null)
})

onMounted(loadAll)
</script>
