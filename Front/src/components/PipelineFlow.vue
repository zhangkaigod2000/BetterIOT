<template>
  <div class="pipeline">
    <div v-for="(n, i) in nodes" :key="i" class="node" :class="n.state" :data-node="n.title">
      <div class="nh"><Icon :name="n.icon" />{{ n.title }}</div>
      <div class="nm">{{ n.detail }}</div>
      <div class="nv">{{ n.value }}</div>
    </div>
  </div>
</template>

<script setup>
import Icon from './Icon.vue'

defineProps({
  // { icon, title, detail, value, state: '' | 'bad' | 'idle' }
  nodes: { type: Array, default: () => [] }
})
</script>
