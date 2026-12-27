/**
 * ProgressRing：SVG 环形进度（首页 / 题库详情 / 成绩页）。
 */
import type { ReactNode } from 'react';
import { clamp } from '../core/utils';

export interface ProgressRingProps {
  /** 0..100 */
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  trackColor?: string;
  children?: ReactNode;
  className?: string;
}

export function ProgressRing({
  value,
  size = 120,
  stroke = 10,
  color = '#2563eb',
  trackColor = '#e2e8f0',
  children,
  className,
}: ProgressRingProps): JSX.Element {
  const v = clamp(Number.isFinite(value) ? value : 0, 0, 100);
  const radius = Math.max(1, (size - stroke) / 2);
  const circumference = 2 * Math.PI * radius;
  const dash = (circumference * v) / 100;
  const center = size / 2;
  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center ${className ?? ''}`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={center} cy={center} r={radius} fill="none" stroke={trackColor} strokeWidth={stroke} />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${Math.max(0, circumference - dash)}`}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}
