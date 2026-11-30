<template>
  <div class="kpi" :class="tone" :data-kpi="label">
    <div class="k">{{ label }}</div>
    <div class="v" v-html="display"></div>
    <div class="f">{{ footer }}</div>
  </div>
</template>

<script setup>
defineProps({
  label: { type: String, required: true },
  // display 允许包含 <small> 单位，调用方负责转义业务文本
  display: { type: String, required: true },
  footer: { type: String, default: '' },
  tone: { type: String, default: '' } // '' | warn | danger
})
</script>
