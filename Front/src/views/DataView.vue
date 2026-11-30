<template>
  <section class="stack" data-view="data">
    <div class="grid grid-kpi">
      <KpiCard
        label="数据流"
        :display="num(rows.length) + '<small>条可见</small>'"
        :footer="'本地缓存总量 ' + num(meta.cached) + ' 行 / iot.db'"
      />
      <KpiCard
        label="待上报"
        :display="num(meta.pending)"
        footer="断网或 MQTT 变慢时在此观察积压"
        :tone="meta.pending > 20 ? 'warn' : ''"
      />
      <KpiCard
        label="异常事件"
        :display="num(alarm.error) + '<small>错误</small>'"
        :footer="alarm.warn + ' 条告警待确认（事件缓存最近 ' + events.length + ' 条）'"
        :tone="alarm.error ? 'danger' : 'warn'"
      />
      <KpiCard
        label="上报速率"
        :display="num(rate.current) + '<small>行/分钟</small>'"
        :footer="'按 gTime 分钟分桶，近 10 分钟峰值 ' + num(rate.peak) + ' 行/分钟'"
      />
    </div>

    <div class="grid grid-2">
      <!-- 数据流表格 -->
      <div class="card">
        <div class="toolbar">
          <button
            class="btn"
            :class="paused ? 'primary' : 'ghost'"
            type="button"
            data-test="pause-toggle"
            :aria-pressed="paused ? 'true' : 'false'"
            @click="togglePause"
          >
            <Icon :name="paused ? 'play' : 'pause'" /><span>{{ paused ? '继续' : '暂停' }}实时推送</span>
          </button>
          <label class="tbl-sub" for="data-code">设备</label>
          <select
            id="data-code"
            class="input mono"
            style="max-width:180px"
            data-test="device-filter"
            :value="filter.code"
            @change="onCodeChange"
          >
            <option value="all">全部</option>
            <option v-for="c in deviceCodes" :key="c" :value="c">{{ c }}</option>
          </select>
          <div class="search">
            <Icon name="search" />
            <input
              class="input"
              type="search"
              data-test="data-search"
              :value="filter.q"
              placeholder="搜索点位 / 数据代码"
              aria-label="搜索数据"
              @input="onSearchInput"
            />
          </div>
          <span class="spacer"></span>
          <button class="btn sm ghost" type="button" data-test="export-csv" @click="exportCsv">
            <Icon name="download" extra="ic-sm" /><span>导出 CSV</span>
          </button>
        </div>

        <!-- 加载态 -->
        <div v-if="loading && !rows.length" class="card-bd">
          <div v-for="i in 6" :key="i" class="skeleton skel-row"></div>
        </div>

        <!-- 错误态 -->
        <div v-else-if="loadError" class="card-bd">
          <div class="note">
            <Icon name="alert" />
            <div>数据读取失败：{{ loadError }}</div>
          </div>
          <div class="row" style="margin-top:12px">
            <button class="btn" type="button" data-test="retry" @click="refresh">
              <Icon name="refresh" /><span>重试</span>
            </button>
          </div>
        </div>

        <template v-else>
          <div v-if="!rows.length" class="empty" data-test="empty-state">
            <Icon name="activity" extra="ic-lg" />
            <p>没有符合条件的数据行</p>
            <button class="btn" type="button" data-test="clear-filters" @click="clearFilters">清除筛选</button>
          </div>

          <template v-else>
            <div class="table-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>设备编号</th>
                    <th>点位 / 数据代码</th>
                    <th class="num">数值</th>
                    <th class="num">采集时间</th>
                    <th>上报状态</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(r, i) in pageRows" :key="r.id || (page + '-' + i)" data-test="data-row" :data-index="i">
                    <td class="code">{{ r.driveCode }}</td>
                    <td>
                      {{ r.dataName }}
                      <div class="tbl-sub mono">{{ r.dataCode }}</div>
                    </td>
                    <td class="num"><b>{{ r.dataValue }}</b> <span class="tbl-sub">{{ r.unit }}</span></td>
                    <td class="num mono">{{ fmtDateTime(r.gTime) }}</td>
                    <td>
                      <span class="tag" :class="r.sended ? 'ok' : 'warn'">{{ r.sended ? '已上报' : '待上报' }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="pager">
              <span class="mono" data-test="page-info">
                第 {{ page }} / {{ pageCount }} 页 · 每页 {{ PAGE_SIZE }} 条 · 共 {{ rows.length }} 条
              </span>
              <span class="spacer"></span>
              <button class="btn sm ghost" type="button" data-test="prev-page" :disabled="page <= 1" @click="goPage(-1)">上一页</button>
              <button class="btn sm ghost" type="button" data-test="next-page" :disabled="page >= pageCount" @click="goPage(1)">下一页</button>
            </div>
          </template>
        </template>
      </div>

      <!-- 右侧：积压趋势 + 驱动异常 -->
      <div class="stack">
        <div class="card">
          <div class="card-hd">
            <h2><Icon name="database" />积压与补发</h2>
            <span class="sub">每次刷新的待上报采样</span>
          </div>
          <div class="card-bd">
            <TrendChart mode="bars" :values="pendingTrend" aria-label="待上报积压趋势" />
            <div class="row" style="justify-content:space-between;margin-top:8px">
              <span class="tbl-sub">峰值 {{ num(trendPeak) }} 条</span>
              <span class="tbl-sub">当前待上报 {{ num(meta.pending) }} 条</span>
            </div>
            <div class="meter" :class="meterTone" style="margin-top:12px">
              <i :style="{ width: meterWidth }"></i>
            </div>
            <div class="tbl-sub" style="margin-top:6px">阈值 {{ PENDING_LIMIT }} 条；超过时优先排查 MQTT 连通性</div>
          </div>
        </div>

        <div class="card">
          <div class="card-hd">
            <h2><Icon name="alert" />驱动异常与重启退避</h2>
            <span class="sub">退避 1s → 2s → 4s → 8s → 16s → 30s 上限</span>
          </div>
          <div class="card-bd">
            <div class="row" style="justify-content:space-between;margin-bottom:10px">
              <div class="seg" data-test="event-filter">
                <button
                  v-for="s in EVENT_SEGMENTS" :key="s.key" type="button"
                  :class="{ active: eventLevel === s.key }"
                  :data-level="s.key"
                  :aria-pressed="eventLevel === s.key ? 'true' : 'false'"
                  @click="eventLevel = s.key"
                >{{ s.label }}</button>
              </div>
              <span class="tbl-sub mono" data-test="event-count">
                显示 {{ visibleEvents.length }} / {{ events.length }} 条 · 错误 {{ alarm.error }} · 告警 {{ alarm.warn }}
              </span>
            </div>
            <div data-test="event-list">
              <EventTimeline :items="visibleEvents" empty-text="暂无该级别的事件" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import Icon from '../components/Icon.vue'
import KpiCard from '../components/KpiCard.vue'
import TrendChart from '../components/TrendChart.vue'
import EventTimeline from '../components/EventTimeline.vue'
import { actions, state, startPolling, toast } from '../store/appStore'
import { fmtDateTime, num } from '../domain/format'

const PAGE_SIZE = 15
const PENDING_LIMIT = 200
const POLL_MS = 3000
const TREND_POINTS = 24
const EVENT_LIMIT = 50

/* 事件级别筛选：与后端 /api/events 的 level 语义一致（warn 含 error） */
const EVENT_SEGMENTS = [
  { key: 'all', label: '全部' },
  { key: 'warn', label: '告警+错误' },
  { key: 'error', label: '仅错误' }
]

const filter = reactive({ q: '', code: 'all' })
const rows = ref([])
const meta = reactive({ cached: 0, pending: 0 })
const events = ref([])
const eventLevel = ref('all')
const deviceCodes = ref([])
const pendingTrend = ref([])
const page = ref(1)
const paused = ref(false)
const loading = ref(true)
const loadError = ref('')

const pageCount = computed(() => Math.max(1, Math.ceil(rows.value.length / PAGE_SIZE)))
const pageRows = computed(() => rows.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE))

const visibleEvents = computed(() => {
  const list = events.value || []
  if (eventLevel.value === 'error') return list.filter((e) => e.level === 'error')
  if (eventLevel.value === 'warn') return list.filter((e) => e.level === 'warn' || e.level === 'error')
  return list
})

const alarm = computed(() => {
  const list = events.value || []
  return {
    error: list.filter((e) => e.level === 'error').length,
    warn: list.filter((e) => e.level === 'warn').length
  }
})

/** 上报速率：把 /api/data 返回的行按 gTime 做 1 分钟分桶（最近 10 个桶） */
const rate = computed(() => {
  const now = Date.now()
  const buckets = new Array(10).fill(0)
  rows.value.forEach((r) => {
    const t = new Date(r.gTime).getTime()
    if (!Number.isFinite(t)) return
    const idx = 9 - Math.floor((now - t) / 60000)
    if (idx >= 0 && idx < buckets.length) buckets[idx] += 1
  })
  return { buckets, current: buckets[9], peak: Math.max(0, ...buckets) }
})

const trendPeak = computed(() => Math.max(0, ...pendingTrend.value))
const meterWidth = computed(() => Math.min(100, (meta.pending / PENDING_LIMIT) * 100).toFixed(1) + '%')
const meterTone = computed(() => (meta.pending > PENDING_LIMIT ? 'danger' : meta.pending > 20 ? 'warn' : ''))

function mergeCodes(list) {
  const known = new Set(deviceCodes.value)
  list.forEach((r) => {
    if (r.driveCode && !known.has(r.driveCode)) {
      known.add(r.driveCode)
      deviceCodes.value = Array.from(known).sort()
    }
  })
}

/* 设备筛选下拉必须覆盖全部已配置设备，而不只是当前有数据行的设备 */
function mergeConfiguredCodes() {
  const known = new Set(deviceCodes.value)
  state.devices.forEach((d) => {
    if (d.DriveCode && !known.has(d.DriveCode)) known.add(d.DriveCode)
  })
  deviceCodes.value = Array.from(known).sort()
}

async function load(silent) {
  if (!silent) loading.value = true
  loadError.value = ''
  try {
    const res = await actions.loadData({
      limit: 500,
      code: filter.code === 'all' ? '' : filter.code,
      search: filter.q
    })
    rows.value = res.rows || []
    meta.cached = res.cachedRows || 0
    meta.pending = res.pendingRows || 0
    mergeConfiguredCodes()
    mergeCodes(rows.value)
    pendingTrend.value = pendingTrend.value.concat(meta.pending).slice(-TREND_POINTS)
    if (page.value > pageCount.value) page.value = pageCount.value
  } catch (e) {
    loadError.value = e.message || String(e)
  } finally {
    loading.value = false
  }
}

async function loadEvents() {
  try {
    /* 取全部级别，级别筛选在面板内本地完成（语义与 /api/events 的 level 一致） */
    const res = await actions.loadEvents({ level: 'all', limit: EVENT_LIMIT })
    events.value = res.events || []
  } catch (e) {
    events.value = []
  }
}

async function refresh() {
  await load(true)
  await loadEvents()
}

/* 实时推送：默认每 3 秒取一次数据，暂停或离开视图时停止 */
let stop = null
function startLoop() {
  if (stop || paused.value) return
  stop = startPolling(POLL_MS, refresh)
}
function stopLoop() {
  if (stop) {
    stop()
    stop = null
  }
}

function togglePause() {
  paused.value = !paused.value
  if (paused.value) {
    stopLoop()
    toast('info', '已暂停实时推送', '表格数据不再自动刷新')
  } else {
    startLoop()
  }
}

function applyFilter() {
  page.value = 1
  load(false)
}

function onCodeChange(e) {
  filter.code = e.target.value
  applyFilter()
}

function onSearchInput(e) {
  filter.q = e.target.value
  applyFilter()
}

function clearFilters() {
  filter.q = ''
  filter.code = 'all'
  page.value = 1
  load(false)
}

function goPage(delta) {
  const next = page.value + delta
  if (next < 1 || next > pageCount.value) return
  page.value = next
}

function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v)
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

function exportCsv() {
  const head = 'DriveCode,DataName,DataCode,DataValue,Unit,GTime,Sended'
  const body = rows.value.map((r) =>
    [r.driveCode, r.dataName, r.dataCode, r.dataValue, r.unit, fmtDateTime(r.gTime), r.sended ? 1 : 0]
      .map(csvCell)
      .join(',')
  )
  const text = '\uFEFF' + head + '\n' + body.join('\n')
  try {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'betteriot-data-' + new Date().toISOString().slice(0, 10) + '.csv'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  } catch (e) {
    // 无浏览器下载能力的环境（如测试运行时）只提示结果
  }
  toast('ok', '已导出 ' + rows.value.length + ' 行 CSV', '列：DriveCode,DataName,DataCode,DataValue,Unit,GTime,Sended')
}

onMounted(async () => {
  await actions.loadDevices().catch(() => null)
  await load(false)
  await loadEvents()
  startLoop()
})

onUnmounted(stopLoop)
</script>
