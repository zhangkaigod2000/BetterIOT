<template>
  <section class="stack" data-view="drives">
    <div class="card">
      <div class="toolbar">
        <div class="search">
          <Icon name="search" />
          <input
            class="input"
            type="search"
            data-test="drive-search"
            v-model="filter.q"
            placeholder="搜索协议名称 / DriveType / 配置类"
            aria-label="搜索驱动"
          />
        </div>
        <label class="tbl-sub" for="drives-brand">品牌</label>
        <select
          id="drives-brand"
          class="input"
          data-test="brand-select"
          style="max-width:200px"
          v-model="filter.brand"
        >
          <option value="all">全部（{{ brandNames.length }} 个品牌）</option>
          <option v-for="b in brandNames" :key="b" :value="b">{{ b }} · {{ brands[b].length }}</option>
        </select>
        <span class="spacer"></span>
        <span class="tbl-sub mono">
          GET /api/drives · 只读 · 共 {{ total }} 项<span v-if="shownCount !== total"> · 显示 {{ shownCount }} 项</span>
        </span>
      </div>

      <!-- 加载态 -->
      <div v-if="loading" class="card-bd">
        <div class="skeleton skel-card" style="margin-bottom:16px"></div>
        <div v-for="i in 7" :key="i" class="skeleton skel-row"></div>
      </div>

      <!-- 接口失败 -->
      <div v-else-if="loadError" class="card-bd">
        <div class="note">
          <Icon name="alert" />
          <div>驱动清单加载失败：{{ loadError }}</div>
        </div>
        <div class="row" style="margin-top:12px">
          <button class="btn" type="button" data-test="retry" @click="load">
            <Icon name="refresh" /><span>重试</span>
          </button>
        </div>
      </div>

      <!-- 按品牌分组的驱动清单 -->
      <template v-else>
        <details
          v-for="g in groups"
          :key="g.brand"
          class="brand-group"
          open
          data-test="brand-group"
          :data-brand="g.brand"
        >
          <summary>
            <Icon name="chevron-right" extra="chev" />
            {{ g.brand }}
            <span class="cnt">{{ g.items.length }} 个驱动</span>
          </summary>
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>驱动名称</th>
                  <th>DriveType</th>
                  <th>接入</th>
                  <th>配置类</th>
                  <th>启动文件</th>
                  <th class="num">版本</th>
                  <th class="num">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="d in g.items" :key="d.DriveType" data-test="drive-row" :data-type="d.DriveType">
                  <td>{{ d.DriveName || d.DriveType }}</td>
                  <td class="code">{{ d.DriveType }}</td>
                  <td><span class="tag" :class="tagClass(d.transport)">{{ transportLabel(d.transport) }}</span></td>
                  <td class="code tbl-sub">{{ d.ConfigClassName || '—' }}</td>
                  <td class="code tbl-sub">{{ d.DriveStartFile || '—' }}</td>
                  <td class="num mono">{{ d.Version || '—' }}</td>
                  <td class="acts">
                    <button
                      class="btn sm ghost"
                      type="button"
                      data-test="new-device-from-drive"
                      :data-type="d.DriveType"
                      @click="newDevice(d.DriveType)"
                    >
                      <Icon name="plus" extra="ic-sm" /><span>建为新设备</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>

        <div v-if="!groups.length" class="empty" data-test="empty-state">
          <Icon name="search" extra="ic-lg" />
          <p>没有匹配的驱动</p>
          <button class="btn" type="button" data-test="clear-filters" @click="clearFilters">清除筛选</button>
        </div>
      </template>
    </div>

    <div class="note info">
      <Icon name="info" />
      <div>
        驱动清单来自 <span class="mono">DriveList.json</span>，主服务按设备的 <span class="mono">DriveType</span>
        拉起对应目录下的驱动进程（每个设备一个独立进程，单个驱动失败不影响其他设备）。新增设备时只能选择此清单中的 DriveType。
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import { actions } from '../store/appStore'

const router = useRouter()

const filter = reactive({ q: '', brand: 'all' })
const drives = ref([])
const loading = ref(true)
const loadError = ref('')

/** 按 DriveBrand 分组，组内保持后端返回顺序（品牌名 → 驱动名） */
const brands = computed(() => {
  const map = {}
  drives.value.forEach((d) => {
    const b = d.DriveBrand || '未分类'
    ;(map[b] = map[b] || []).push(d)
  })
  return map
})
const brandNames = computed(() => Object.keys(brands.value).sort())

const groups = computed(() => {
  const kw = filter.q.trim().toLowerCase()
  return brandNames.value
    .filter((b) => filter.brand === 'all' || filter.brand === b)
    .map((b) => ({
      brand: b,
      items: brands.value[b].filter(
        (d) =>
          !kw ||
          [d.DriveName, d.DriveType, d.ConfigClassName, d.DrivePath, d.Remark]
            .join(' ')
            .toLowerCase()
            .indexOf(kw) >= 0
      )
    }))
    .filter((g) => g.items.length)
})

const total = computed(() => drives.value.length)
const shownCount = computed(() => groups.value.reduce((s, g) => s + g.items.length, 0))

function transportLabel(t) {
  if (t === 'net') return '网络'
  if (t === 'serial') return '串口'
  return '内置'
}
function tagClass(t) {
  if (t === 'net') return 'primary'
  if (t === 'serial') return 'warn'
  return ''
}

function resetPage() {}

function clearFilters() {
  filter.q = ''
  filter.brand = 'all'
}

function newDevice(driveType) {
  router.push('/devices?driveType=' + encodeURIComponent(driveType))
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    drives.value = await actions.loadDrives()
  } catch (e) {
    loadError.value = e.message || String(e)
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>
