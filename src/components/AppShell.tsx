/**
 * AppShell：移动优先页面外壳（桌面端居中 480px 卡片）。
 */
import type { ReactNode } from 'react';
import { TabBar } from './TabBar';

export interface AppShellProps {
  children: ReactNode;
  /** 是否显示底部 TabBar",
   */
  showTab?: boolean;
  className?: string;
}

export function AppShell({ children, showTab = false, className }: AppShellProps): JSX.Element {
  return (
    <div className="min-h-[100dvh] bg-[#eef2f7] md:py-4">
      <div
        className={`relative mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col bg-[#F5F7FA] md:min-h-[calc(100dvh-32px)] md:rounded-3xl md:shadow-lg ${
          className ?? ''
        }`}
      >
        {children}
        {showTab ? <TabBar /> : null}
      </div>
    </div>
  );
}
