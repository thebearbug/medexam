/**
 * 我的（Tab 页）：品牌头 + 学习概览 + 入口集合（统计/错题/收藏/题库）
 * + 数据备份与恢复 + 恢复内置题库 + 设置 + 关于。
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  BarChart3,
  BookX,
  ChevronRight,
  Database,
  Download,
  Info,
  Library,
  RotateCcw,
  Settings,
  Star,
  Upload,
  UserRound,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { Dialog } from '../components/Dialog';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useApp } from '../store/AppContext';
import { listBanks } from '../db/repo';
import { emptyOverview, getGlobalOverview } from '../core/stats';
import { backupFileName, createBackup, restoreBackup, validateBackup } from '../core/backup';
import { listAutoBackups, restoreAutoBackup, type AutoBackupMeta } from '../core/autobackup';
import { restoreBuiltinBanks } from '../core/seed';
import { pickFile, saveBlobToDevice } from '../core/files';
import { formatDate, formatDateTimeSec, formatDateTimeShort, formatPercent } from '../core/utils';
import { APP_VERSION, AUTO_BACKUP_LIMIT, AUTO_BACKUP_TRIGGER_LABEL, FONT_SIZES } from '../types/models';
import type { BackupFile } from '../types/models';

type BusyKind = 'backup' | 'restore' | 'builtin' | 'autorestore' | null;

function MenuRow({
  icon,
  label,
  desc,
  right,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  desc?: string;
  right?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition active:bg-slate-50 disabled:opacity-50"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-600">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-slate-800">{label}</span>
        {desc ? <span className="mt-0.5 block truncate text-[11px] text-slate-400">{desc}</span> : null}
      </span>
      {right ?? <ChevronRight size={17} className="shrink-0 text-slate-300" />}
    </button>
  );
}

function CountBadge({ n }: { n?: number }): JSX.Element | null {
  if (!n || n <= 0) return null;
  return (
    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
      {n}
    </span>
  );
}

export function ProfilePage(): JSX.Element {
  const navigate = useNavigate();
  const { show } = useToast();
  const { settings } = useApp();

  const banks = useLiveQuery(() => listBanks(), []) ?? [];
  const overview = useLiveQuery(() => getGlobalOverview(), []) ?? emptyOverview();

  const [busy, setBusy] = useState<BusyKind>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [pendingName, setPendingName] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoPending, setAutoPending] = useState<AutoBackupMeta | null>(null);

  // 自动备份列表（最多 5 条元信息；写入后 useLiveQuery 自动刷新）
  const autoList = useLiveQuery(() => listAutoBackups(), []) ?? [];

  const totalQ = useMemo(() => banks.reduce((s, b) => s + (b.qcount || 0), 0), [banks]);
  const fontIdx = Math.max(0, Math.min(FONT_SIZES.length - 1, Math.round(settings.fontSize || 0)));
  const fontPx = FONT_SIZES[fontIdx] ?? FONT_SIZES[2];

  /** 备份学习数据：导出全部表为 JSON 文件 */
  const handleBackup = async (): Promise<void> => {
    if (busy) return;
    setBusy('backup');
    try {
      const backup = await createBackup();
      const name = backupFileName();
      await saveBlobToDevice(name, JSON.stringify(backup), 'application/json');
      show(`备份已导出：${name}`, 'success');
    } catch (e) {
      show(e instanceof Error ? e.message : '备份失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  /** 选择备份文件并校验 → 弹出覆盖确认 */
  const handlePickBackup = async (): Promise<void> => {
    if (busy) return;
    const picked = await pickFile('.json');
    if (!picked) return;
    setBusy('restore');
    try {
      const text = await picked.text();
      let obj: unknown;
      try {
        obj = JSON.parse(String(text ?? '').replace(/^\uFEFF/, ''));
      } catch {
        throw new Error('文件不是有效的 JSON，无法作为备份恢复');
      }
      const v = validateBackup(obj);
      if (!v.ok) {
        show(v.errors[0] ?? '备份文件校验失败', 'error');
        return;
      }
      setPending(obj as BackupFile);
      setPendingName(picked.name);
    } catch (e) {
      show(e instanceof Error ? e.message : '读取备份文件失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmRestore = async (): Promise<void> => {
    if (!pending || busy) return;
    setBusy('restore');
    try {
      await restoreBackup(pending, 'overwrite');
      setPending(null);
      setPendingName('');
      show('学习数据已恢复', 'success');
    } catch (e) {
      show(e instanceof Error ? e.message : '恢复失败，数据未被修改', 'error');
    } finally {
      setBusy(null);
    }
  };

  /** 从自动备份恢复学习进度（仅覆盖进度相关表，题库与题目不变） */
  const handleAutoRestore = async (): Promise<void> => {
    if (!autoPending || busy) return;
    const id = autoPending.id;
    setBusy('autorestore');
    try {
      await restoreAutoBackup(id);
      setAutoPending(null);
      show('已从自动备份恢复', 'success');
    } catch (e) {
      show(e instanceof Error ? e.message : '恢复失败，数据未被修改', 'error');
    } finally {
      setBusy(null);
    }
  };

  /** 恢复缺失的内置题库（已存在的不覆盖） */
  const handleRestoreBuiltin = async (): Promise<void> => {
    if (busy) return;
    setBusy('builtin');
    try {
      const r = await restoreBuiltinBanks();
      if (r.restored.length === 0) {
        show(`内置题库已存在，跳过 ${r.skipped.length} 个`);
      } else {
        show(
          `已恢复 ${r.restored.length} 个内置题库${
            r.skipped.length > 0 ? `，跳过 ${r.skipped.length} 个已存在` : ''
          }`,
          'success',
        );
      }
    } catch (e) {
      show(e instanceof Error ? e.message : '恢复内置题库失败', 'error');
    } finally {
      setBusy(null);
    }
  };

  const pendingMessage = useMemo(() => {
    if (!pending) return '';
    const d = pending.data;
    const ts = pending.exportedAt ? new Date(pending.exportedAt).getTime() : NaN;
    const when = Number.isFinite(ts) ? formatDate(ts) : '未知时间';
    const lines = [
      `备份时间：${when}`,
      `包含：题库 ${d.banks?.length ?? 0} 个 · 题目 ${d.questions?.length ?? 0} 题 · 做题记录 ${
        d.progress?.length ?? 0
      } 条 · 练习会话 ${d.sessions?.length ?? 0} 个`,
      `恢复后当前全部学习数据（含题库、错题、收藏、统计）将被覆盖且不可撤销，确定继续吗？`,
    ];
    if (pendingName) lines.unshift(`文件：${pendingName}`);
    return lines.join('\n');
  }, [pending, pendingName]);

  const aboutMessage = [
    `版本 ${APP_VERSION}`,
    '',
    '医考智练是一款离线医学考试刷题应用：支持顺序 / 随机 / 章节 / 题型 / 错题 / 收藏练习与限时模拟考试，内置医学题库，也可导入自己的 Excel / CSV / JSON 题库。',
    '',
    `当前共有 ${banks.length} 个题库 · 合计 ${totalQ} 题。`,
    '所有学习数据仅保存在本机（浏览器 / 设备），不会上传；可通过「备份学习数据」导出保存。',
  ].join('\n');

  return (
    <AppShell showTab>
      <PageHeader title="我的" subtitle="医考智练 · 离线医学刷题" />

      <main className="flex-1 space-y-3.5 px-4 pb-24 pt-3">
        {/* 品牌头 + 概览 */}
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary-600 to-primary-700 p-4 text-white shadow-lg">
          <div className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/10" />
          <div className="pointer-events-none absolute -bottom-12 right-10 h-24 w-24 rounded-full bg-white/5" />
          <div className="relative flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15">
              <UserRound size={24} />
            </div>
            <div className="min-w-0">
              <p className="text-[17px] font-semibold leading-tight">医考智练</p>
              <p className="mt-0.5 truncate text-[12px] text-primary-100/85">数据仅保存在本机 · 随时随地离线刷题</p>
            </div>
          </div>
          <div className="relative mt-4 grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-white/10 py-2">
              <div className="text-[17px] font-semibold leading-none">{overview.totalAttempts}</div>
              <div className="mt-1 text-[11px] text-primary-100/80">累计答题</div>
            </div>
            <div className="rounded-xl bg-white/10 py-2">
              <div className="text-[17px] font-semibold leading-none">
                {overview.totalAttempts > 0 ? formatPercent(overview.accuracy) : '—'}
              </div>
              <div className="mt-1 text-[11px] text-primary-100/80">正确率</div>
            </div>
            <div className="rounded-xl bg-white/10 py-2">
              <div className="text-[17px] font-semibold leading-none">{overview.wrongCount}</div>
              <div className="mt-1 text-[11px] text-primary-100/80">错题</div>
            </div>
            <div className="rounded-xl bg-white/10 py-2">
              <div className="text-[17px] font-semibold leading-none">{overview.favCount}</div>
              <div className="mt-1 text-[11px] text-primary-100/80">收藏</div>
            </div>
          </div>
        </section>

        {/* 学习入口 */}
        <section className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-card">
          <MenuRow
            icon={<BarChart3 size={18} />}
            label="学习统计"
            desc="趋势 · 章节 · 题型正确率"
            onClick={() => navigate('/stats')}
          />
          <MenuRow
            icon={<BookX size={18} />}
            label="错题本"
            desc="错题重练 · 标记已掌握"
            onClick={() => navigate('/wrong')}
            right={
              <span className="flex shrink-0 items-center gap-1.5">
                <CountBadge n={overview.wrongCount} />
                <ChevronRight size={17} className="text-slate-300" />
              </span>
            }
          />
          <MenuRow
            icon={<Star size={18} />}
            label="收藏夹"
            desc="收藏题目 · 集中练习"
            onClick={() => navigate('/favorites')}
            right={
              <span className="flex shrink-0 items-center gap-1.5">
                <CountBadge n={overview.favCount} />
                <ChevronRight size={17} className="text-slate-300" />
              </span>
            }
          />
          <MenuRow
            icon={<Library size={18} />}
            label="题库管理"
            desc={`${banks.length} 个题库 · 共 ${totalQ} 题`}
            onClick={() => navigate('/banks')}
          />
        </section>

        {/* 数据与备份 */}
        <section className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-card">
          <MenuRow
            icon={<Upload size={18} />}
            label="导入题库"
            desc="Excel / CSV / JSON 文件导入"
            onClick={() => navigate('/import')}
          />
          <MenuRow
            icon={<Download size={18} />}
            label={busy === 'backup' ? '正在导出备份…' : '备份学习数据'}
            desc="导出全部题库、做题记录与设置（JSON）"
            disabled={busy !== null}
            onClick={() => void handleBackup()}
          />
          <MenuRow
            icon={<Database size={18} />}
            label={busy === 'restore' && !pending ? '正在读取备份…' : '恢复学习数据'}
            desc="选择备份文件恢复（覆盖当前全部数据）"
            disabled={busy !== null}
            onClick={() => void handlePickBackup()}
          />
          <MenuRow
            icon={<Archive size={18} />}
            label="自动备份"
            desc={
              autoList[0]
                ? `最近：${formatDateTimeShort(autoList[0].createdAt)}（${
                    AUTO_BACKUP_TRIGGER_LABEL[autoList[0].trigger]
                  }）· 保留 ${AUTO_BACKUP_LIMIT} 份`
                : '暂无自动备份'
            }
            onClick={() => setAutoOpen(true)}
          />
          <MenuRow
            icon={<RotateCcw size={18} />}
            label={busy === 'builtin' ? '正在恢复内置题库…' : '恢复内置题库'}
            desc="仅补齐缺失的内置题库，不覆盖已有数据"
            disabled={busy !== null}
            onClick={() => void handleRestoreBuiltin()}
          />
        </section>

        {/* 设置与其他 */}
        <section className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-card">
          <MenuRow
            icon={<Settings size={18} />}
            label="设置"
            desc={`当前字号 ${fontPx}px · 交互偏好`}
            onClick={() => navigate('/settings')}
          />
          <MenuRow
            icon={<Info size={18} />}
            label="关于医考智练"
            desc={`版本 ${APP_VERSION}`}
            onClick={() => setAboutOpen(true)}
          />
        </section>

        <p className="pb-2 text-center text-[11px] text-slate-400">{`医考智练 ${APP_VERSION} · 离线刷题 · 数据本地存储`}</p>
      </main>

      {/* 恢复确认 */}
      <Dialog
        open={!!pending}
        title="恢复学习数据"
        message={pendingMessage}
        danger
        confirmText="覆盖并恢复"
        cancelText="取消"
        loading={busy === 'restore' && !!pending}
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => {
          if (busy === 'restore' && pending) return;
          setPending(null);
          setPendingName('');
        }}
      />

      {/* 自动备份列表 */}
      <Sheet open={autoOpen} title="自动备份" onClose={() => setAutoOpen(false)}>
        {autoList.length === 0 ? (
          <p className="py-6 text-center text-[12px] leading-relaxed text-slate-400">
            暂无自动备份。每次打开或退出应用时会自动保存一次学习进度。
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {autoList.map((item) => (
              <div key={item.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[14px] font-medium text-slate-800">
                      {formatDateTimeSec(item.createdAt)}
                    </span>
                    <span className="shrink-0 rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-medium text-primary-600">
                      {AUTO_BACKUP_TRIGGER_LABEL[item.trigger]}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-[11px] text-slate-400">
                    做题记录 {item.counts.attempts} 条 · {Math.max(1, Math.round(item.size / 1024))} KB
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => {
                    setAutoPending(item);
                    setAutoOpen(false);
                  }}
                  className="h-9 shrink-0 rounded-xl border border-primary-200 bg-primary-50 px-3.5 text-[13px] font-semibold text-primary-600 transition active:scale-[0.98] disabled:opacity-50"
                >
                  恢复
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-center text-[11px] text-slate-400">
          最多保留最近 {AUTO_BACKUP_LIMIT} 份，仅含学习进度，不含题库题目
        </p>
      </Sheet>

      {/* 自动备份恢复确认 */}
      <Dialog
        open={!!autoPending}
        title="恢复自动备份？"
        message={
          autoPending
            ? `用该自动备份覆盖当前学习进度，题库与题目不变。\n当前答题记录、错题、收藏、学习会话、每日统计与设置将被替换为 ${formatDate(
                autoPending.createdAt,
              )} 的进度，操作不可撤销。`
            : ''
        }
        danger
        confirmText="覆盖并恢复"
        cancelText="取消"
        loading={busy === 'autorestore'}
        onConfirm={() => void handleAutoRestore()}
        onCancel={() => {
          if (busy === 'autorestore') return;
          setAutoPending(null);
        }}
      />

      {/* 关于 */}
      <Dialog
        open={aboutOpen}
        title="关于医考智练"
        message={aboutMessage}
        hideCancel
        confirmText="知道了"
        onConfirm={() => setAboutOpen(false)}
        onCancel={() => setAboutOpen(false)}
      />
    </AppShell>
  );
}
