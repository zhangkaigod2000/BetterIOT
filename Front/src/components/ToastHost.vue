<template>
  <div class="toasts" aria-live="polite">
    <div v-for="t in state.toasts" :key="t.id" class="toast" :class="t.kind" :data-toast="t.kind">
      <Icon :name="t.kind === 'ok' ? 'check-circle' : (t.kind === 'err' ? 'alert' : 'info')" />
      <div>
        <b>{{ t.title }}</b>
        <p v-if="t.text">{{ t.text }}</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { state } from '../store/appStore'
import Icon from './Icon.vue'
</script>
