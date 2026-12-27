/**
 * 列映射表：模板字段 ↔ 文件列（下拉可改），选项列动态 A–H。
 * 仅用于导入向导第 ② 步。
 */
import { COLUMN_FIELDS, type ColumnMap } from '../core/importer';
import { optionLabel } from '../core/answer';

export interface ColumnMappingTableProps {
  headers: string[];
  map: ColumnMap;
  onChange: (next: ColumnMap) => void;
  /** 示例数据行（用于在字段下方显示该列示例值） */
  sampleRows?: string[][];
}

export function ColumnMappingTable({
  headers,
  map,
  onChange,
  sampleRows,
}: ColumnMappingTableProps): JSX.Element {
  const colLabel = (i: number): string => `第 ${i + 1} 列：${headers[i] || '（空表头）'}`;

  const setField = (key: keyof Omit<ColumnMap, 'optionCols'>, col: number): void => {
    onChange({ ...map, [key]: col });
  };

  const setOption = (idx: number, col: number): void => {
    const next = map.optionCols.slice();
    next[idx] = col;
    onChange({ ...map, optionCols: next });
  };

  const addOption = (): void => {
    if (map.optionCols.length >= 8) return;
    onChange({ ...map, optionCols: [...map.optionCols, -1] });
  };

  const removeLastOption = (): void => {
    onChange({ ...map, optionCols: map.optionCols.slice(0, -1) });
  };

  const sampleOf = (col: number): string => {
    if (col < 0 || !sampleRows || sampleRows.length === 0) return '';
    const raw = sampleRows[0]?.[col] ?? '';
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
    return text.length > 26 ? `${text.slice(0, 26)}…` : text;
  };

  return (
    <div>
      <div className="space-y-2">
        {COLUMN_FIELDS.map((f) => {
          const col = map[f.key];
          const sample = sampleOf(col);
          return (
            <div key={f.key} className="rounded-xl border border-slate-100 bg-white p-2.5 shadow-card">
              <div className="flex items-center gap-2">
                <span className="w-[86px] shrink-0 text-[13px] text-slate-700">
                  {f.label}
                  {f.required ? <span className="ml-0.5 text-red-500">*</span> : null}
                </span>
                <select
                  value={col}
                  onChange={(e) => setField(f.key, Number(e.target.value))}
                  className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[12px] text-slate-700 outline-none transition focus:border-primary-400 focus:bg-white"
                >
                  <option value={-1}>未映射（忽略）</option>
                  {headers.map((_, i) => (
                    <option key={i} value={i}>
                      {colLabel(i)}
                    </option>
                  ))}
                </select>
              </div>
              {col >= 0 ? (
                <p className="mt-1 truncate pl-[94px] text-[11px] text-slate-400">示例：{sample || '（空）'}</p>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* 选项列 */}
      <div className="mt-3 rounded-xl border border-slate-100 bg-white p-3 shadow-card">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13px] font-semibold text-slate-700">选项列（A、B、C…）</span>
          <div className="flex items-center gap-2.5 text-[12px]">
            {map.optionCols.length > 0 ? (
              <button type="button" onClick={removeLastOption} className="text-slate-500">
                移除末列
              </button>
            ) : null}
            {map.optionCols.length < 8 ? (
              <button type="button" onClick={addOption} className="font-medium text-primary-600">
                ＋ 添加选项
              </button>
            ) : null}
          </div>
        </div>

        {map.optionCols.length === 0 ? (
          <p className="text-[12px] leading-relaxed text-slate-400">
            尚未映射选项列。选择题需至少映射 2 个选项列；若全部为简答题可不映射。
          </p>
        ) : (
          <div className="space-y-2">
            {map.optionCols.map((col, i) => {
              const sample = sampleOf(col);
              return (
                <div key={i}>
                  <div className="flex items-center gap-2">
                    <span className="w-[86px] shrink-0 text-[13px] text-slate-700">选项{optionLabel(i)}</span>
                    <select
                      value={col}
                      onChange={(e) => setOption(i, Number(e.target.value))}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[12px] text-slate-700 outline-none transition focus:border-primary-400 focus:bg-white"
                    >
                      <option value={-1}>未映射（忽略）</option>
                      {headers.map((_, hi) => (
                        <option key={hi} value={hi}>
                          {colLabel(hi)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {col >= 0 ? (
                    <p className="mt-1 truncate pl-[94px] text-[11px] text-slate-400">示例：{sample || '（空）'}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
