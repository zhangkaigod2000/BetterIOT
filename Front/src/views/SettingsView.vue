<template>
  <section class="stack" data-view="settings">
    <div class="note" data-test="restart-note">
      <Icon name="alert" />
      <div>
        {{ tr('MQTT、InfluxDB、UDP 发现等运行参数在 ', 'Runtime parameters such as MQTT, InfluxDB and UDP discovery take effect ') }}<b>{{ tr('重启主服务后生效', 'after the main service is restarted') }}</b>{{ tr('；设备配置（DriveConfig）保存后会自动重启对应驱动，无需重启服务。', '; saving a device configuration (DriveConfig) restarts only that driver, so the service itself does not need to be restarted.') }}
      </div>
    </div>

    <!-- 加载态 -->
    <div v-if="loading" class="card">
      <div class="card-bd">
        <div class="skeleton skel-card" style="margin-bottom:16px"></div>
        <div v-for="i in 5" :key="i" class="skeleton skel-row"></div>
      </div>
    </div>

    <!-- 接口失败 -->
    <div v-else-if="loadError" class="card">
      <div class="card-bd">
        <div class="note">
          <Icon name="alert" />
          <div>{{ tr('Config.json 读取失败：', 'Failed to read Config.json: ') }}{{ loadError }}</div>
        </div>
        <div class="row" style="margin-top:12px">
          <button class="btn" type="button" data-test="retry" @click="load">
            <Icon name="refresh" /><span>{{ tr('重试', 'Retry') }}</span>
          </button>
        </div>
      </div>
    </div>

    <template v-else>
      <div class="grid grid-2e" data-test="config-form">
        <!-- MQTT 上报 -->
        <div class="card">
          <div class="card-hd">
            <h2><Icon name="upload" />{{ tr('MQTT 上报', 'MQTT reporting') }}</h2>
            <span class="sub mono">MQTTEnable / Topic_IOTDATA</span>
          </div>
          <div class="card-bd">
            <SwitchField
              field-key="MQTTEnable"
              :label="tr('启用 MQTT 上报', 'Enable MQTT reporting')"
              :hint="tr('关闭后数据只写本地缓存 iot.db，恢复后按序补发', 'When off, data is only written to the local cache iot.db and retransmitted in order once the link is back')"
              v-model="form.MQTTEnable"
              :error="errors.MQTTEnable"
            />
            <div class="form-grid">
              <InputField
                v-for="f in MQTT_FIELDS"
                :key="f.key"
                :field-key="f.key"
                :label="f.label"
                :type="f.type"
                :ph="f.ph"
                :hint="f.hint"
                :span="f.span"
                :error="errors[f.key]"
                v-model="form[f.key]"
              />
            </div>
            <div class="tbl-sub" style="margin-top:8px">{{ tr('InfluxService 订阅同一主题写库，两条链路互不影响。', 'InfluxService subscribes to the same topic to write the database; the two paths do not affect each other.')}}</div>
          </div>
        </div>

        <!-- InfluxDB 落库 -->
        <div class="card">
          <div class="card-hd">
            <h2><Icon name="database" />{{ tr('InfluxDB 时序库', 'InfluxDB time-series store') }}</h2>
            <span class="sub mono">InfluxEnable / InfluxBucket</span>
          </div>
          <div class="card-bd">
            <SwitchField
              field-key="InfluxEnable"
              :label="tr('启用 InfluxDB 落库', 'Enable InfluxDB persistence')"
              :hint="tr('写入采用有界队列异步批写，失败不阻塞采集', 'Writes are batched asynchronously through a bounded queue; failures never block acquisition')"
              v-model="form.InfluxEnable"
              :error="errors.InfluxEnable"
            />
            <div class="form-grid">
              <InputField
                v-for="f in INFLUX_FIELDS"
                :key="f.key"
                :field-key="f.key"
                :label="f.label"
                :type="f.type"
                :ph="f.ph"
                :hint="f.hint"
                :span="f.span"
                :error="errors[f.key]"
                v-model="form[f.key]"
              />
            </div>
            <div class="row" style="margin-top:10px">
              <span class="tag">{{ tr('Grafana 可直接查询 bucket 做看板', 'Grafana can query this bucket directly to build dashboards') }}</span>
            </div>
          </div>
        </div>

        <!-- UDP 网络发现 -->
        <div class="card">
          <div class="card-hd">
            <h2><Icon name="wifi" />{{ tr('UDP 网络发现', 'UDP network discovery') }}</h2>
            <span class="sub mono">UdpEnable / UdpListenPort</span>
          </div>
          <div class="card-bd">
            <SwitchField
              field-key="UdpEnable"
              :label="tr('启用 UDP 发现服务', 'Enable the UDP discovery service')"
              :hint="tr('端口被占用时只禁用该功能并记录日志，不影响主服务', 'If the port is taken, only this feature is disabled and logged; the main service is unaffected')"
              :model-value="form.UdpEnable"
              :error="errors.UdpEnable"
              @update:model-value="onUdpToggle"
            />
            <InputField
              field-key="UdpListenPort"
              :label="tr('UdpListenPort 监听端口', 'UdpListenPort listening port')"
              type="number"
              :hint="tr('默认 5097；Linux 上 1024 以下为特权端口，需要 root', 'Defaults to 5097; on Linux, ports below 1024 are privileged and need root')"
              :error="errors.UdpListenPort"
              v-model="form.UdpListenPort"
            />
            <div class="tbl-sub">{{ tr('上位机通过广播发现网关，用于中心管理平台批量纳管。', 'Host systems discover this gateway by UDP broadcast, which lets a central platform onboard gateways in bulk.')}}</div>
          </div>
        </div>

        <!-- Web 配置端 -->
        <div class="card">
          <div class="card-hd">
            <h2><Icon name="key" />{{ tr('Web 配置端', 'Web console') }}</h2>
            <span class="sub mono">WebUrl / WebApiKey</span>
          </div>
          <div class="card-bd">
            <InputField
              field-key="WebUrl"
              :label="tr('WebUrl 监听地址', 'WebUrl listening address')"
              :hint="tr('绑定 0.0.0.0 时对外可访问，必须同时设置 WebApiKey', 'Binding 0.0.0.0 exposes the console to the network and requires a WebApiKey as well')"
              :error="errors.WebUrl"
              v-model="form.WebUrl"
            />
            <InputField
              field-key="WebApiKey"
              :label="tr('WebApiKey 访问密钥', 'WebApiKey access key')"
              type="password"
              :ph="tr('留空表示不鉴权（仅适合 127.0.0.1）', 'Leave empty for no authentication (only suitable for 127.0.0.1)')"
              :error="errors.WebApiKey"
              v-model="form.WebApiKey"
            />
            <div class="note" style="margin-top:4px">
              <Icon name="alert" />
              <div v-if="form.WebApiKey">
                {{ tr('已启用鉴权：所有 ', 'Authentication is enabled: every ') }}<span class="mono">/api/*</span>{{ tr(' 请求需携带 ', ' request must carry ') }}<span class="mono">X-API-Key</span>{{ tr('。', '.') }}
              </div>
              <div v-else>
                {{ tr('当前未设置密钥，任何能访问该端口的人都可以改配置、启停驱动，并读到 MQTT 密码与 InfluxDB token。', 'No key is set, so anyone who can reach this port can edit the configuration, start and stop drivers, and read the MQTT password and the InfluxDB token.') }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Config.json 预览 -->
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="file-code" />{{ tr('Config.json 预览', 'Config.json preview') }}</h2>
          <span class="sub mono">PUT /api/config</span>
        </div>
        <div class="card-bd">
          <pre class="code-view" data-test="config-preview" v-html="preview"></pre>
          <div class="row" style="margin-top:16px">
            <button class="btn primary" type="button" data-test="save-config" :disabled="saving" @click="save">
              <Icon name="check" /><span>{{ saving ? tr('保存中…', 'Saving…') : tr('保存 Config.json', 'Save Config.json') }}</span>
            </button>
            <button class="btn ghost" type="button" data-test="reset-config" @click="reset">
              <Icon name="refresh" /><span>{{ tr('放弃修改', 'Discard changes') }}</span>
            </button>
            <span class="spacer"></span>
            <span class="tbl-sub">{{ tr('请求体上限 64 KB', 'Request body limit: 64 KB') }}</span>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed, h, onMounted, reactive, ref } from 'vue'
import Icon from '../components/Icon.vue'
import { actions, state, toast } from '../store/appStore'
import { validateConfig } from '../domain/pointSchema'
import { escapeHtml } from '../domain/format'
import { tr } from '../i18n/locale'

/* 字段定义与 ConfigInfo 的属性名一一对应（store 已把后端 camelCase 归一化为规范名） */
const MQTT_FIELDS = [
  { key: 'MQTTPort', label: 'MQTTPort', type: 'number' },
  { key: 'ClientId', label: 'ClientId' },
  { key: 'MQTTUsr', label: 'MQTTUsr' },
  { key: 'MQTTPsw', label: 'MQTTPsw', type: 'password' },
  { key: 'MQTTerver', get label() { return tr('MQTTerver 服务器地址', 'MQTTerver server address') }, span: true },
  { key: 'Topic_IOTDATA', get label() { return tr('Topic_IOTDATA 上报主题', 'Topic_IOTDATA report topic') }, span: true }
]
const INFLUX_FIELDS = [
  { key: 'InfluxOrg', label: 'InfluxOrg' },
  { key: 'InfluxBucket', label: 'InfluxBucket' },
  { key: 'InfluxUrl', label: 'InfluxUrl', span: true },
  { key: 'InfluxToken', label: 'InfluxToken', type: 'password', span: true }
]
const ALL_KEYS = [
  'MQTTEnable', 'MQTTerver', 'MQTTPort', 'ClientId', 'MQTTUsr', 'MQTTPsw', 'Topic_IOTDATA',
  'InfluxEnable', 'InfluxUrl', 'InfluxToken', 'InfluxOrg', 'InfluxBucket',
  'UdpEnable', 'UdpListenPort', 'WebUrl', 'WebApiKey'
]
const BOOL_KEYS = ['MQTTEnable', 'InfluxEnable', 'UdpEnable']
const NUM_KEYS = ['MQTTPort', 'UdpListenPort']

const form = reactive({})
const errors = reactive({})
const loading = ref(true)
const loadError = ref('')
const saving = ref(false)

/** 文本 / 数字字段：容器带 data-field-wrap，出错时加 .err */
const InputField = {
  props: {
    fieldKey: String,
    label: String,
    modelValue: [String, Number],
    type: { type: String, default: 'text' },
    ph: { type: String, default: '' },
    hint: { type: String, default: '' },
    span: { type: Boolean, default: false },
    error: { type: String, default: '' }
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const id = 'cfg-' + props.fieldKey
    return () =>
      h(
        'div',
        {
          class: ['field', props.span ? 'span2' : '', props.error ? 'err' : ''],
          'data-field-wrap': props.fieldKey
        },
        [
          h('label', { for: id }, props.label),
          h('input', {
            id,
            class: 'input mono',
            type: props.type,
            'data-field': props.fieldKey,
            value: props.modelValue === undefined || props.modelValue === null ? '' : String(props.modelValue),
            placeholder: props.ph,
            onInput: (e) => {
              delete errors[props.fieldKey]
              emit('update:modelValue', e.target.value)
            }
          }),
          props.hint ? h('span', { class: 'hint' }, props.hint) : null,
          h('span', { class: 'field-err' }, [h(Icon, { name: 'alert', extra: 'ic-sm' }), props.error || tr('格式不正确', 'Invalid format')])
        ]
      )
  }
}

/** 开关字段：切换时同步显示"已启用 / 已停用" */
const SwitchField = {
  props: {
    fieldKey: String,
    label: String,
    modelValue: Boolean,
    hint: { type: String, default: '' },
    error: { type: String, default: '' }
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h(
        'div',
        {
          class: ['field', props.error ? 'err' : ''],
          'data-field-wrap': props.fieldKey
        },
        [
          h('label', props.label),
          h('label', { class: 'switch' }, [
            h('input', {
              type: 'checkbox',
              'data-field': props.fieldKey,
              checked: !!props.modelValue,
              onChange: (e) => {
                delete errors[props.fieldKey]
                emit('update:modelValue', e.target.checked)
              }
            }),
            h('span', { class: 'track' }),
            h('span', { class: 'lbl' }, props.modelValue ? tr('已启用', 'Enabled') : tr('已停用', 'Disabled'))
          ]),
          props.hint ? h('span', { class: 'hint' }, props.hint) : null,
          h('span', { class: 'field-err' }, [h(Icon, { name: 'alert', extra: 'ic-sm' }), props.error || tr('参数不合法', 'Invalid value')])
        ]
      )
  }
}

function syncForm(cfg) {
  ALL_KEYS.forEach((k) => {
    const v = cfg ? cfg[k] : undefined
    form[k] = v === undefined || v === null ? '' : v
  })
  Object.keys(errors).forEach((k) => delete errors[k])
}

/** 提交给 PUT /api/config 的请求体：布尔与数字按后端类型转换，其余去空白 */
function payload() {
  const out = {}
  ALL_KEYS.forEach((k) => {
    const v = form[k]
    if (BOOL_KEYS.indexOf(k) >= 0) out[k] = !!v
    else if (NUM_KEYS.indexOf(k) >= 0) out[k] = Number(v === '' ? 0 : v)
    else out[k] = String(v === undefined || v === null ? '' : v).trim()
  })
  return out
}

const preview = computed(() => {
  const esc = escapeHtml(JSON.stringify(payload(), null, 2))
  return esc
    .replace(/&quot;([^&]+)&quot;(\s*:)/g, '<span class="k">"$1"</span>$2')
    .replace(/:\s&quot;([^&]*)&quot;/g, ': <span class="s">"$1"</span>')
    .replace(/:\s(-?\d+(?:\.\d+)?)/g, ': <span class="n">$1</span>')
    .replace(/:\s(true|false)/g, ': <span class="n">$1</span>')
})

function onUdpToggle(on) {
  form.UdpEnable = !!on
  // 打开发现服务时给出默认可用端口，避免保存时被后端拒绝
  if (on && !Number(form.UdpListenPort)) form.UdpListenPort = 5097
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const cfg = await actions.loadConfig()
    syncForm(cfg)
  } catch (e) {
    loadError.value = e.message || String(e)
  } finally {
    loading.value = false
  }
}

async function save() {
  const body = payload()
  const check = validateConfig(body)
  Object.keys(errors).forEach((k) => delete errors[k])
  Object.keys(check.errors).forEach((k) => (errors[k] = check.errors[k]))
  if (!check.ok) {
    toast('err', tr('参数校验未通过', 'Validation failed'), tr('请修正标红的字段后再保存', 'Fix the fields highlighted in red before saving'))
    return
  }

  saving.value = true
  try {
    const res = await actions.saveConfig(body)
    toast('ok', tr('Config.json 已保存', 'Config.json saved'), (res && res.note) || tr('已写入主服务的 Config.json', 'Written to the main service Config.json'))
    syncForm(state.config)
  } catch (e) {
    toast('err', tr(`保存失败（${e.status || 500}）`, `Save failed (${e.status || 500})`), e.message)
  } finally {
    saving.value = false
  }
}

async function reset() {
  try {
    const cfg = await actions.loadConfig()
    syncForm(cfg)
    toast('info', tr('已放弃未保存的修改', 'Unsaved changes discarded'))
  } catch (e) {
    toast('err', tr('重新读取配置失败', 'Failed to reload the configuration'), e.message)
  }
}

onMounted(load)
</script>

<style scoped>
.code-view :deep(.k) { color: var(--primary) }
.code-view :deep(.s) { color: var(--warn) }
.code-view :deep(.n) { color: var(--text) }
</style>
