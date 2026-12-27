/**
 * TabBar：底部 4 个主 Tab（首页 / 题库 / 错题 / 我的）。
 * 固定在视口底部并居中限宽 480px；适配安全区。
 */
import { BookX, Home, Library, UserRound } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

interface TabItem {
  to: string;
  label: string;
  icon: typeof Home;
  exact?: boolean;
}

const TABS: TabItem[] = [
  { to: '/', label: '首页', icon: Home, exact: true },
  { to: '/banks', label: '题库', icon: Library },
  { to: '/wrong', label: '错题', icon: BookX },
  { to: '/profile', label: '我的', icon: UserRound },
];

export function isTabPath(pathname: string): string | null {
  for (const t of TABS) {
    if (t.exact ? pathname === t.to : pathname === t.to || pathname.startsWith(`${t.to}/`)) {
      return t.to;
    }
    if (t.to === '/banks' && pathname.startsWith('/bank/')) return '/banks';
  }
  return null;
}

export function TabBar(): JSX.Element {
  const { pathname } = useLocation();
  const active = isTabPath(pathname);
  return (
    <nav
      className="fixed bottom-0 left-1/2 z-30 w-full max-w-[480px] -translate-x-1/2 border-t border-slate-200/80 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-float backdrop-blur md:rounded-b-3xl"
      aria-label="主导航"
    >
      <div className="grid h-14 grid-cols-4">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = active === tab.to;
          return (
            <Link
              key={tab.to}
              to={tab.to}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition active:scale-95 ${
                isActive ? 'text-primary-600' : 'text-slate-400'
              }`}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon size={22} strokeWidth={isActive ? 2.4 : 2} />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
