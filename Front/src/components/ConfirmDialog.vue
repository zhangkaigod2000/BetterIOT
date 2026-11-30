<template>
  <Teleport to="body">
    <template v-if="open">
      <div class="overlay show" @click="$emit('cancel')"></div>
      <div class="modal show" role="dialog" aria-modal="true" :aria-label="title" data-test="confirm-dialog">
        <div class="modal-hd">
          <h3>{{ title }}</h3>
          <button class="btn icon ghost" type="button" aria-label="关闭" data-test="confirm-close" @click="$emit('cancel')">
            <Icon name="x" />
          </button>
        </div>
        <div class="modal-bd">{{ text }}</div>
        <div class="modal-ft">
          <button class="btn ghost" type="button" data-test="confirm-cancel" @click="$emit('cancel')">取消</button>
          <button class="btn danger" type="button" data-test="confirm-ok" :disabled="busy" @click="$emit('confirm')">
            <Icon name="trash" />
            <span>{{ confirmText }}</span>
          </button>
        </div>
      </div>
    </template>
  </Teleport>
</template>

<script setup>
import Icon from './Icon.vue'

defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '确认操作' },
  text: { type: String, default: '' },
  confirmText: { type: String, default: '确认' },
  busy: { type: Boolean, default: false }
})
defineEmits(['confirm', 'cancel'])
</script>
