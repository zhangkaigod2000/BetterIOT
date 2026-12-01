<template>
  <Teleport to="body">
    <template v-if="open">
      <div class="overlay show" @click="$emit('close')"></div>
      <aside class="drawer show" role="dialog" aria-modal="true" :aria-label="title" data-test="drawer">
        <div class="drawer-hd">
          <div>
            <h3>{{ title }}</h3>
            <div class="sub mono">{{ subtitle }}</div>
          </div>
          <button class="btn icon ghost" type="button" :aria-label="tr('关闭', 'Close')" data-test="drawer-close" @click="$emit('close')">
            <Icon name="x" />
          </button>
        </div>
        <div class="drawer-bd">
          <slot></slot>
        </div>
        <div class="drawer-ft">
          <slot name="footer"></slot>
        </div>
      </aside>
    </template>
  </Teleport>
</template>

<script setup>
import Icon from './Icon.vue'
import { tr } from '../i18n/locale'

defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' }
})
defineEmits(['close'])
</script>
