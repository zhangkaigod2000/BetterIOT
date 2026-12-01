<template>
  <section class="stack" data-view="devices">
    <div class="card">
      <!-- ===== 工具栏：搜索 / 状态分段筛选 / 新增设备 ===== -->
      <div class="toolbar">
        <div class="search">
          <Icon name="search" />
          <input
            class="input" type="text" data-test="search"
            v-model="filter.q" :placeholder="tr('搜索设备编号 / 协议 / 描述', 'Search device code / protocol / description')"
          >
        </div>
        <div class="seg">
          <button
            v-for="s in SEGMENTS" :key="s.key" type="button"
            :class="{ active: filter.status === s.key }"
            :data-test="'filter-' + s.key"
            @click="filter.status = s.key"
          >{{ s.label }}</button>
        </div>
        <span class="spacer"></span>
        <span class="tbl-sub mono">GET /api/devices · {{ filtered.length }} / {{ state.devices.length }}</span>
        <button class="btn primary" type="button" data-test="add-device" @click="openDrawer(null)">
          <Icon name="plus" /><span>{{ tr('新增设备', 'Add device') }}</span>
        </button>
      </div>

      <!-- ===== 加载骨架 ===== -->
      <div v-if="loading" class="card-bd">
        <div class="skeleton skel-row" v-for="i in 5" :key="i"></div>
      </div>

      <!-- ===== 设备表格 ===== -->
      <div v-else-if="filtered.length" class="table-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>{{ tr('设备编号 / 描述', 'Device code / description') }}</th><th>{{ tr('协议驱动', 'Protocol driver') }}</th><th>{{ tr('接入', 'Access') }}</th><th>{{ tr('状态', 'Status') }}</th>
              <th class="num">{{ tr('最后心跳', 'Last heartbeat') }}</th><th class="num">{{ tr('周期', 'Cycle') }}</th><th class="num">{{ tr('操作', 'Actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in filtered" :key="d.DriveCode" data-test="device-row" :data-code="d.DriveCode">
              <td class="code">
                <b>{{ d.DriveCode }}</b>
                <div class="tbl-sub">{{ d.ReMark || '' }}</div>
              </td>
              <td>
                {{ metaName(d.DriveType) }}
                <div class="tbl-sub mono">{{ d.DriveType }}</div>
              </td>
              <td><span class="tag" :class="transportClass(d.DriveType)">{{ transportText(d.DriveType) }}</span></td>
              <td>
                <span class="dot" :class="stateOf(d).tone"></span> {{ stateOf(d).text }}
              </td>
              <td class="num">{{ d.LastSeen ? since(d.LastSeen) : '—' }}</td>
              <td class="num">{{ d.CycleTime }} ms</td>
              <td class="acts">
                <button class="btn sm ghost" type="button" data-test="row-edit" :data-code="d.DriveCode" @click="openDrawer(d.DriveCode)">
                  <Icon name="edit" extra="ic-sm" /><span>{{ tr('编辑', 'Edit') }}</span>
                </button>
                <button
                  class="btn sm ghost" type="button" data-test="row-points" :data-code="d.DriveCode"
                  @click="router.push({ name: 'points', query: { code: d.DriveCode } })"
                >
                  <Icon name="list" extra="ic-sm" /><span>{{ tr('点位', 'Points') }}</span>
                </button>
                <button
                  v-if="d.Running" class="btn sm ghost" type="button" data-test="row-stop" :data-code="d.DriveCode"
                  :disabled="!!busy[d.DriveCode]" @click="toggle(d, false)"
                >
                  <Icon name="stop" extra="ic-sm" /><span>{{ tr('停止', 'Stop') }}</span>
                </button>
                <button
                  v-else class="btn sm ghost" type="button" data-test="row-start" :data-code="d.DriveCode"
                  :disabled="!!busy[d.DriveCode]" @click="toggle(d, true)"
                >
                  <Icon name="play" extra="ic-sm" /><span>{{ tr('启动', 'Start') }}</span>
                </button>
                <button class="btn sm danger" type="button" data-test="row-delete" :data-code="d.DriveCode" @click="askDelete(d)">
                  <Icon name="trash" extra="ic-sm" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- ===== 空态 ===== -->
      <div v-else class="empty" data-test="empty-state">
        <Icon name="search" extra="ic-lg" />
        <p>{{ state.devices.length ? tr('没有匹配的设备配置', 'No device config matches the filter') : tr('还没有任何设备配置', 'No device configs yet') }}</p>
        <button class="btn" type="button" @click="openDrawer(null)">
          <Icon name="plus" /><span>{{ tr('新增第一个设备', 'Add your first device') }}</span>
        </button>
      </div>
    </div>

    <div class="note info">
      <Icon name="info" />
      <div>
        {{ tr('设备配置写入', 'Device configs are written to') }} <span class="mono">DriveConfig/{DriveCode}.json</span>{{ tr('，保存后服务端会停止并重新启动该设备的驱动进程；新增设备时只能选择', '; saving stops and restarts the driver process of that device. A new device can only use a DriveType already listed in') }}
        <span class="mono">DriveList.json</span>{{ tr(' 中已有的 DriveType。', '.') }}
      </div>
    </div>

    <!-- ===== 新增 / 编辑设备抽屉 ===== -->
    <DrawerPanel
      :open="drawer.open"
      :title="drawer.code ? tr(`编辑设备 ${drawer.code}`, `Edit device ${drawer.code}`) : tr('新增设备', 'Add device')"
      :subtitle="tr('PUT /api/devices/{code} — 保存后该设备的驱动进程会自动重启', 'PUT /api/devices/{code} — saving automatically restarts the driver process of this device')"
      @close="closeDrawer"
    >
      <div class="form-grid" data-test="device-drawer">
        <div class="field" data-field-wrap="DriveCode" :class="{ err: !!errors.DriveCode }">
          <label>{{ tr('DriveCode 设备编号', 'DriveCode (device code)') }}</label>
          <input
            class="input mono" type="text" data-field="DriveCode"
            v-model="form.DriveCode" :disabled="!!drawer.code" placeholder="CNC-HAAS-02"
          >
          <span class="hint">{{ drawer.code ? tr('设备编号即 DriveConfig 文件名，不可修改', 'The device code is the DriveConfig file name and cannot be changed') : tr('仅允许字母、数字、下划线、连字符', 'Letters, digits, underscores and hyphens only') }}</span>
          <span class="field-err"><Icon name="alert" extra="ic-sm" />{{ errors.DriveCode || tr('仅允许字母、数字、下划线、连字符', 'Letters, digits, underscores and hyphens only') }}</span>
        </div>

        <div class="field" data-field-wrap="DriveType" :class="{ err: !!errors.DriveType }">
          <label>{{ tr('DriveType 采集协议', 'DriveType (acquisition protocol)') }}</label>
          <select class="input mono" data-field="DriveType" v-model="form.DriveType" @change="syncConn">
            <option value="">{{ tr('— 选择驱动 —', '— select a driver —') }}</option>
            <optgroup v-for="g in driveGroups" :key="g.brand" :label="g.brand">
              <option v-for="d in g.items" :key="d.DriveType" :value="d.DriveType">{{ d.DriveName }}</option>
            </optgroup>
          </select>
          <span class="hint">{{ tr('来自 GET /api/drives（DriveList.json）', 'From GET /api/drives (DriveList.json)') }}</span>
          <span class="field-err"><Icon name="alert" extra="ic-sm" />{{ errors.DriveType || tr('必须选择 DriveList.json 中的驱动', 'You must select a driver from DriveList.json') }}</span>
        </div>

        <div class="field span2" data-field-wrap="ReMark" :class="{ err: !!errors.ReMark }">
          <label>{{ tr('ReMark 描述', 'ReMark (description)') }}</label>
          <textarea class="textarea" data-field="ReMark" v-model="form.ReMark" :placeholder="tr('设备用途、产线位置', 'What the device does, where it sits on the line')"></textarea>
          <span class="field-err"><Icon name="alert" extra="ic-sm" />{{ errors.ReMark || tr('不能为空', 'is required') }}</span>
        </div>

        <div class="field" data-field-wrap="CycleTime" :class="{ err: !!errors.CycleTime }">
          <label>{{ tr('CycleTime 采集周期 (ms)', 'CycleTime (poll cycle, ms)') }}</label>
          <input class="input mono" type="number" min="100" step="100" data-field="CycleTime" v-model="form.CycleTime">
          <span class="hint">{{ tr('周期小于 100ms 时服务端会回落到 1000ms', 'A cycle below 100ms falls back to 1000ms on the server') }}</span>
          <span class="field-err"><Icon name="alert" extra="ic-sm" />{{ errors.CycleTime || tr('采集周期不能小于 100ms', 'the poll cycle cannot be below 100ms') }}</span>
        </div>

        <div class="span2">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <b style="font-size:13px;color:var(--text-sub)">{{ tr('连接参数', 'Connection parameters') }}</b>
            <span class="tbl-sub">
              <span class="tag" :class="transportClass(form.DriveType)">{{ transportText(form.DriveType) }}</span>
              <span class="mono"> {{ configClass(form.DriveType) }}</span>
            </span>
          </div>
          <div class="form-grid" v-if="connList.length">
            <div
              v-for="f in connList" :key="f.key" class="field"
              :data-field-wrap="'conn.' + f.key" :class="{ err: !!errors['conn.' + f.key] }"
            >
              <label>{{ f.label }}</label>
              <select
                v-if="f.type === 'select'" class="input" :data-field="'conn.' + f.key" v-model="form.conn[f.key]"
              >
                <option v-for="o in f.options" :key="o" :value="o">{{ o }}</option>
              </select>
              <input
                v-else class="input" :class="{ mono: f.mono }"
                :type="f.type || 'text'" :data-field="'conn.' + f.key"
                :placeholder="f.ph || ''" v-model="form.conn[f.key]"
              >
              <span class="hint" v-if="f.hint">{{ f.hint }}</span>
              <span class="field-err"><Icon name="alert" extra="ic-sm" />{{ errors['conn.' + f.key] || tr('不能为空', 'is required') }}</span>
            </div>
          </div>
          <div class="tbl-sub" v-else>{{ tr('该驱动不需要外部连接参数（内置模拟驱动）。', 'This driver needs no external connection parameters (built-in simulator driver).') }}</div>
        </div>
      </div>

      <div class="note info" style="margin-top:8px">
        <Icon name="info" />
        <div>
          {{ tr('配置写入', 'The config is written to') }} <span class="mono">DriveConfig/{{ drawer.code || tr('{编号}', '{code}') }}.json</span>{{ tr('，字段与', 'and its fields match the config class of') }}
          <span class="mono">{{ form.DriveType || tr('所选驱动', 'the selected driver') }}</span>{{ tr(' 对应的配置类一致；点位在保存后到「点位配置」中维护。', '. Data points are maintained on the Data Points page after saving.') }}
        </div>
      </div>

      <template #footer>
        <button class="btn ghost" type="button" data-test="cancel-device" @click="closeDrawer">{{ tr('取消', 'Cancel') }}</button>
        <button
          v-if="drawer.code" class="btn" type="button" data-test="goto-points"
          @click="gotoPoints"
        >
          <Icon name="list" /><span>{{ tr('编辑点位', 'Edit data points') }}</span>
        </button>
        <button class="btn primary" type="button" data-test="save-device" :disabled="saving" @click="save">
          <Icon name="check" /><span>{{ tr('保存并重启驱动', 'Save and restart driver') }}</span>
        </button>
      </template>
    </DrawerPanel>

    <!-- ===== 删除确认 ===== -->
    <ConfirmDialog
      :open="!!deleting"
      :title="tr(`删除设备 ${deleting && deleting.DriveCode || ''}`, `Delete device ${deleting && deleting.DriveCode || ''}`)"
      :text="tr(`将删除 DriveConfig/${deleting && deleting.DriveCode || '{code}'}.json 并停止该设备的驱动进程；本地缓存中已采集的数据不会删除。此操作不可撤销。`, `DriveConfig/${deleting && deleting.DriveCode || '{code}'}.json will be deleted and the driver process of this device stopped. Data already collected in the local cache is not removed. This action cannot be undone.`)"
      :confirm-text="tr('删除并停止驱动', 'Delete and stop driver')"
      :busy="!!deleting && delBusy"
      @cancel="deleting = null"
      @confirm="doDelete"
    />
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import Icon from '../components/Icon.vue'
import DrawerPanel from '../components/DrawerPanel.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import { actions, driveMeta, state, toast } from '../store/appStore'
import { connFields, buildDeviceConfig, readDeviceModel, transportOf, validateDeviceForm } from '../domain/pointSchema'
import { since } from '../domain/format'
import { tr } from '../i18n/locale'

const router = useRouter()
const route = useRoute()

const SEGMENTS = [
  { key: 'all', get label() { return tr('全部', 'All') } },
  { key: 'running', get label() { return tr('运行中', 'Running') } },
  { key: 'silent', get label() { return tr('无心跳', 'No heartbeat') } },
  { key: 'stopped', get label() { return tr('已停止', 'Stopped') } }
]

const filter = reactive({ q: '', status: 'all' })
const busy = reactive({})
const loading = computed(() => !state.devices.length && !!state.loading.devices)

/* ---------- 列表过滤（与原型一致：编号 / 协议 / 描述 全文匹配 + 状态分段） ---------- */
const filtered = computed(() => {
  const q = filter.q.trim().toLowerCase()
  return state.devices.filter((d) => {
    if (filter.status === 'running' && !d.Running) return false
    if (filter.status === 'silent' && !(d.Running && !d.LastSeen)) return false
    if (filter.status === 'stopped' && d.Running) return false
    if (!q) return true
    return ((d.DriveCode || '') + ' ' + (d.DriveType || '') + ' ' + (d.ReMark || '')).toLowerCase().indexOf(q) >= 0
  })
})

function metaName(type) {
  const m = driveMeta(type)
  return m ? m.DriveName : type
}
function configClass(type) {
  const m = driveMeta(type)
  return m ? (m.ConfigClassName || '-') : '-'
}
function transportText(type) {
  const t = transportOf(type)
  return t === 'net' ? tr('网络', 'Network') : (t === 'serial' ? tr('串口', 'Serial') : tr('内置', 'Built-in'))
}
function transportClass(type) {
  const t = transportOf(type)
  return t === 'net' ? 'primary' : (t === 'serial' ? 'warn' : '')
}
function stateOf(d) {
  if (!d.Running) return { tone: '', text: tr('已停止', 'Stopped') }
  return d.LastSeen ? { tone: 'ok', text: tr('在线', 'Online') } : { tone: 'danger', text: tr('无心跳', 'No heartbeat') }
}

async function toggle(d, start) {
  busy[d.DriveCode] = true
  try {
    if (start) await actions.startDevice(d.DriveCode)
    else await actions.stopDevice(d.DriveCode)
    await actions.loadStatus().catch(() => null)
    // 行内的启动/停止按钮取决于 d.Running，必须重新拉取设备列表才会翻转
    await actions.loadDevices().catch(() => null)
  } catch (e) {
    // 409：该设备当前没有可操作的驱动进程
  } finally {
    busy[d.DriveCode] = false
  }
}

/* ---------- 抽屉表单 ---------- */
const drawer = reactive({ open: false, code: '' })
const form = reactive({ DriveCode: '', DriveType: '', ReMark: '', CycleTime: 3000, conn: {} })
const errors = ref({})
const saving = ref(false)

const driveGroups = computed(() => {
  const groups = new Map()
  state.drives.forEach((d) => {
    const brand = d.DriveBrand || 'Other'
    if (!groups.has(brand)) groups.set(brand, [])
    groups.get(brand).push(d)
  })
  return Array.from(groups.keys()).sort().map((brand) => ({ brand, items: groups.get(brand) }))
})

const connList = computed(() => connFields(transportOf(form.DriveType)))

/** 切换协议后按接入方式补齐连接参数默认值 */
function syncConn() {
  const next = {}
  connList.value.forEach((f) => {
    const old = form.conn[f.key]
    if (old !== undefined && old !== null && old !== '') {
      next[f.key] = old
    } else if (f.type === 'select') {
      next[f.key] = f.options[0]
    } else {
      next[f.key] = ''
    }
  })
  form.conn = next
  connList.value.forEach((f) => { delete errors.value['conn.' + f.key] })
}

async function openDrawer(code) {
  errors.value = {}
  drawer.code = code || ''
  if (code) {
    let raw = state.deviceConfigs[code]
    try {
      raw = await actions.loadDevice(code)
    } catch (e) {
      toast('err', tr('读取设备配置失败', 'Failed to read the device config'), e.message || String(e))
    }
    if (!raw) { drawer.code = ''; return }
    const model = readDeviceModel(raw)
    form.DriveCode = model.DriveCode || code
    form.DriveType = model.DriveType || ''
    form.ReMark = model.ReMark || ''
    form.CycleTime = model.CycleTime
    form.conn = Object.assign({}, model.conn)
    syncConn()
  } else {
    form.DriveCode = ''
    form.DriveType = ''
    form.ReMark = ''
    form.CycleTime = 3000
    form.conn = {}
    syncConn()
  }
  drawer.open = true
}

function closeDrawer() {
  drawer.open = false
  drawer.code = ''
}

function gotoPoints() {
  const code = drawer.code
  closeDrawer()
  router.push({ name: 'points', query: { code } })
}

async function save() {
  /* 连接参数与编号/描述一样先 trim：从文档里粘贴的 IP 常带空格，
     带着空白写入 DriveConfig.json 会让驱动连不上却看不出原因 */
  const conn = {}
  Object.keys(form.conn || {}).forEach((k) => {
    const v = form.conn[k]
    conn[k] = typeof v === 'string' ? v.trim() : v
  })
  const model = {
    DriveCode: String(form.DriveCode || '').trim(),
    DriveType: form.DriveType,
    ReMark: String(form.ReMark || '').trim(),
    CycleTime: Number(form.CycleTime),
    conn
  }
  const check = validateDeviceForm(model)
  errors.value = check.errors
  if (!check.ok) {
    return
  }
  saving.value = true
  try {
    await actions.saveDevice(model.DriveCode, buildDeviceConfig(model))
    closeDrawer()
    toast('ok', tr(`已保存 ${model.DriveCode}`, `Saved ${model.DriveCode}`), tr('驱动已自动重启，新配置立即生效', 'The driver has been restarted and the new config is in effect'))
    actions.loadStatus().catch(() => null)
  } catch (e) {
    toast('err', tr(`保存失败（${e.status || 500}）`, `Save failed (${e.status || 500})`), e.message || String(e))
  } finally {
    saving.value = false
  }
}

/* ---------- 删除 ---------- */
const deleting = ref(null)
const delBusy = ref(false)
function askDelete(d) { deleting.value = d }
async function doDelete() {
  const d = deleting.value
  if (!d) return
  delBusy.value = true
  try {
    await actions.deleteDevice(d.DriveCode)
    deleting.value = null
    toast('ok', tr(`已删除 ${d.DriveCode}`, `Deleted ${d.DriveCode}`), tr('该设备的驱动进程已停止', 'The driver process of this device has been stopped'))
    actions.loadStatus().catch(() => null)
  } catch (e) {
    toast('err', tr('删除失败', 'Delete failed'), e.message || String(e))
  } finally {
    delBusy.value = false
  }
}

onMounted(async () => {
  if (!state.drives.length) actions.loadDrives().catch(() => null)
  await actions.loadDevices().catch(() => null)
  // 驱动库「基于此驱动创建设备」跳转过来时预填 DriveType 并直接打开新增抽屉
  const preset = String(route.query.driveType || '')
  if (preset && state.drives.some((d) => d.DriveType === preset)) {
    openDrawer(null)
    form.DriveType = preset
    syncConn()
  }
})
</script>
