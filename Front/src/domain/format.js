import { isEn, tr } from '../i18n/locale'

export function pad(n) { return n < 10 ? '0' + n : '' + n }

export function fmtTime(value) {
  const d = new Date(value)
  if (isNaN(d.getTime())) return '—'
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
}

export function fmtDateTime(value) {
  const d = new Date(value)
  if (isNaN(d.getTime())) return '—'
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + fmtTime(d)
}

export function since(value) {
  if (!value) return '—'
  const t = new Date(value).getTime()
  if (!Number.isFinite(t)) return '—'
  const s = Math.max(0, Math.round((Date.now() - t) / 1000))
  if (s < 60) return tr(s + ' 秒前', s + 's ago')
  if (s < 3600) return tr(Math.round(s / 60) + ' 分钟前', Math.round(s / 60) + 'm ago')
  return tr(Math.round(s / 3600) + ' 小时前', Math.round(s / 3600) + 'h ago')
}

export function num(n) {
  const v = Number(n)
  return Number.isFinite(v) ? v.toLocaleString(isEn() ? 'en-US' : 'zh-CN') : '—'
}

export function escapeHtml(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
