import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../../types/models';

const root = (rel: string): string => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));

describe('版本号一致性', () => {
  it('APP_VERSION 为 v1.3（带 v、无补丁号）', () => {
    expect(APP_VERSION).toBe('v1.3');
  });

  it('package.json version 与 APP_VERSION 对应（1.3.0）', () => {
    const pkg = JSON.parse(readFileSync(root('package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe('1.3.0');
    expect(`${APP_VERSION.slice(1)}.0`).toBe(pkg.version);
  });

  it('ProfilePage 三处版本展示都走 APP_VERSION，且无 1.0.0 硬编码残留', () => {
    const src = readFileSync(root('src/pages/ProfilePage.tsx'), 'utf8');
    // 禁止 1.0.0 / v1.0.0 硬编码回潮（排除小数如 1.0.01 之类）
    expect(src).not.toMatch(/(^|[^.\d])v?1\.0\.0/);
    // 三处展示均引用常量
    expect(src).toContain('版本 ${APP_VERSION}');
    expect(src).toContain('医考智练 ${APP_VERSION} · 离线刷题 · 数据本地存储');
    expect(src).toContain("import { APP_VERSION");
  });
});
