<template>
  <div v-if="!items.length" class="empty">
    <Icon name="check-circle" extra="ic-lg" />
    <p>{{ emptyText }}</p>
  </div>
  <div v-else class="timeline">
    <div v-for="(e, i) in items" :key="i" class="tl-item" :data-event-level="e.level">
      <div class="tl-rail">
        <span class="dot" :class="tone(e.level)"></span>
        <span class="bar"></span>
      </div>
      <div class="tl-body">
        <div class="tl-hd">
          <span class="tag" :class="tone(e.level)">{{ e.source }}</span>
          <span v-if="e.code" class="mono">{{ e.code }}</span>
          <span class="t">{{ fmtDateTime(e.time) }} · {{ since(e.time) }}</span>
        </div>
        <p class="tl-txt">{{ e.text }}</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue'
import { fmtDateTime, since } from '../domain/format'

defineProps({
  items: { type: Array, default: () => [] },
  emptyText: { type: String, default: '暂无事件记录' }
})

function tone(level) {
  if (level === 'error') return 'danger'
  if (level === 'warn') return 'warn'
  return 'ok'
}
</script>
