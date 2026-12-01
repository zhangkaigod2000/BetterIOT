<template>
  <div v-if="!items.length" class="empty">
    <Icon name="check-circle" extra="ic-lg" />
    <p>{{ emptyLabel }}</p>
  </div>
  <div v-else class="timeline">
    <div v-for="(e, i) in items" :key="i" class="tl-item" :data-event-level="e.level">
      <div class="tl-rail">
        <span class="dot" :class="tone(e.level)"></span>
        <span class="bar"></span>
      </div>
      <div class="tl-body">
        <div class="tl-hd">
          <span class="tag" :class="tone(e.level)">{{ sourceLabel(e.source) }}</span>
          <span v-if="e.code" class="mono">{{ e.code }}</span>
          <span class="t">{{ fmtDateTime(e.time) }} · {{ since(e.time) }}</span>
        </div>
        <p class="tl-txt">{{ e.text }}</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import Icon from './Icon.vue'
import { fmtDateTime, since } from '../domain/format'
import { tr } from '../i18n/locale'

const props = defineProps({
  items: { type: Array, default: () => [] },
  emptyText: { type: String, default: '' }
})

//空态文案：调用方没传时用双语默认文案，传了就用调用方的（由调用方自己保证双语）
const emptyLabel = computed(() => props.emptyText || tr('暂无事件记录', 'No events recorded'))

function tone(level) {
  if (level === 'error') return 'danger'
  if (level === 'warn') return 'warn'
  return 'ok'
}

//事件来源是后端的固定标识（助手 / ConfigApi / MCP / 各服务类名），只有「助手」是中文，显示层翻译
function sourceLabel(source) {
  const s = String(source || '')
  if (s === '助手') return tr('助手', 'Assistant')
  return s
}
</script>
