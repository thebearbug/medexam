/**
 * 题库详情：完整概览与操作卡（顺序/随机练习 + 追加导入 / 导出 / 重命名 / 删除）→ 章节目录（默认全部折叠，只显示顶层章节）→ 题型统计。
 */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Pencil,
  Play,
  Shuffle,
  Trash2,
  Upload,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { ProgressRing } from '../components/ProgressRing';
import { ChapterTree } from '../components/ChapterTree';
import { TypeStats } from '../components/TypeStats';
import { Sheet } from '../components/Sheet';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { useRestoreOnPop } from '../hooks/useScrollMemory';
import { buildChapterTree, chapterKey } from '../core/chapters';
import { detectBankTypeMode } from '../core/sorter';
import { getBankStats, getTypeStats } from '../core/stats';
import { aggregateChapterProgress } from '../core/chapterProgress';
import { exportBank } from '../core/exporter';
import { saveBlobToDevice } from '../core/files';
import { deleteBank, renameBank } from '../core/bankAdmin';
import { getBank, getProgress, getQuestions } from '../db/repo';
import { formatPercent } from '../core/utils';
import type { Bank } from '../types/models';

export function BankDetailPage(): JSX.Element {
  const { bankId = '' } = useParams();
  const navigate = useNavigate();
  const { show } = useToast();

  const bank = useLiveQuery<Bank | null>(
    async () => (await getBank(bankId)) ?? null,
    [bankId],
  );
  const stats = useLiveQuery(() => getBankStats(bankId), [bankId]);
  const questions = useLiveQuery(() => getQuestions(bankId), [bankId]);
  // v1.5：节点级（含子孙）章节进度在 useMemo 中纯计算（避免新增 async 聚合的 PSD 风险）
  const progressMap = useLiveQuery(() => getProgress(bankId), [bankId]);
  const typeStats = useLiveQuery(() => getTypeStats(bankId), [bankId]) ?? [];

  const [exportOpen, setExportOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameVal, setRenameVal] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const tree = useMemo(
    () => buildChapterTree(questions ?? [], bank?.chapterOrder),
    [questions, bank?.chapterOrder],
  );
  const statMap = useMemo(
    () => (questions && progressMap ? aggregateChapterProgress(questions, progressMap) : undefined),
    [questions, progressMap],
  );
  const typeMode = useMemo(() => detectBankTypeMode(questions ?? []), [questions]);

  const loading = bank === undefined || questions === undefined;
  const notFound = bank === null;
  /** v1.7：仅「应用内 POP 返回」时恢复章节树展开态（整页加载 / 前进 → 默认全折叠） */
  const restoreOnPop = useRestoreOnPop();

  const goChapter = (key: string): void => {
    navigate(`/practice/${bankId}?chapter=${encodeURIComponent(key)}`);
  };
  const goType = (type: string): void => {
    navigate(`/practice/${bankId}?type=${encodeURIComponent(type)}`);
  };

  const handleExport = async (format: 'xlsx' | 'csv' | 'json'): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await exportBank(bankId, format);
      await saveBlobToDevice(res.filename, res.blob, res.mime);
      setExportOpen(false);
      show(`已导出：${res.filename}`, 'success');
    } catch (e) {
      show(e instanceof Error ? e.message : '导出失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await renameBank(bankId, renameVal);
      setRenameOpen(false);
      show('已重命名', 'success');
    } catch (e) {
      show(e instanceof Error ? e.message : '重命名失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteBank(bankId);
      setDeleteOpen(false);
      show('题库已删除', 'success');
      navigate('/banks', { replace: true });
    } catch (e) {
      show(e instanceof Error ? e.message : '删除失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const total = bank?.qcount ?? 0;
  const done = stats?.doneCount ?? 0;
  const progressPct = total > 0 ? Math.min(100, (done / total) * 100) : 0;

  return (
    <AppShell>
      <PageHeader
        title={bank?.name ?? '题库详情'}
        subtitle={bank?.subject}
        onBack={() => navigate('/banks')}
        right={
          bank ? (
            <button
              type="button"
              aria-label="重命名"
              onClick={() => {
                setRenameVal(bank.name);
                setRenameOpen(true);
              }}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 transition active:scale-95 active:bg-slate-100"
            >
              <Pencil size={18} />
            </button>
          ) : null
        }
      />
      <main className="flex-1 space-y-4 px-4 pb-10 pt-3">
        {loading ? (
          <div className="py-16 text-center text-[13px] text-slate-400">正在加载题库…</div>
        ) : notFound || !bank ? (
          <EmptyState
            icon={<FileText size={28} />}
            title="题库不存在"
            description="该题库可能已被删除，请返回题库列表重新选择。"
            action={
              <button
                type="button"
                onClick={() => navigate('/banks', { replace: true })}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white active:scale-[0.98]"
              >
                返回题库列表
              </button>
            }
          />
        ) : (
          <>
            {/* 完整概览与操作卡（进度环 + 题库信息 + 顺序/随机练习 + 追加导入/导出/重命名/删除） */}
            <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
              <div className="flex items-center gap-4">
                <ProgressRing value={progressPct} size={88} stroke={9}>
                  <span className="text-[19px] font-semibold leading-none text-slate-900">
                    {Math.round(progressPct)}%
                  </span>
                  <span className="mt-0.5 text-[10px] text-slate-400">已完成</span>
                </ProgressRing>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h2 className="truncate text-[17px] font-semibold text-slate-900">{bank.name}</h2>
                    {bank.builtin ? (
                      <span className="shrink-0 rounded bg-primary-50 px-1.5 py-0.5 text-[10px] font-medium text-primary-600">
                        内置
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-slate-400">
                    {bank.description || `${bank.subject} · 共 ${total} 题`}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-500">
                    <span>
                      共 <b className="text-slate-800">{total}</b> 题
                    </span>
                    <span>
                      已做 <b className="text-primary-600">{done}</b>
                    </span>
                    <span>
                      正确率{' '}
                      <b className="text-slate-800">
                        {stats && stats.attempts > 0 ? formatPercent(stats.accuracy) : '—'}
                      </b>
                    </span>
                    <span>
                      错题 <b className="text-red-500">{stats?.wrongCount ?? 0}</b>
                    </span>
                    <span>
                      收藏 <b className="text-amber-500">{stats?.favCount ?? 0}</b>
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => navigate(`/practice/${bankId}?mode=seq`)}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-primary-600 text-[14px] font-semibold text-white transition active:scale-[0.98]"
                >
                  <Play size={16} />
                  顺序练习
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/practice/${bankId}?mode=random`)}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-primary-200 bg-white text-[14px] font-semibold text-primary-700 transition active:scale-[0.98]"
                >
                  <Shuffle size={16} />
                  随机练习
                </button>
              </div>

              <div className="mt-2 grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => navigate(`/import?bankId=${encodeURIComponent(bankId)}`)}
                  className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[12px] text-slate-600 transition active:scale-[0.97] active:bg-slate-100"
                >
                  <Upload size={18} />
                  追加导入
                </button>
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[12px] text-slate-600 transition active:scale-[0.97] active:bg-slate-100"
                >
                  <Download size={18} />
                  导出
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRenameVal(bank.name);
                    setRenameOpen(true);
                  }}
                  className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[12px] text-slate-600 transition active:scale-[0.97] active:bg-slate-100"
                >
                  <Pencil size={18} />
                  重命名
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteOpen(true)}
                  className="flex flex-col items-center gap-1 rounded-xl bg-red-50/70 py-2.5 text-[12px] text-red-600 transition active:scale-[0.97] active:bg-red-50"
                >
                  <Trash2 size={18} />
                  删除
                </button>
              </div>
            </section>

            {/* 章节目录（紧随概览卡；默认全部折叠，只显示顶层章节，点箭头可展开） */}
            <section>
              <div className="mb-2 flex items-center justify-between px-0.5">
                <h3 className="text-[14px] font-semibold text-slate-800">章节目录</h3>
                <span className="shrink-0 pl-2 text-[11px] text-slate-400">点击章节开始该章节练习</span>
              </div>
              {tree.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-5 text-center shadow-card">
                  <p className="text-[13px] leading-relaxed text-slate-500">
                    该题库暂无题目，导入题目后会自动生成章节目录
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate(`/import?bankId=${encodeURIComponent(bankId)}`)}
                    className="mt-3 inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-primary-600 px-4 text-[13px] font-semibold text-white transition active:scale-[0.98]"
                  >
                    <Upload size={15} />
                    去导入题目
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-100 bg-white p-1.5 shadow-card">
                  <ChapterTree
                    nodes={tree}
                    onSelect={(node) => goChapter(node.key)}
                    statMap={statMap}
                    showStats
                    defaultExpandDepth={0}
                    persistKey={bankId}
                    restoreOnMount={restoreOnPop}
                  />
                </div>
              )}
            </section>

            {/* 题型统计 */}
            <section>
              <div className="mb-2 flex items-center justify-between px-0.5">
                <h3 className="text-[14px] font-semibold text-slate-800">题型分类</h3>
                <span className="text-[11px] text-slate-400">点击题型针对性练习</span>
              </div>
              {typeMode === 'none' ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white/70 p-4 text-[13px] leading-relaxed text-slate-500">
                  该题库<b className="text-slate-700">没有题型标记</b>，按顺序 / 随机 / 章节练习即可。
                </div>
              ) : (
                <>
                  {typeMode === 'partial' ? (
                    <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-700">
                      部分题目未标记题型，已归入「未分类」。
                    </p>
                  ) : null}
                  <TypeStats stats={typeStats} onSelect={goType} />
                </>
              )}
            </section>

            <p className="pt-1 text-center text-[11px] text-slate-300">
              共 {tree.length} 个章节 · {typeStats.length} 个题型分类
            </p>
          </>
        )}
      </main>

      {/* 导出格式选择 */}
      <Sheet open={exportOpen} title="导出题库" onClose={() => setExportOpen(false)}>
        <div className="space-y-2 pb-2">
          {(
            [
              {
                fmt: 'xlsx' as const,
                label: 'Excel 表格（.xlsx）',
                desc: '可用 Excel / WPS 打开编辑，也可再次导入',
                icon: FileSpreadsheet,
                cls: 'bg-green-50 text-green-600',
              },
              {
                fmt: 'csv' as const,
                label: 'CSV 表格（.csv）',
                desc: 'UTF-8 带 BOM，通用文本表格格式',
                icon: FileText,
                cls: 'bg-primary-50 text-primary-600',
              },
              {
                fmt: 'json' as const,
                label: 'JSON 题库文件（.json）',
                desc: '包含完整结构（章节顺序 / 共用材料 / 共用选项）',
                icon: FileJson,
                cls: 'bg-amber-50 text-amber-600',
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.fmt}
                type="button"
                disabled={busy}
                onClick={() => void handleExport(item.fmt)}
                className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-white p-3 text-left transition active:bg-slate-50 disabled:opacity-60"
              >
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.cls}`}>
                  <Icon size={20} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium text-slate-800">{item.label}</span>
                  <span className="mt-0.5 block text-[12px] text-slate-400">{item.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Sheet>

      {/* 重命名 */}
      <Dialog
        open={renameOpen}
        title="重命名题库"
        confirmText="保存"
        loading={busy}
        onCancel={() => setRenameOpen(false)}
        onConfirm={() => void handleRename()}
      >
        <input
          value={renameVal}
          onChange={(e) => setRenameVal(e.target.value)}
          placeholder="请输入新的题库名称"
          className="h-11 w-full rounded-xl border border-slate-200 px-3 text-[14px] text-slate-800 outline-none focus:border-primary-400"
        />
      </Dialog>

      {/* 删除确认 */}
      <Dialog
        open={deleteOpen}
        title="删除题库？"
        danger
        confirmText="确认删除"
        loading={busy}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void handleDelete()}
        message={`将永久删除题库「${bank?.name ?? ''}」及其全部 ${total} 道题目、作答记录、错题与收藏，操作不可恢复。`}
      />
    </AppShell>
  );
}
