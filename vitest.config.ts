import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: true,
    // 单进程顺序执行：避免多 worker 同时写 SSR 转换缓存导致的偶发 EPERM 失败
    fileParallelism: false,
  },
});
