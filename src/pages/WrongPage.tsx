/**
 * 错题本（Tab 页）：题库切换（含全部题库）+ 章节/题型筛选 + 含已掌握开关
 * + 批量管理（删除错题 / 标记已掌握 / 取消已掌握）+ 「错题练习」。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import {
  BookX,
  Check,
  CheckCircle2,
  ChevronDown,
  Filter,
  Library,
  Play,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { Sheet } from '../components/Sheet';
import { ChapterTree } from '../components/ChapterTree';
import { QuestionListItem } from '../components/QuestionListItem';
import { ToggleRow } from '../components/Toggle';
import { useToast } from '../components/Toast';
import { useApp } from '../store/AppContext';
import { getQuestionsByKeys, listBanks, listWrong } from '../db/repo';
import { buildChapterTree, matchChapter } from '../core/chapters';
import { EmptyScopeError, createOrResumeSession } from '../core/session';
import { markMastered, removeWrong } from '../core/quiz';
import { readWrongFilterState, writeWrongFilterState } from '../core/uiMemory';
import { TYPE_LABEL, TYPE_ORDER } from '../types/models';
import type { ProgressRow, Question, ScopeFilter } from '../types/models';

interface WrongEntry {
  progress: ProgressRow;
  question: Question;
}

function typeRank(type: string): number {
  const i = (TYPE_ORDER as readonly string[]).indexOf(type || '');
  return i < 0 ? 100 : i;
}

export function WrongPage(): JSX.Element {
  const navigate = useNavigate();
  const { show } = useToast();
  const { settings, patchSettings } = useApp();

  const banks = useLiveQuery(() => listBanks(), []);
  const [bankFilter, setBankFilter] = useState<string>('all');
  /** 用户在本页手动切换过题库后，不再被设置变化覆盖 */
  const pickedRef = useRef(false);
  const [bankSheet, setBankSheet] = useState(false);
  const [filterSheet, setFilterSheet] = useState(false);
  const [includeMastered, setIncludeMastered] = useState(false);
  const [chapters, setChapters] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);

  // 记忆题库筛选（下次进入保持）
  const persistBankFilter = (id: string): void => {
    void patchSettings({ wrongBankFilter: id }).catch(() => undefined);
  };

  // 设置就绪后应用记忆的题库：wrongBankFilter → activeBankId → 全部题库
  useEffect(() => {
    if (pickedRef.current) return;
    const saved = settings.wrongBankFilter;
    const target = saved && saved.trim() ? saved : settings.activeBankId ?? 'all';
    setBankFilter((prev) => (prev === target ? prev : target));
  }, [settings.wrongBankFilter, settings.activeBankId]);

  // 所选题库被删除时回退到「全部题库」
  useEffect(() => {
    if (!banks || bankFilter === 'all') return;
    if (!banks.some((b) => b.id === bankFilter)) {
      setBankFilter('all');
      persistBankFilter('all');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [banks, bankFilter]);

  /**
   * v1.7（C18）：按 bankFilter 分桶装载筛选记忆（切换题库不沿用上一个题库的章节 / 题型筛选）。
   * 与上面的「题库记忆」effect 相互独立：首帧可能先按 'all' 装载再切到记忆题库（可接受）。
   */
  useEffect(() => {
    const mem = readWrongFilterState(bankFilter);
    setChapters(mem.chapters);
    setTypes(mem.types);
    setIncludeMastered(mem.includeMastered);
  }, [bankFilter]);

  const rawEntries = useLiveQuery<WrongEntry[]>(async () => {
    const rows = await listWrong(bankFilter === 'all' ? undefined : bankFilter, includeMastered);
    if (rows.length === 0) return [];
    const qs = await getQuestionsByKeys(rows.map((r) => r.key));
    const qMap = new Map<string, Question>();
    for (const q of qs) qMap.set(q.key, q);
    const out: WrongEntry[] = [];
    for (const r of rows) {
      const q = qMap.get(r.key);
      if (q) out.push({ progress: r, question: q });
    }
    out.sort((a, b) => (b.progress.lastTs || 0) - (a.progress.lastTs || 0));
    return out;
  }, [bankFilter, includeMastered]);

  const entries = rawEntries ?? [];

  /** v1.7（C17）：错题章节树（与旧 chapterOptions 同一数据源：entries，不受 types 过滤影响） */
  const wrongTree = useMemo(() => buildChapterTree(entries.map((e) => e.question)), [entries]);

  const bankMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of banks ?? []) m.set(b.id, b.name);
    return m;
  }, [banks]);

  const bankName = bankFilter === 'all' ? '全部题库' : bankMap.get(bankFilter) ?? '题库';

  // 可选筛选项（来自当前错题集合）
  const typeOptions = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) {
      const t = e.question.type || '';
      m.set(t, (m.get(t) ?? 0) + 1);
    }
    return Array.from(m.entries())
      .sort((a, b) => typeRank(a[0]) - typeRank(b[0]))
      .map(([type, count]) => ({ type, count }));
  }, [entries]);

  const visible = useMemo(
    () =>
      entries.filter((e) => {
        if (chapters.length > 0 && !matchChapter(e.question, chapters)) return false;
        if (types.length > 0 && !types.includes(e.question.type || '')) return false;
        return true;
      }),
    [entries, chapters, types],
  );

  const hasFilter = chapters.length > 0 || types.length > 0 || includeMastered;

  const changeBank = (id: string): void => {
    pickedRef.current = true;
    setBankFilter(id);
    setBankSheet(false);
    setSelected(new Set());
    setBatch(false);
    persistBankFilter(id);
  };

  const toggleSelect = (key: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  /** v1.7（C18）：把筛选态写回 `medexam.ui.wrong` 的当前 bankFilter 桶（未传字段沿用当前值） */
  const persistFilter = (
    patch: Partial<{ chapters: string[]; types: string[]; includeMastered: boolean }>,
  ): void => {
    writeWrongFilterState(bankFilter, {
      chapters: patch.chapters ?? chapters,
      types: patch.types ?? types,
      includeMastered: patch.includeMastered ?? includeMastered,
    });
  };

  const toggleChapter = (key: string): void => {
    let next: string[];
    if (chapters.includes(key)) {
      next = chapters.filter((k) => k !== key);
    } else {
      // 祖先吸收（与刷题设置页同逻辑）：选中某节点即包含其全部子孙
      const cleaned = chapters.filter(
        (k) => !(k === key || k.startsWith(`${key} / `) || key.startsWith(`${k} / `)),
      );
      next = [...cleaned, key];
    }
    setChapters(next);
    persistFilter({ chapters: next });
  };

  const toggleType = (type: string): void => {
    const next = types.includes(type) ? types.filter((t) => t !== type) : [...types, type];
    setTypes(next);
    persistFilter({ types: next });
  };

  const applyIncludeMastered = (v: boolean): void => {
    setIncludeMastered(v);
    persistFilter({ includeMastered: v });
  };

  const applyTypes = (next: string[]): void => {
    setTypes(next);
    persistFilter({ types: next });
  };

  const applyChapters = (next: string[]): void => {
    setChapters(next);
    persistFilter({ chapters: next });
  };

  const clearFilter = (): void => {
    setChapters([]);
    setTypes([]);
    setIncludeMastered(false);
    writeWrongFilterState(bankFilter, { chapters: [], types: [], includeMastered: false });
  };

  const selectedKeys = useMemo(() => {
    const set = new Set<string>();
    for (const e of visible) {
      if (selected.has(e.question.key)) set.add(e.question.key);
    }
    return set;
  }, [visible, selected]);

  const runBatch = async (action: 'remove' | 'master' | 'unmaster'): Promise<void> => {
    if (busy) return;
    const rows = visible.filter((e) => selected.has(e.question.key));
    if (rows.length === 0) {
      show('请先选择要操作的错题', 'error');
      return;
    }
    setBusy(true);
    try {
      for (const r of rows) {
        if (action === 'remove') await removeWrong(r.progress.bankId, r.question.key);
        else if (action === 'master') await markMastered(r.progress.bankId, r.question.key, true);
        else await markMastered(r.progress.bankId, r.question.key, false);
      }
      show(
        action === 'remove'
          ? `已删除 ${rows.length} 道错题`
          : action === 'master'
            ? `已标记 ${rows.length} 道为已掌握`
            : `已取消 ${rows.length} 道已掌握标记`,
        'success',
      );
      setSelected(new Set());
      setBatch(false);
    } catch (e) {
      show(e instanceof Error ? e.message : '操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const startPractice = async (): Promise<void> => {
    if (starting) return;
    if (bankFilter === 'all') {
      show('全部题库请先选择具体题库开始练习', 'error');
      setBankSheet(true);
      return;
    }
    if (visible.length === 0) {
      show('当前筛选下没有可练习的错题', 'error');
      return;
    }
    setStarting(true);
    try {
      const filter: ScopeFilter = { source: 'wrong' };
      if (chapters.length > 0) filter.chapters = chapters;
      if (types.length > 0) filter.types = types;
      if (includeMastered) filter.includeMastered = true;
      const s = await createOrResumeSession(bankFilter, 'wrong', filter);
      navigate(`/quiz/${s.id}`);
    } catch (e) {
      if (e instanceof EmptyScopeError) show(e.message, 'error');
      else show(e instanceof Error ? e.message : '创建错题练习失败', 'error');
    } finally {
      setStarting(false);
    }
  };

  const goPracticeBank = (): void => {
    if (bankFilter !== 'all') navigate(`/practice/${bankFilter}`);
    else navigate('/banks');
  };

  const loading = rawEntries === undefined;
  const allSelected = visible.length > 0 && selectedKeys.size === visible.length;

  return (
    <AppShell showTab>
      <PageHeader
        title="错题本"
        subtitle={`${bankName} · 共 ${entries.length} 题${includeMastered ? '（含已掌握）' : ''}`}
        right={
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="筛选"
              onClick={() => setFilterSheet(true)}
              className="relative flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 transition active:scale-95 active:bg-slate-100"
            >
              <Filter size={18} />
              {chapters.length > 0 || types.length > 0 ? (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary-600" />
              ) : null}
            </button>
            {visible.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setBatch((v) => !v);
                  setSelected(new Set());
                }}
                className={`h-9 rounded-xl px-2.5 text-[12px] font-medium transition active:scale-95 ${
                  batch ? 'bg-primary-600 text-white' : 'text-primary-600'
                }`}
              >
                {batch ? '完成' : '批量'}
              </button>
            ) : null}
          </div>
        }
      />

      <main className="flex-1 space-y-3 px-4 pb-40 pt-3">
        {/* 题库切换 + 错题练习 */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setBankSheet(true)}
            className="flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-left text-[13px] font-medium text-slate-700 transition active:scale-[0.99]"
          >
            <Library size={15} className="shrink-0 text-primary-600" />
            <span className="min-w-0 flex-1 truncate">{bankName}</span>
            <ChevronDown size={16} className="shrink-0 text-slate-400" />
          </button>
          <button
            type="button"
            disabled={starting}
            onClick={() => void startPractice()}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-primary-600 px-3.5 text-[13px] font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-60"
          >
            <Play size={15} />
            {starting ? '准备中…' : '错题练习'}
          </button>
        </div>

        {/* 已选筛选条件 */}
        {hasFilter ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {chapters.map((k) => (
              <span
                key={k}
                className="flex max-w-full items-center gap-1 rounded-md bg-primary-50 px-2 py-1 text-primary-700"
              >
                <span className="max-w-[180px] truncate">章节：{k}</span>
                <button type="button" aria-label="移除章节筛选" onClick={() => toggleChapter(k)}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {types.map((t) => (
              <span
                key={t || 'blank'}
                className="flex items-center gap-1 rounded-md bg-primary-50 px-2 py-1 text-primary-700"
              >
                题型：{TYPE_LABEL[t] ?? (t || '未分类')}
                <button type="button" aria-label="移除题型筛选" onClick={() => toggleType(t)}>
                  <X size={12} />
                </button>
              </span>
            ))}
            {includeMastered ? (
              <span className="flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-amber-700">
                含已掌握
                <button type="button" aria-label="移除含已掌握" onClick={() => applyIncludeMastered(false)}>
                  <X size={12} />
                </button>
              </span>
            ) : null}
            <button
              type="button"
              onClick={clearFilter}
              className="px-1 text-slate-400 underline-offset-2 active:underline"
            >
              清空
            </button>
          </div>
        ) : null}

        {/* 列表 */}
        {loading ? (
          <div className="space-y-2.5 pt-1">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-2xl bg-white shadow-card" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<BookX size={28} />}
            title="暂无错题"
            description={
              includeMastered
                ? '当前题库还没有错题记录，去练习中巩固一下吧。'
                : '练习中答错的题目会自动收录到这里，可随时重练或标记已掌握。'
            }
            action={
              <button
                type="button"
                onClick={goPracticeBank}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                去练习
              </button>
            }
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<Filter size={28} />}
            title="没有符合筛选条件的错题"
            description="试试调整章节、题型或打开「含已掌握」。"
            action={
              <button
                type="button"
                onClick={clearFilter}
                className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
              >
                清空筛选
              </button>
            }
          />
        ) : (
          <div className="space-y-2.5">
            {visible.map((e) => {
              const key = e.question.key;
              return (
                <QuestionListItem
                  key={key}
                  question={e.question}
                  progress={e.progress}
                  bankName={bankFilter === 'all' ? bankMap.get(e.progress.bankId) ?? '未知题库' : undefined}
                  selectable={batch}
                  selected={selected.has(key)}
                  onToggleSelect={batch ? () => toggleSelect(key) : undefined}
                  onClick={() => {
                    if (batch) {
                      toggleSelect(key);
                      return;
                    }
                    navigate(`/review/${e.progress.bankId}/${encodeURIComponent(e.question.no)}`);
                  }}
                />
              );
            })}
          </div>
        )}
      </main>

      {/* 批量操作栏（位于 TabBar 之上） */}
      {batch && visible.length > 0 ? (
        <div
          className="fixed left-1/2 z-30 w-full max-w-[480px] -translate-x-1/2 border-t border-slate-100 bg-white/95 px-4 pt-2.5 backdrop-blur"
          style={{ bottom: 'calc(56px + env(safe-area-inset-bottom))' }}
        >
          <div className="flex items-center justify-between pb-2 text-[12px]">
            <button
              type="button"
              onClick={() =>
                setSelected(allSelected ? new Set() : new Set(visible.map((e) => e.question.key)))
              }
              className="flex items-center gap-1 font-medium text-primary-600"
            >
              <span
                className={`flex h-4.5 w-4.5 items-center justify-center rounded border ${
                  allSelected ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-300 text-transparent'
                }`}
                style={{ width: 18, height: 18 }}
              >
                <Check size={13} strokeWidth={3} />
              </span>
              {allSelected ? '取消全选' : '全选'}
            </button>
            <span className="text-slate-400">已选 {selectedKeys.size} 题</span>
          </div>
          <div className="grid grid-cols-3 gap-2" style={{ paddingBottom: 10 }}>
            <button
              type="button"
              disabled={busy || selectedKeys.size === 0}
              onClick={() => void runBatch('remove')}
              className="flex h-10 items-center justify-center gap-1 rounded-xl border border-red-200 bg-red-50 text-[12px] font-medium text-red-600 transition active:scale-[0.98] disabled:opacity-50"
            >
              <Trash2 size={14} />
              删除错题
            </button>
            <button
              type="button"
              disabled={busy || selectedKeys.size === 0}
              onClick={() => void runBatch('master')}
              className="flex h-10 items-center justify-center gap-1 rounded-xl border border-green-200 bg-green-50 text-[12px] font-medium text-green-700 transition active:scale-[0.98] disabled:opacity-50"
            >
              <CheckCircle2 size={14} />
              标记已掌握
            </button>
            <button
              type="button"
              disabled={busy || selectedKeys.size === 0 || !includeMastered}
              onClick={() => void runBatch('unmaster')}
              className="flex h-10 items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white text-[12px] font-medium text-slate-600 transition active:scale-[0.98] disabled:opacity-50"
            >
              <RotateCcw size={14} />
              取消已掌握
            </button>
          </div>
        </div>
      ) : null}

      {/* 题库选择弹层 */}
      <Sheet open={bankSheet} title="选择题库" onClose={() => setBankSheet(false)}>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => changeBank('all')}
            className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition active:scale-[0.99] ${
              bankFilter === 'all'
                ? 'border-primary-300 bg-primary-50 text-primary-700'
                : 'border-slate-200 bg-white text-slate-700'
            }`}
          >
            <span className="text-[14px] font-medium">全部题库</span>
            {bankFilter === 'all' ? <Check size={17} /> : null}
          </button>
          {(banks ?? []).map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => changeBank(b.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-3 text-left transition active:scale-[0.99] ${
                bankFilter === b.id
                  ? 'border-primary-300 bg-primary-50 text-primary-700'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium">{b.name}</span>
                <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                  {b.subject} · 共 {b.qcount} 题
                </span>
              </span>
              {bankFilter === b.id ? <Check size={17} className="shrink-0" /> : null}
            </button>
          ))}
          {(banks ?? []).length === 0 ? (
            <p className="py-6 text-center text-[13px] text-slate-400">暂无题库</p>
          ) : null}
        </div>
      </Sheet>

      {/* 筛选弹层 */}
      <Sheet
        open={filterSheet}
        title="筛选错题"
        onClose={() => setFilterSheet(false)}
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={clearFilter}
              className="h-11 flex-1 rounded-xl border border-slate-200 bg-white text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
            >
              重置
            </button>
            <button
              type="button"
              onClick={() => setFilterSheet(false)}
              className="h-11 flex-[2] rounded-xl bg-primary-600 text-[14px] font-semibold text-white transition active:scale-[0.98]"
            >
              完成（{visible.length} 题）
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-50 px-3 py-1">
            <ToggleRow
              label="包含已掌握的错题"
              desc="开启后已标记「已掌握」的错题也会显示与参与练习"
              checked={includeMastered}
              onChange={applyIncludeMastered}
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-700">题型</span>
              {types.length > 0 ? (
                <button type="button" onClick={() => applyTypes([])} className="text-[12px] text-primary-600">
                  不限
                </button>
              ) : null}
            </div>
            {typeOptions.length === 0 ? (
              <p className="text-[12px] text-slate-400">暂无可选题型</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {typeOptions.map((o) => {
                  const on = types.includes(o.type);
                  return (
                    <button
                      key={o.type || 'blank'}
                      type="button"
                      onClick={() => toggleType(o.type)}
                      className={`rounded-xl border px-3 py-1.5 text-[13px] transition active:scale-[0.97] ${
                        on
                          ? 'border-primary-300 bg-primary-50 font-medium text-primary-700'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {TYPE_LABEL[o.type] ?? (o.type || '未分类')}
                      <span className="ml-1 text-[11px] text-slate-400">{o.count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-700">章节</span>
              {chapters.length > 0 ? (
                <button type="button" onClick={() => applyChapters([])} className="text-[12px] text-primary-600">
                  不限
                </button>
              ) : null}
            </div>
            {/* v1.7（C17）：章节区改为层级树（默认只展开一级；右列自动渲染「含子孙」题数徽标） */}
            <ChapterTree
              nodes={wrongTree}
              selectable
              selectedKeys={chapters}
              onToggle={(node) => toggleChapter(node.key)}
              defaultExpandDepth={0}
              focusKeys={chapters}
              emptyText="暂无可选章节"
            />
          </div>
        </div>
      </Sheet>
    </AppShell>
  );
}
