/**
 * 题库页：题库卡片列表 + 新建 / 导入 / 恢复内置题库。
 */
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { Database, FolderOpen, Library, Plus, Upload } from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { BankCard } from '../components/BankCard';
import { EmptyState } from '../components/EmptyState';
import { Sheet } from '../components/Sheet';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { getBankStats } from '../core/stats';
import { listBanks } from '../db/repo';
import { createBank, restoreBuiltin } from '../core/bankAdmin';
import type { Bank, BankStats } from '../types/models';

interface BankWithStats {
  bank: Bank;
  stats: BankStats;
}

export function BanksPage(): JSX.Element {
  const navigate = useNavigate();
  const { show } = useToast();
  const data = useLiveQuery<BankWithStats[]>(async () => {
    const list = await listBanks();
    const out: BankWithStats[] = [];
    for (const b of list) {
      out.push({ bank: b, stats: await getBankStats(b.id) });
    }
    return out;
  }, []);

  const [actionOpen, setActionOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const closeAction = (): void => setActionOpen(false);

  const openNew = (): void => {
    setActionOpen(false);
    setName('');
    setSubject('');
    setNewOpen(true);
  };

  const handleCreate = async (): Promise<void> => {
    if (creating) return;
    const n = name.trim();
    if (!n) {
      show('请输入题库名称', 'error');
      return;
    }
    setCreating(true);
    try {
      const bank = await createBank({ name: n, subject: subject.trim() || '自定义' });
      setNewOpen(false);
      show('题库已创建', 'success');
      navigate(`/bank/${bank.id}`);
    } catch (e) {
      show(e instanceof Error ? e.message : '创建题库失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (): Promise<void> => {
    if (restoring) return;
    setActionOpen(false);
    setRestoring(true);
    try {
      const r = await restoreBuiltin();
      if (r.restored.length > 0) show(`已恢复 ${r.restored.length} 个内置题库`, 'success');
      else show('内置题库均已存在，无需恢复');
    } catch (e) {
      show(e instanceof Error ? e.message : '恢复内置题库失败', 'error');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <AppShell showTab>
      <PageHeader
        title="题库"
        subtitle={data ? `共 ${data.length} 个题库` : undefined}
        right={
          <button
            type="button"
            aria-label="更多操作"
            onClick={() => setActionOpen(true)}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-600 text-white transition active:scale-95"
          >
            <Plus size={20} />
          </button>
        }
      />
      <main className="flex-1 space-y-3 px-4 pb-24 pt-3">
        {data === undefined ? (
          <div className="py-16 text-center text-[13px] text-slate-400">正在加载题库…</div>
        ) : data.length === 0 ? (
          <EmptyState
            icon={<Library size={28} />}
            title="还没有题库"
            description="恢复内置医学题库，或导入自己的题库文件（Excel / CSV / JSON）。"
            action={
              <>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => void handleRestore()}
                  className="h-11 rounded-xl bg-primary-600 px-4 text-[14px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
                >
                  {restoring ? '正在恢复…' : '恢复内置题库'}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/import')}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-4 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
                >
                  导入题库
                </button>
              </>
            }
          />
        ) : (
          <>
            {data.map((item) => (
              <BankCard
                key={item.bank.id}
                bank={item.bank}
                stats={item.stats}
                onClick={() => navigate(`/bank/${item.bank.id}`)}
              />
            ))}
            <p className="pt-2 text-center text-[11px] text-slate-400">
              点击卡片进入题库详情 · 右上角「+」新建或导入
            </p>
          </>
        )}
      </main>

      <Sheet open={actionOpen} title="题库操作" onClose={closeAction}>
        <div className="space-y-2 pb-2">
          <button
            type="button"
            onClick={openNew}
            className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-white p-3 text-left transition active:bg-slate-50"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-50 text-primary-600">
              <Plus size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium text-slate-800">新建空题库</span>
              <span className="mt-0.5 block text-[12px] text-slate-400">先创建题库，再导入题目</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActionOpen(false);
              navigate('/import');
            }}
            className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-white p-3 text-left transition active:bg-slate-50"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-50 text-green-600">
              <Upload size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium text-slate-800">导入题库文件</span>
              <span className="mt-0.5 block text-[12px] text-slate-400">Excel / CSV / JSON，支持追加到已有题库</span>
            </span>
          </button>
          <button
            type="button"
            disabled={restoring}
            onClick={() => void handleRestore()}
            className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-white p-3 text-left transition active:bg-slate-50 disabled:opacity-60"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
              {restoring ? <FolderOpen size={20} /> : <Database size={20} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium text-slate-800">
                {restoring ? '正在恢复内置题库…' : '恢复内置题库'}
              </span>
              <span className="mt-0.5 block text-[12px] text-slate-400">
                仅补齐缺失的内置题库（外科学 / 内科学 / 全科 / 神经病学）
              </span>
            </span>
          </button>
        </div>
      </Sheet>

      <Dialog
        open={newOpen}
        title="新建题库"
        message="创建后可导入题目或手动添加内容。"
        confirmText="创建"
        loading={creating}
        onCancel={() => setNewOpen(false)}
        onConfirm={() => void handleCreate()}
      >
        <div className="space-y-2.5">
          <label className="block">
            <span className="mb-1 block text-[12px] text-slate-500">题库名称（必填）</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：内科学期中复习"
              className="h-11 w-full rounded-xl border border-slate-200 px-3 text-[14px] text-slate-800 outline-none focus:border-primary-400"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[12px] text-slate-500">科目（可选）</span>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="例如：内科学"
              className="h-11 w-full rounded-xl border border-slate-200 px-3 text-[14px] text-slate-800 outline-none focus:border-primary-400"
            />
          </label>
        </div>
      </Dialog>
    </AppShell>
  );
}
