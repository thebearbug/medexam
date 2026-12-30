import { afterEach, describe, expect, it } from 'vitest';
import {
  UI_MEMORY_PREFIX,
  clearUiMemory,
  expandMemoryKey,
  patchPracticeState,
  practiceMemoryKey,
  readExpandState,
  readPracticeState,
  readUiState,
  readWrongFilterState,
  removeBankUiMemory,
  removeUiState,
  uiKey,
  writeExpandState,
  writePracticeState,
  writeUiState,
  writeWrongFilterState,
} from '../uiMemory';

type MockStorage = Storage & { dump: () => Record<string, string> };

/** 安装一个可用的内存 localStorage 桩 */
function installMockLS(): { dump: () => Record<string, string>; keys: () => string[] } {
  const store = new Map<string, string>();
  const ls = {
    get length(): number {
      return store.size;
    },
    key: (i: number): string | null => Array.from(store.keys())[i] ?? null,
    getItem: (k: string): string | null => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string): void => {
      store.set(k, String(v));
    },
    removeItem: (k: string): void => {
      store.delete(k);
    },
    clear: (): void => {
      store.clear();
    },
  } as unknown as MockStorage;
  const g = globalThis as unknown as { localStorage?: unknown };
  g.localStorage = ls;
  return {
    dump: (): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const [k, v] of store.entries()) out[k] = v;
      return out;
    },
    keys: (): string[] => Array.from(store.keys()),
  };
}

/** 安装一个所有方法都抛错的 localStorage 桩（隐私模式 / 配额异常） */
function installThrowingLS(): void {
  const boom = (): never => {
    throw new Error('storage blocked');
  };
  const g = globalThis as unknown as { localStorage?: unknown };
  g.localStorage = {
    get length(): number {
      return boom();
    },
    key: boom,
    getItem: boom,
    setItem: boom,
    removeItem: boom,
    clear: boom,
  };
}

function uninstallLS(): void {
  const g = globalThis as unknown as { localStorage?: unknown };
  delete g.localStorage;
}

afterEach(() => {
  uninstallLS();
});

describe('uiMemory：安全存储与命名空间', () => {
  it('1. uiKey 带 medexam.ui. 前缀', () => {
    expect(uiKey('practice.b1')).toBe('medexam.ui.practice.b1');
    expect(uiKey('x')).toBe('medexam.ui.x');
    expect(UI_MEMORY_PREFIX).toBe('medexam.ui.');
  });

  it('2. writeUiState / readUiState 往返（对象、数组、字符串、数字、布尔）', () => {
    writeUiState('t2.obj', { a: 1, b: [1, 2] });
    writeUiState('t2.arr', [1, 'x', null]);
    writeUiState('t2.str', 'hello');
    writeUiState('t2.num', 42);
    writeUiState('t2.bool', false);
    expect(readUiState('t2.obj', null)).toEqual({ a: 1, b: [1, 2] });
    expect(readUiState('t2.arr', null)).toEqual([1, 'x', null]);
    expect(readUiState('t2.str', '')).toBe('hello');
    expect(readUiState('t2.num', 0)).toBe(42);
    expect(readUiState('t2.bool', true)).toBe(false);
  });

  it('3. 未写过 → 原样返回 fallback（含 null / [] / {}）', () => {
    expect(readUiState('t3.none', null)).toBeNull();
    expect(readUiState('t3.none2', [] as string[])).toEqual([]);
    expect(readUiState('t3.none3', {} as Record<string, number>)).toEqual({});
  });

  it('4. 存储里是坏 JSON → 返回 fallback，不抛错', () => {
    installMockLS();
    globalThis.localStorage.setItem('medexam.ui.t4.bad', '{');
    expect(readUiState('t4.bad', { ok: true })).toEqual({ ok: true });
  });

  it('5. 写入 undefined / 循环引用 → 不抛错、不写入', () => {
    expect(() => writeUiState('t5.undef', undefined)).not.toThrow();
    expect(readUiState('t5.undef', 'FB')).toBe('FB');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => writeUiState('t5.cyclic', cyclic)).not.toThrow();
    expect(readUiState('t5.cyclic', 'FB2')).toBe('FB2');
  });

  it('6. removeUiState 后读回 fallback', () => {
    writeUiState('t6.k', { v: 1 });
    expect(readUiState('t6.k', null)).toEqual({ v: 1 });
    removeUiState('t6.k');
    expect(readUiState('t6.k', null)).toBeNull();
  });

  it('7. localStorage 全部抛错 → 降级内存 Map 仍可读写', () => {
    installThrowingLS();
    writeUiState('t7.k', { a: 1 });
    expect(readUiState('t7.k', null)).toEqual({ a: 1 });
    removeUiState('t7.k');
    expect(readUiState('t7.k', 'FB')).toBe('FB');
  });

  it('8. clearUiMemory 只清 medexam.ui.* 命名空间', () => {
    const mock = installMockLS();
    globalThis.localStorage.setItem('other.key', 'keep-me');
    writeUiState('t8.a', 1);
    clearUiMemory();
    expect(globalThis.localStorage.getItem('other.key')).toBe('keep-me');
    expect(mock.keys().filter((k) => k.startsWith(UI_MEMORY_PREFIX))).toEqual([]);
  });
});

describe('uiMemory：刷题设置页记忆（PracticeUiState）', () => {
  it('9. readPracticeState 无记忆 → null', () => {
    expect(readPracticeState('t9-nobank')).toBeNull();
    expect(readPracticeState('')).toBeNull();
  });

  it('10. patchPracticeState 只改指定字段；首次 patch 以默认值为底', () => {
    expect(patchPracticeState('t10', { mode: 'quick' })).toBeUndefined();
    expect(readPracticeState('t10')).toEqual({ chapters: [], types: [], mode: 'quick' });
    patchPracticeState('t10', { chapters: ['总论'] });
    expect(readPracticeState('t10')).toEqual({ chapters: ['总论'], types: [], mode: 'quick' });
    patchPracticeState('t10', { types: ['A1'] });
    expect(readPracticeState('t10')).toEqual({ chapters: ['总论'], types: ['A1'], mode: 'quick' });
    patchPracticeState('t10', { mode: 'seq' });
    expect(readPracticeState('t10')).toEqual({ chapters: ['总论'], types: ['A1'], mode: 'seq' });
  });

  it('11. readPracticeState 清洗：非法 mode → seq；非字符串/空白剔除；"" 保留；非对象 → null', () => {
    writeUiState(practiceMemoryKey('t11a'), {
      chapters: ['总论', 12, '   ', null, '总论'],
      types: ['', 'A1', '   ', 3],
      mode: '不存在的模式',
    });
    expect(readPracticeState('t11a')).toEqual({
      chapters: ['总论'],
      types: ['', 'A1'],
      mode: 'seq',
    });
    writeUiState(practiceMemoryKey('t11b'), 'not-an-object');
    expect(readPracticeState('t11b')).toBeNull();
    writeUiState(practiceMemoryKey('t11c'), [1, 2, 3]);
    expect(readPracticeState('t11c')).toBeNull();
    writePracticeState('t11d', { chapters: ['x', 'x'], types: [], mode: 'recite' });
    expect(readPracticeState('t11d')).toEqual({ chapters: ['x'], types: [], mode: 'recite' });
  });
});

describe('uiMemory：错题本筛选 / 展开态 / 清理钩子', () => {
  it('12. 错题筛选往返 + 缺省空态 + 按 bankFilter 分桶互不覆盖', () => {
    expect(readWrongFilterState('t12-none')).toEqual({
      chapters: [],
      types: [],
      includeMastered: false,
    });
    writeWrongFilterState('t12a', { chapters: ['总论'], types: ['A1', ''], includeMastered: true });
    writeWrongFilterState('t12b', { chapters: ['循环'], types: [], includeMastered: false });
    expect(readWrongFilterState('t12a')).toEqual({
      chapters: ['总论'],
      types: ['A1', ''],
      includeMastered: true,
    });
    expect(readWrongFilterState('t12b')).toEqual({
      chapters: ['循环'],
      types: [],
      includeMastered: false,
    });
    writeWrongFilterState('t12a', { chapters: [], types: [], includeMastered: false });
    expect(readWrongFilterState('t12a')).toEqual({
      chapters: [],
      types: [],
      includeMastered: false,
    });
    expect(readWrongFilterState('t12b')).toEqual({
      chapters: ['循环'],
      types: [],
      includeMastered: false,
    });
  });

  it('13. 展开态往返：非布尔值剔除；无记忆 → {}', () => {
    expect(readExpandState('t13-none')).toEqual({});
    writeExpandState('t13', { '总论': true, '总论 / 呼吸': false });
    expect(readExpandState('t13')).toEqual({ '总论': true, '总论 / 呼吸': false });
    writeUiState(expandMemoryKey('t13b'), { a: true, b: 'yes', c: 1, d: false });
    expect(readExpandState('t13b')).toEqual({ a: true, d: false });
    writeExpandState('t13c', { a: true, bad: 'x' } as unknown as Record<string, boolean>);
    expect(readExpandState('t13c')).toEqual({ a: true });
  });

  it('14. removeBankUiMemory 只删该 bankId 的三处记忆', () => {
    writePracticeState('rm1', { chapters: ['总论'], types: ['A1'], mode: 'quick' });
    writePracticeState('rm2', { chapters: ['循环'], types: [], mode: 'recite' });
    writeExpandState('rm1', { '总论': true });
    writeWrongFilterState('rm1', { chapters: ['总论'], types: [], includeMastered: true });
    writeWrongFilterState('rm2', { chapters: ['循环'], types: [], includeMastered: false });
    writeWrongFilterState('all', { chapters: [], types: ['X'], includeMastered: false });

    removeBankUiMemory('rm1');

    expect(readPracticeState('rm1')).toBeNull();
    expect(readExpandState('rm1')).toEqual({});
    expect(readWrongFilterState('rm1')).toEqual({ chapters: [], types: [], includeMastered: false });
    expect(readPracticeState('rm2')).toEqual({ chapters: ['循环'], types: [], mode: 'recite' });
    expect(readWrongFilterState('rm2')).toEqual({
      chapters: ['循环'],
      types: [],
      includeMastered: false,
    });
    expect(readWrongFilterState('all')).toEqual({
      chapters: [],
      types: ['X'],
      includeMastered: false,
    });
  });

  it('15. clearUiMemory 后 localStorage 中不存在任何 medexam.ui.* 键（验收 87）', () => {
    const mock = installMockLS();
    writePracticeState('c15', { chapters: ['总论'], types: ['A1'], mode: 'quick' });
    writeExpandState('c15', { 总论: true });
    writeWrongFilterState('all', { chapters: ['总论'], types: [], includeMastered: true });
    writeUiState('scroll', { k1: { y: 100, path: '/x' } });
    expect(mock.keys().some((k) => k.startsWith(UI_MEMORY_PREFIX))).toBe(true);

    clearUiMemory();

    expect(mock.keys().filter((k) => k.startsWith(UI_MEMORY_PREFIX))).toEqual([]);
    expect(readPracticeState('c15')).toBeNull();
    expect(readExpandState('c15')).toEqual({});
    expect(readWrongFilterState('all')).toEqual({
      chapters: [],
      types: [],
      includeMastered: false,
    });
  });

  it('16. 四个键名契约（钉住 PRD E0 命名）', () => {
    expect(uiKey(practiceMemoryKey('nb'))).toBe('medexam.ui.practice.nb');
    expect(uiKey(expandMemoryKey('nb'))).toBe('medexam.ui.bankDetail.nb');
    expect(uiKey('wrong')).toBe('medexam.ui.wrong');
    expect(uiKey('scroll')).toBe('medexam.ui.scroll');
    expect(practiceMemoryKey('nb')).toBe('practice.nb');
    expect(expandMemoryKey('nb')).toBe('bankDetail.nb');
  });
});
