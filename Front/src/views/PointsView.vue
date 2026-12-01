<template>
  <section class="stack" data-view="points">
    <div class="card">
      <!-- ===== 设备选择与点位表操作 ===== -->
      <div class="toolbar">
        <label class="tbl-sub" for="pt-dev">{{ tr('设备', 'Device') }}</label>
        <select
          id="pt-dev" class="input mono" data-test="device-select" style="max-width:220px"
          :value="code" @change="selectDevice($event.target.value)"
        >
          <option value="">{{ tr('— 选择设备 —', '— Select a device —') }}</option>
          <option v-for="c in deviceCodes" :key="c" :value="c">{{ c }}</option>
        </select>
        <template v-if="device">
          <span class="tag">{{ metaName(device.DriveType) }}</span>
          <span class="tag" :class="transportClass">{{ transportText }}</span>
          <span class="tbl-sub mono">{{ tr(`周期 ${device.CycleTime} ms · ${schema.label}`, `Cycle ${device.CycleTime} ms · ${schema.label}`) }}</span>
        </template>
        <span class="spacer"></span>
        <button
          v-if="device && kind !== 'none'" class="btn sm ghost" type="button"
          data-test="add-point" @click="addRow"
        >
          <Icon name="plus" extra="ic-sm" /><span>{{ tr('新增点位', 'Add point') }}</span>
        </button>
        <button
          v-if="device" class="btn sm primary" type="button" data-test="save-points"
          :disabled="saving" @click="saveAll"
        >
          <Icon name="check" /><span>{{ tr('保存设备配置', 'Save device configuration') }}</span>
        </button>
      </div>

      <!-- ===== 加载骨架 / 空态 ===== -->
      <div v-if="loading" class="card-bd">
        <div class="skeleton skel-row" v-for="i in 5" :key="i"></div>
      </div>

      <div v-else-if="!device" class="empty" data-test="empty-state">
        <Icon name="cpu" extra="ic-lg" />
        <p>{{ tr('还没有任何设备配置，先创建设备', 'There is no device configuration yet — create a device first') }}</p>
        <button class="btn primary" type="button" @click="router.push({ name: 'devices' })">
          <Icon name="plus" /><span>{{ tr('新增设备', 'Add device') }}</span>
        </button>
      </div>

      <!-- ===== 固定报文协议：无需配置点位 ===== -->
      <div v-else-if="kind === 'none'" class="card-bd">
        <div class="note info">
          <Icon name="info" />
          <div>
            {{ tr(`${schema.label}：`, `${schema.label}:`) }}<span class="mono">{{ device.DriveType }}</span>
            {{ tr('由驱动按固定报文轮询并解析，配置文件中没有 Results / Commands / Tags 数组，因此该设备无需（也不能）在 Web 端配置采集点位。', 'is polled and parsed by the driver with fixed frames; its configuration file has no Results / Commands / Tags array, so this device needs no — and cannot take — acquisition points configured from the Web console.') }}
          </div>
        </div>
      </div>

      <!-- ===== 点位表（列结构按 POINT_SCHEMA[pointKind] 渲染） ===== -->
      <div v-else-if="!rows.length" class="empty" data-test="empty-state">
        <Icon name="list" extra="ic-lg" />
        <p>{{ tr('该设备还没有采集点位', 'This device has no acquisition points yet') }}</p>
        <button class="btn primary" type="button" @click="addRow">
          <Icon name="plus" /><span>{{ tr('新增第一个点位', 'Add the first point') }}</span>
        </button>
      </div>

      <div v-else class="table-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th class="num">#</th>
              <th
                v-for="c in cols" :key="c.key" :class="{ num: c.num }"
                :style="c.w ? { width: c.w } : undefined"
              >{{ c.label }}</th>
              <th class="num">{{ tr('操作', 'Actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, i) in rows" :key="i"
              data-test="point-row" :data-index="i" :class="{ editing: !!row._edit }"
            >
              <td class="num">{{ i + 1 }}</td>
              <td v-for="c in cols" :key="c.key" :class="{ num: c.num, code: !c.num }">
                <template v-if="row._edit">
                  <select
                    v-if="c.type === 'select'" class="input mono" :data-field="c.key"
                    :class="{ perr: hasErr(i, c.key) }" v-model="row[c.key]"
                  >
                    <option v-for="o in c.options" :key="o" :value="o">{{ o }}</option>
                  </select>
                  <input
                    v-else class="input mono" :data-field="c.key"
                    :type="c.type || 'text'" :class="{ perr: hasErr(i, c.key) }"
                    v-model="row[c.key]"
                  >
                  <div class="tbl-sub" v-if="hasErr(i, c.key)">{{ errText(i, c.key) }}</div>
                </template>
                <template v-else>
                  <span v-if="row[c.key] === undefined || row[c.key] === ''" class="tbl-sub">—</span>
                  <template v-else>{{ row[c.key] }}</template>
                </template>
              </td>
              <td class="acts">
                <button
                  v-if="row._edit" class="btn sm primary" type="button"
                  data-test="row-save" :data-index="i" @click="saveRow(i)"
                >
                  <Icon name="check" extra="ic-sm" /><span>{{ tr('确定', 'OK') }}</span>
                </button>
                <button
                  v-if="row._edit" class="btn sm ghost" type="button"
                  data-test="row-cancel" :data-index="i" @click="cancelRow(i)"
                >{{ tr('取消', 'Cancel') }}</button>
                <button
                  v-else class="btn sm ghost" type="button"
                  data-test="row-edit" :data-index="i" @click="editRow(i)"
                >
                  <Icon name="edit" extra="ic-sm" /><span>{{ tr('编辑', 'Edit') }}</span>
                </button>
                <button class="btn sm danger" type="button" data-test="row-del" :data-index="i" @click="delRow(i)">
                  <Icon name="trash" extra="ic-sm" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ===== 配置预览与字段说明 ===== -->
    <div class="grid grid-2" v-if="device">
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="file-code" />{{ tr('生成的配置文件预览', 'Generated configuration preview') }}</h2>
          <span class="sub mono">DriveConfig/{{ code }}.json</span>
        </div>
        <div class="card-bd">
          <pre class="code-view" data-test="json-preview" v-html="previewHtml"></pre>
          <div class="row" style="margin-top:12px">
            <button class="btn sm ghost" type="button" data-test="copy-json" @click="copyJson">
              <Icon name="copy" extra="ic-sm" /><span>{{ tr('复制 JSON', 'Copy JSON') }}</span>
            </button>
            <span class="tbl-sub">{{ tr(`保存即 PUT /api/devices/${code}`, `Saving sends PUT /api/devices/${code}`) }}</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-hd"><h2><Icon name="info" />{{ tr('字段说明', 'Field reference') }}</h2></div>
        <div class="card-bd">
          <div class="note">
            <Icon name="alert" />
            <div>
              {{ tr('保存后服务端会', 'After saving, the server will') }} <b>{{ tr('停止并重新启动', 'stop and restart') }}</b> {{ tr('该设备的驱动进程，使新点位立即生效；采集周期低于 100ms 会被回落到 1000ms。', 'the driver process of this device so the new points take effect immediately; a polling cycle below 100ms falls back to 1000ms.') }}
            </div>
          </div>
          <div class="tbl-sub" style="margin-top:12px">
            {{ tr('DataType 支持：', 'DataType supports:') }}{{ DATA_TYPES.join(' / ') }}{{ tr('；Format 为输出格式化（F0-F4 表示保留的小数位，留空即原值上报）。上报地址 Address 即 MQTT 报文与 InfluxDB measurement 中的字段名。ModBusRTU 的 Expressions 是寄存器换算表达式（如 ', '; Format controls the output format (F0-F4 are the decimals kept; leaving it empty reports the raw value). The report address Address is the field name used in MQTT payloads and InfluxDB measurements. For ModBusRTU, Expressions is the register conversion expression (e.g. ') }}<span class="mono">[0]/10.0</span>{{ tr('），DLT645 的 DataAddress 为数据标识（如 ', '), and for DLT645 DataAddress is the data identifier (e.g. ') }}<span class="mono">00000000</span>{{ tr(' 正向有功总电能）。', ' total positive active energy).') }}
          </div>
          <div class="row" style="margin-top:16px">
            <button class="btn ghost" type="button" @click="router.push({ name: 'devices' })">
              <Icon name="cpu" /><span>{{ tr('返回设备管理', 'Back to device management') }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import { actions, driveMeta, state, toast } from '../store/appStore'
import {
  DATA_TYPES, POINT_SCHEMA, buildDeviceConfig, readDeviceModel,
  pointKindOf, transportOf, validatePointRow
} from '../domain/pointSchema'
import { escapeHtml } from '../domain/format'
import { tr } from '../i18n/locale'

const route = useRoute()
const router = useRouter()

const code = ref('')
const rows = ref([])
const errors = ref({})
const saving = ref(false)

const deviceCodes = computed(() => state.devices.map((d) => d.DriveCode))
const device = computed(() => state.devices.find((d) => d.DriveCode === code.value) || null)
const raw = computed(() => (code.value && state.deviceConfigs[code.value]) || null)
const loading = computed(() => !!code.value && !raw.value && !!state.loading['device:' + code.value])

const model = computed(() => (raw.value ? readDeviceModel(raw.value) : null))
const kind = computed(() => (model.value ? model.value.pointKind : pointKindOf(device.value && device.value.DriveType)))
const schema = computed(() => POINT_SCHEMA[kind.value] || POINT_SCHEMA.results)
const cols = computed(() => schema.value.cols)

const transport = computed(() => transportOf(device.value ? device.value.DriveType : ''))
const transportText = computed(() => (transport.value === 'net' ? tr('网络', 'Network') : transport.value === 'serial' ? tr('串口', 'Serial') : tr('内置', 'Built-in')))
const transportClass = computed(() => (transport.value === 'net' ? 'primary' : transport.value === 'serial' ? 'warn' : ''))

function metaName(type) {
  const m = driveMeta(type)
  return m ? m.DriveName : type
}

/* ---------- 行编辑 ---------- */
function editRow(i) {
  rows.value[i]._backup = JSON.parse(JSON.stringify(stripMeta(rows.value[i])))
  rows.value[i]._edit = true
  clearErr(i)
}
function cancelRow(i) {
  const row = rows.value[i]
  if (row._new) {
    rows.value.splice(i, 1)
  } else if (row._backup) {
    rows.value[i] = JSON.parse(JSON.stringify(row._backup))
  } else {
    row._edit = false
  }
  clearErr(i)
}
function delRow(i) {
  rows.value.splice(i, 1)
  // 删除后行号整体前移，错误映射同步平移
  const next = {}
  Object.keys(errors.value).forEach((k) => {
    const idx = Number(k)
    if (idx < i) next[idx] = errors.value[k]
    else if (idx > i) next[idx - 1] = errors.value[k]
  })
  errors.value = next
}
function addRow() {
  const blank = {}
  cols.value.forEach((c) => {
    if (c.key === 'DataType') blank[c.key] = 'FLOAT'
    else if (c.key === 'Format') blank[c.key] = ''
    else if (c.key === 'Expressions') blank[c.key] = '[0]'
    else if (c.key === 'GCode') blank[c.key] = '03'
    else if (c.num) blank[c.key] = c.key === 'Len' || c.key === 'ByteCount' ? 4 : 1
    else blank[c.key] = ''
  })
  blank._edit = true
  blank._new = true
  rows.value.push(blank)
}

function saveRow(i) {
  const row = stripMeta(rows.value[i])
  const check = validatePointRow(row, kind.value)
  if (!check.ok) {
    errors.value = Object.assign({}, errors.value, { [i]: check.errors })
    toast('err', tr('点位校验未通过', 'Point validation failed'), Object.values(check.errors)[0])
    return
  }
  row._backup = JSON.parse(JSON.stringify(row))
  rows.value[i] = row
  clearErr(i)
}

function clearErr(i) {
  if (!errors.value[i]) return
  const next = Object.assign({}, errors.value)
  delete next[i]
  errors.value = next
}
function hasErr(i, key) { return !!(errors.value[i] && errors.value[i][key]) }
function errText(i, key) { return (errors.value[i] && errors.value[i][key]) || '' }

function stripMeta(row) {
  const out = {}
  Object.keys(row).forEach((k) => {
    if (k === '_edit' || k === '_new' || k === '_backup') return
    out[k] = row[k]
  })
  return out
}

/* ---------- 保存整份设备配置 ---------- */
function configModel() {
  const m = model.value || {}
  return {
    DriveCode: code.value,
    DriveType: m.DriveType || (device.value && device.value.DriveType) || '',
    ReMark: m.ReMark || (device.value && device.value.ReMark) || '',
    CycleTime: m.CycleTime !== undefined ? m.CycleTime : (device.value && device.value.CycleTime),
    conn: m.conn || {},
    pointKind: kind.value,
    points: rows.value.map(stripMeta)
  }
}

async function saveAll() {
  const errs = {}
  rows.value.forEach((r, i) => {
    const check = validatePointRow(stripMeta(r), kind.value)
    if (!check.ok) {
      errs[i] = check.errors
      r._edit = true
    }
  })
  errors.value = errs
  if (Object.keys(errs).length) {
    toast('err', tr('点位校验未通过', 'Point validation failed'), tr(`${Object.keys(errs).length} 行存在错误，请修正标红的单元格`, `${Object.keys(errs).length} row(s) contain errors — fix the cells highlighted in red`))
    return
  }
  saving.value = true
  try {
    const count = rows.value.length
    await actions.saveDevice(code.value, buildDeviceConfig(configModel()))
    await actions.loadDevice(code.value)
    reloadRows()
    toast('ok', tr('点位已保存', 'Points saved'), tr(`${code.value} · ${count} 个点位，驱动已重启`, `${code.value} · ${count} points saved, the driver has been restarted`))
    actions.loadStatus().catch(() => null)
  } catch (e) {
    toast('err', tr('保存失败', 'Save failed'), e.message || String(e))
  } finally {
    saving.value = false
  }
}

/* ---------- JSON 预览 ---------- */
const previewText = computed(() => (raw.value ? JSON.stringify(buildDeviceConfig(configModel()), null, 2) : ''))
const previewHtml = computed(() =>
  escapeHtml(previewText.value)
    .replace(/&quot;([^&]+)&quot;(\s*:)/g, '<span class="k">"$1"</span>$2')
    .replace(/:\s&quot;([^&]*)&quot;/g, ': <span class="s">"$1"</span>')
    .replace(/:\s(-?\d+(?:\.\d+)?)/g, ': <span class="n">$1</span>')
)

async function copyJson() {
  const text = previewText.value
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      toast('ok', tr('已复制到剪贴板', 'Copied to the clipboard'))
      return
    }
  } catch (e) { /* 回退到 execCommand */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
    toast('ok', tr('已复制到剪贴板', 'Copied to the clipboard'))
  } catch (e) {
    toast('err', tr('复制失败', 'Copy failed'), tr('请手动选择 JSON 文本', 'Please select the JSON text manually'))
  }
}

/* ---------- 设备切换与装载 ---------- */
function reloadRows() {
  const m = model.value
  rows.value = ((m && m.points) || []).map((p) => JSON.parse(JSON.stringify(p)))
  errors.value = {}
}

async function loadSelected() {
  if (!code.value) { rows.value = []; return }
  try {
    await actions.loadDevice(code.value)
  } catch (e) {
    toast('err', tr('读取设备配置失败', 'Failed to read the device configuration'), e.message || String(e))
  }
  reloadRows()
}

async function selectDevice(next) {
  if (!next || next === code.value) return
  code.value = next
  await loadSelected()
  if (route.query.code !== next) router.replace({ name: 'points', query: { code: next } })
}

watch(() => route.query.code, (q) => { if (q && q !== code.value) selectDevice(String(q)) })

onMounted(async () => {
  await actions.loadDevices().catch(() => null)
  if (!state.drives.length) actions.loadDrives().catch(() => null)
  const list = deviceCodes.value
  const q = route.query.code ? String(route.query.code) : ''
  code.value = list.indexOf(q) >= 0 ? q : (list[0] || '')
  if (code.value) await loadSelected()
})
</script>

<style scoped>
.perr { border-color: var(--danger) }
.code-view :deep(.k) { color: var(--primary) }
.code-view :deep(.s) { color: var(--warn) }
.code-view :deep(.n) { color: var(--text-sub) }
</style>
