/**
 * 全局返回栈：Sheet / Dialog 打开时注册关闭回调；
 * 硬件返回键优先弹栈关闭弹层，其次才是页面返回。
 */
import { useEffect, useRef } from 'react';

type BackHandler = () => void;

const stack: BackHandler[] = [];

/** 压入一个关闭回调，返回注销函数 */
export function pushBackHandler(handler: BackHandler): () => void {
  stack.push(handler);
  return () => {
    const i = stack.lastIndexOf(handler);
    if (i >= 0) stack.splice(i, 1);
  };
}

/** 弹出栈顶并执行；没有可关闭的弹层时返回 false */
export function popBackHandler(): boolean {
  while (stack.length > 0) {
    const fn = stack.pop();
    if (!fn) continue;
    try {
      fn();
      return true;
    } catch {
      // 继续尝试上一个
    }
  }
  return false;
}

/** 清空返回栈（路由切换兜底） */
export function clearBackHandlers(): void {
  stack.length = 0;
}

/** React hook：active 为 true 时把 handler 注册到返回栈 */
export function useBackHandler(active: boolean, handler: BackHandler): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return undefined;
    return pushBackHandler(() => ref.current());
  }, [active]);
}
