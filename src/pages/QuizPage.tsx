/**
 * 答题页（核心页）：练习模式实时判分 / 模拟考闭卷计时 / 简答题自评 / 答题卡 / 收藏 / 字号 / 草稿恢复。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  RotateCcw,
  Star,
  Timer,
} from 'lucide-react';
import { AppShell } from '../components/AppShell';
import { PageHeader } from '../components/PageHeader';
import { Sheet } from '../components/Sheet';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { AnswerSheet, AnswerSheetModeSwitch, type SheetModeValue } from '../components/AnswerSheet';
import { QuestionCard } from '../components/QuestionCard';
import { useApp } from '../store/AppContext';
import { useToast } from '../components/Toast';
import { useNow } from '../hooks/useNow';
import { isCorrect, isMultiAnswer } from '../core/answer';
import { examRemainingSec, isExamExpired, submitExam } from '../core/exam';
import {
  abandonSession,
  addElapsed,
  finishSession,
  getSession,
  saveSessionAnswer,
  setSessionIndex,
  setSessionMode,
} from '../core/session';
import { submitAnswer, toggleFavorite } from '../core/quiz';
import { getBank, getProgress, getProgressRow, getQuestionsByKeys } from '../db/repo';
import {
  answerCellOf,
  buildMergedAnswers,
  countStats,
  nextOpenIndex,
  retryCellOf,
  shouldMergeGlobal,
} from '../core/answerView';
import { nextInList, nextTarget, prevTarget, resolveSwipe, SWIPE_SUPPRESS_MS } from '../core/quizNav';
import { wrongIndexesMerged } from '../core/sheetView';
import { patchPracticeState } from '../core/uiMemory';
import { formatClock, formatPercent } from '../core/utils';
import { FONT_LABELS, FONT_SIZES, MODE_LABEL, TYPE_LABEL } from '../types/models';
import type { QKey, Question, Session, SessionAnswer } from '../types/models';

const EMPTY_ITEMS: string[] = [];
const EMPTY_ANSWERS: Record<QKey, SessionAnswer> = {};
/** 空下标数组常量（`onlyWrong === false` 时 wrongIdx 复用它，避免每次渲染新建数组） */
const EMPTY_NUM: number[] = [];

/** v1.7：切题回顶三件套（按钮 / 滑动 / 跳题 / 自动跳转 / 重练跳题全部走 goTo） */
function scrollTopNow(): void {
  try {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  } catch {
    /* ignore */
  }
}

type LoadState = 'loading' | 'ready' | 'missing' | 'finished';

export function QuizPage(): JSX.Element {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const { show } = useToast();
  const { settings, patchSettings } = useApp();

  const [session, setSession] = useState<Session | null>(null);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<QKey, SessionAnswer>>({});
  const [cache, setCache] = useState<Map<QKey, Question>>(new Map());
  const [sheet, setSheet] = useState<'none' | 'sheet' | 'font'>('none');
  const [showInfo, setShowInfo] = useState(false);
  const [essayRefOpen, setEssayRefOpen] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);
  const [examConfirmOpen, setExamConfirmOpen] = useState(false);
  const [examAbandonOpen, setExamAbandonOpen] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  /** 答题卡切换作答模式进行中（防重复点击 / 防与提交并发） */
  const [switching, setSwitching] = useState(false);
  /** 答题卡「只看错题」筛选（页面内存态；离开答题页或换会话时重置为 false，不落库） */
  const [onlyWrong, setOnlyWrong] = useState(false);
  /** v1.7 错题重练开关（页面内存态，不落库、不持久化） */
  const [retryOn, setRetryOn] = useState(false);
  /** v1.7 错题重练的临时作答（纯内存；**绝不写库**、不写 answers / answersRef） */
  const [retryAnswers, setRetryAnswers] = useState<Record<QKey, SessionAnswer>>({});

  const cacheRef = useRef<Map<QKey, Question>>(new Map());
  const answersRef = useRef<Record<QKey, SessionAnswer>>({});
  const indexRef = useRef(0);
  const mountTsRef = useRef(Date.now());
  const lastTsRef = useRef(Date.now());
  const draftTimerRef = useRef<number | null>(null);
  const submitLockRef = useRef(false);
  const examLockRef = useRef(false);
  /** 自动跳下一题定时器句柄（快刷 600ms / 设置 autoNext 1100ms 共用，必须可取消） */
  const autoNextTimerRef = useRef<number | null>(null);
  /** v1.7：重练临时答案的 ref 镜像（与 state 同源，判分/提交瞬间读 ref 避免竞态） */
  const retryAnswersRef = useRef<Record<QKey, SessionAnswer>>({});
  const retryOnRef = useRef(false);
  /** v1.7：错题下标集合（升序）的 ref 镜像，供触摸/定时器回调读取最新值 */
  const wrongIdxRef = useRef<number[]>([]);
  /** v1.7：滑动容器（`<main>`）与手势起点 / 误触抑制窗口 */
  const mainRef = useRef<HTMLElement | null>(null);
  const touchRef = useRef<{ x: number; y: number; id: number } | null>(null);
  const suppressUntilRef = useRef(0);

  /** 取消待执行的自动跳转（手动切题 / 返回 / 弹层打开 / 卸载时调用） */
  const clearAutoNext = useCallback((): void => {
    if (autoNextTimerRef.current != null) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
  }, []);

  answersRef.current = answers;
  indexRef.current = index;
  retryAnswersRef.current = retryAnswers;
  retryOnRef.current = retryOn;

  /** v1.7：滑动命中后的 300ms 误触抑制窗口（阻止 click 落到选项 / 提交 / 收藏 / 自评） */
  const swipeBlocked = (): boolean => Date.now() < suppressUntilRef.current;

  const items = session?.items ?? EMPTY_ITEMS;
  const key = items[index] ?? '';
  const question = cache.get(key);
  const examMode = session?.mode === 'exam';
  /** 背题模式：直接展示答案与解析，不判分、不写统计 */
  const reciteMode = session?.mode === 'recite';
  /** 快刷模式：单选点选即判分，答对自动下一题 */
  const quickMode = session?.mode === 'quick';
  /**
   * v1.7（C9）：重练仅当「只看错题」且非模拟考 / 非背题时真正生效。
   * 取消「只看错题」后 retryActive 立刻为 false（与 toggleOnlyWrong 里的 clearRetry 双保险）。
   */
  const retryActive = retryOn && onlyWrong && !examMode && !reciteMode;

  /** v1.7（C12）：清空重练态 —— 只清页面内存，不写库 */
  const clearRetry = useCallback((): void => {
    setRetryOn(false);
    setRetryAnswers({});
    retryAnswersRef.current = {};
  }, []);

  /** v1.7（C12-②）：只看错题开关；关闭即退出重练并清空临时答案 */
  const toggleOnlyWrong = (): void => {
    const nv = !onlyWrong;
    setOnlyWrong(nv);
    if (!nv) clearRetry();
  };
  /** 答题卡分段控件当前选中值：quick→快刷、recite→背题、其余（含 random/chapter/type/wrong/fav）→顺序 */
  const switchValue: SheetModeValue =
    session?.mode === 'quick' ? 'quick' : session?.mode === 'recite' ? 'recite' : 'seq';

  const progRow = useLiveQuery(
    () => (key ? getProgressRow(key) : Promise.resolve(undefined)),
    [key],
  );
  const favorite = !!progRow?.favorite;
  const bank = useLiveQuery(
    () => (session ? getBank(session.bankId) : Promise.resolve(undefined)),
    [session?.bankId],
  );
  /**
   * v1.6：按库订阅全局作答进度（一次 bankId 索引查询，不逐题查库）。
   * ⚠️ querier 内必须同步发起 Dexie 查询（禁止先 await dbReady / Promise.all），沿用既有 PSD 安全写法。
   */
  const progressMap = useLiveQuery(
    () => (session ? getProgress(session.bankId) : Promise.resolve(undefined)),
    [session?.bankId],
  );
  /** v1.6 C1：是否合并全局历史记录（共享组无 source 的模式；recite / exam / wrong / fav 不合并） */
  const mergeGlobal = useMemo(
    () => (session ? shouldMergeGlobal(session.mode, session.filter) : false),
    [session?.mode, session?.filter],
  );
  /**
   * 当前题的有效答案（v1.6 四级优先，O(1) 单题计算，不做全量字典）：
   * 会话已判定 → 全局已答 → 会话草稿 → 未做。
   * v1.7（C9）：重练态下 `cell` 被 `retryCell` 屏蔽 —— 未重练的错题显示为「未作答可作答」。
   */
  const baseCell = key ? answerCellOf(key, answers[key], progressMap?.get(key), mergeGlobal) : undefined;
  const retryCell = retryActive && key ? retryCellOf(key, retryAnswers[key]) : undefined;
  const cell = retryActive ? retryCell : baseCell;
  // 背题模式永不进入"已判定"态；已判定（含历史记录）→ 锁定只读。
  // v1.7：重练态下 `cell === retryCell`，故本行等价于「只由 retryCell.correct !== null 决定」（C9），
  // 且非重练路径与 v1.6 逐帧一致（源码契约回归锁 reciteNeutral.test.ts 依赖本行原文）。
  const judged = !examMode && !reciteMode && !!cell && (cell.status === 'correct' || cell.status === 'wrong');
  /**
   * 传给题目卡的「当前选中项」。
   * ⚠️ 背题（recite）恒传空串：共享会话复用后 session.answers 可能带上次作答记录，
   * 若把 selected 传下去，QuestionCard 会把上次所选的错误选项标红（违反验收 41「只应正确项绿、其余中性」）。
   */
  const selected = reciteMode ? '' : (cell?.selected ?? '');
  /** 当前题答案来自全局历史记录（合并模式下已做过的题）：锁定只读 + 历史提示行；重练态下隐藏 */
  const isHistorical =
    !!baseCell && baseCell.source === 'progress' && !examMode && !reciteMode && !retryActive;

  /**
   * 答题卡「合并答案字典」：只在答题卡打开时构建（C9 性能门控：2 万题不做常驻对象分配）。
   * 统计行 / 宫格着色 / 只看错题同源一致（裁决 4）。answers state 仍是唯一写源。
   */
  const mergedAnswers = useMemo(
    () => (sheet === 'sheet' ? buildMergedAnswers(items, answers, progressMap, mergeGlobal) : EMPTY_ANSWERS),
    [sheet, items, answers, progressMap, mergeGlobal],
  );

  /**
   * v1.7（C5）：只读错题导航的下标集合 —— 合并口径 `correct === false` 的原始下标（升序）。
   * ⚠️ 必须用 `wrongIndexesMerged` 逐题派生，**不能**读 `mergedAnswers`（它有答题卡打开的门控，关闭时为空）。
   * 只在 onlyWrong 时计算（2 万题场景避免常驻 O(N) 遍历）。
   */
  const wrongIdx = useMemo(
    () => (onlyWrong ? wrongIndexesMerged(items, answers, progressMap, mergeGlobal) : EMPTY_NUM),
    [onlyWrong, items, answers, progressMap, mergeGlobal],
  );
  wrongIdxRef.current = wrongIdx;
  /** 统一的上一题 / 下一题目标（按钮 / 滑动 / 自动跳转共用，C4） */
  const nextIdx = nextTarget(items, wrongIdx, index, onlyWrong);
  const prevIdx = prevTarget(items, wrongIdx, index, onlyWrong);

  /** 背题只读统计：items 中 progress.attempts > 0 的题数（无 progress 行按未做） */
  const reciteDone = useMemo(() => {
    if (!reciteMode || !progressMap) return 0;
    let n = 0;
    for (const k of items) {
      const p = progressMap.get(k);
      if (p && (p.attempts ?? 0) > 0) n++;
    }
    return n;
  }, [reciteMode, items, progressMap]);

  /** 完成总结里的「范围内已做 a / N 题」（合并口径；仅在总结可见时计算） */
  const rangeDone = useMemo(() => {
    if (!finishOpen && loadState !== 'finished') return 0;
    let n = 0;
    for (const k of items) {
      const c = answerCellOf(k, answers[k], progressMap?.get(k), mergeGlobal);
      if (c.status === 'correct' || c.status === 'wrong') n++;
    }
    return n;
  }, [finishOpen, loadState, items, answers, progressMap, mergeGlobal]);


  const nowTick = useNow(examMode && loadState === 'ready' ? 1000 : 60000);
  const remaining = session && examMode ? examRemainingSec(session, nowTick) : 0;

  // ---------------- 首次加载会话 ----------------
  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    setSession(null);
    setOnlyWrong(false);
    // v1.7（C12-③）：会话 id 变化 → 退出重练并清空临时答案（纯内存）
    setRetryOn(false);
    setRetryAnswers({});
    retryAnswersRef.current = {};
    (async () => {
      try {
        const s = await getSession(sessionId);
        if (cancelled) return;
        if (!s) {
          setLoadState('missing');
          return;
        }
        if (s.mode === 'exam') {
          if (s.status === 'finished' && s.result) {
            navigate(`/exam-result/${sessionId}`, { replace: true });
            return;
          }
          if (s.status === 'abandoned') {
            setLoadState('missing');
            return;
          }
          if (isExamExpired(s)) {
            try {
              await submitExam(sessionId);
            } catch {
              // ignore
            }
            if (!cancelled) navigate(`/exam-result/${sessionId}`, { replace: true });
            return;
          }
        } else if (s.status === 'finished') {
          setAnswers(s.answers ?? {});
          setSession(s);
          setLoadState('finished');
          return;
        } else if (s.status === 'abandoned') {
          setLoadState('missing');
          return;
        }
        setSession(s);
        setAnswers(s.answers ?? {});
        answersRef.current = s.answers ?? {};
        setIndex(Math.max(0, Math.min(s.index ?? 0, Math.max(0, s.items.length - 1))));
        mountTsRef.current = Date.now();
        lastTsRef.current = Date.now();
        setLoadState('ready');
        scrollTopNow(); // v1.7（C16b）：进入答题页恒置顶
      } catch {
        if (!cancelled) setLoadState('missing');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, navigate]);

  // ---------------- 滑窗缓存当前 ±20 题 ----------------
  useEffect(() => {
    if (!session || loadState !== 'ready') return undefined;
    const list = session.items;
    if (list.length === 0) return undefined;
    let cancelled = false;
    const from = Math.max(0, index - 20);
    const to = Math.min(list.length, index + 21);
    const windowKeys = list.slice(from, to);
    const missing = windowKeys.filter((k) => !cacheRef.current.has(k));
    const apply = (fetched: Question[]): void => {
      if (cancelled) return;
      const fetchedMap = new Map<string, Question>();
      for (const q of fetched) fetchedMap.set(q.key, q);
      const next = new Map<string, Question>();
      for (const k of windowKeys) {
        const q = cacheRef.current.get(k) ?? fetchedMap.get(k);
        if (q) next.set(k, q);
      }
      cacheRef.current = next;
      setCache(next);
    };
    if (missing.length === 0) {
      apply([]);
      return () => {
        cancelled = true;
      };
    }
    getQuestionsByKeys(missing)
      .then(apply)
      .catch(() => apply([]));
    return () => {
      cancelled = true;
    };
  }, [session, index, loadState]);

  const flushElapsed = useCallback(async (): Promise<void> => {
    const ms = Date.now() - mountTsRef.current;
    if (ms > 500) {
      mountTsRef.current = Date.now();
      try {
        await addElapsed(sessionId, ms);
      } catch {
        // ignore
      }
    }
  }, [sessionId]);

  // ---------------- 离开页面 / 切后台时保存进度 ----------------
  useEffect(() => {
    if (!session || loadState !== 'ready') return undefined;
    const flush = (): void => {
      void flushElapsed();
      void setSessionIndex(sessionId, indexRef.current).catch(() => undefined);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      // 立即保存草稿并结算计时
      clearAutoNext();
      if (draftTimerRef.current != null) {
        window.clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
        const curKey = itemsRef.current[indexRef.current];
        const curAns = answersRef.current[curKey];
        if (curKey && curAns && curAns.correct === null && curAns.selected !== '') {
          void saveSessionAnswer(sessionId, curKey, curAns.selected, null).catch(() => undefined);
        }
      }
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, loadState, sessionId, flushElapsed, clearAutoNext]);

  const itemsRef = useRef<string[]>(EMPTY_ITEMS);
  itemsRef.current = items;

  // ---------------- 自动跳转调度（依赖 goTo，必须声明在 goTo 之后） ----------------
  const goTo = useCallback(
    (target: number): void => {
      clearAutoNext();
      if (!session) return;
      const total = session.items.length;
      const ni = Math.max(0, Math.min(Math.max(0, total - 1), target));
      if (draftTimerRef.current != null) {
        window.clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
        const curKey = session.items[indexRef.current];
        const curAns = answersRef.current[curKey];
        if (curKey && curAns && curAns.correct === null) {
          void saveSessionAnswer(sessionId, curKey, curAns.selected, null).catch(() => undefined);
        }
      }
      indexRef.current = ni;
      setIndex(ni);
      setEssayRefOpen(false);
      setExplainOpen(false);
      lastTsRef.current = Date.now();
      void setSessionIndex(sessionId, ni).catch(() => undefined);
      // v1.7（C16b）：切题回顶（覆盖按钮 / 滑动 / 跳题 / 快刷自动跳转 / 重练跳题）
      scrollTopNow();
    },
    [session, sessionId, clearAutoNext],
  );

  /**
   * 预约自动跳转（快刷答对 600ms / 普通模式 autoNext 1100ms）。
   * 回调执行前校验「当前题号仍等于创建时题号」，防止手动切题后幽灵跳转；
   * `target < 0` 表示其后已无未做题 → 弹完成总结（`onEnd === 'finish'`）或什么都不做（`'none'`，C7）。
   */
  const scheduleAutoNext = useCallback(
    (delay: number, fromIndex: number, target: number, onEnd: 'finish' | 'none' = 'finish'): void => {
      clearAutoNext();
      autoNextTimerRef.current = window.setTimeout(() => {
        autoNextTimerRef.current = null;
        if (indexRef.current !== fromIndex) return;
        if (target < 0) {
          if (onEnd === 'finish') setFinishOpen(true);
          return;
        }
        goTo(target);
      }, delay);
    },
    [clearAutoNext, goTo],
  );

  const handleExamSubmit = useCallback(
    async (auto = false): Promise<void> => {
      clearAutoNext();
      if (!session || session.mode !== 'exam') return;
      if (examLockRef.current) return;
      examLockRef.current = true;
      try {
        await flushElapsed();
        await submitExam(sessionId);
        setExamConfirmOpen(false);
        show(auto ? '考试时间到，已自动交卷' : '已交卷', 'success');
        navigate(`/exam-result/${sessionId}`, { replace: true });
      } catch (e) {
        show(e instanceof Error ? e.message : '交卷失败，请重试', 'error');
      } finally {
        examLockRef.current = false;
      }
    },
    [session, sessionId, flushElapsed, navigate, show, clearAutoNext],
  );

  // 放弃模拟考：不计成绩、不写任何作答记录，之后重新进入会创建新会话
  const handleExamAbandon = useCallback(
    async (): Promise<void> => {
      if (!session || session.mode !== 'exam') return;
      if (examLockRef.current) return;
      examLockRef.current = true;
      try {
        await abandonSession(sessionId);
        setExamAbandonOpen(false);
        show('已放弃本次模拟考，不计成绩', 'info');
        navigate(`/exam-result/${sessionId}`, { replace: true });
      } catch (e) {
        show(e instanceof Error ? e.message : '放弃失败，请重试', 'error');
      } finally {
        examLockRef.current = false;
      }
    },
    [session, sessionId, navigate, show],
  );

  // 模拟考倒计时归零 → 自动交卷
  useEffect(() => {
    if (!session || session.mode !== 'exam' || loadState !== 'ready') return;
    if (remaining <= 0) {
      void handleExamSubmit(true);
    }
  }, [remaining, session, loadState, handleExamSubmit]);

  // 弹层（答题卡 / 字号 / 题目信息）打开时取消自动跳转，避免跳题发生在弹层背后
  useEffect(() => {
    if (sheet !== 'none' || showInfo) clearAutoNext();
  }, [sheet, showInfo, clearAutoNext]);

  // 组件卸载兜底：清掉所有待执行的自动跳转
  useEffect(() => clearAutoNext, [clearAutoNext]);

  const handleBack = (): void => {
    clearAutoNext();
    void flushElapsed();
    if (session) void setSessionIndex(sessionId, indexRef.current).catch(() => undefined);
    if (window.history.length > 1) navigate(-1);
    else navigate('/');
  };

  /* ---------------- v1.7：错题重练（纯内存、零写库，C8） ---------------- */

  /**
   * 重练：本地判分（选择题），只写 `retryAnswers`。**不**写库、不写 answers/answersRef。
   * 快刷单选点选即判（600ms）/ autoNext（1100ms）目标 = 下一道错题；无下一道错题 → 停在原地（不弹完成总结）。
   */
  const judgeRetryChoice = (sel: string): void => {
    if (!session || !question || !retryActive || !sel) return;
    const ts = Date.now();
    const correct = isCorrect(sel, question.answer);
    const nextAns = { ...retryAnswersRef.current, [key]: { selected: sel, correct, ts } };
    retryAnswersRef.current = nextAns;
    setRetryAnswers(nextAns);
    lastTsRef.current = ts;
    const fromIndex = indexRef.current;
    const target = nextInList(wrongIdxRef.current, fromIndex);
    if (quickMode) {
      if (correct) scheduleAutoNext(600, fromIndex, target, 'none');
    } else if (settings.autoNext) {
      scheduleAutoNext(1100, fromIndex, target, 'none');
    }
  };

  /** 重练：简答自评（本地），只写 `retryAnswers`。**不**写库、不写 answers/answersRef。 */
  const judgeRetryEssay = (ok: boolean): void => {
    if (!session || !question || !retryActive) return;
    const raw = retryAnswersRef.current[key]?.selected ?? '';
    if (!raw.trim()) {
      show('请先填写你的答案，再进行自评', 'error');
      return;
    }
    const ts = Date.now();
    const nextAns = {
      ...retryAnswersRef.current,
      [key]: { selected: raw, correct: ok, ts, selfRated: true },
    };
    retryAnswersRef.current = nextAns;
    setRetryAnswers(nextAns);
    lastTsRef.current = ts;
    const fromIndex = indexRef.current;
    const target = nextInList(wrongIdxRef.current, fromIndex);
    if (quickMode) {
      if (ok) scheduleAutoNext(600, fromIndex, target, 'none');
    } else if (settings.autoNext) {
      scheduleAutoNext(1100, fromIndex, target, 'none');
    }
  };

  /**
   * 提交选择题答案（普通练习「提交答案」与快刷模式点选即提交同源）。
   * @param sel 选中的选项字母（如 'A' / 'AC'）
   */
  const submitChoice = async (sel: string): Promise<void> => {
    if (!session || !question || judged || examMode || reciteMode || !sel) return;
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setSubmitBusy(true);
    // 跳转判定以提交瞬间的题号为准（await 期间用户可能手动切题）
    const fromIndex = indexRef.current;
    try {
      const ts = Date.now();
      const durationMs = Math.max(0, ts - lastTsRef.current);
      const correct = isCorrect(sel, question.answer);
      const nextAnswers = {
        ...answersRef.current,
        [key]: { selected: sel, correct, ts },
      };
      // 同步写 ref：避免同一 tick 内连点导致重复提交（attempts 双写）
      answersRef.current = nextAnswers;
      setAnswers(nextAnswers);
      lastTsRef.current = ts;
      await saveSessionAnswer(sessionId, key, sel, correct);
      await submitAnswer({
        bankId: session.bankId,
        key,
        selected: sel,
        mode: session.mode,
        durationMs,
        ts,
      });
      const total = session.items.length;
      // v1.7（C7）：onlyWrong 时前进目标走错题集合，且其后无错题 ⇒ 不弹完成总结；否则与 v1.6 逐字一致
      const target = onlyWrong
        ? nextInList(wrongIdxRef.current, fromIndex)
        : nextOpenIndex(items, answersRef.current, progressMap, mergeGlobal, fromIndex + 1);
      const onEnd: 'finish' | 'none' = onlyWrong ? 'none' : 'finish';
      if (quickMode) {
        // 快刷：答对 → 600ms 后跳到「下一道未做」（跳过跨入口已做过的题）；其后无未做 → 完成总结。
        // 答错 → 停留看解析，不排程
        if (correct) {
          scheduleAutoNext(600, fromIndex, target, onEnd);
        }
      } else if (settings.autoNext && (onlyWrong ? target >= 0 : fromIndex < total - 1)) {
        scheduleAutoNext(1100, fromIndex, onlyWrong ? target : fromIndex + 1, onEnd);
      }
    } catch (e) {
      show(e instanceof Error ? e.message : '提交失败，请重试', 'error');
    } finally {
      submitLockRef.current = false;
      setSubmitBusy(false);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (swipeBlocked()) return; // v1.7：滑动命中后的 300ms 误触抑制
    if (!session || !question || judged || examMode || reciteMode) return;
    if (question.kind !== 'choice') return;
    const sel =
      (retryActive ? retryAnswersRef.current[key]?.selected : answersRef.current[key]?.selected) ?? '';
    if (!sel) {
      show('请先选择答案', 'error');
      return;
    }
    if (retryActive) {
      judgeRetryChoice(sel);
      return;
    }
    await submitChoice(sel);
  };

  const handleSelect = (letter: string): void => {
    if (swipeBlocked()) return; // v1.7：滑动命中后的 300ms 误触抑制（验收 69）
    if (!session || !question) return;
    if (reciteMode) return; // 背题模式选项不可点选
    if (judged) return;
    if (retryActive) {
      // v1.7 重练：只写 retryAnswers（零写库、不 debounce）
      const cur = retryAnswersRef.current[key]?.selected ?? '';
      const multi = question.type === 'X' || isMultiAnswer(question.answer);
      if (quickMode && !multi) {
        judgeRetryChoice(letter);
        return;
      }
      let nextSel: string;
      if (multi) {
        const set = new Set(cur.split('').filter(Boolean));
        if (set.has(letter)) set.delete(letter);
        else set.add(letter);
        nextSel = Array.from(set).sort().join('');
      } else {
        nextSel = cur === letter ? '' : letter;
      }
      const nextAns = {
        ...retryAnswersRef.current,
        [key]: { selected: nextSel, correct: null, ts: Date.now() },
      };
      retryAnswersRef.current = nextAns;
      setRetryAnswers(nextAns);
      return;
    }
    // 已判定题不可改答案（用 ref 兜住 setState 尚未刷新时的连点）
    const already = answersRef.current[key];
    if (already && already.correct !== null) return;
    const multi = question.type === 'X' || isMultiAnswer(question.answer);
    if (quickMode && !multi && !examMode) {
      // 快刷单选/判断：点选即判分，不切换选中态、不等待
      void submitChoice(letter);
      return;
    }
    const cur = already?.selected ?? '';
    let next: string;
    if (multi) {
      const set = new Set(cur.split('').filter(Boolean));
      if (set.has(letter)) set.delete(letter);
      else set.add(letter);
      next = Array.from(set).sort().join('');
    } else {
      next = cur === letter ? '' : letter;
    }
    const nextAnswers = {
      ...answersRef.current,
      [key]: { selected: next, correct: null, ts: Date.now() },
    };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    void saveSessionAnswer(sessionId, key, next, null).catch(() => undefined);
  };

  const handleEssayChange = (text: string): void => {
    if (!session || !question) return;
    if (retryActive) {
      // v1.7 重练：草稿只写 retryAnswers（无 400ms 防抖写库）
      const nextAns = {
        ...retryAnswersRef.current,
        [key]: { selected: text, correct: null, ts: Date.now() },
      };
      retryAnswersRef.current = nextAns;
      setRetryAnswers(nextAns);
      return;
    }
    const nextAnswers = {
      ...answersRef.current,
      [key]: { selected: text, correct: null, ts: Date.now() },
    };
    setAnswers(nextAnswers);
    if (draftTimerRef.current != null) window.clearTimeout(draftTimerRef.current);
    draftTimerRef.current = window.setTimeout(() => {
      draftTimerRef.current = null;
      const latest = answersRef.current[key];
      if (latest && latest.correct === null) {
        void saveSessionAnswer(sessionId, key, latest.selected, null).catch(() => undefined);
      }
    }, 400);
  };

  const handleToggleEssayRef = async (): Promise<void> => {
    if (!session || !question) return;
    if (!essayRefOpen) {
      // v1.7：重练态草稿存在 retryAnswers 里，且不写库（不触发 saveSessionAnswer）
      const draft =
        (retryActive ? retryAnswersRef.current[key]?.selected : answersRef.current[key]?.selected) ?? '';
      if (!draft.trim()) {
        show('请先写下你的答案，再查看参考答案', 'error');
        return;
      }
      if (!retryActive && draftTimerRef.current != null) {
        window.clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
        await saveSessionAnswer(sessionId, key, draft, null).catch(() => undefined);
      }
    }
    setEssayRefOpen((v) => !v);
  };

  const handleSelfRate = async (ok: boolean): Promise<void> => {
    if (swipeBlocked()) return; // v1.7：滑动命中后的 300ms 误触抑制
    if (!session || !question || judged) return;
    if (retryActive) {
      judgeRetryEssay(ok);
      return;
    }
    const raw = answersRef.current[key]?.selected ?? '';
    if (!raw.trim()) {
      show('请先填写你的答案，再进行自评', 'error');
      return;
    }
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    const fromIndex = indexRef.current;
    try {
      const ts = Date.now();
      const durationMs = Math.max(0, ts - lastTsRef.current);
      const nextAnswers = {
        ...answersRef.current,
        [key]: { selected: raw, correct: ok, ts, selfRated: true },
      };
      answersRef.current = nextAnswers;
      setAnswers(nextAnswers);
      lastTsRef.current = ts;
      await saveSessionAnswer(sessionId, key, raw, ok);
      await submitAnswer({
        bankId: session.bankId,
        key,
        selected: raw,
        mode: session.mode,
        durationMs,
        ts,
        selfRated: true,
        selfCorrect: ok,
      });
      const total = session.items.length;
      // v1.7（C7）：与 submitChoice 同规则（onlyWrong → 错题集合目标 + 不弹完成总结）
      const target = onlyWrong
        ? nextInList(wrongIdxRef.current, fromIndex)
        : nextOpenIndex(items, answersRef.current, progressMap, mergeGlobal, fromIndex + 1);
      const onEnd: 'finish' | 'none' = onlyWrong ? 'none' : 'finish';
      if (quickMode) {
        // 快刷简答：自评答对 → 600ms 后跳到下一道未做；其后无未做 → 完成总结；自评答错 → 停留
        if (ok) {
          scheduleAutoNext(600, fromIndex, target, onEnd);
        }
      } else if (settings.autoNext && (onlyWrong ? target >= 0 : fromIndex < total - 1)) {
        scheduleAutoNext(1100, fromIndex, onlyWrong ? target : fromIndex + 1, onEnd);
      }
    } catch (e) {
      show(e instanceof Error ? e.message : '提交失败，请重试', 'error');
    } finally {
      submitLockRef.current = false;
    }
  };

  const handleFavorite = async (): Promise<void> => {
    if (swipeBlocked()) return; // v1.7：滑动命中后的 300ms 误触抑制
    if (!session || !question || examMode) return;
    try {
      const fav = await toggleFavorite(session.bankId, key);
      show(fav ? '已收藏' : '已取消收藏');
    } catch {
      show('收藏操作失败', 'error');
    }
  };

  /**
   * 答题卡切换作答模式：只改 sessions 的 mode/signature/updatedAt，
   * 不动 items/index/answers/filter，不写 attempts/progress/daily。
   */
  const handleSwitchMode = async (target: SheetModeValue): Promise<void> => {
    if (!session || examMode) return;
    if (submitBusy || switching) return;
    if (session.mode === target) return;
    clearAutoNext();
    setSwitching(true);
    try {
      const ts = Date.now();
      const next = await setSessionMode(session.id, target);
      lastTsRef.current = ts;
      setExplainOpen(false);
      setEssayRefOpen(false);
      // 本页只在挂载时 getSession，必须把新 mode / signature 回写 state 才能重渲染
      setSession((prev) =>
        prev ? { ...prev, mode: next.mode, signature: next.signature, updatedAt: next.updatedAt } : prev,
      );
      // v1.7（C12-④）：切模式成功 → 退出重练；并回写模式记忆（只写 mode，不动 chapters/types）
      clearRetry();
      patchPracticeState(session.bankId, { mode: target });
      setSheet('none');
      show(
        target === 'quick' ? '已切换为快刷模式' : target === 'recite' ? '已切换为背题模式' : '已切换为顺序练习',
        'success',
      );
    } catch (e) {
      show(e instanceof Error ? e.message : '切换失败，请重试', 'error');
    } finally {
      setSwitching(false);
    }
  };

  /** 本次会话口径的作答统计（正确率 / 完成总结；v1.6 保持不变，见裁决 4） */
  const summary = useMemo(() => countStats(items, answers), [items, answers]);

  const finishAndGo = async (to: string): Promise<void> => {
    clearAutoNext();
    clearRetry(); // v1.7：防御性清理（正常不可达：完成后 loading / 离开）
    try {
      await flushElapsed();
      await finishSession(sessionId);
    } catch {
      // ignore
    }
    setFinishOpen(false);
    navigate(to, { replace: true });
  };

  const isLast = items.length > 0 && index >= items.length - 1;

  const handleNext = (): void => {
    clearAutoNext();
    if (!session) return;
    if (onlyWrong) {
      // v1.7（C5）：无更后错题 → no-op（不进完成总结 / 交卷确认）
      const t = nextInList(wrongIdxRef.current, indexRef.current);
      if (t >= 0) goTo(t);
      return;
    }
    if (isLast) {
      if (examMode) setExamConfirmOpen(true);
      else setFinishOpen(true);
      return;
    }
    goTo(index + 1);
  };

  /* ---------------- v1.7：错题重练开关 + 触摸滑动 ---------------- */

  /** v1.7（C12-⑥）：兜底清理 —— 重练态失效条件一旦成立，立即退出重练并清空临时答案 */
  useEffect(() => {
    if (!retryOn) return;
    if (onlyWrong && !examMode && !reciteMode) return;
    clearRetry();
  }, [retryOn, onlyWrong, examMode, reciteMode, clearRetry]);

  /** v1.7（C11/C12）：答题卡「错题重练」按钮 */
  const toggleRetry = (): void => {
    if (retryOn) {
      clearRetry();
      return;
    }
    if (!onlyWrong || examMode || reciteMode) return;
    if (wrongIdxRef.current.length === 0) return;
    clearAutoNext();
    setRetryAnswers({});
    retryAnswersRef.current = {};
    setRetryOn(true);
    const cur = indexRef.current;
    // 当前题不在错题集合 → 跳第一道错题
    if (!wrongIdxRef.current.includes(cur)) goTo(wrongIdxRef.current[0]);
  };

  /** 弹层 / 对话框打开时不参与滑动手势 */
  const overlayOpen = sheet !== 'none' || showInfo || finishOpen || examConfirmOpen || examAbandonOpen;
  const swipeEnabled = loadState === 'ready' && !!session && !overlayOpen;
  const swipeReady = loadState === 'ready' && !!session;

  const onTouchStart = (e: React.TouchEvent<HTMLElement>): void => {
    if (!swipeEnabled || e.touches.length !== 1) {
      touchRef.current = null;
      return;
    }
    const t = e.touches[0];
    touchRef.current = { x: t.clientX, y: t.clientY, id: t.identifier };
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLElement>): void => {
    const s = touchRef.current;
    touchRef.current = null;
    if (!s || !swipeEnabled) return;
    const t = e.changedTouches[0];
    if (!t || t.identifier !== s.id) return; // 仅单指、且与起点同指
    const dir = resolveSwipe(t.clientX - s.x, t.clientY - s.y);
    if (dir === 'next') {
      const n = nextTarget(items, wrongIdxRef.current, indexRef.current, onlyWrong);
      if (n >= 0) goTo(n);
    } else if (dir === 'prev') {
      const p = prevTarget(items, wrongIdxRef.current, indexRef.current, onlyWrong);
      if (p >= 0) goTo(p);
    }
  };

  const onTouchCancel = (): void => {
    touchRef.current = null;
  };

  /**
   * v1.7：原生 `touchend`（passive:false）—— 命中阈值时只做两件事：
   * ① `preventDefault()`（取消本次 tap 派生的 click，避免误选选项 / 误提交）；
   * ② 置 300ms 抑制窗口（兜底）。
   * 不在此处导航（避免双跳）：导航由 React 的 `onTouchEnd` 负责。
   */
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return undefined;
    const onNativeTouchEnd = (e: TouchEvent): void => {
      const s = touchRef.current;
      if (!s || e.changedTouches.length === 0) return;
      const t = e.changedTouches[0];
      if (t.identifier !== s.id) return;
      if (resolveSwipe(t.clientX - s.x, t.clientY - s.y) === 'none') return;
      e.preventDefault();
      suppressUntilRef.current = Date.now() + SWIPE_SUPPRESS_MS;
    };
    el.addEventListener('touchend', onNativeTouchEnd, { passive: false });
    return () => el.removeEventListener('touchend', onNativeTouchEnd as EventListener);
  }, [swipeReady]);

  // ---------------- 渲染：异常 / 完成态 ----------------
  if (loadState === 'missing') {
    return (
      <AppShell>
        <PageHeader title="答题" onBack={() => navigate('/banks')} />
        <main className="flex-1 px-4 pt-8">
          <EmptyState
            icon={<RotateCcw size={28} />}
            title="练习记录不存在"
            description="该会话可能已过期或被删除，请返回题库重新开始练习。"
            action={
              <button
                type="button"
                onClick={() => navigate('/banks', { replace: true })}
                className="h-11 rounded-xl bg-primary-600 px-5 text-[14px] font-semibold text-white active:scale-[0.98]"
              >
                返回题库
              </button>
            }
          />
        </main>
      </AppShell>
    );
  }

  if (loadState === 'finished' && session) {
    // 背题会话完成页：不展示正确率 / 答对答错
    if (session.mode === 'recite') {
      const reciteTotal = Math.max(1, session.items.length);
      const viewed = Math.min((session.index ?? 0) + 1, reciteTotal);
      return (
        <AppShell>
          <PageHeader
            title="背题已完成"
            subtitle={`${MODE_LABEL[session.mode]} · ${bank?.name ?? ''}`}
            onBack={() => navigate('/')}
          />
          <main className="flex-1 px-4 pb-10 pt-5">
            <div className="rounded-2xl border border-slate-100 bg-white p-5 text-center shadow-card">
              <p className="text-[13px] text-slate-400">本次背题已完成</p>
              <p className="mt-2 text-[24px] font-semibold leading-tight text-primary-600">
                本次背题 {session.items.length} 题
              </p>
              <p className="mt-2 text-[12px] text-slate-400">
                浏览至第 {viewed} / {reciteTotal} 题
              </p>
              <p className="mt-1 text-[12px] text-slate-400">背题模式不计入答题统计</p>
              <div className="mt-5 space-y-2">
                <button
                  type="button"
                  onClick={() => navigate(`/bank/${session.bankId}`, { replace: true })}
                  className="h-11 w-full rounded-xl bg-primary-600 text-[14px] font-semibold text-white active:scale-[0.98]"
                >
                  返回题库详情
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/', { replace: true })}
                  className="h-11 w-full rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 active:scale-[0.98]"
                >
                  返回首页
                </button>
              </div>
            </div>
          </main>
        </AppShell>
      );
    }
    return (
      <AppShell>
        <PageHeader
          title="练习已完成"
          subtitle={`${MODE_LABEL[session.mode]} · ${bank?.name ?? ''}`}
          onBack={() => navigate('/')}
        />
        <main className="flex-1 px-4 pb-10 pt-5">
          <div className="rounded-2xl border border-slate-100 bg-white p-5 text-center shadow-card">
            <p className="text-[13px] text-slate-400">本次练习已完成</p>
            <p className="mt-2 text-[32px] font-semibold leading-none text-primary-600">
              {summary.answered > 0 ? formatPercent(summary.accuracy) : '—'}
            </p>
            <p className="mt-1 text-[12px] text-slate-400">正确率</p>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-slate-50 py-2.5">
                <p className="text-[18px] font-semibold text-slate-800">{summary.total}</p>
                <p className="text-[11px] text-slate-400">总题数</p>
              </div>
              <div className="rounded-xl bg-green-50 py-2.5">
                <p className="text-[18px] font-semibold text-green-600">{summary.correct}</p>
                <p className="text-[11px] text-slate-400">答对</p>
              </div>
              <div className="rounded-xl bg-red-50 py-2.5">
                <p className="text-[18px] font-semibold text-red-600">{summary.wrong}</p>
                <p className="text-[11px] text-slate-400">答错</p>
              </div>
            </div>
            <p data-range-done className="mt-3 text-[12px] text-slate-400">
              范围内已做 {rangeDone} / {items.length} 题
            </p>
            <div className="mt-5 space-y-2">
              <button
                type="button"
                onClick={() => navigate(`/bank/${session.bankId}`, { replace: true })}
                className="h-11 w-full rounded-xl bg-primary-600 text-[14px] font-semibold text-white active:scale-[0.98]"
              >
                返回题库详情
              </button>
              <button
                type="button"
                onClick={() => navigate('/', { replace: true })}
                className="h-11 w-full rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 active:scale-[0.98]"
              >
                返回首页
              </button>
            </div>
          </div>
        </main>
      </AppShell>
    );
  }

  // ---------------- 渲染：加载中 ----------------
  if (loadState !== 'ready' || !session) {
    return (
      <AppShell>
        <PageHeader title="答题" onBack={handleBack} />
        <main className="flex-1 px-4 pt-4">
          <div className="animate-pulse space-y-3">
            <div className="h-4 w-24 rounded bg-slate-200" />
            <div className="h-28 rounded-2xl bg-white shadow-card" />
            <div className="h-12 rounded-xl bg-white shadow-card" />
            <div className="h-12 rounded-xl bg-white shadow-card" />
            <div className="h-12 rounded-xl bg-white shadow-card" />
          </div>
        </main>
      </AppShell>
    );
  }

  const isMulti = question ? question.type === 'X' || isMultiAnswer(question.answer) : false;
  const canSubmit = selected !== '' && !submitBusy;
  const chapterText = question && question.chapter.length > 0 ? question.chapter[question.chapter.length - 1] : '未分类章节';
  const chapterPath = question && question.chapter.length > 0 ? question.chapter.join(' / ') : '未分类章节';

  return (
    <AppShell>
      <header
        className="sticky top-0 z-20 border-b border-slate-100 bg-white/95 backdrop-blur"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="flex h-12 items-center gap-1 px-2">
          <button
            type="button"
            aria-label="返回"
            onClick={handleBack}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-700 transition active:scale-95 active:bg-slate-100"
          >
            <ChevronLeft size={24} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {examMode ? (
                <span
                  className={`flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    remaining < 60 ? 'animate-pulse bg-red-50 text-red-600' : 'bg-primary-50 text-primary-700'
                  }`}
                >
                  <Timer size={12} />
                  {formatClock(remaining)}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => setShowInfo(true)}
                className="min-w-0 truncate text-left text-[13px] font-medium text-slate-600"
                title={chapterPath}
              >
                {chapterText}
              </button>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              第 {index + 1} / {items.length} 题 · {MODE_LABEL[session.mode]}
            </div>
          </div>
          {examMode ? (
            <button
              type="button"
              aria-label="放弃考试"
              onClick={() => setExamAbandonOpen(true)}
              className="h-9 shrink-0 rounded-lg px-2 text-[12px] font-medium text-red-500 transition active:bg-red-50"
            >
              放弃
            </button>
          ) : null}
          <button
            type="button"
            aria-label="字体大小"
            onClick={() => setSheet('font')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[15px] font-semibold text-slate-600 transition active:scale-95 active:bg-slate-100"
          >
            Aa
          </button>
        </div>
        <div className="h-1 w-full bg-slate-100">
          <div
            className="h-full bg-primary-600 transition-all"
            style={{ width: `${items.length > 0 ? ((index + 1) / items.length) * 100 : 0}%` }}
          />
        </div>
      </header>

      <main
        ref={mainRef}
        className="flex-1 px-4 pb-36 pt-3"
        data-merge-global={mergeGlobal ? '1' : '0'}
        data-answer-status={cell?.status ?? 'unanswered'}
        data-swipe-area="1"
        data-swipe-root="1"
        data-retry-mode={retryActive ? '1' : '0'}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
      >
        {/* v1.7：错题重练提示条（文案写死，仅重练生效时出现） */}
        {retryActive ? (
          <p
            data-retry-banner="1"
            className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-700"
          >
            错题重练中：本次作答不保存、不计入统计
          </p>
        ) : null}
        {reciteMode ? (
          <p className="mb-3 rounded-lg bg-primary-50 px-3 py-2 text-[12px] text-primary-700">
            背题模式：直接显示答案与解析，不计入答题统计 · 已做 {reciteDone} / {items.length} 题
          </p>
        ) : null}
        {/* v1.6：历史记录提示行（答案来自全局 progress 记录且当前为合并模式）；重练态下隐藏（C10） */}
        {isHistorical && cell ? (
          <p
            data-answer-source="history"
            data-inherited-answer={cell.correct === true ? 'correct' : 'wrong'}
            className="mb-3 rounded-lg bg-slate-50 px-3 py-2 text-[12px] leading-relaxed text-slate-500"
          >
            {cell.correct === true
              ? '历史记录：上次答对 · 重做可清空记录后重练'
              : '历史记录：上次答错 · 重做可清空记录后重练'}
          </p>
        ) : null}
        {/* v1.7（C10）：原保存的错题结论（独立提示行，不改 QuestionCard） */}
        {retryActive && !retryCell && baseCell && baseCell.correct !== null ? (
          <p
            data-retry-original={baseCell.correct ? 'correct' : 'wrong'}
            data-original-selected={baseCell.selected}
            className="mb-3 rounded-lg bg-slate-50 px-3 py-2 text-[12px] text-slate-500"
          >
            上次作答：{baseCell.correct ? '答对' : '答错'}
            {baseCell.selected ? `（你选了 ${baseCell.selected}）` : ''} · 本次重练不计入统计
          </p>
        ) : null}
        {question ? (
          <>
            <QuestionCard
              question={question}
              selected={selected}
              submitted={judged}
              correct={cell?.correct ?? null}
              review={false}
              recite={reciteMode}
              showExplain={
                reciteMode ||
                settings.autoShowExplain ||
                explainOpen ||
                (quickMode && judged && cell?.correct === false)
              }
              onExpandExplain={() => setExplainOpen(true)}
              interactive
              onSelect={handleSelect}
              essayDraft={question.kind === 'essay' && !judged ? selected : ''}
              onEssayDraftChange={handleEssayChange}
              essayRefOpen={essayRefOpen}
              onToggleEssayRef={() => void handleToggleEssayRef()}
              onSelfRate={(ok) => void handleSelfRate(ok)}
            />

            {quickMode && judged && cell?.correct === true && cell?.source === 'session' ? (
              onlyWrong || retryActive ? (
                // v1.7（C7/D6）：错题只看 / 重练下无更后错题时不渲染整行（也不新增文案）
                nextIdx >= 0 ? (
                  <p className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-center text-[12px] text-green-700">
                    回答正确，即将进入下一题…
                  </p>
                ) : null
              ) : (
                <p className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-center text-[12px] text-green-700">
                  {nextOpenIndex(items, answers, progressMap, mergeGlobal, index + 1) >= 0
                    ? '回答正确，即将进入下一题…'
                    : '回答正确，即将结束本次练习…'}
                </p>
              )
            ) : null}

            {!examMode && !reciteMode && question.kind === 'choice' && !judged && !(quickMode && !isMulti) ? (
              <div className="mt-4">
                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={() => void handleSubmit()}
                  className={`h-12 w-full rounded-xl text-[15px] font-semibold text-white transition active:scale-[0.99] ${
                    canSubmit ? 'bg-primary-600 shadow-sm' : 'bg-slate-300'
                  }`}
                >
                  {submitBusy ? '提交中…' : '提交答案'}
                </button>
                <p className="mt-2 text-center text-[11px] text-slate-400">
                  {isMulti ? '多选题：请选择所有正确选项后提交' : '选择正确选项后提交答案'}
                </p>
              </div>
            ) : null}

            {examMode ? (
              <p className="mt-3 rounded-xl bg-slate-100/70 px-3 py-2 text-center text-[11px] leading-relaxed text-slate-500">
                模拟考试中不显示对错与解析，交卷后统一评分。已答 {Object.values(answers).filter((a) => a.selected !== '').length} / {items.length} 题。
              </p>
            ) : null}
          </>
        ) : (
          <div className="animate-pulse space-y-3 pt-2">
            <div className="h-28 rounded-2xl bg-white shadow-card" />
            <div className="h-12 rounded-xl bg-white shadow-card" />
            <div className="h-12 rounded-xl bg-white shadow-card" />
          </div>
        )}
      </main>

      {/* 底部固定操作栏 */}
      <div className="fixed bottom-0 left-1/2 z-30 w-full max-w-[480px] -translate-x-1/2 border-t border-slate-100 bg-white/95 backdrop-blur">
        <div
          className="flex items-center gap-1.5 px-3 pt-2"
          style={{ paddingBottom: 'calc(8px + env(safe-area-inset-bottom))' }}
        >
          <button
            type="button"
            data-action="prev"
            disabled={prevIdx < 0}
            onClick={() => {
              if (prevIdx >= 0) goTo(prevIdx);
            }}
            className="flex h-11 w-[64px] shrink-0 flex-col items-center justify-center rounded-xl text-slate-600 transition active:bg-slate-100 disabled:opacity-35"
          >
            <ChevronLeft size={19} />
            <span className="text-[10px] leading-none">上一题</span>
          </button>
          {!examMode ? (
            <button
              type="button"
              onClick={() => void handleFavorite()}
              className={`flex h-11 w-[56px] shrink-0 flex-col items-center justify-center rounded-xl transition active:bg-slate-100 ${
                favorite ? 'text-amber-500' : 'text-slate-500'
              }`}
            >
              <Star size={18} className={favorite ? 'fill-amber-400 text-amber-400' : ''} />
              <span className="text-[10px] leading-none">收藏</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setSheet('sheet')}
            className="flex h-11 w-[56px] shrink-0 flex-col items-center justify-center rounded-xl text-slate-500 transition active:bg-slate-100"
          >
            <LayoutGrid size={18} />
            <span className="text-[10px] leading-none">答题卡</span>
          </button>
          <button
            type="button"
            data-action="next"
            disabled={onlyWrong && !isLast && nextIdx < 0}
            onClick={handleNext}
            className={`ml-auto flex h-11 flex-1 items-center justify-center gap-0.5 rounded-xl text-[14px] font-semibold text-white transition active:scale-[0.98] ${
              onlyWrong && !isLast && nextIdx < 0 ? 'bg-slate-300' : 'bg-primary-600 shadow-sm'
            }`}
          >
            {isLast ? (examMode ? '交卷' : reciteMode ? '完成背题' : '完成练习') : '下一题'}
            {!isLast ? <ChevronRight size={18} /> : null}
          </button>
        </div>
      </div>

      {/* 答题卡 */}
      <Sheet
        open={sheet === 'sheet'}
        title="答题卡"
        onClose={() => setSheet('none')}
        headerRight={
          examMode ? undefined : (
            <AnswerSheetModeSwitch
              value={switchValue}
              disabled={submitBusy || switching}
              onChange={(v) => void handleSwitchMode(v)}
            />
          )
        }
      >
        <AnswerSheet
          items={items}
          answers={mergedAnswers}
          current={index}
          exam={examMode}
          recite={reciteMode}
          onlyWrong={onlyWrong}
          onToggleOnlyWrong={toggleOnlyWrong}
          retryOn={retryActive}
          onToggleRetry={toggleRetry}
          onJump={(i) => {
            setSheet('none');
            goTo(i);
          }}
        />
      </Sheet>

      {/* 字号选择 */}
      <Sheet open={sheet === 'font'} title="字体大小" onClose={() => setSheet('none')}>
        <div className="space-y-2 pb-2">
          {FONT_SIZES.map((size, i) => {
            const active = settings.fontSize === i;
            return (
              <button
                key={size}
                type="button"
                onClick={() => void patchSettings({ fontSize: i })}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition ${
                  active ? 'border-primary-500 bg-primary-50' : 'border-slate-200 bg-white active:bg-slate-50'
                }`}
              >
                <span style={{ fontSize: size }} className="font-medium leading-snug text-slate-800">
                  医考智练 · {FONT_LABELS[i]}（{size}px）
                </span>
                {active ? <Check size={18} className="shrink-0 text-primary-600" /> : null}
              </button>
            );
          })}
          <p className="pt-1 text-[12px] leading-relaxed text-slate-400">
            字号作用于题干、选项、材料与解析，设置会持久保存。
          </p>
        </div>
      </Sheet>

      {/* 题目信息 */}
      <Dialog
        open={showInfo}
        title="题目信息"
        hideCancel
        confirmText="知道了"
        onConfirm={() => setShowInfo(false)}
        onCancel={() => setShowInfo(false)}
        message={`章节：${chapterPath}\n题型：${question ? TYPE_LABEL[question.type] ?? '未分类' : '—'}\n进度：第 ${index + 1} / ${items.length} 题`}
      />

      {/* 完成练习总结（背题模式不展示正确率 / 答对答错） */}
      <Sheet open={finishOpen} title={reciteMode ? '本次背题完成' : '本次练习完成'} onClose={() => setFinishOpen(false)}>
        {reciteMode ? (
          <div className="pb-2">
            <div className="rounded-2xl bg-primary-50 p-4 text-center">
              <p className="text-[20px] font-semibold leading-tight text-primary-700">本次背题 {items.length} 题</p>
              <p className="mt-1.5 text-[12px] text-primary-700/70">
                浏览至第 {index + 1} / {items.length} 题
              </p>
            </div>
            <p className="mt-3 text-center text-[12px] text-slate-400">背题模式不计入答题统计</p>
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => void finishAndGo(`/bank/${session.bankId}`)}
                className="h-11 w-full rounded-xl bg-primary-600 text-[14px] font-semibold text-white transition active:scale-[0.98]"
              >
                返回题库详情
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void finishAndGo('/')}
                  className="h-11 rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
                >
                  返回首页
                </button>
                <button
                  type="button"
                  onClick={() => setFinishOpen(false)}
                  className="h-11 rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
                >
                  继续背题
                </button>
              </div>
            </div>
          </div>
        ) : (
        <div className="pb-2">
          <div className="rounded-2xl bg-primary-50 p-4 text-center">
            <p className="text-[32px] font-semibold leading-none text-primary-600">
              {summary.answered > 0 ? formatPercent(summary.accuracy) : '—'}
            </p>
            <p className="mt-1.5 text-[12px] text-primary-700/70">本次正确率</p>
          </div>
          <div className="mt-3 grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-slate-50 py-2.5">
              <p className="text-[17px] font-semibold text-slate-800">{summary.total}</p>
              <p className="text-[11px] text-slate-400">总题数</p>
            </div>
            <div className="rounded-xl bg-slate-50 py-2.5">
              <p className="text-[17px] font-semibold text-slate-800">{summary.answered}</p>
              <p className="text-[11px] text-slate-400">已答</p>
            </div>
            <div className="rounded-xl bg-green-50 py-2.5">
              <p className="text-[17px] font-semibold text-green-600">{summary.correct}</p>
              <p className="text-[11px] text-slate-400">答对</p>
            </div>
            <div className="rounded-xl bg-red-50 py-2.5">
              <p className="text-[17px] font-semibold text-red-600">{summary.wrong}</p>
              <p className="text-[11px] text-slate-400">答错</p>
            </div>
          </div>
          <p data-range-done className="mt-3 text-center text-[12px] text-slate-400">
            范围内已做 {rangeDone} / {items.length} 题
          </p>
          <div className="mt-4 space-y-2">
            <button
              type="button"
              onClick={() => void finishAndGo(`/bank/${session.bankId}`)}
              className="h-11 w-full rounded-xl bg-primary-600 text-[14px] font-semibold text-white transition active:scale-[0.98]"
            >
              返回题库详情
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void finishAndGo('/')}
                className="h-11 rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
              >
                返回首页
              </button>
              <button
                type="button"
                onClick={() => setFinishOpen(false)}
                className="h-11 rounded-xl bg-slate-100 text-[14px] font-medium text-slate-600 transition active:scale-[0.98]"
              >
                继续查看
              </button>
            </div>
          </div>
        </div>
        )}
      </Sheet>

      {/* 模拟考交卷确认 */}
      <Dialog
        open={examConfirmOpen}
        title="确认交卷？"
        danger
        confirmText="确认交卷"
        cancelText="再检查一下"
        onCancel={() => setExamConfirmOpen(false)}
        onConfirm={() => void handleExamSubmit(false)}
        message={`已作答 ${
          Object.values(answers).filter((a) => a.selected !== '').length
        } / ${items.length} 题，未作答的题目按错误计分。交卷后不可修改。`}
      />

      {/* 模拟考放弃确认 */}
      <Dialog
        open={examAbandonOpen}
        title="确认放弃本次考试？"
        danger
        confirmText="放弃考试"
        cancelText="继续答题"
        onCancel={() => setExamAbandonOpen(false)}
        onConfirm={() => void handleExamAbandon()}
        message="放弃后本次模拟考不计成绩，已作答内容不会写入学习统计、错题本或累计答题数。之后可重新开始一次模拟考试。"
      />
    </AppShell>
  );
}
