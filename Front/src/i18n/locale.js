import { reactive } from 'vue'

/**
 * 中英双语切换。
 *
 * - 第一次打开按浏览器语言选中文或英文（navigator.language 以 zh 开头就用中文）。
 * - 顶栏的「中文 / EN」按钮可以随时切换，选择保存在本机浏览器（betteriot.lang）。
 * - 界面文案统一用 tr('中文', 'English')：两个语言都写在调用处，缺哪一份就用另一份兜底。
 * - 后端返回给界面显示的文本（MCP 工具标题与说明、助手回答、事件文本）按请求头
 *   Accept-Language 选语言，见 api/client.js。
 */
const KEY = 'betteriot.lang'

function readStored() {
  try {
    const v = globalThis.localStorage && globalThis.localStorage.getItem(KEY)
    return v === 'en' || v === 'zh' ? v : ''
  } catch (e) {
    return ''
  }
}

function detectLang() {
  const saved = readStored()
  if (saved) return saved
  try {
    const nav = (globalThis.navigator && (globalThis.navigator.language || globalThis.navigator.userLanguage)) || ''
    return String(nav).toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
  } catch (e) {
    return 'zh'
  }
}

export const locale = reactive({ lang: detectLang() })

export function applyDocumentLang() {
  try {
    if (globalThis.document) globalThis.document.documentElement.lang = locale.lang === 'en' ? 'en' : 'zh-CN'
  } catch (e) {
    /* 测试环境没有 document 时忽略 */
  }
}

export function setLang(next) {
  locale.lang = next === 'en' ? 'en' : 'zh'
  try {
    if (globalThis.localStorage) globalThis.localStorage.setItem(KEY, locale.lang)
  } catch (e) {
    /* 隐私模式：只在内存里保持 */
  }
  applyDocumentLang()
  return locale.lang
}

export function toggleLang() {
  return setLang(locale.lang === 'en' ? 'zh' : 'en')
}

export function isEn() {
  return locale.lang === 'en'
}

/** 请求后端时用的语言标识，后端据此决定返回中文还是英文 */
export function acceptLanguage() {
  return locale.lang === 'en' ? 'en-US' : 'zh-CN'
}

/** 界面文案：取当前语言的那一份 */
export function tr(zh, en) {
  if (locale.lang === 'en') {
    return en === undefined || en === null || en === '' ? (zh || '') : en
  }
  return zh === undefined || zh === null || zh === '' ? (en || '') : zh
}

/** 带分支的文案（例如复数、是/否），按当前语言取整句 */
export function trMap(map) {
  const useEn = locale.lang === 'en'
  const key = useEn ? 'en' : 'zh'
  if (map[key] !== undefined) return map[key]
  return map.zh !== undefined ? map.zh : (map.en || '')
}
