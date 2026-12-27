/**
 * 折线图（SVG，自适应宽度，无第三方依赖）。
 */
import { buildAreaPath, buildLinePath, formatTick, niceMax, pickLabelIndices, scaleY } from './chartUtils';
import type { ChartDatum } from './chartUtils';

export interface LineChartProps {
  data: ChartDatum[];
  height?: number;
  color?: string;
  showArea?: boolean;
  yMax?: number;
}

const VIEW_W = 320;
const PAD_L = 30;
const PAD_R = 10;
const PAD_T = 10;
const PAD_B = 22;

export function LineChart({
  data,
  height = 140,
  color = '#2563eb',
  showArea = true,
  yMax,
}: LineChartProps): JSX.Element | null {
  if (!Array.isArray(data) || data.length === 0) return null;
  const maxVal = Math.max(0, ...data.map((d) => (Number.isFinite(d.value) ? d.value : 0)));
  const top = yMax && yMax > 0 ? yMax : niceMax(maxVal);
  const plotW = VIEW_W - PAD_L - PAD_R;
  const plotH = Math.max(10, height - PAD_T - PAD_B);
  const n = data.length;
  const xOf = (i: number): number =>
    n === 1 ? PAD_L + plotW / 2 : PAD_L + (plotW * i) / (n - 1);
  const yOf = (v: number): number => PAD_T + scaleY(v, top, plotH);
  const points = data.map((d, i) => ({ x: xOf(i), y: yOf(Number.isFinite(d.value) ? d.value : 0) }));
  const linePath = buildLinePath(points);
  const areaPath = showArea ? buildAreaPath(points, PAD_T + plotH) : '';
  const labelIdx = pickLabelIndices(n, 7);
  const gradId = `line-grad-${Math.round(top * 1000)}-${n}`;
  const ticks = [0, 0.5, 1];

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${height}`}
      className="h-auto w-full"
      role="img"
      aria-label="趋势折线图"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.22} />
          <stop offset="100%" stopColor={color} stopOpacity={0.02} />
        </linearGradient>
      </defs>
      {ticks.map((t) => {
        const y = PAD_T + plotH - plotH * t;
        return (
          <g key={t}>
            <line
              x1={PAD_L}
              x2={VIEW_W - PAD_R}
              y1={y}
              y2={y}
              stroke="#e2e8f0"
              strokeWidth={1}
              strokeDasharray={t === 0 ? undefined : '3 3'}
            />
            <text x={PAD_L - 4} y={y + 3} textAnchor="end" fontSize={9} fill="#94a3b8">
              {formatTick(top * t)}
            </text>
          </g>
        );
      })}
      {showArea && areaPath ? <path d={areaPath} fill={`url(#${gradId})`} /> : null}
      {linePath ? <path d={linePath} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /> : null}
      {n <= 14
        ? points.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={2.4} fill="#fff" stroke={color} strokeWidth={1.6} />
          ))
        : null}
      {labelIdx.map((i) => (
        <text
          key={i}
          x={xOf(i)}
          y={height - 6}
          textAnchor={n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
          fontSize={9}
          fill="#94a3b8"
        >
          {data[i]?.label ?? ''}
        </text>
      ))}
    </svg>
  );
}
