/**
 * 分段控件（字号档位 / 时间范围 / 策略选择）。
 */
export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
}

export interface SegmentedProps<T extends string | number> {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  size?: 'sm' | 'md';
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  className,
  size = 'md',
}: SegmentedProps<T>): JSX.Element {
  const pad = size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-[13px]';
  return (
    <div
      className={`inline-flex items-center rounded-xl bg-slate-100 p-1 ${
        className ?? ''
      }`}
      role="tablist"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`whitespace-nowrap rounded-lg font-medium transition active:scale-[0.98] ${pad} ${
              active ? 'bg-white text-primary-600 shadow-sm' : 'text-slate-500'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
