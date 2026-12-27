/**
 * 选项行：圆标（A/B/C…）+ 富文本内容 + 状态色。
 * 状态：idle / selected / correct / wrong / dim
 */
import { Check, X } from 'lucide-react';
import { renderForDisplay } from '../core/richText';

export type OptionState = 'idle' | 'selected' | 'correct' | 'wrong' | 'dim';

export interface OptionItemProps {
  index: number;
  content: string;
  state: OptionState;
  onClick?: () => void;
  disabled?: boolean;
}

interface StateStyle {
  wrap: string;
  badge: string;
  icon?: 'check' | 'x';
}

const STYLES: Record<OptionState, StateStyle> = {
  idle: {
    wrap: 'border-slate-200 bg-white text-slate-800 active:bg-slate-50',
    badge: 'bg-slate-100 text-slate-500',
  },
  selected: {
    wrap: 'border-primary-500 bg-primary-50 text-slate-900 ring-1 ring-primary-200',
    badge: 'bg-primary-600 text-white',
  },
  correct: {
    wrap: 'border-green-500 bg-green-50 text-slate-900',
    badge: 'bg-green-600 text-white',
    icon: 'check',
  },
  wrong: {
    wrap: 'border-red-500 bg-red-50 text-slate-900',
    badge: 'bg-red-600 text-white',
    icon: 'x',
  },
  dim: {
    wrap: 'border-slate-200 bg-slate-50 text-slate-400',
    badge: 'bg-slate-200 text-slate-500',
  },
};

export function OptionItem({ index, content, state, onClick, disabled }: OptionItemProps): JSX.Element {
  const letter = String.fromCharCode(65 + Math.max(0, Math.min(25, index)));
  const st = STYLES[state] ?? STYLES.idle;
  const html = String(content ?? '').trim() ? renderForDisplay(content) : '';
  const Interactive = !!onClick && !disabled;
  return (
    <button
      type="button"
      disabled={!Interactive}
      onClick={Interactive ? onClick : undefined}
      className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
        st.wrap
      } ${Interactive ? 'active:scale-[0.995]' : 'cursor-default'}`}
    >
      <span
        className={`mt-[3px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${st.badge}`}
      >
        {letter}
      </span>
      <span
        className={`rich-text min-w-0 flex-1 break-words leading-relaxed ${
          state === 'dim' ? 'text-slate-400' : ''
        }`}
        dangerouslySetInnerHTML={{ __html: html || '&nbsp;' }}
      />
      {st.icon === 'check' ? (
        <Check size={18} className="mt-[3px] shrink-0 text-green-600" strokeWidth={2.6} />
      ) : st.icon === 'x' ? (
        <X size={18} className="mt-[3px] shrink-0 text-red-600" strokeWidth={2.6} />
      ) : null}
    </button>
  );
}
