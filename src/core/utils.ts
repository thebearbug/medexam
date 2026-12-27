/**
 * 通用工具函数（纯函数，无副作用）。
 */

/** 当前时间戳（毫秒） */
export function now(): number {
  return Date.now();
}

/** 生成带前缀的唯一 id */
export function uid(prefix = ''): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 稳定的 JSON 序列化：对象键按字典序排列，忽略值为 undefined 的键。
 * 用于生成稳定的 session signature。
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/** FNV-1a 32 位哈希（返回 base36 字符串） */
export function hash32(str: string): string {
  let h = 2166136261 >>> 0;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

/** 数组分块（按块大小，块大小至少为 1） */
export function chunk<T>(arr: T[], size: number): T[][] {
  const step = Math.max(1, Math.floor(size));
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += step) {
    out.push(arr.slice(i, i + step));
  }
  return out;
}

/** 数值夹取 */
export function clamp(n: number, min: number, max: number): number {
  if (!isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** 题目全局 key */
export function qkey(bankId: string, no: string): string {
  return `${bankId}::${no}`;
}

/** 题干内容哈希（导入判重用） */
export function stemHash(stem: string): string {
  return hash32(String(stem ?? '').replace(/\s+/g, ' ').trim());
}

/** 时长格式化为中文（毫秒） */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  if (totalSec < 60) return `${totalSec}秒`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) {
    const s = totalSec % 60;
    return s > 0 ? `${totalMin}分${s}秒` : `${totalMin}分钟`;
  }
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}小时${m}分` : `${h}小时`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 时间戳格式化：YYYY-MM-DD HH:mm（本地时区） */
export function formatDate(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(
    d.getMinutes(),
  )}`;
}

/** 时间戳格式化：MM-DD HH:mm（本地时区，列表用） */
export function formatDateTimeShort(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 时间戳格式化：YYYY-MM-DD HH:mm:ss（本地时区，自动备份列表用） */
export function formatDateTimeSec(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(
    d.getMinutes(),
  )}:${pad2(d.getSeconds())}`;
}

/** 秒数格式化为 mm:ss（超过 60 分钟显示 hh:mm:ss 形式的总分:秒） */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(totalSec) ? totalSec : 0));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${pad2(m)}:${pad2(sec)}`;
}

/** 百分比展示：0..100 保留 1 位小数，整数去掉小数位 */
export function formatPercent(v: number): string {
  if (!Number.isFinite(v)) return '0%';
  const rounded = Math.round(v * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

/** 纯文本化（去除 HTML 标签，用于列表摘要） */
export function stripHtmlTags(text: string | undefined | null): string {
  return String(text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
