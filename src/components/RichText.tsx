/**
 * RichText：安全渲染富文本（Markdown 子集 + 白名单 HTML）。
 */
import { renderForDisplay } from '../core/richText';

export interface RichTextProps {
  text?: string | null;
  className?: string;
  /** 文本为空时的占位（默认 '—'；传 '' 表示不显示占位） */
  emptyText?: string;
}

export function RichText({ text, className, emptyText = '—' }: RichTextProps): JSX.Element {
  const raw = text == null ? '' : String(text);
  if (!raw.trim()) {
    if (!emptyText) return <span className={className} />;
    return <span className={`text-slate-400 ${className ?? ''}`}>{emptyText}</span>;
  }
  return (
    <div
      className={`rich-text ${className ?? ''}`}
      dangerouslySetInnerHTML={{ __html: renderForDisplay(raw) }}
    />
  );
}
