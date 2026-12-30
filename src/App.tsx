/**
 * 应用入口组件：
 * - ToastProvider / AppProvider（设置 + 字体变量 + dbReady）
 * - HashRouter 路由表（§11）
 * - AppBootstrap：首启写入内置题库（启动进度页），完成后渲染路由
 * - useAppBack：Android 返回键（优先关弹层 → 后退 → 首页退出）
 */
import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Stethoscope } from 'lucide-react';
import { AppProvider } from './store/AppContext';
import { ToastProvider } from './components/Toast';
import { useAppBack } from './hooks/useAppBack';
import { useScrollMemory } from './hooks/useScrollMemory';
import { useAutoBackupLifecycle } from './hooks/useAutoBackup';
import { getSeededVersion, seedBuiltinBanks, type SeedProgress } from './core/seed';
import { dbReady } from './db/db';
import { HomePage } from './pages/HomePage';
import { BanksPage } from './pages/BanksPage';
import { BankDetailPage } from './pages/BankDetailPage';
import { PracticeSetupPage } from './pages/PracticeSetupPage';
import { QuizPage } from './pages/QuizPage';
import { ExamResultPage } from './pages/ExamResultPage';
import { WrongPage } from './pages/WrongPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { StatsPage } from './pages/StatsPage';
import { ImportPage } from './pages/ImportPage';
import { ProfilePage } from './pages/ProfilePage';
import { SettingsPage } from './pages/SettingsPage';
import { ReviewPage } from './pages/ReviewPage';

/** 启动进度页（首启写入内置题库时展示） */
function SplashScreen({
  progress,
  error,
  onRetry,
}: {
  progress: SeedProgress | null;
  error: string;
  onRetry: () => void;
}): JSX.Element {
  const pct =
    progress && progress.bankTotal > 0
      ? Math.round(((progress.bankIndex + (progress.total > 0 ? progress.done / progress.total : 0)) / progress.bankTotal) * 100)
      : 0;
  const width = Math.max(4, Math.min(100, pct));

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#F5F7FA] px-6">
      <div className="w-full max-w-[360px] text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-600 text-white shadow-lg">
          <Stethoscope size={30} />
        </div>
        <h1 className="mt-4 text-[20px] font-semibold text-slate-900">医考智练</h1>
        <p className="mt-1 text-[12px] text-slate-400">离线医学考试刷题</p>

        {error ? (
          <>
            <p className="mt-6 rounded-xl bg-red-50 px-3 py-2.5 text-[12px] leading-relaxed text-red-600">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 h-11 w-full rounded-xl bg-primary-600 text-[14px] font-semibold text-white transition active:scale-[0.98]"
            >
              重试
            </button>
          </>
        ) : (
          <>
            <div className="mt-6 h-2 overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-primary-600 transition-all duration-300"
                style={{ width: `${width}%` }}
              />
            </div>
            <p className="mt-3 text-[12px] text-slate-500">
              {progress
                ? `正在准备内置题库：${progress.bankName}（${progress.bankIndex + 1}/${progress.bankTotal}）`
                : '正在准备内置题库…'}
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {progress
                ? `已写入 ${progress.done} / ${progress.total} 题`
                : '首次启动需要把内置题库写入本地存储，请稍候'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** 路由表（§11） */
function AppRoutes(): JSX.Element {
  useAppBack();
  // v1.7：全局滚动记忆 / 恢复（HASH 路由下 location.key 语义同样成立）
  useScrollMemory();
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/banks" element={<BanksPage />} />
      <Route path="/bank/:bankId" element={<BankDetailPage />} />
      <Route path="/practice/:bankId" element={<PracticeSetupPage />} />
      <Route path="/quiz/:sessionId" element={<QuizPage />} />
      <Route path="/exam-result/:sessionId" element={<ExamResultPage />} />
      <Route path="/wrong" element={<WrongPage />} />
      <Route path="/favorites" element={<FavoritesPage />} />
      <Route path="/stats" element={<StatsPage />} />
      <Route path="/import" element={<ImportPage />} />
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/review/:bankId/:qno" element={<ReviewPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** 启动引导：dbReady → 是否需要首启 seed → 渲染路由 */
function AppBootstrap(): JSX.Element {
  const [phase, setPhase] = useState<'loading' | 'seeding' | 'ready' | 'error'>('loading');
  const [progress, setProgress] = useState<SeedProgress | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  // 自动本地备份（v1.2）：ready 后注册监听（打开 / 退出各写 1 份学习进度快照）
  useAutoBackupLifecycle(phase === 'ready');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await dbReady();
        const seededVersion = await getSeededVersion();
        if (seededVersion) {
          if (!cancelled) setPhase('ready');
          return;
        }
        if (!cancelled) setPhase('seeding');
        await seedBuiltinBanks((p) => {
          if (!cancelled) setProgress(p);
        });
        if (!cancelled) setPhase('ready');
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : '初始化失败，请重试');
          setPhase('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (phase === 'ready') return <AppRoutes />;

  return (
    <SplashScreen
      progress={phase === 'seeding' ? progress : null}
      error={phase === 'error' ? error : ''}
      onRetry={() => {
        setError('');
        setProgress(null);
        setPhase('loading');
        setAttempt((n) => n + 1);
      }}
    />
  );
}

export default function App(): JSX.Element {
  return (
    <ToastProvider>
      <AppProvider>
        <HashRouter>
          <AppBootstrap />
        </HashRouter>
      </AppProvider>
    </ToastProvider>
  );
}
