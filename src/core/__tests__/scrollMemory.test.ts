import { beforeEach, describe, expect, it } from 'vitest';
import {
  HARD_TOP_PREFIXES,
  SCROLL_MAX_ENTRIES,
  SCROLL_STORE_KEY,
  clearScrollStore,
  dropScrollEntry,
  loadScrollEntry,
  normalizeScrollY,
  parseScrollStore,
  putScrollEntry,
  readScrollStore,
  saveScrollEntry,
  scrollPathOf,
  serializeScrollStore,
  shouldRestoreScroll,
  type ScrollStore,
} from '../scrollMemory';
import { uiKey } from '../uiMemory';

beforeEach(() => {
  clearScrollStore();
});

describe('scrollMemory：纯函数', () => {
  it('1. scrollPathOf 拼接 pathname + search', () => {
    expect(scrollPathOf('/bank/x', '?a=1')).toBe('/bank/x?a=1');
    expect(scrollPathOf('/bank/x', '')).toBe('/bank/x');
    expect(scrollPathOf('/bank/x', undefined as unknown as string)).toBe('/bank/x');
  });

  it('2. 答题页 / 成绩页恒置顶（shouldRestoreScroll=false）', () => {
    expect(shouldRestoreScroll('/quiz/s-1')).toBe(false);
    expect(shouldRestoreScroll('/exam-result/e1')).toBe(false);
    expect(HARD_TOP_PREFIXES).toEqual(['/quiz/', '/exam-result/']);
  });

  it('3. 其它页面允许恢复', () => {
    expect(shouldRestoreScroll('/practice/p1')).toBe(true);
    expect(shouldRestoreScroll('/')).toBe(true);
    expect(shouldRestoreScroll('/wrong')).toBe(true);
  });

  it('4. normalizeScrollY：负 / 非数 → 0；四舍五入；字符串数字可解析', () => {
    expect(normalizeScrollY(-5)).toBe(0);
    expect(normalizeScrollY(NaN)).toBe(0);
    expect(normalizeScrollY(12.6)).toBe(13);
    expect(normalizeScrollY('30')).toBe(30);
  });

  it('5. parseScrollStore：损坏 / 数组 → {}；合法原样', () => {
    expect(parseScrollStore(null)).toEqual({});
    expect(parseScrollStore(undefined)).toEqual({});
    expect(parseScrollStore('{')).toEqual({});
    expect(parseScrollStore('[]')).toEqual({});
    expect(parseScrollStore('{"k":{"y":1,"path":"/p"}}')).toEqual({ k: { y: 1, path: '/p' } });
  });

  it('6. putScrollEntry：返回新对象 + 同 key 覆盖 + 超 max 裁剪最旧', () => {
    const base: ScrollStore = { a: { y: 10, path: '/a' }, b: { y: 20, path: '/b' } };
    const next = putScrollEntry(base, 'c', { y: 30, path: '/c' });
    expect(base).toEqual({ a: { y: 10, path: '/a' }, b: { y: 20, path: '/b' } });
    expect(Object.keys(next)).toEqual(['a', 'b', 'c']);

    const overwritten = putScrollEntry(next, 'a', { y: 99, path: '/a' });
    expect(overwritten.a).toEqual({ y: 99, path: '/a' });
    expect(Object.keys(overwritten)).toEqual(['b', 'c', 'a']); // 重插到末尾（LRU 最新）

    const trimmed = putScrollEntry({ a: { y: 1, path: '/a' }, b: { y: 2, path: '/b' } }, 'c', { y: 3, path: '/c' }, 2);
    expect(Object.keys(trimmed)).toEqual(['b', 'c']);
  });

  it('7. dropScrollEntry 删除指定 key，其余保留', () => {
    const store: ScrollStore = { a: { y: 1, path: '/a' }, b: { y: 2, path: '/b' } };
    expect(dropScrollEntry(store, 'a')).toEqual({ b: { y: 2, path: '/b' } });
    expect(dropScrollEntry(store, 'zzz')).toEqual(store);
    expect(store).toEqual({ a: { y: 1, path: '/a' }, b: { y: 2, path: '/b' } });
  });

  it('8. serializeScrollStore → parseScrollStore 往返一致', () => {
    const store: ScrollStore = { k1: { y: 120, path: '/bank/b1' }, k2: { y: 0, path: '/wrong' } };
    expect(parseScrollStore(serializeScrollStore(store))).toEqual(store);
  });
});

describe('scrollMemory：存储封装', () => {
  it('9. saveScrollEntry / loadScrollEntry：同 key 同 path → y；异 path / 未知 key → -1', () => {
    saveScrollEntry('k-same', '/bank/b1?a=1', 240);
    expect(loadScrollEntry('k-same', '/bank/b1?a=1')).toBe(240);
    expect(loadScrollEntry('k-same', '/bank/b1')).toBe(-1);
    expect(loadScrollEntry('k-unknown', '/bank/b1?a=1')).toBe(-1);
    expect(loadScrollEntry('', '/bank/b1')).toBe(-1);
  });

  it('10. saveScrollEntry(..., 0) → 该条目被删除（load 返回 -1）', () => {
    saveScrollEntry('k-zero', '/wrong', 300);
    expect(loadScrollEntry('k-zero', '/wrong')).toBe(300);
    saveScrollEntry('k-zero', '/wrong', 0);
    expect(loadScrollEntry('k-zero', '/wrong')).toBe(-1);
    expect(readScrollStore()['k-zero']).toBeUndefined();
  });

  it('11. clearScrollStore 后全部 -1；无 localStorage 时走内存 Map 往返一致', () => {
    saveScrollEntry('k-clear', '/stats', 80);
    saveScrollEntry('k-clear2', '/profile', 90);
    clearScrollStore();
    expect(readScrollStore()).toEqual({});
    expect(loadScrollEntry('k-clear', '/stats')).toBe(-1);
    expect(loadScrollEntry('k-clear2', '/profile')).toBe(-1);

    // 再写一次仍可读写（无论是否有 localStorage）
    saveScrollEntry('k-again', '/stats', 55);
    expect(loadScrollEntry('k-again', '/stats')).toBe(55);
  });

  it('12. 上限 20 条：写第 21 条后最早的 key 被淘汰；SCROLL_STORE_KEY 映射 medexam.ui.scroll', () => {
    expect(SCROLL_MAX_ENTRIES).toBe(20);
    expect(SCROLL_STORE_KEY).toBe('scroll');
    expect(uiKey(SCROLL_STORE_KEY)).toBe('medexam.ui.scroll');

    for (let i = 0; i < SCROLL_MAX_ENTRIES; i++) {
      saveScrollEntry(`key-${i}`, `/p/${i}`, 100 + i);
    }
    expect(Object.keys(readScrollStore()).length).toBe(20);
    saveScrollEntry('key-20', '/p/20', 999);
    const store = readScrollStore();
    expect(Object.keys(store).length).toBe(20);
    expect(loadScrollEntry('key-0', '/p/0')).toBe(-1);
    expect(loadScrollEntry('key-20', '/p/20')).toBe(999);
    expect(loadScrollEntry('key-1', '/p/1')).toBe(101);
  });
});
