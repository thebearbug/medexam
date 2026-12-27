import { describe, expect, it } from 'vitest';
import { backupFileName, validateBackup } from '../backup';

function minimalBackup(): Record<string, unknown> {
  return {
    format: 'medexam-backup',
    version: 1,
    exportedAt: '2024-05-10T01:00:00.000Z',
    app: 'medexam',
    data: {
      banks: [],
      questions: [],
      progress: [],
      attempts: [],
      sessions: [],
      daily: [],
      kv: [],
    },
  };
}

describe('validateBackup', () => {
  it('结构完整的备份通过校验', () => {
    const v = validateBackup(minimalBackup());
    expect(v.ok).toBe(true);
    expect(v.errors).toEqual([]);
  });

  it('非对象直接拒绝', () => {
    expect(validateBackup(null).ok).toBe(false);
    expect(validateBackup('abc').ok).toBe(false);
    expect(validateBackup([]).ok).toBe(false);
  });

  it('format 不正确', () => {
    const b = minimalBackup();
    b.format = 'other';
    const v = validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('format'))).toBe(true);
  });

  it('版本不支持', () => {
    const b = minimalBackup();
    b.version = 2;
    const v = validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('版本'))).toBe(true);
  });

  it('缺少 data 或表数组', () => {
    const noData = minimalBackup();
    delete noData.data;
    expect(validateBackup(noData).ok).toBe(false);

    const missing = minimalBackup() as { data: Record<string, unknown> };
    delete missing.data.daily;
    const v = validateBackup(missing);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('daily'))).toBe(true);
  });

  it('表内关键字段缺失给出中文错误', () => {
    const b = minimalBackup() as { data: Record<string, unknown[]> };
    b.data.banks = [{ name: '无 id 的题库' }];
    b.data.questions = [{ stem: '无 key 与 bankId' }];
    b.data.progress = [{ foo: 1 }];
    b.data.sessions = [{ mode: 'seq' }];
    b.data.daily = [{ attempts: 1 }];
    const v = validateBackup(b);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => e.includes('banks'))).toBe(true);
    expect(v.errors.some((e) => e.includes('questions'))).toBe(true);
    expect(v.errors.some((e) => e.includes('progress'))).toBe(true);
    expect(v.errors.some((e) => e.includes('sessions'))).toBe(true);
    expect(v.errors.some((e) => e.includes('daily'))).toBe(true);
  });

  it('错误列表最多返回 12 条', () => {
    const v = validateBackup({ format: 'x', version: 9, data: { banks: [{}, {}] } });
    expect(v.ok).toBe(false);
    expect(v.errors.length).toBeLessThan(13);
  });
});

describe('backupFileName', () => {
  it('形如 medexam-backup-YYYYMMDD-HHmm.json', () => {
    expect(backupFileName(new Date(2024, 4, 10, 9, 5))).toBe('medexam-backup-20240510-0905.json');
    expect(backupFileName(new Date(2025, 11, 31, 23, 59))).toBe('medexam-backup-20251231-2359.json');
    expect(backupFileName()).toMatch(/^medexam-backup-\d{8}-\d{4}\.json$/);
  });
});
