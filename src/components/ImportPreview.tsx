/**
 * 导入预览：统计条 + 前 N 条有效题目卡片 + 问题清单（行号/级别/字段/原因）。
 * 仅用于导入向导第 ③ 步。
 */
import { AlertTriangle, XCircle } from 'lucide-react';
import { inferKind, normalizeAnswer, normalizeType, optionLabel } from '../core/answer';
import { RichText } from './RichText';
import { stripHtmlTags } from '../core/utils';
import { TYPE_LABEL, TYPE_ORDER } from '../types/models';
import type { BankFileQuestion, ParsedBank } from '../types/models';

export interface ImportPreviewProps {
  parsed: ParsedBank;
  /** 最多预览多少条题目（默认 20） */
  limit?: number;
}

const MAX_ISSUES = 100;

const FIELD_LABEL: Record<string, string> = {
  row: '数据行',
  no: '题目编号',
  stem: '题干',
  type: '题型',
  options: '选项',
  answer: '正确答案',
  refAnswer: '参考答案',
  explanation: '解析',
  chapter: '章节',
  difficulty: '难度',
  materialId: '材料编号',
  materialText: '共用材料',
};

function typeOrder(t: string): number {
  if (!t) return 99;
  const i = (TYPE_ORDER as readonly string[]).indexOf(t);
  return i < 0 ? 98 : i;
}

/** 单条题目预览卡片 */
function PreviewCard({ q, idx }: { q: BankFileQuestion; idx: number }): JSX.Element {
  const options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o ?? ''));
  const kind = inferKind(q.type ?? '', options, q.answer ?? '');
  const typeCode = normalizeType(q.type ?? '');
  const isEssay = kind === 'essay';
  const answer = normalizeAnswer(q.answer);
  const isMulti = answer.length > 1;
  const chapter = Array.isArray(q.chapter) ? q.chapter : [];

  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-3.5 shadow-card">
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
          #{q.no || idx + 1}
        </span>
        <span className="rounded bg-primary-50 px-1.5 py-0.5 font-medium text-primary-700">
          {TYPE_LABEL[typeCode] ?? '未分类'}
        </span>
        {isEssay ? (
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">简答</span>
        ) : isMulti ? (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-600">多选</span>
        ) : null}
        {chapter.length > 0 ? (
          <span className="max-w-[200px] truncate text-slate-400">{chapter.join(' / ')}</span>
        ) : null}
        {q.materialId ? (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-600">材料 {q.materialId}</span>
        ) : null}
      </div>

      {q.materialText ? (
        <div className="mb-2 rounded-xl border border-amber-200/60 bg-amber-50/70 p-2.5">
          <RichText text={q.materialText} className="text-[12px] leading-relaxed text-slate-700" />
        </div>
      ) : null}

      <RichText text={q.stem} emptyText="（题干为空）" className="text-[13px] font-medium leading-relaxed text-slate-900" />

      {!isEssay && options.length > 0 ? (
        <div className="mt-2 space-y-1">
          {options.map((o, i) => (
            <div key={i} className="flex items-start gap-1.5 text-[12px] leading-relaxed text-slate-600">
              <span className="mt-0.5 shrink-0 font-semibold text-slate-400">{optionLabel(i)}</span>
              <RichText text={o} className="min-w-0 flex-1" emptyText="（空选项）" />
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-2 text-[12px]">
        {isEssay ? (
          <div className="flex items-start gap-1">
            <span className="shrink-0 text-slate-400">参考答案：</span>
            <RichText text={q.refAnswer} className="min-w-0 flex-1 text-slate-700" emptyText="（无）" />
          </div>
        ) : (
          <span className="font-medium text-green-600">正确答案：{answer || '—'}</span>
        )}
      </div>

      {q.explanation ? (
        <div className="mt-1 flex items-start gap-1 text-[11px] text-slate-400">
          <span className="shrink-0">解析：</span>
          <span className="line-clamp-2 min-w-0 flex-1">{stripHtmlTags(q.explanation)}</span>
        </div>
      ) : null}
    </div>
  );
}

export function ImportPreview({ parsed, limit = 20 }: ImportPreviewProps): JSX.Element {
  const stats = parsed.stats;
  const preview = parsed.questions.slice(0, Math.max(0, limit));
  const typeEntries = Object.entries(stats.typeCounts).sort((a, b) => typeOrder(a[0]) - typeOrder(b[0]));
  const issues = parsed.issues;

  return (
    <div className="space-y-4">
      {/* 统计条 */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-slate-100 bg-white p-3 text-center shadow-card">
          <div className="text-[18px] font-semibold leading-none text-slate-900">{stats.total}</div>
          <div className="mt-1 text-[11px] text-slate-400">数据行数</div>
        </div>
        <div className="rounded-xl border border-green-100 bg-white p-3 text-center shadow-card">
          <div className="text-[18px] font-semibold leading-none text-green-600">{stats.valid}</div>
          <div className="mt-1 text-[11px] text-slate-400">有效题数</div>
        </div>
        <div
          className={`rounded-xl border p-3 text-center shadow-card ${
            stats.errorRows > 0 ? 'border-red-100 bg-white' : 'border-slate-100 bg-white'
          }`}
        >
          <div
            className={`text-[18px] font-semibold leading-none ${
              stats.errorRows > 0 ? 'text-red-600' : 'text-slate-900'
            }`}
          >
            {stats.errorRows}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">错误行</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {typeEntries.map(([t, n]) => (
          <span key={t || 'blank'} className="rounded-md bg-primary-50 px-2 py-1 font-medium text-primary-700">
            {TYPE_LABEL[t] ?? (t || '未分类')} {n}
          </span>
        ))}
        <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-500">章节 {stats.chapters.length} 个</span>
      </div>

      {/* 题目预览 */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-slate-700">题目预览</h3>
          <span className="text-[11px] text-slate-400">
            显示前 {preview.length} 条 / 有效 {stats.valid} 条
          </span>
        </div>
        {preview.length === 0 ? (
          <p className="rounded-2xl bg-white py-8 text-center text-[13px] text-slate-400 shadow-card">
            没有可预览的有效题目
          </p>
        ) : (
          <div className="space-y-2.5">
            {preview.map((q, idx) => (
              <PreviewCard key={`${q.no ?? 'no'}-${idx}`} q={q} idx={idx} />
            ))}
          </div>
        )}
      </div>

      {/* 问题清单 */}
      {issues.length > 0 ? (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-slate-700">问题清单</h3>
            <span className="text-[11px] text-slate-400">共 {issues.length} 条</span>
          </div>
          <div className="space-y-1.5">
            {issues.slice(0, MAX_ISSUES).map((it, i) => (
              <div
                key={i}
                className={`flex items-start gap-2 rounded-xl px-2.5 py-2 text-[12px] leading-relaxed ${
                  it.level === 'error' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'
                }`}
              >
                {it.level === 'error' ? (
                  <XCircle size={14} className="mt-0.5 shrink-0" />
                ) : (
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    第 {it.row} 行
                    <span className="ml-1.5 rounded bg-white/70 px-1 py-0.5 text-[10px] font-normal">
                      {FIELD_LABEL[it.field] ?? it.field}
                    </span>
                    <span className="ml-1 text-[10px] opacity-80">{it.level === 'error' ? '错误' : '提示'}</span>
                  </div>
                  <div className="mt-0.5 break-words">{it.message}</div>
                </div>
              </div>
            ))}
            {issues.length > MAX_ISSUES ? (
              <p className="pt-1 text-center text-[11px] text-slate-400">
                仅显示前 {MAX_ISSUES} 条，共 {issues.length} 条问题
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
