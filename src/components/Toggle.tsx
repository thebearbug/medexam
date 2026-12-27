/**
 * 开关行：标签 + 说明 + 右侧 Switch。
 */
export interface ToggleRowProps {
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function ToggleRow({ label, desc, checked, onChange, disabled }: ToggleRowProps): JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 py-1 text-left disabled:opacity-50"
      role="switch"
      aria-checked={checked}
    >
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-slate-700">{label}</span>
        {desc ? <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">{desc}</span> : null}
      </span>
      <span
        className={`relative inline-block h-6 w-11 shrink-0 rounded-full transition ${
          checked ? 'bg-primary-600' : 'bg-slate-200'
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
            checked ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </span>
    </button>
  );
}
