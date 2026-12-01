<template>
  <Teleport to="body">
    <template v-if="open">
      <div class="overlay show" @click="$emit('cancel')"></div>
      <div class="modal show" role="dialog" aria-modal="true" :aria-label="title" data-test="confirm-dialog">
        <div class="modal-hd">
          <h3>{{ title }}</h3>
          <button class="btn icon ghost" type="button" :aria-label="tr('关闭', 'Close')" data-test="confirm-close" @click="$emit('cancel')">
            <Icon name="x" />
          </button>
        </div>
        <div class="modal-bd">{{ text }}</div>
        <div class="modal-ft">
          <button class="btn ghost" type="button" data-test="confirm-cancel" @click="$emit('cancel')">{{ tr('取消', 'Cancel') }}</button>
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
import { tr } from '../i18n/locale'

defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: () => tr('确认操作', 'Confirm action') },
  text: { type: String, default: '' },
  confirmText: { type: String, default: () => tr('确认', 'Confirm') },
  busy: { type: Boolean, default: false }
})
defineEmits(['confirm', 'cancel'])
</script>
