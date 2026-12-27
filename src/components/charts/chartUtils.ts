/**
 * 自写 SVG 图表工具（无第三方图表库）。
 */
export interface ChartDatum {
  label: string;
  value: number;
}

/** 把最大值向上取整到「好看」的刻度（1/2/5×10^n） */
export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const exp = Math.floor(Math.log10(value));
  const base = Math.pow(10, exp);
  const n = value / base;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * base;
}

/** 值 → SVG y 坐标（0 在底部 height，max 在顶部 0） */
export function scaleY(value: number, max: number, height: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0 || height <= 0) return height;
  const ratio = Math.max(0, Math.min(1, value / max));
  return height - ratio * height;
}

export interface XYPoint {
  x: number;
  y: number;
}

/** 折线路径 */
export function buildLinePath(points: XYPoint[]): string {
  if (!points || points.length === 0) return '';
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(' ');
}

/** 面积路径（折线 + 底边闭合） */
export function buildAreaPath(points: XYPoint[], baselineY: number): string {
  if (!points || points.length === 0) return '';
  const line = buildLinePath(points);
  const first = points[0];
  const last = points[points.length - 1];
  return `${line} L${last.x.toFixed(2)},${baselineY.toFixed(2)} L${first.x.toFixed(2)},${baselineY.toFixed(2)} Z`;
}

/** 圆弧路径（角度制，0 度指向正右，顺时针） */
export function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const span = Math.min(359.999, Math.max(0, endDeg - startDeg));
  if (span <= 0 || r <= 0) return '';
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const s = toRad(startDeg);
  const e = toRad(startDeg + span);
  const x1 = cx + r * Math.cos(s);
  const y1 = cy + r * Math.sin(s);
  const x2 = cx + r * Math.cos(e);
  const y2 = cy + r * Math.sin(e);
  const largeArc = span > 180 ? 1 : 0;
  return `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${largeArc} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
}

/** 坐标轴刻度文案 */
export function formatTick(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const abs = Math.abs(v);
  if (abs >= 10000) return `${(v / 10000).toFixed(abs >= 100000 ? 0 : 1)}万`;
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(1);
}

/** 计算需要显示的 x 轴标签下标（数据点多时抽稀：首/中/尾） */
export function pickLabelIndices(count: number, maxLabels = 7): number[] {
  if (count <= 0) return [];
  if (count <= maxLabels) return Array.from({ length: count }, (_, i) => i);
  const mid = Math.floor((count - 1) / 2);
  return Array.from(new Set([0, mid, count - 1]));
}
