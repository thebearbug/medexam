/**
 * 柱状图（SVG，自适应宽度；全 0 数据不产生 NaN）。
 */
import { formatTick, niceMax, pickLabelIndices, scaleY } from './chartUtils';
import type { ChartDatum } from './chartUtils';

export interface BarChartProps {
  data: ChartDatum[];
  height?: number;
  color?: string;
  yMax?: number;
}

const VIEW_W = 320;
const PAD_L = 30;
const PAD_R = 10;
const PAD_T = 10;
const PAD_B = 22;

export function BarChart({ data, height = 140, color = '#3b82f6', yMax }: BarChartProps): JSX.Element | null {
  if (!Array.isArray(data) || data.length === 0) return null;
  const maxVal = Math.max(0, ...data.map((d) => (Number.isFinite(d.value) ? d.value : 0)));
  const top = yMax && yMax > 0 ? yMax : niceMax(maxVal);
  const plotW = VIEW_W - PAD_L - PAD_R;
  const plotH = Math.max(10, height - PAD_T - PAD_B);
  const baseY = PAD_T + plotH;
  const n = data.length;
  const slot = plotW / n;
  const barW = Math.max(2, Math.min(18, slot * 0.62));
  const labelIdx = new Set(pickLabelIndices(n, 7));
  const ticks = [0, 0.5, 1];

  return (
    <svg viewBox={`0 0 ${VIEW_W} ${height}`} className="h-auto w-full" role="img" aria-label="柱状图">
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
      {data.map((d, i) => {
        const v = Number.isFinite(d.value) ? Math.max(0, d.value) : 0;
        const h = Math.max(0, plotH - scaleY(v, top, plotH));
        const cx = PAD_L + slot * i + slot / 2;
        const x = cx - barW / 2;
        const y = baseY - h;
        return (
          <g key={i}>
            {h > 0 ? (
              <rect x={x} y={y} width={barW} height={h} rx={Math.min(3, barW / 2)} fill={color} opacity={0.85} />
            ) : (
              <rect x={x} y={baseY - 1} width={barW} height={1} fill="#e2e8f0" />
            )}
            {labelIdx.has(i) ? (
              <text
                x={cx}
                y={height - 6}
                textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
                fontSize={9}
                fill="#94a3b8"
              >
                {d.label}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
