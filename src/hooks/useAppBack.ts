/**
 * Android 硬件返回键处理（仅在原生平台注册）：
 * 1) 优先关闭打开的 Sheet / Dialog
 * 2) 非根路径 → 返回上一页
 * 3) 根路径 → 退出 App
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { popBackHandler } from './useBackStack';

export function useAppBack(): void {
  const navigate = useNavigate();
  const location = useLocation();
  const locRef = useRef(location.pathname);
  locRef.current = location.pathname;

  useEffect(() => {
    let native = false;
    try {
      native = Capacitor.isNativePlatform();
    } catch {
      native = false;
    }
    if (!native) return undefined;
    let disposed = false;
    const listenerPromise = App.addListener('backButton', () => {
      if (popBackHandler()) return;
      const path = locRef.current || '/';
      if (path !== '/') {
        if (window.history.length > 1) navigate(-1);
        else navigate('/');
      } else {
        void App.exitApp();
      }
    });
    return () => {
      disposed = true;
      void listenerPromise
        .then((listener) => {
          if (disposed) void listener.remove();
        })
        .catch(() => undefined);
    };
  }, [navigate]);
}
