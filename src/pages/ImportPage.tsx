/**
 * 导入向导（同页 4 步）：
 * ① 选择文件（xlsx/xls/csv/json，可拖拽；模板下载）→ ② 字段映射 → ③ 预览校验 → ④ 导入目标与确认。
 * JSON 文件跳过字段映射（直接进入预览）。
 * 携带 ?bankId=xxx 进入时默认追加到该题库（仅追加，不可新建）。
 */
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Upload,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { ColumnMappingTable } from '../components/ColumnMappingTable';
import { ImportPreview } from '../components/ImportPreview';
import { Segmented } from '../components/Segmented';
import { ToggleRow } from '../components/Toggle';
import { useToast } from '../components/Toast';
import {
  commitImport,
  guessColumnMap,
  jsonToParsed,
  parseCsv,
  parseJsonAny,
  parseXlsx,
  rowsToQuestions,
  type ColumnMap,
} from '../core/importer';
import { exportTemplate } from '../core/exporter';
import { pickFile, readArrayBuffer, readTextFile, saveBlobToDevice } from '../core/files';
import { listBanks } from '../db/repo';
import type { ParsedBank } from '../types/models';

type Step = 1 | 2 | 3 | 4;

const STEPS: Array<{ n: Step; label: string }> = [
  { n: 1, label: '选择文件' },
  { n: 2, label: '字段映射' },
  { n: 3, label: '预览校验' },
  { n: 4, label: '导入目标' },
];

const ACCEPT = '.xlsx,.xls,.csv,.json';

interface SourceFile {
  name: string;
  ext: string;
  text: () => Promise<string>;
  buffer: () => Promise<ArrayBuffer>;
}

function extOf(name: string): string {
  const i = String(name ?? '').lastIndexOf('.');
  return i >= 0 ? String(name).slice(i + 1).toLowerCase() : '';
}

function baseNameOf(name: string): string {
  const base = String(name ?? '').replace(/\.[^.]+$/, '');
  return base.trim() || '导入题库';
}

function toSource(file: File): SourceFile {
  return {
    name: file.name,
    ext: extOf(file.name),
    text: () => readTextFile(file),
    buffer: () => readArrayBuffer(file),
  };
}

/** 让出主线程一帧，保证「解析中」状态先渲染 */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 30);
  });
}

export function ImportPage(): JSX.Element {
  const navigate = useNavigate();
  const { show } = useToast();
  const [searchParams] = useSearchParams();
  const presetBankId = searchParams.get('bankId') ?? '';

  const banks = useLiveQuery(() => listBanks(), []) ?? [];
  const presetBank = useMemo(
    () => (presetBankId ? banks.find((b) => b.id === presetBankId) : undefined),
    [banks, presetBankId],
  );

  const [step, setStep] = useState<Step>(1);
  const [parsing, setParsing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [fileName, setFileName] = useState('');

  // 表格来源（xlsx/csv）
  const [sourceKind, setSourceKind] = useState<'table' | 'json' | ''>('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [map, setMap] = useState<ColumnMap | null>(null);
  // JSON 来源
  const [jsonParsed, setJsonParsed] = useState<ParsedBank | null>(null);

  // 目标
  const [targetKind, setTargetKind] = useState<'new' | 'append'>(() => (presetBankId ? 'append' : 'new'));
  const [newName, setNewName] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [appendBankId, setAppendBankId] = useState('');
  const [dupPolicy, setDupPolicy] = useState<'skip' | 'renumber'>('skip');
  const [ignoreErrors, setIgnoreErrors] = useState(false);
  const [importing, setImporting] = useState(false);

  // 携带 ?bankId= 进入：锁定追加到该题库
  useEffect(() => {
    if (!presetBank) return;
    setTargetKind('append');
    setAppendBankId((prev) => prev || presetBank.id);
  }, [presetBank]);

  // 解析结果（表格随映射变化重算；JSON 直接使用解析结果）
  const parsed = useMemo<ParsedBank | null>(() => {
    if (sourceKind === 'json') return jsonParsed;
    if (sourceKind === 'table' && map) return rowsToQuestions(headers, rows, map);
    return null;
  }, [sourceKind, jsonParsed, headers, rows, map]);

  const resetFile = (): void => {
    setSourceKind('');
    setHeaders([]);
    setRows([]);
    setMap(null);
    setJsonParsed(null);
    setFileName('');
    setIgnoreErrors(false);
  };

  /** ① → 解析文件 → ②（表格）或 ③（JSON） */
  const loadSource = async (src: SourceFile): Promise<void> => {
    if (parsing) return;
    setParsing(true);
    await yieldToUi();
    try {
      if (src.ext === 'json') {
        const text = await src.text();
        const js = parseJsonAny(text);
        const res = jsonToParsed(js);
        resetFile();
        setSourceKind('json');
        setJsonParsed(res);
        setFileName(src.name);
        setNewName((prev) => prev || res.meta?.name || baseNameOf(src.name));
        setNewSubject((prev) => prev || res.meta?.subject || '');
        setStep(3);
        if (res.questions.length === 0) {
          show('未解析到有效题目，请检查 JSON 文件内容', 'error');
        }
      } else if (src.ext === 'xlsx' || src.ext === 'xls') {
        const buf = await src.buffer();
        const table = parseXlsx(buf);
        if (!table.headers || table.headers.length === 0) throw new Error('表格为空或缺少表头行');
        if (!table.rows || table.rows.length === 0) throw new Error('表格中没有数据行');
        resetFile();
        setSourceKind('table');
        setHeaders(table.headers);
        setRows(table.rows);
        setMap(guessColumnMap(table.headers));
        setFileName(src.name);
        setNewName((prev) => prev || baseNameOf(src.name));
        setStep(2);
      } else if (src.ext === 'csv') {
        const text = await src.text();
        const table = parseCsv(text);
        if (!table.headers || table.headers.length === 0) throw new Error('CSV 文件为空或缺少表头行');
        if (!table.rows || table.rows.length === 0) throw new Error('CSV 中没有数据行');
        resetFile();
        setSourceKind('table');
        setHeaders(table.headers);
        setRows(table.rows);
        setMap(guessColumnMap(table.headers));
        setFileName(src.name);
        setNewName((prev) => prev || baseNameOf(src.name));
        setStep(2);
      } else {
        throw new Error('仅支持 .xlsx / .xls / .csv / .json 文件');
      }
    } catch (e) {
      show(e instanceof Error ? e.message : '文件解析失败', 'error');
    } finally {
      setParsing(false);
    }
  };

  const handlePick = async (): Promise<void> => {
    if (parsing) return;
    const picked = await pickFile(ACCEPT);
    if (!picked) return;
    await loadSource({
      name: picked.name,
      ext: extOf(picked.name),
      text: picked.text,
      buffer: picked.buffer,
    });
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDragOver(false);
    if (parsing) return;
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    void loadSource(toSource(file));
  };

  const downloadTemplate = async (format: 'xlsx' | 'csv'): Promise<void> => {
    try {
      const f = exportTemplate(format);
      await saveBlobToDevice(f.filename, f.blob, f.mime);
      show(`模板已导出：${f.filename}`, 'success');
    } catch (e) {
      show(e instanceof Error ? e.message : '模板导出失败', 'error');
    }
  };

  const goBack = (): void => {
    if (importing || parsing) return;
    if (step === 1) {
      navigate(-1);
      return;
    }
    if (step === 2) setStep(1);
    else if (step === 3) setStep(sourceKind === 'json' ? 1 : 2);
    else setStep(3);
  };

  const goNextFromMap = (): void => {
    if (!map) return;
    if (map.stem < 0) {
      show('请先映射「题干」列', 'error');
      return;
    }
    if (map.answer < 0 && map.refAnswer < 0) {
      show('请至少映射「正确答案」或「参考答案」列', 'error');
      return;
    }
    setIgnoreErrors(false);
    setStep(3);
  };

  const goNextFromPreview = (): void => {
    if (!parsed || parsed.stats.valid <= 0) {
      show('没有可导入的有效题目，请返回调整映射或修正文件', 'error');
      return;
    }
    if (parsed.stats.errorRows > 0 && !ignoreErrors) {
      show('存在错误行：请勾选「忽略错误行」或返回修正文件', 'error');
      return;
    }
    if (!presetBank && targetKind === 'append' && !appendBankId) {
      setTargetKind(banks.length > 0 ? 'append' : 'new');
    }
    setStep(4);
  };

  const handleImport = async (): Promise<void> => {
    if (importing || !parsed) return;
    if (parsed.stats.valid <= 0) {
      show('没有可导入的有效题目', 'error');
      return;
    }
    if (parsed.stats.errorRows > 0 && !ignoreErrors) {
      show('请先忽略错误行后再导入', 'error');
      return;
    }
    if (targetKind === 'new') {
      if (!newName.trim()) {
        show('请填写新题库名称', 'error');
        return;
      }
    } else if (!appendBankId) {
      show('请选择要追加的题库', 'error');
      return;
    }
    setImporting(true);
    await yieldToUi();
    try {
      const res = await commitImport(parsed, {
        target:
          targetKind === 'new'
            ? { kind: 'new', name: newName.trim(), subject: newSubject.trim() || '自定义' }
            : { kind: 'append', bankId: appendBankId },
        dupPolicy,
      });
      show(`导入完成：新增 ${res.added} 题 / 跳过 ${res.skipped} 题 / 失败 ${res.failed} 题`, 'success');
      navigate(`/bank/${res.bankId}`, { replace: true });
    } catch (e) {
      show(e instanceof Error ? e.message : '导入失败', 'error');
    } finally {
      setImporting(false);
    }
  };

  const targetBank = targetKind === 'append' ? banks.find((b) => b.id === appendBankId) : undefined;
  const validCount = parsed?.stats.valid ?? 0;
  const errorRows = parsed?.stats.errorRows ?? 0;
  const canStartImport =
    !importing &&
    validCount > 0 &&
    (errorRows === 0 || ignoreErrors) &&
    (targetKind === 'new' ? newName.trim().length > 0 : !!appendBankId);

  return (
    <AppShell>
      <PageHeader title="导入题库" onBack={goBack} />

      {/* 步骤指示 */}
      <div className="flex items-start gap-1 px-4 pb-1 pt-3">
        {STEPS.map((s, i) => {
          const skipped = sourceKind === 'json' && s.n === 2;
          const done = step > s.n && !skipped;
          const current = step === s.n;
          return (
            <div key={s.n} className="flex min-w-0 flex-1 items-start">
              <div className="flex min-w-0 flex-col items-center gap-1">
                <div
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                    current
                      ? 'bg-primary-600 text-white'
                      : done
                        ? 'bg-primary-100 text-primary-700'
                        : skipped
                          ? 'bg-slate-50 text-slate-300'
                          : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {done ? <Check size={13} strokeWidth={3} /> : s.n}
                </div>
                <span
                  className={`whitespace-nowrap text-[10px] ${
                    current ? 'font-semibold text-primary-700' : skipped ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  {s.label}
                </span>
              </div>
              {i < STEPS.length - 1 ? (
                <div
                  className={`mt-3 h-[2px] min-w-[8px] flex-1 rounded ${
                    step > s.n ? 'bg-primary-200' : 'bg-slate-100'
                  }`}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      <main className="flex-1 space-y-4 px-4 pb-10 pt-3">
        {/* ① 选择文件 */}
        {step === 1 ? (
          <>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center rounded-2xl border-2 border-dashed px-4 py-8 text-center transition ${
                dragOver ? 'border-primary-400 bg-primary-50' : 'border-slate-200 bg-white'
              }`}
            >
              <div
                className={`flex h-14 w-14 items-center justify-center rounded-2xl ${
                  parsing ? 'bg-primary-50 text-primary-600' : 'bg-primary-50 text-primary-600'
                }`}
              >
                <Upload size={26} className={parsing ? 'animate-bounce' : ''} />
              </div>
              <p className="mt-3 text-[15px] font-semibold text-slate-800">
                {parsing ? '正在解析文件，请稍候…' : '点击选择文件，或将文件拖到此处'}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                支持 Excel（.xlsx / .xls）、CSV（.csv）与 JSON（.json）
                <br />
                表格文件首行为表头，可通过下一步调整字段映射
              </p>
              <button
                type="button"
                disabled={parsing}
                onClick={() => void handlePick()}
                className="mt-4 h-11 rounded-xl bg-primary-600 px-6 text-[14px] font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-60"
              >
                {parsing ? '解析中…' : '选择文件'}
              </button>
              {fileName ? (
                <p className="mt-3 max-w-full truncate text-[12px] text-slate-400">上次选择：{fileName}</p>
              ) : null}
            </div>

            {/* 模板下载 */}
            <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
              <h3 className="text-[14px] font-semibold text-slate-800">下载导入模板</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                模板包含「题目编号、题干、题型、选项A–E、正确答案、答案解析、科目、章节、难度、共用材料、材料编号」等列，
                并附 2 行示例（选择题 + 简答题）。按模板填写后导入最省事。
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void downloadTemplate('xlsx')}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-green-200 bg-green-50 text-[13px] font-medium text-green-700 transition active:scale-[0.98]"
                >
                  <FileSpreadsheet size={16} />
                  Excel 模板（.xlsx）
                </button>
                <button
                  type="button"
                  onClick={() => void downloadTemplate('csv')}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-[13px] font-medium text-slate-600 transition active:scale-[0.98]"
                >
                  <FileText size={16} />
                  CSV 模板（.csv）
                </button>
              </div>
              <ul className="mt-3 space-y-1 text-[11px] leading-relaxed text-slate-400">
                <li>· 章节多级路径用 / 或 &gt; 分隔，如：呼吸系统疾病/支气管哮喘</li>
                <li>· 题型支持 A1、A1型题、B型题、X型题、多选题、简答题、大题 等写法</li>
                <li>· 选择题「正确答案」填写字母（多选如 ABD）；简答题可填「参考答案」列</li>
                <li>· 相同「材料编号」且带「共用材料」的多行会组成病例材料组</li>
                <li>· JSON 支持题库文件（含 questions 数组）或题目数组，可直接导入</li>
              </ul>
            </section>
          </>
        ) : null}

        {/* ② 字段映射 */}
        {step === 2 && map ? (
          <>
            <div className="flex items-center gap-2 rounded-2xl border border-slate-100 bg-white px-3.5 py-3 shadow-card">
              <FileSpreadsheet size={18} className="shrink-0 text-primary-600" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-slate-800">{fileName || '已选择文件'}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  共 {headers.length} 列 · {rows.length} 行数据
                </p>
              </div>
            </div>

            <p className="px-0.5 text-[12px] leading-relaxed text-slate-400">
              请确认模板字段与文件列的对应关系（已按表头自动推断，可下拉修改）。未使用的列保持「未映射」即可。
            </p>

            <ColumnMappingTable headers={headers} map={map} onChange={setMap} sampleRows={rows.slice(0, 3)} />
          </>
        ) : null}
        {step === 2 && !map ? (
          <p className="py-12 text-center text-[13px] text-slate-400">未读取到列信息，请返回重新选择文件。</p>
        ) : null}

        {/* ③ 预览校验 */}
        {step === 3 && parsed ? (
          <>
            <div className="flex items-center gap-2 rounded-2xl border border-slate-100 bg-white px-3.5 py-3 shadow-card">
              {sourceKind === 'json' ? (
                <FileJson size={18} className="shrink-0 text-primary-600" />
              ) : (
                <FileSpreadsheet size={18} className="shrink-0 text-primary-600" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-slate-800">{fileName || '已选择文件'}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {sourceKind === 'json' ? 'JSON 文件（无需字段映射）' : '表格文件（已按字段映射解析）'}
                </p>
              </div>
            </div>

            {validCount === 0 ? (
              <div className="rounded-2xl border border-red-100 bg-red-50 px-3.5 py-3 text-[13px] leading-relaxed text-red-700">
                没有解析到有效题目。请检查文件内容与字段映射（题干、正确答案/参考答案是否对应正确）。
                错误原因见下方「问题清单」。
              </div>
            ) : null}

            {errorRows > 0 ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-1.5">
                <ToggleRow
                  label={`忽略错误行，仅导入有效题目（${validCount} 题）`}
                  desc={`共 ${errorRows} 行存在错误，错误行不会入库；修正文件后可重新导入`}
                  checked={ignoreErrors}
                  onChange={setIgnoreErrors}
                />
              </div>
            ) : null}

            <ImportPreview parsed={parsed} limit={20} />
          </>
        ) : null}
        {step === 3 && !parsed ? (
          <p className="py-12 text-center text-[13px] text-slate-400">暂无可预览的数据，请返回上一步。</p>
        ) : null}

        {/* ④ 导入目标 */}
        {step === 4 && parsed ? (
          <>
            <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
              <h3 className="mb-2.5 text-[14px] font-semibold text-slate-800">导入到</h3>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!!presetBank || importing}
                  onClick={() => setTargetKind('new')}
                  className={`rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] disabled:opacity-50 ${
                    targetKind === 'new'
                      ? 'border-primary-300 bg-primary-50 text-primary-700'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="block text-[13px] font-semibold">新建题库</span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">作为一个新题库导入</span>
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => {
                    setTargetKind('append');
                    if (!appendBankId && banks.length > 0) setAppendBankId(banks[0].id);
                  }}
                  className={`rounded-xl border px-3 py-2.5 text-left transition active:scale-[0.98] disabled:opacity-50 ${
                    targetKind === 'append'
                      ? 'border-primary-300 bg-primary-50 text-primary-700'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="block text-[13px] font-semibold">追加到已有题库</span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">保留原题目与做题记录</span>
                </button>
              </div>
              {presetBank ? (
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                  从「{presetBank.name}」题库进入导入，仅支持追加到该题库。
                </p>
              ) : null}

              {targetKind === 'new' ? (
                <div className="mt-3.5 space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-slate-500">
                      题库名称 <span className="text-red-500">*</span>
                    </span>
                    <input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      maxLength={40}
                      placeholder="如：内科学强化题库"
                      className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-[14px] text-slate-800 outline-none transition focus:border-primary-400 focus:bg-white"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-slate-500">科目</span>
                    <input
                      value={newSubject}
                      onChange={(e) => setNewSubject(e.target.value)}
                      maxLength={20}
                      placeholder="如：内科学（留空则为「自定义」）"
                      className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-[14px] text-slate-800 outline-none transition focus:border-primary-400 focus:bg-white"
                    />
                  </label>
                </div>
              ) : (
                <div className="mt-3.5 space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-slate-500">目标题库</span>
                    <select
                      value={appendBankId}
                      onChange={(e) => setAppendBankId(e.target.value)}
                      className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-[14px] text-slate-800 outline-none transition focus:border-primary-400 focus:bg-white"
                    >
                      {banks.length === 0 ? <option value="">暂无可追加的题库</option> : null}
                      {banks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}（{b.qcount} 题）
                        </option>
                      ))}
                    </select>
                  </label>
                  <div>
                    <p className="mb-1 text-[12px] font-medium text-slate-500">题目编号重复时</p>
                    <Segmented<'skip' | 'renumber'>
                      value={dupPolicy}
                      options={[
                        { value: 'skip', label: '跳过重复题' },
                        { value: 'renumber', label: '重新编号后导入' },
                      ]}
                      onChange={setDupPolicy}
                    />
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      {dupPolicy === 'skip'
                        ? '已有相同编号的题目将被跳过（已做/错题/收藏记录不受影响）。'
                        : '重复编号的题目会自动追加后缀（如 12-2）后导入，已有题目的记录不受影响。'}
                    </p>
                  </div>
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
              <h3 className="mb-2 text-[14px] font-semibold text-slate-800">确认导入</h3>
              <ul className="space-y-1.5 text-[13px] leading-relaxed text-slate-600">
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-green-500" />
                  <span>
                    文件：{fileName || '—'}（{sourceKind === 'json' ? 'JSON' : '表格'}）
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-green-500" />
                  <span>
                    有效题目：{validCount} 题
                    {errorRows > 0 ? `（已忽略 ${errorRows} 行错误）` : ''}
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-green-500" />
                  <span>
                    {targetKind === 'new'
                      ? `新建题库：「${newName.trim() || '未命名'}」${newSubject.trim() ? ` · ${newSubject.trim()}` : ''}`
                      : `追加到：「${targetBank?.name ?? '—'}」（重复编号${dupPolicy === 'skip' ? '跳过' : '重新编号'}）`}
                  </span>
                </li>
              </ul>
              <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                导入在单个事务中写入题目并刷新题库缓存；若中途失败不会产生半成品题库。
              </p>
            </section>
          </>
        ) : null}
        {step === 4 && !parsed ? (
          <p className="py-12 text-center text-[13px] text-slate-400">暂无可导入的数据，请返回上一步。</p>
        ) : null}

        {/* 底部按钮 */}
        {step === 2 ? (
          <div className="flex gap-2.5">
            <button
              type="button"
              disabled={parsing}
              onClick={goBack}
              className="h-12 flex-1 rounded-xl border border-slate-200 bg-white text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
            >
              上一步
            </button>
            <button
              type="button"
              onClick={goNextFromMap}
              className="h-12 flex-[2] rounded-xl bg-primary-600 text-[15px] font-semibold text-white shadow-sm transition active:scale-[0.98]"
            >
              下一步：预览
            </button>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={goBack}
              className="h-12 flex-1 rounded-xl border border-slate-200 bg-white text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
            >
              上一步
            </button>
            <button
              type="button"
              disabled={validCount <= 0 || (errorRows > 0 && !ignoreErrors)}
              onClick={goNextFromPreview}
              className={`h-12 flex-[2] rounded-xl text-[15px] font-semibold text-white transition active:scale-[0.98] ${
                validCount > 0 && (errorRows === 0 || ignoreErrors)
                  ? 'bg-primary-600 shadow-sm'
                  : 'bg-slate-300'
              }`}
            >
              下一步：设置目标
            </button>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="flex gap-2.5">
            <button
              type="button"
              disabled={importing}
              onClick={goBack}
              className="h-12 flex-1 rounded-xl border border-slate-200 bg-white text-[14px] font-medium text-slate-600 transition active:scale-[0.98] disabled:opacity-50"
            >
              上一步
            </button>
            <button
              type="button"
              disabled={!canStartImport}
              onClick={() => void handleImport()}
              className={`h-12 flex-[2] rounded-xl text-[15px] font-semibold text-white transition active:scale-[0.98] ${
                canStartImport ? 'bg-primary-600 shadow-sm' : 'bg-slate-300'
              }`}
            >
              {importing ? '正在导入…' : `开始导入（${validCount} 题）`}
            </button>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
            <Download size={13} />
            导入完成后可在题库详情页导出为 Excel / CSV / JSON
          </div>
        ) : null}
      </main>
    </AppShell>
  );
}
