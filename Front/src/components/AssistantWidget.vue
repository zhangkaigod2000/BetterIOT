<template>
  <div v-if="visible" class="assistant" data-test="assistant">
    <!-- 悬浮球：所有页面右下角可见 -->
    <button
      class="assistant-fab" type="button" data-test="assistant-fab"
      :title="open ? tr('收起助手', 'Collapse the assistant') : tr('打开网关助手', 'Open the gateway assistant')" :aria-expanded="open ? 'true' : 'false'"
      @click="toggle"
    >
      <Icon :name="open ? 'x' : 'bot'" />
    </button>

    <section
      v-if="open" ref="panel" class="assistant-panel card" data-test="assistant-panel"
      :style="{ left: pos.x + 'px', top: pos.y + 'px', width: size.w + 'px', height: size.h + 'px' }"
    >
      <header class="assistant-hd" data-test="assistant-drag" @pointerdown="startDrag">
        <Icon name="bot" extra="ic-sm" />
        <div class="assistant-title">
          <b>{{ tr('网关助手', 'Gateway assistant') }}</b>
          <span class="tbl-sub mono" data-test="assistant-mode-label">{{ modeText }}</span>
        </div>
        <span class="spacer"></span>
        <button
          v-if="status.localAvailable" class="btn ghost sm" type="button" data-test="assistant-mode-switch"
          @click="switchMode"
        ><span>{{ mode === 'llm' ? tr('改用本地问答（备用）', 'Use local answers instead (fallback)') : tr('改用大模型', 'Use the model instead') }}</span></button>
        <button class="btn ghost icon sm" type="button" data-test="assistant-clear" :title="tr('清空对话', 'Clear the conversation')" @click="clear">
          <Icon name="trash" extra="ic-sm" />
        </button>
        <button class="btn ghost icon sm" type="button" data-test="assistant-close" :title="tr('收起', 'Collapse')" @click="close">
          <Icon name="x" extra="ic-sm" />
        </button>
      </header>

      <div ref="body" class="assistant-body" data-test="assistant-body">
        <div v-if="!messages.length" class="assistant-empty" data-test="assistant-empty">
          <p>{{ status.greeting }}</p>
          <div class="assistant-chips">
            <button
              v-for="(s, i) in status.suggestions" :key="i" type="button"
              class="assistant-chip" data-test="assistant-suggestion" @click="send(s)"
            >{{ s }}</button>
          </div>
          <div class="tbl-sub" data-test="assistant-capability">
            {{ tr(`当前用的是「${status.llmName}」(${status.model})，单次请求超时 ${status.timeoutSeconds} 秒；助手会调用这台网关的 ${status.tools} 个 MCP 工具（只读 ${status.readTools} / 可写 ${status.writeTools}），回答来自真实配置与实时数据。`, `It currently uses “${status.llmName}” (${status.model}) with a per-request timeout of ${status.timeoutSeconds} s; the assistant calls ${status.tools} MCP tools on this gateway (read ${status.readTools} / write ${status.writeTools}), so the answers come from the real configuration and live data.`) }}
          </div>
        </div>

        <div v-else class="assistant-msgs">
          <div
            v-for="(m, i) in messages" :key="i" class="msg" :class="[m.role, { bad: m.error }]"
            :data-test="'assistant-msg-' + m.role"
          >
            <div v-if="m.tools && m.tools.length" class="msg-tools">
              <span
                v-for="(t, j) in m.tools" :key="j" class="tag" :class="t.ok ? 'ok' : 'danger'"
                data-test="assistant-tool-chip" :data-tool="t.name"
              >
                <Icon :name="t.ok ? 'check-circle' : 'alert'" extra="ic-sm" />
                <span>{{ t.title }}</span>
                <span class="mono tbl-sub">{{ t.ms }}ms</span>
              </span>
            </div>
            <div class="msg-txt" :data-test="m.role === 'assistant' ? 'assistant-answer' : 'assistant-question'">
              <template v-if="m.text">{{ m.text }}</template>
              <template v-else-if="m.streaming"><span class="msg-wait" data-test="assistant-waiting">{{ waitText(m) }}</span></template>
              <template v-else>…</template>
              <span v-if="m.streaming" class="msg-caret"></span>
            </div>
          </div>
        </div>
      </div>

      <form class="assistant-ft" data-test="assistant-form" @submit.prevent="submit">
        <textarea
          ref="input" class="input" rows="2" data-test="assistant-input" v-model="draft"
          :placeholder="mode === 'llm' ? tr('接着问，助手会调用工具核实后再回答（Enter 发送，Shift+Enter 换行）', 'Keep asking — the assistant calls tools to verify before answering (Enter sends, Shift+Enter adds a line)') : tr('问现场情况，或直接让我改配置（Enter 发送）', 'Ask about the site, or ask me to change the configuration (Enter sends)')"
          @keydown="onKey"
        ></textarea>
        <div class="row">
          <span class="tbl-sub" data-test="assistant-hint">{{ hint }}</span>
          <span class="spacer"></span>
          <button v-if="busy" class="btn danger sm" type="button" data-test="assistant-stop" @click="stop">{{ tr('停止', 'Stop') }}</button>
          <button class="btn primary sm" type="submit" data-test="assistant-send" :disabled="busy || !draft.trim()">
            <Icon name="chevron-right" extra="ic-sm" /><span>{{ busy ? tr('回答中…', 'Answering…') : tr('发送', 'Send') }}</span>
          </button>
        </div>
      </form>

      <div class="assistant-resize" data-test="assistant-resize" @pointerdown="startResize"></div>
    </section>
  </div>
</template>

<script setup>
/**
 * 内置 AI 助手（悬浮形态，与「水流动力」项目里的助手一致）：
 * 右下角悬浮球 + 可拖动、可缩放的对话面板，面板位置与大小存在本机浏览器里。
 *
 * 两种回答方式由后端 /api/assistant/status 决定：
 *   local —— 默认。意图路由 + 直接调用 MCP 工具 + 模板化中文回答，不需要大模型、不需要联网。
 *   llm   —— 在「MCP 配置」里填好 AiBaseUrl / AiApiKey / AiModel 并启用后生效，走 SSE 流式多轮对话。
 * 两种方式用的是同一批工具，所以答案与软件的真实状态一致。
 */
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import Icon from './Icon.vue'
import { api } from '../api/client'
import { actions, state, toast } from '../store/appStore'
import { tr } from '../i18n/locale'

const K_POS = 'bi_assistant_pos'
const K_SIZE = 'bi_assistant_size'
const K_MODE = 'bi_assistant_mode'

const MIN_W = 320
const MIN_H = 340
const GAP = 16

const status = computed(() => state.assistant)
const visible = computed(() => !!(status.value && status.value.enabled))

const open = ref(false)
const draft = ref('')
const busy = ref(false)
const messages = reactive([])
const panel = ref(null)
const body = ref(null)
const input = ref(null)

let controller = null
let timer = null

function read(key, fallback) {
  try {
    const raw = globalThis.localStorage && globalThis.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch (e) {
    return fallback
  }
}
function write(key, value) {
  try {
    if (globalThis.localStorage) globalThis.localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    /* 隐私模式下只保持内存状态 */
  }
}

const storedPos = read(K_POS, null)
const pos = reactive(storedPos || { x: 0, y: 0 })
const size = reactive(read(K_SIZE, null) || { w: 420, h: 580 })
//没有存过位置时，第一次打开要落在悬浮球旁边，而不是视口左上角
let placed = !!(storedPos && Number.isFinite(storedPos.x) && Number.isFinite(storedPos.y))

//助手只在配好大模型后出现；这里默认走大模型，本地问答作为备用方式
const preference = ref(read(K_MODE, 'auto'))
const mode = computed(() => (preference.value === 'local' ? 'local' : 'llm'))
const modeText = computed(() => {
  const st = status.value || {}
  if (mode.value === 'llm') {
    return tr(`大模型对话 · ${st.llmName || ''} · ${st.model || ''} · 超时 ${st.timeoutSeconds || 0}s`, `Model chat · ${st.llmName || ''} · ${st.model || ''} · timeout ${st.timeoutSeconds || 0}s`)
  }
  return tr('备用：本地问答（不调用大模型）', 'Fallback: local answers (no model)')
})
const hint = computed(() => {
  if (mode.value === 'llm') {
    const st = status.value || {}
    return tr(`模型可调用工具核实数据，最多 ${st.maxRounds || 4} 轮；单次请求超过 ${st.timeoutSeconds || 0} 秒会提示超时`, `The model can call tools to verify the data, for up to ${st.maxRounds || 4} rounds; a request longer than ${st.timeoutSeconds || 0} s is reported as a timeout`)
  }
  return tr('不调用大模型，同样的问题在同一台网关上得到同样的回答', 'No model is called, so the same question gets the same answer on this gateway')
})

function clamp() {
  const w = window.innerWidth || 1280
  const h = window.innerHeight || 800
  size.w = Math.max(MIN_W, Math.min(size.w, w - GAP * 2))
  size.h = Math.max(MIN_H, Math.min(size.h, h - GAP * 2 - 54))
  pos.x = Math.max(GAP, Math.min(pos.x, w - size.w - GAP))
  pos.y = Math.max(GAP, Math.min(pos.y, h - size.h - GAP))
}

function placeDefault() {
  if (!placed) {
    const w = window.innerWidth || 1280
    const h = window.innerHeight || 800
    pos.x = w - size.w - 24
    pos.y = Math.max(GAP, h - size.h - 92)
    placed = true
  }
  clamp()
}

/* ---------- 面板拖动 / 缩放 ---------- */
function dragHandler(onMove, onEnd) {
  const move = (e) => onMove(e)
  const up = (e) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    onEnd(e)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}

function startDrag(e) {
  if (e.target && e.target.closest && e.target.closest('button')) return
  const sx = e.clientX
  const sy = e.clientY
  const ox = pos.x
  const oy = pos.y
  dragHandler(
    (ev) => {
      pos.x = ox + (ev.clientX - sx)
      pos.y = oy + (ev.clientY - sy)
      clamp()
    },
    () => write(K_POS, { x: pos.x, y: pos.y })
  )
}

function startResize(e) {
  e.preventDefault()
  const sx = e.clientX
  const sy = e.clientY
  const ow = size.w
  const oh = size.h
  dragHandler(
    (ev) => {
      size.w = ow + (ev.clientX - sx)
      size.h = oh + (ev.clientY - sy)
      clamp()
    },
    () => write(K_SIZE, { w: size.w, h: size.h })
  )
}

/* ---------- 对话 ---------- */
function push(role, extra) {
  const m = Object.assign({ role, text: '', tools: [], streaming: false, error: false }, extra || {})
  messages.push(m)
  scroll()
  return m
}

function scroll() {
  nextTick(() => {
    if (body.value) body.value.scrollTop = body.value.scrollHeight
  })
}

//模型还没吐出第一个字时给出明确提示：本地 Ollama 冷启动可能要几十秒，不能让用户以为卡死
function waitText(m) {
  const st = status.value || {}
  if (m.tools && m.tools.length) return tr(`已调用 ${m.tools.length} 个工具，正在等模型组织回答…`, `Called ${m.tools.length} tools, waiting for the model to compose the answer…`)
  if (mode.value === 'llm') {
    return tr(`正在等待「${st.llmName || '模型'}」(${st.model || ''}) 响应，这套配置的超时是 ${st.timeoutSeconds || 0} 秒；本地模型第一次加载模型会比较慢。`, `Waiting for “${st.llmName || tr('模型', 'the model')}” (${st.model || ''}) to respond; this profile times out after ${st.timeoutSeconds || 0} s, and a local model is slow to load the first time.`)
  }
  return tr('正在查询这台网关的真实数据…', 'Reading the real data of this gateway…')
}

function history() {
  const list = messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text)
    .map((m) => ({ role: m.role, content: m.text }))
  return list.slice(-10)
}

function switchMode() {
  preference.value = mode.value === 'llm' ? 'local' : 'auto'
  write(K_MODE, preference.value)
  toast('info', preference.value === 'local' ? tr('已改用备用方式：本地问答', 'Switched to the fallback: local answers') : tr('已改回大模型对话', 'Switched back to model chat'), tr('这个选择只保存在本机浏览器里', 'This choice is stored only in this browser'))
}

function clear() {
  messages.splice(0, messages.length)
  if (controller) controller.abort()
  busy.value = false
}

function stop() {
  if (controller) controller.abort()
}

function toggle() {
  open.value = !open.value
  if (open.value) {
    placeDefault()
    nextTick(() => { if (input.value) input.value.focus() })
  }
}
function close() { open.value = false }

function submit() {
  const text = String(draft.value || '').trim()
  if (!text) return
  draft.value = ''
  send(text)
}

function onKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    submit()
  }
}

async function send(text) {
  if (busy.value) return
  busy.value = true
  push('user', { text })
  const reply = push('assistant', { streaming: true })
  const started = Date.now()
  controller = typeof AbortController !== 'undefined' ? new AbortController() : null

  try {
    if (mode.value === 'llm') {
      const pending = {}
      await api.assistantChat(history(), (event, data) => {
        if (event === 'delta') {
          reply.text += data.text || ''
          scroll()
        } else if (event === 'tool_call') {
          pending[data.id] = { name: data.name, at: Date.now() }
        } else if (event === 'tool_result') {
          const p = pending[data.id] || { name: data.name, at: started }
          reply.tools.push({ name: data.name || p.name, title: data.title || data.name, ok: !!data.ok, ms: Date.now() - p.at })
          scroll()
        } else if (event === 'error') {
          reply.error = true
          reply.text = (reply.text ? reply.text + '\n' : '') + tr('助手没能完成：', 'The assistant could not finish: ') + (data.message || tr('未知错误', 'Unknown error'))
        }
      }, controller && controller.signal)
    } else {
      const res = await api.askAssistant(text)
      reply.tools.push({ name: res.tool, title: res.title || res.tool, ok: !!res.ok, ms: Date.now() - started })
      reply.text = res.answer || res.message || tr('没有返回内容', 'No content was returned')
      reply.error = !res.ok
    }
  } catch (e) {
    reply.error = true
    if (e && e.name === 'AbortError') {
      reply.text = reply.text || tr('（已停止）', '(stopped)')
    } else {
      reply.text = reply.text || tr('助手调用失败：', 'The assistant call failed: ') + String((e && e.message) || e)
      toast('err', tr('助手请求失败', 'The assistant request failed'), String((e && e.message) || e))
    }
  } finally {
    reply.streaming = false
    busy.value = false
    controller = null
    scroll()
  }
}

/* ---------- 状态轮询 ---------- */
async function refresh() {
  try {
    await actions.loadAssistantStatus()
  } catch (e) {
    /* 主服务不可达时不显示助手，也不打扰用户 */
  }
}

function onResizeWindow() {
  if (open.value) clamp()
}

onMounted(async () => {
  await refresh()
  timer = setInterval(refresh, 60000)
  window.addEventListener('resize', onResizeWindow)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
  if (controller) controller.abort()
  window.removeEventListener('resize', onResizeWindow)
})
</script>

<style scoped>
.assistant-fab {
  position: fixed; right: 24px; bottom: 24px; z-index: 70;
  width: 54px; height: 54px; border-radius: 50%;
  border: 1px solid var(--primary); background: linear-gradient(180deg, var(--primary), var(--primary-dim));
  color: #04231f; display: flex; align-items: center; justify-content: center; cursor: pointer;
  box-shadow: var(--sh-lg); transition: background .14s var(--ease), transform .14s var(--ease);
}
.assistant-fab:hover { background: var(--primary-hover); transform: translateY(-2px) }
.assistant-fab:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px }
.assistant-fab .ic { width: 24px; height: 24px }

.assistant-panel {
  position: fixed; z-index: 71; display: flex; flex-direction: column;
  max-width: calc(100vw - 16px); max-height: calc(100vh - 16px);
}
.assistant-hd {
  display: flex; align-items: center; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--border); background: linear-gradient(180deg, var(--surface-2), var(--surface));
  cursor: move; user-select: none; touch-action: none;
}
.assistant-hd .ic { color: var(--primary) }
.assistant-title { display: flex; flex-direction: column; line-height: 1.3; min-width: 0 }
.assistant-title b { font-family: var(--font-display); font-size: var(--fs-16); letter-spacing: .05em }

.assistant-body { flex: 1; overflow: auto; padding: var(--sp-4); display: flex; flex-direction: column }
.assistant-empty { margin: auto 0; display: flex; flex-direction: column; gap: var(--sp-3) }
.assistant-empty p { margin: 0; font-size: var(--fs-13); color: var(--text-sub); line-height: 1.7 }
.assistant-chips { display: flex; flex-wrap: wrap; gap: var(--sp-2) }
.assistant-chip {
  padding: 6px 10px; border-radius: 999px; border: 1px solid var(--border-2); background: var(--surface-2);
  color: var(--text-sub); font: inherit; font-size: var(--fs-12); cursor: pointer;
  transition: border-color .14s var(--ease), color .14s var(--ease), background .14s var(--ease);
}
.assistant-chip:hover { border-color: var(--primary); color: var(--text); background: var(--primary-soft) }

.assistant-msgs { display: flex; flex-direction: column; gap: var(--sp-3) }
.msg { max-width: 92%; padding: var(--sp-3); border-radius: var(--r-md); border: 1px solid var(--border); background: var(--surface-2) }
.msg.user { align-self: flex-end; border-color: rgba(23, 195, 178, .3); background: var(--primary-soft) }
.msg.assistant { align-self: flex-start }
.msg.bad { border-color: rgba(248, 81, 73, .4); background: var(--danger-soft) }
.msg-txt { font-size: var(--fs-13); line-height: 1.75; color: var(--text); white-space: pre-wrap; word-break: break-word }
.msg-tools { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: var(--sp-2) }
.msg-caret { display: inline-block; width: 7px; height: 14px; margin-left: 3px; vertical-align: -2px; background: var(--primary); animation: blink 1s steps(2, start) infinite }
.msg-wait { color: var(--text-dim); font-size: var(--fs-12) }
@keyframes blink { 50% { opacity: 0 } }

.assistant-ft { padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--border); background: var(--surface-2); display: flex; flex-direction: column; gap: var(--sp-2) }
.assistant-ft .input { min-height: 60px; resize: vertical; font-size: var(--fs-13) }

.assistant-resize {
  position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize;
  touch-action: none; background: linear-gradient(135deg, transparent 55%, var(--border-2) 55%, var(--border-2) 62%, transparent 62%, transparent 74%, var(--border-2) 74%, var(--border-2) 81%, transparent 81%);
}

@media (max-width: 640px) {
  .assistant-panel { left: 8px !important; right: 8px; width: auto !important; top: 8px !important; height: calc(100vh - 16px) !important }
  .assistant-fab { right: 14px; bottom: 14px }
}
@media (prefers-reduced-motion: reduce) {
  .assistant-fab:hover { transform: none }
  .msg-caret { animation: none }
}
</style>
