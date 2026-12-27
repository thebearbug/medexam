/**
 * 设置页：字号（Segmented 5 档，即时生效并持久化）+ 交互偏好开关
 * + 数据统计摘要 + 恢复出厂设置（清空全部数据并重新写入内置题库）。
 */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, RotateCcw, Type } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { Segmented } from '../components/Segmented';
import { ToggleRow } from '../components/Toggle';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { useApp } from '../store/AppContext';
import { listBanks } from '../db/repo';
import { emptyOverview, getGlobalOverview } from '../core/stats';
import { clearAllData } from '../core/bankAdmin';
import { resetAutoBackupAfterFactoryReset } from '../core/autobackup';
import { seedBuiltinBanks } from '../core/seed';
import { FONT_LABELS, FONT_SIZES } from '../types/models';

export function SettingsPage(): JSX.Element {
  const navigate = useNavigate();
  const { show } = useToast();
  const { settings, patchSettings } = useApp();

  const banks = useLiveQuery(() => listBanks(), []) ?? [];
  const overview = useLiveQuery(() => getGlobalOverview(), []) ?? emptyOverview();

  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const fontIdx = Math.max(0, Math.min(FONT_SIZES.length - 1, Math.round(settings.fontSize || 0)));
  const fontPx = FONT_SIZES[fontIdx] ?? FONT_SIZES[2];

  const totalQ = useMemo(() => banks.reduce((s, b) => s + (b.qcount || 0), 0), [banks]);
  const donePct = totalQ > 0 ? Math.min(100, Math.round((overview.doneCount / totalQ) * 100)) : 0;

  const changeFont = (v: number): void => {
    void patchSettings({ fontSize: v }).catch(() => {
      show('保存设置失败', 'error');
    });
  };

  const handleReset = async (): Promise<void> => {
    if (resetting) return;
    setResetting(true);
    try {
      await clearAllData();
      await seedBuiltinBanks();
      // 清空后补一份空的自动备份（open），本次加载不会再写第二份
      await resetAutoBackupAfterFactoryReset();
      setResetOpen(false);
      show('已恢复出厂设置，并重新写入内置题库', 'success');
    } catch (e) {
      show(e instanceof Error ? e.message : '恢复出厂失败', 'error');
    } finally {
      setResetting(false);
    }
  };

  return (
    <AppShell>
      <PageHeader title="设置" onBack={() => navigate(-1)} />

      <main className="flex-1 space-y-3.5 px-4 pb-10 pt-3">
        {/* 字号 */}
        <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
          <div className="mb-3 flex items-center gap-1.5">
            <Type size={16} className="text-primary-600" />
            <h3 className="text-[14px] font-semibold text-slate-800">题目字号</h3>
            <span className="ml-auto text-[11px] text-slate-400">当前 {fontPx}px</span>
          </div>
          <div className="flex justify-center">
            <Segmented<number>
              value={fontIdx}
              options={FONT_LABELS.map((label, i) => ({ value: i, label }))}
              onChange={changeFont}
            />
          </div>
          <div className="mt-3 rounded-xl bg-slate-50 p-3">
            <p className="quiz-body font-medium leading-relaxed text-slate-800">
              急性心肌梗死最典型的临床表现是？
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              示例题干按所选字号显示，答题页的题干、选项与解析会同步变化。
            </p>
          </div>
        </section>

        {/* 交互偏好 */}
        <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
          <h3 className="mb-1.5 text-[14px] font-semibold text-slate-800">交互偏好</h3>
          <div className="divide-y divide-slate-100">
            <div className="py-2.5">
              <ToggleRow
                label="提交后自动跳下一题"
                desc="练习模式提交答案后自动跳转下一题（模拟考不生效）"
                checked={!!settings.autoNext}
                onChange={(v) => {
                  void patchSettings({ autoNext: v }).catch(() => show('保存设置失败', 'error'));
                }}
              />
            </div>
            <div className="py-2.5">
              <ToggleRow
                label="提交后自动展开解析"
                desc="关闭后提交只显示对错，需点击「查看答案解析」"
                checked={settings.autoShowExplain !== false}
                onChange={(v) => {
                  void patchSettings({ autoShowExplain: v }).catch(() => show('保存设置失败', 'error'));
                }}
              />
            </div>
          </div>
        </section>

        {/* 数据统计摘要 */}
        <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
          <h3 className="mb-2.5 text-[14px] font-semibold text-slate-800">数据概览</h3>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-slate-50 py-2">
              <div className="text-[16px] font-semibold leading-none text-slate-900">{banks.length}</div>
              <div className="mt-1 text-[11px] text-slate-400">题库</div>
            </div>
            <div className="rounded-xl bg-slate-50 py-2">
              <div className="text-[16px] font-semibold leading-none text-slate-900">{totalQ}</div>
              <div className="mt-1 text-[11px] text-slate-400">题目</div>
            </div>
            <div className="rounded-xl bg-slate-50 py-2">
              <div className="text-[16px] font-semibold leading-none text-slate-900">{overview.doneCount}</div>
              <div className="mt-1 text-[11px] text-slate-400">已做题目</div>
            </div>
          </div>
          <div className="mt-3">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-slate-500">题库完成进度</span>
              <span className="text-slate-400">
                {overview.doneCount} / {totalQ} 题 · {donePct}%
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-primary-500 transition-all" style={{ width: `${donePct}%` }} />
            </div>
          </div>
        </section>

        {/* 恢复出厂设置 */}
        <section className="rounded-2xl border border-red-100 bg-white p-4 shadow-card">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
              <AlertTriangle size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[14px] font-semibold text-slate-800">恢复出厂设置</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                清空全部数据（题库、题目、做题记录、错题、收藏、设置）并重新写入内置题库，操作不可撤销。
                建议先到「我的 → 备份学习数据」保存一份备份。
              </p>
              <button
                type="button"
                disabled={resetting}
                onClick={() => setResetOpen(true)}
                className="mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 text-[14px] font-semibold text-red-600 transition active:scale-[0.98] disabled:opacity-50"
              >
                <RotateCcw size={16} />
                恢复出厂设置
              </button>
            </div>
          </div>
        </section>

        <p className="pb-2 text-center text-[11px] text-slate-400">设置修改后立即生效并自动保存</p>
      </main>

      <Dialog
        open={resetOpen}
        title="恢复出厂设置"
        message={`将清空当前全部数据（${banks.length} 个题库 · ${totalQ} 题 · ${overview.totalAttempts} 条答题记录），并重新写入内置题库。\n\n此操作不可撤销，确定继续吗？`}
        danger
        confirmText="清空并重置"
        cancelText="取消"
        loading={resetting}
        onConfirm={() => void handleReset()}
        onCancel={() => {
          if (!resetting) setResetOpen(false);
        }}
      />
    </AppShell>
  );
}
