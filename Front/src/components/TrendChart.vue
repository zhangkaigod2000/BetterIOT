<template>
  <svg v-if="mode === 'spark'" class="spark" :viewBox="`0 0 ${width} ${height}`" preserveAspectRatio="none" role="img" :aria-label="ariaText">
    <line v-for="(y, i) in gridY" :key="'g' + i" class="grid" x1="0" :y1="y" :x2="width" :y2="y" />
    <polygon class="area" :points="areaPoints" />
    <polyline class="line" :points="linePoints" />
  </svg>
  <div v-else class="bars" role="img" :aria-label="ariaText">
    <i v-for="(v, i) in values" :key="i" :class="{ warn: max > 0 && v / max > 0.6 }" :style="{ height: barHeight(v) }" :title="String(v)"></i>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { tr } from '../i18n/locale'

const props = defineProps({
  values: { type: Array, default: () => [] },
  mode: { type: String, default: 'spark' }, // spark | bars
  width: { type: Number, default: 420 },
  height: { type: Number, default: 74 },
  ariaLabel: { type: String, default: '' }
})

const ariaText = computed(() => props.ariaLabel || tr('趋势图', 'Trend chart'))

const max = computed(() => Math.max(0, ...props.values))
const min = computed(() => Math.min(...props.values))

const gridY = computed(() => [1, 2, 3].map((i) => (props.height / 4) * i))

const points = computed(() => {
  const vals = props.values
  if (!vals.length) return []
  const span = (max.value - min.value) || 1
  const step = vals.length > 1 ? props.width / (vals.length - 1) : 0
  return vals.map((v, i) => [i * step, props.height - ((v - min.value) / span) * (props.height - 8) - 4])
})

const linePoints = computed(() => points.value.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' '))
const areaPoints = computed(() => `0,${props.height} ${linePoints.value} ${props.width},${props.height}`)

function barHeight(v) {
  if (!max.value) return '2%'
  return Math.max(2, (v / max.value) * 100).toFixed(1) + '%'
}
</script>
