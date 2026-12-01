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
            :placeholder="tr('搜索协议名称 / DriveType / 配置类', 'Search driver name / DriveType / config class')"
            :aria-label="tr('搜索驱动', 'Search drivers')"
          />
        </div>
        <label class="tbl-sub" for="drives-brand">{{ tr('品牌', 'Brand') }}</label>
        <select
          id="drives-brand"
          class="input"
          data-test="brand-select"
          style="max-width:200px"
          v-model="filter.brand"
        >
          <option value="all">{{ tr(`全部（${brandNames.length} 个品牌）`, `All brands (${brandNames.length})`) }}</option>
          <option v-for="b in brandNames" :key="b" :value="b">{{ brandLabel(b) }} · {{ brands[b].length }}</option>
        </select>
        <span class="spacer"></span>
        <span class="tbl-sub mono">
          {{ tr(`GET /api/drives · 只读 · 共 ${total} 项`, `GET /api/drives · read-only · ${total} entries`) }}<span v-if="shownCount !== total">{{ tr(` · 显示 ${shownCount} 项`, ` · showing ${shownCount}`) }}</span>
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
          <div>{{ tr('驱动清单加载失败：', 'Failed to load the driver list: ') }}{{ loadError }}</div>
        </div>
        <div class="row" style="margin-top:12px">
          <button class="btn" type="button" data-test="retry" @click="load">
            <Icon name="refresh" /><span>{{ tr('重试', 'Retry') }}</span>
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
            {{ brandLabel(g.brand) }}
            <span class="cnt">{{ tr(`${g.items.length} 个驱动`, `${g.items.length} drivers`) }}</span>
          </summary>
          <div class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>{{ tr('驱动名称', 'Driver name') }}</th>
                  <th>DriveType</th>
                  <th>{{ tr('接入', 'Access') }}</th>
                  <th>{{ tr('配置类', 'Config class') }}</th>
                  <th>{{ tr('启动文件', 'Start file') }}</th>
                  <th class="num">{{ tr('版本', 'Version') }}</th>
                  <th class="num">{{ tr('操作', 'Actions') }}</th>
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
                      <Icon name="plus" extra="ic-sm" /><span>{{ tr('建为新设备', 'Create device') }}</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>

        <div v-if="!groups.length" class="empty" data-test="empty-state">
          <Icon name="search" extra="ic-lg" />
          <p>{{ tr('没有匹配的驱动', 'No driver matches the filter') }}</p>
          <button class="btn" type="button" data-test="clear-filters" @click="clearFilters">{{ tr('清除筛选', 'Clear filters') }}</button>
        </div>
      </template>
    </div>

    <div class="note info">
      <Icon name="info" />
      <div>
        {{ tr('驱动清单来自', 'The driver list comes from') }} <span class="mono">DriveList.json</span>{{ tr('，主服务按设备的', '; the main service starts a driver process in the matching folder for each device') }}
        <span class="mono">DriveType</span>{{ tr(' 拉起对应目录下的驱动进程（每个设备一个独立进程，单个驱动失败不影响其他设备）。新增设备时只能选择此清单中的 DriveType。', ' (one separate process per device, so a failing driver does not affect other devices). A new device can only use a DriveType from this list.') }}
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import { actions } from '../store/appStore'
import { tr } from '../i18n/locale'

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
//分组键保持后端取值不变（筛选与 data-brand 都靠它），只有显示的文字跟着语言走
function brandLabel(b) {
  return b === '未分类' ? tr('未分类', 'Uncategorized') : b
}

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
  if (t === 'net') return tr('网络', 'Network')
  if (t === 'serial') return tr('串口', 'Serial')
  return tr('内置', 'Built-in')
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
