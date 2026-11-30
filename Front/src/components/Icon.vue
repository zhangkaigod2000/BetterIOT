<template>
  <svg class="ic" :class="extra" aria-hidden="true" focusable="false"><use :href="`#i-${name}`" /></svg>
</template>

<script setup>
defineProps({
  name: { type: String, required: true },
  extra: { type: String, default: '' }
})
</script>
