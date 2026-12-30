/**
 * 题库管理：新建 / 重命名 / 删除（级联）/ 恢复内置题库 / 清空全部数据。
 */
import { db, dbReady } from '../db/db';
import { recalcBankCache } from '../db/repo';
import type { Bank } from '../types/models';
import { uid } from './utils';
import { deleteBankCascade } from './quiz';
import { restoreBuiltinBanks } from './seed';
import { clearUiMemory, removeBankUiMemory } from './uiMemory';

export interface CreateBankInput {
  name: string;
  subject?: string;
  description?: string;
  builtin?: boolean;
  id?: string;
}

/** 新建题库（仅写题库元数据；题目由导入流程写入） */
export async function createBank(input: CreateBankInput): Promise<Bank> {
  await dbReady();
  const name = String(input.name ?? '').trim() || '未命名题库';
  const subject = String(input.subject ?? '').trim() || '自定义';
  let id = input.id && String(input.id).trim() ? String(input.id).trim() : uid('bank-');
  // 防止 id 冲突
  let guard = 0;
  while (guard < 5 && (await db.banks.get(id))) {
    id = uid('bank-');
    guard++;
  }
  const ts = Date.now();
  const bank: Bank = {
    id,
    name,
    subject,
    builtin: !!input.builtin,
    createdAt: ts,
    updatedAt: ts,
    qcount: 0,
    typeCounts: {},
    chapterOrder: [],
    chapterCounts: {},
  };
  if (input.description && input.description.trim()) bank.description = input.description.trim();
  await db.banks.put(bank);
  return bank;
}

/** 重命名题库 */
export async function renameBank(id: string, name: string): Promise<void> {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) throw new Error('题库名称不能为空');
  const bank = await db.banks.get(id);
  if (!bank) throw new Error('题库不存在');
  await db.banks.put({ ...bank, name: trimmed, updatedAt: Date.now() });
}

/** 删除题库（级联删除题目/进度/流水/会话，并重算日统计） */
export async function deleteBank(id: string): Promise<void> {
  await deleteBankCascade(id);
  // v1.7：题库被删除 → 清掉该 bankId 的页面记忆（practice / bankDetail / wrong 桶）
  removeBankUiMemory(id);
}

/** 恢复缺失的内置题库（已存在的跳过，不覆盖用户数据） */
export async function restoreBuiltin(): Promise<{ restored: string[]; skipped: string[] }> {
  return restoreBuiltinBanks();
}

/** 清空全部表数据（恢复出厂用；随后调用 seedBuiltinBanks 重新写入内置题库） */
export async function clearAllData(): Promise<void> {
  await dbReady();
  await db.transaction(
    'rw',
    [db.banks, db.questions, db.progress, db.attempts, db.sessions, db.daily, db.kv, db.autoBackups],
    async () => {
      await db.questions.clear();
      await db.progress.clear();
      await db.attempts.clear();
      await db.sessions.clear();
      await db.daily.clear();
      await db.banks.clear();
      // 自动备份只是学习进度的冗余副本，随数据一起清空（恢复出厂后由 resetAutoBackupAfterFactoryReset 补 1 份）
      await db.autoBackups.clear();
      await db.kv.clear();
    },
  );
  // v1.7：恢复出厂 → 清空全部 `medexam.ui.*` 页面记忆（唯一出口）
  clearUiMemory();
}

/** 重算某库缓存（导入/删除题目后调用） */
export async function refreshBankCache(bankId: string): Promise<Bank | undefined> {
  return recalcBankCache(bankId);
}
