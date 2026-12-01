<template>
  <section class="stack" data-view="overview">
    <!-- ===== KPI：全部由 /api/status 与设备列表派生，随 App 的 5 秒状态轮询自动刷新 ===== -->
    <div class="grid grid-kpi">
      <KpiCard
        :label="tr('在线驱动 / 已配置', 'Online drivers / configured')"
        :display="kpiDrives"
        :footer="kpiDrivesFoot"
        :tone="stats.silent.length ? 'warn' : ''"
      />
      <KpiCard
        :label="tr('采集点位总数', 'Total data points')"
        :display="num(stats.points)"
        :footer="tr(`${stats.devices} 个设备 · ${stats.drives} 个可用驱动`, `${stats.devices} devices · ${stats.drives} drivers available`)"
      />
      <KpiCard
        :label="tr('MQTT 上报速率', 'MQTT publish rate')"
        :display="rateNow + '<small>' + tr('行/分钟', 'rows/min') + '</small>'"
        :footer="'Topic ' + (config.Topic_IOTDATA || tr('未配置', 'not configured'))"
        :tone="config.MQTTEnable ? '' : 'danger'"
      />
      <KpiCard
        :label="tr('本地缓存积压', 'Local cache backlog')"
        :display="num(stats.pending)"
        :footer="tr(`缓存总量 ${num(stats.cached)} 行（iot.db）`, `${num(stats.cached)} rows cached (iot.db)`)"
        :tone="stats.pending > 200 ? 'danger' : (stats.pending > 20 ? 'warn' : '')"
      />
    </div>

    <!-- ===== 采集链路健康 ===== -->
    <div class="card">
      <div class="card-hd">
        <h2><Icon name="network" />{{ tr('采集链路健康', 'Collection pipeline health') }}</h2>
        <span class="sub mono">serverTime {{ fmtDateTime(status.serverTime) }}</span>
      </div>
      <div class="card-bd"><PipelineFlow :nodes="nodes" /></div>
    </div>

    <!-- ===== 趋势：按 /api/data 返回行的 GTime 分桶统计 ===== -->
    <div class="grid grid-2e">
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="gauge" />{{ tr('近期上报速率', 'Recent publish rate') }}</h2>
          <span class="sub">{{ tr('行 / 分钟（GET /api/data 按 GTime 分桶）', 'rows / minute (bucketed by GTime from GET /api/data)') }}</span>
        </div>
        <div class="card-bd">
          <TrendChart mode="spark" :values="rateSeries" :aria-label="tr('每分钟上报速率趋势', 'Per-minute publish rate trend')" />
          <div class="row" style="justify-content:space-between;margin-top:8px">
            <span class="tbl-sub mono">{{ bucketLabel(-BUCKETS + 1) }}</span>
            <span class="tbl-sub">{{ tr(`当前 ${rateNow} 行/分钟`, `now ${rateNow} rows/min`) }}</span>
            <span class="tbl-sub mono">{{ bucketLabel(0) }}</span>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="database" />{{ tr('未上报积压', 'Unsent backlog') }}</h2>
          <span class="sub">{{ tr(`每 1 分钟窗口 · 待上报 ${num(stats.pending)} 条`, `1-minute windows · ${num(stats.pending)} rows pending`) }}</span>
        </div>
        <div class="card-bd">
          <TrendChart mode="bars" :values="backlogSeries" :aria-label="tr('本地缓存未上报积压', 'Rows held in the local cache awaiting upload')" />
          <div class="row" style="justify-content:space-between;margin-top:8px">
            <span class="tbl-sub">{{ tr(`窗口峰值 ${num(backlogPeak)} 条`, `window peak ${num(backlogPeak)} rows`) }}</span>
            <span class="tbl-sub">{{ tr('断网期间只累积、不丢弃', 'Rows keep accumulating while offline — none are dropped') }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- ===== 驱动运行状态 + 最近事件 ===== -->
    <div class="grid grid-2">
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="cpu" />{{ tr('驱动运行状态', 'Driver runtime status') }}</h2>
          <button class="btn sm ghost" type="button" data-test="goto-devices" @click="router.push({ name: 'devices' })">
            <Icon name="cpu" extra="ic-sm" /><span>{{ tr('设备管理', 'Devices') }}</span>
          </button>
        </div>
        <div v-if="loadingDevices" class="card-bd">
          <div class="skeleton skel-row" v-for="i in 5" :key="i"></div>
        </div>
        <div v-else-if="!state.devices.length" class="empty" data-test="empty-state">
          <Icon name="cpu" extra="ic-lg" />
          <p>{{ tr('还没有任何设备配置，先到设备管理创建设备', 'No devices are configured yet — create one in Devices first') }}</p>
          <button class="btn primary" type="button" @click="router.push({ name: 'devices' })">
            <Icon name="plus" /><span>{{ tr('新增设备', 'Add device') }}</span>
          </button>
        </div>
        <div v-else class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>{{ tr('设备编号', 'Device code') }}</th><th>{{ tr('协议驱动', 'Protocol driver') }}</th><th>{{ tr('状态', 'Status') }}</th>
                <th class="num">{{ tr('最后心跳', 'Last heartbeat') }}</th><th class="num">{{ tr('点位', 'Points') }}</th><th class="num">{{ tr('周期', 'Interval') }}</th><th class="num">{{ tr('操作', 'Actions') }}</th>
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
                    <Icon name="list" extra="ic-sm" /><span>{{ tr('点位', 'Points') }}</span>
                  </button>
                  <button
                    v-if="isRunning(d)"
                    class="btn sm ghost" type="button"
                    data-test="row-stop" :data-code="d.DriveCode"
                    :disabled="!!busy[d.DriveCode]"
                    @click="toggle(d, false)"
                  >
                    <Icon name="stop" extra="ic-sm" /><span>{{ tr('停止', 'Stop') }}</span>
                  </button>
                  <button
                    v-else
                    class="btn sm ghost" type="button"
                    data-test="row-start" :data-code="d.DriveCode"
                    :disabled="!!busy[d.DriveCode]"
                    @click="toggle(d, true)"
                  >
                    <Icon name="play" extra="ic-sm" /><span>{{ tr('启动', 'Start') }}</span>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-hd">
          <h2><Icon name="alert" />{{ tr('最近事件', 'Recent events') }}</h2>
          <button class="btn sm ghost" type="button" data-test="goto-data" @click="router.push({ name: 'data' })">
            <span>{{ tr('查看全部', 'View all') }}</span><Icon name="chevron-right" extra="ic-sm" />
          </button>
        </div>
        <div class="card-bd">
          <EventTimeline :items="state.events.slice(0, 6)" :empty-text="tr('暂无事件记录', 'No events recorded')" />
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
import { tr } from '../i18n/locale'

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
    ? tr(`${stats.value.silent.length} 个驱动无心跳，已进入重启退避`, `${stats.value.silent.length} drivers have no heartbeat and are in restart backoff`)
    : tr('全部驱动有心跳', 'All drivers are heartbeating')
)

/* ---------- 采集链路节点状态：无心跳驱动 → bad，服务未启用 → idle ---------- */
const nodes = computed(() => {
  const st = stats.value
  const cfg = config.value
  return [
    {
      icon: 'cpu', title: tr('现场设备', 'Field devices'), detail: tr('PLC / 仪表 / CNC / 电表', 'PLC / instruments / CNC / power meters'),
      value: tr(`${st.devices} 个已配置设备`, `${st.devices} devices configured`), state: st.running ? '' : 'bad'
    },
    {
      icon: 'terminal', title: tr('驱动进程', 'Driver processes'), detail: tr('每设备一个独立进程，按 DriveConfig 拉起', 'One process per device, started from its DriveConfig'),
      value: tr(`运行中 ${st.running} · 静默 ${st.silent.length}`, `${st.running} running · ${st.silent.length} silent`), state: st.silent.length ? 'bad' : ''
    },
    {
      icon: 'network', title: tr('NetMQ 内部总线', 'NetMQ internal bus'), detail: tr('127.0.0.1:1200 发布 / 1201 订阅', '127.0.0.1:1200 publish / 1201 subscribe'),
      value: tr(`心跳设备 ${st.online} 个`, `${st.online} devices heartbeating`), state: st.online ? '' : 'bad'
    },
    {
      icon: 'database', title: tr('LiteDB 本地缓存', 'LiteDB local cache'), detail: tr('iot.db，断网续传', 'iot.db, replays after the link recovers'),
      value: tr(`${num(st.cached)} 行 · 待上报 ${num(st.pending)}`, `${num(st.cached)} rows · ${num(st.pending)} pending`), state: st.pending > 200 ? 'bad' : ''
    },
    {
      icon: 'upload', title: tr('MQTT 上报', 'MQTT publishing'),
      detail: (cfg.MQTTerver || tr('未配置', 'not configured')) + ':' + (cfg.MQTTPort || '-') + ' → ' + (cfg.Topic_IOTDATA || '-'),
      value: cfg.MQTTEnable ? tr(`${rateNow.value} 行/分钟`, `${rateNow.value} rows/min`) : tr('未启用', 'Not enabled'), state: cfg.MQTTEnable ? '' : 'idle'
    },
    {
      icon: 'activity', title: tr('InfluxDB 时序库', 'InfluxDB time-series store'),
      detail: (cfg.InfluxOrg || '-') + ' / ' + (cfg.InfluxBucket || '-'),
      value: cfg.InfluxEnable ? tr('写入正常', 'Writes healthy') : tr('未启用', 'Not enabled'), state: cfg.InfluxEnable ? '' : 'idle'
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
  if (!isRunning(d)) return { tone: '', text: tr('已停止', 'Stopped') }
  return lastSeenOf(d) ? { tone: 'ok', text: tr('在线', 'Online') } : { tone: 'danger', text: tr('运行中·无心跳', 'Running · no heartbeat') }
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
