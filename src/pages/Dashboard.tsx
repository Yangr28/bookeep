import { useState, useRef, useCallback, useEffect, useMemo, memo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { useStore } from '../store/useStore';
import { SmartConfirmSheet, SmartConfirmData } from '../components/SmartConfirmSheet';
import { TrendDetailSheet } from '../components/TrendDetailSheet';
import { MonthOverviewCard } from '../components/dashboard/MonthOverviewCard';
import { BudgetCard } from '../components/dashboard/BudgetCard';
import { QuickToolsCard } from '../components/dashboard/QuickToolsCard';
import { TodayOverviewCard } from '../components/dashboard/TodayOverviewCard';
import { RecentRecordsCard } from '../components/dashboard/RecentRecordsCard';
import { getMonthKey, toDateKey } from '../utils/date';
import { formatCurrencyShort } from '../utils/format';
import { parseSmartInputWithHistory, parseSmartInput, findCategoryByIdentifier, findAccountByKeyword } from '../utils/smartParser';
import { generateInsights, Insight } from '../utils/insights';
import { Settings, Send, Sparkles, Search, Repeat, Bookmark, PiggyBank, ArrowLeftRight, Globe, Check, Pencil, Tag, CreditCard as CreditCardIcon, History, Heart } from 'lucide-react';
import { RecordActionSheet } from '../components/RecordActionSheet';
import { getNoteSuggestions } from '../utils/recommender';
import { AiMascot } from '../components/AiMascot';
import { getModelProgress } from '../utils/learnedModel';
import { useCountUp } from '../hooks/useCountUp';
import { TransactionType, Transaction, RecordTemplate } from '../types';

// 仅首次启动进入首页时自动聚焦智能记账输入框；返回首页时不再弹出键盘
let hasAutoFocusedOnLaunch = false;

interface DashboardProps {
  onViewDetail: (filterType: 'today-income' | 'today-expense' | 'month-income' | 'month-expense' | 'total-balance' | 'month-balance') => void;
  onGoToAccounts?: () => void;
  onGoToBudgets?: () => void;
  onGoToStats?: () => void;
  onGoToTransfer?: () => void;
  onGoToRecurring?: () => void;
  onGoToTemplates?: () => void;
  onGoToCurrencyConverter?: () => void;
  onEditTransaction?: (transaction: Transaction) => void;
  onDeleteTransaction?: (transaction: Transaction) => void;
  /** 复制记一笔（预填跳转记账页） */
  onDuplicateTransaction?: (transaction: Transaction) => void;
  /** 将记录保存为模板 */
  onCreateTemplate?: (transaction: Transaction) => void;
  /** 模板一键入账（快捷工具卡内直接生成交易） */
  onQuickTemplate?: (template: RecordTemplate) => void;
  /** 无缝上拉展开：跳转账单页，并携带首页最后一条记录及其在视口中的位置，用于同屏对齐 */
  onGoToRecords?: (anchor?: { id: string; offsetY: number }) => void;
  onGoToSettings?: () => void;
  onGoToSearch?: () => void;
  onGoToRecord?: (parsed: {
    type: TransactionType;
    amount?: string;
    categoryId?: string | null;
    note?: string;
    accountId?: string | null;
    currency?: string;
    dateTime?: Date;
  }) => void;
  onFabRecord?: () => void;
  quickRecordAmount: string;
  quickRecordCategoryId: string | null;
  quickRecordType: TransactionType;
  quickRecordNote: string;
  quickRecordAccountId: string | null;
  quickRecordDateTime: Date;
  quickRecordCurrency: string;
  onQuickRecordAmountChange: (amount: string) => void;
  onQuickRecordCategoryChange: (categoryId: string | null) => void;
  onQuickRecordTypeChange: (type: TransactionType) => void;
  onQuickRecordNoteChange: (note: string) => void;
  onQuickRecordAccountChange: (accountId: string | null) => void;
  onQuickRecordCurrencyChange: (currency: string) => void;
  onQuickRecordSubmit: () => void;
  onSmartQuickSave: (parsed: {
    type: TransactionType;
    amount: string;
    categoryId: string;
    accountId: string;
    note: string;
    currency?: string;
    dateTime?: Date;
  }) => void;
  onShowDatePicker: () => void;
  onShowTimePicker: () => void;
  widgetQuickInput?: string;
  onClearWidgetQuickInput?: () => void;
}

/** 按时段返回问候语 key（文案在 i18n 资源中） */
const greetingKey = (): string => {
  const h = new Date().getHours();
  if (h < 6) return 'dashboard.greeting.night';
  if (h < 12) return 'dashboard.greeting.morning';
  if (h < 18) return 'dashboard.greeting.afternoon';
  return 'dashboard.greeting.evening';
};

/**
 * 首页卡片长按拖拽排序。
 * 触摸：长按 500ms 后进入拖拽，拖拽中才阻止页面滚动；未长按时完全不拦截，页面可正常滑动。
 * 鼠标：按住移动超过 8px 即进入拖拽。
 */
const useCardDragSort = (
  containerRef: { current: HTMLDivElement | null },
  onReorder: (activeId: string, overId: string) => void,
) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingOffset, setDraggingOffset] = useState(0);
  const reorderRef = useRef(onReorder);
  reorderRef.current = onReorder;

  useEffect(() => {
    const area = containerRef.current;
    if (!area) return undefined;

    const LONG_PRESS_MS = 500;
    const MOVE_TOLERANCE = 8;
    let press: {
      id: string;
      startX: number;
      startY: number;
      active: boolean;
      timer: number | null;
      touch: boolean;
    } | null = null;

    const cardEls = () => Array.from(area.querySelectorAll<HTMLElement>('[data-card-id]'));

    const clearTimer = () => {
      if (press?.timer != null) {
        window.clearTimeout(press.timer);
        press.timer = null;
      }
    };

    const activate = () => {
      if (!press) return;
      press.active = true;
      clearTimer();
      setDraggingId(press.id);
      setDraggingOffset(0);
      try {
        navigator.vibrate?.(10);
      } catch {
        // 部分环境不支持震动，忽略
      }
    };

    const start = (target: EventTarget | null, x: number, y: number, touch: boolean) => {
      clearTimer();
      press = null;
      if (!(target instanceof HTMLElement)) return;
      // 输入框、按钮等交互元素上不触发长按拖拽
      if (target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
      const el = target.closest<HTMLElement>('[data-card-id]');
      const id = el?.dataset.cardId;
      if (!id) return;
      press = { id, startX: x, startY: y, active: false, timer: null, touch };
      if (touch) press.timer = window.setTimeout(activate, LONG_PRESS_MS);
    };

    const move = (x: number, y: number, evt?: TouchEvent) => {
      if (!press) return;
      const dx = x - press.startX;
      const dy = y - press.startY;
      if (!press.active) {
        if (Math.abs(dx) < MOVE_TOLERANCE && Math.abs(dy) < MOVE_TOLERANCE) return;
        if (press.touch) {
          // 未长按就移动：视为页面滚动，放弃拖拽
          clearTimer();
          press = null;
          return;
        }
        activate();
      }
      if (evt?.cancelable) evt.preventDefault();
      setDraggingOffset(dy);
    };

    const finish = () => {
      if (!press) return;
      const { id, active } = press;
      clearTimer();
      press = null;
      setDraggingId(null);
      setDraggingOffset(0);
      if (!active) return;

      // 以拖动卡片与其它卡片的重叠面积判断落点：只长按不移动时不会误触发排序
      const list = cardEls();
      const dragged = list.find((el) => el.dataset.cardId === id);
      if (!dragged) return;
      const rect = dragged.getBoundingClientRect();
      let overId: string | null = null;
      let maxOverlap = 0;
      list.forEach((el) => {
        const otherId = el.dataset.cardId;
        if (!otherId || otherId === id) return;
        const r = el.getBoundingClientRect();
        const overlap = Math.min(rect.bottom, r.bottom) - Math.max(rect.top, r.top);
        if (overlap > maxOverlap) {
          maxOverlap = overlap;
          overId = otherId;
        }
      });
      if (overId && maxOverlap > 0) reorderRef.current(id, overId);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        clearTimer();
        press = null;
        return;
      }
      start(e.target, e.touches[0].clientX, e.touches[0].clientY, true);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      move(e.touches[0].clientX, e.touches[0].clientY, e);
    };
    const onTouchEnd = () => finish();
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      start(e.target, e.clientX, e.clientY, false);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!press) return;
      move(e.clientX, e.clientY);
      if (press?.active) e.preventDefault();
    };

    area.addEventListener('touchstart', onTouchStart, { passive: true });
    area.addEventListener('touchmove', onTouchMove, { passive: false });
    area.addEventListener('touchend', onTouchEnd);
    area.addEventListener('touchcancel', onTouchEnd);
    area.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onTouchEnd);

    return () => {
      clearTimer();
      press = null;
      area.removeEventListener('touchstart', onTouchStart);
      area.removeEventListener('touchmove', onTouchMove);
      area.removeEventListener('touchend', onTouchEnd);
      area.removeEventListener('touchcancel', onTouchEnd);
      area.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onTouchEnd);
    };
  }, [containerRef]);

  return { draggingId, draggingOffset };
};

const DashboardComponent = ({
  onViewDetail,
  onGoToBudgets,
  onGoToStats,
  onGoToTransfer,
  onGoToRecurring,
  onGoToTemplates,
  onGoToCurrencyConverter,
  onEditTransaction,
  onDeleteTransaction,
  onDuplicateTransaction,
  onCreateTemplate,
  onQuickTemplate,
  onGoToRecords,
  onGoToSettings,
  onGoToSearch,
  onGoToRecord,
  onFabRecord,
  onSmartQuickSave,
  widgetQuickInput,
  onClearWidgetQuickInput,
  }: DashboardProps) => {
  const { t } = useTranslation();
  const transactions = useStore((state) => state.transactions);
  const deleteTransaction = useStore((state) => state.deleteTransaction);
  const getTodayIncome = useStore((state) => state.getTodayIncome);
  const getTodayExpense = useStore((state) => state.getTodayExpense);
  const getMonthIncome = useStore((state) => state.getMonthIncome);
  const getMonthExpense = useStore((state) => state.getMonthExpense);
  const getTotalIncome = useStore((state) => state.getTotalIncome);
  const getTotalExpense = useStore((state) => state.getTotalExpense);
  const getTotalAssets = useStore((state) => state.getTotalAssets);
  const getMonthlyAssetsTrend = useStore((state) => state.getMonthlyAssetsTrend);
  const categories = useStore((state) => state.categories);
  const accounts = useStore((state) => state.accounts);
  const budgets = useStore((state) => state.budgets);
  const templates = useStore((state) => state.templates);
  const calculateBudgetUsage = useStore((state) => state.calculateBudgetUsage);
  const homeCards = useStore((state) => state.homeCards);
  const reorderHomeCards = useStore((state) => state.reorderHomeCards);

  // 计算函数缓存：仅 transactions/accounts 变化时重算
  const todayIncome = useMemo(() => getTodayIncome(), [getTodayIncome, transactions]);
  const todayExpense = useMemo(() => getTodayExpense(), [getTodayExpense, transactions]);
  const monthIncome = useMemo(() => getMonthIncome(), [getMonthIncome, transactions]);
  const monthExpense = useMemo(() => getMonthExpense(), [getMonthExpense, transactions]);
  const totalIncome = useMemo(() => getTotalIncome(), [getTotalIncome, transactions]);
  const totalExpense = useMemo(() => getTotalExpense(), [getTotalExpense, transactions]);
  const totalAssets = useMemo(() => getTotalAssets(), [getTotalAssets, accounts, transactions]);

  // 今日笔数 + Booky 待机状态语（结合今日数据个性化）
  const todayDateKey = toDateKey(new Date());
  const todayCount = useMemo(
    () => transactions.filter((tx) => toDateKey(new Date(tx.createdAt)) === todayDateKey).length,
    [transactions, todayDateKey],
  );
  const bookyIdleLine = useMemo(() => {
    if (todayCount === 0) return t('dashboard.booky.idleEmpty');
    if (todayCount >= 6) return t('dashboard.booky.idleBusy', { count: todayCount });
    if (todayExpense > 0) {
      return t('dashboard.booky.idleSpent', { count: todayCount, amount: formatCurrencyShort(todayExpense) });
    }
    if (todayIncome > 0) {
      return t('dashboard.booky.idleIncome', { count: todayCount, amount: formatCurrencyShort(todayIncome) });
    }
    return t('dashboard.booky.idleNeutral', { count: todayCount });
  }, [todayCount, todayExpense, todayIncome, t]);

  // 当月预算汇总（总预算/已用/超支项数），仅 budgets 或 transactions 变化时重算
  const currentMonth = getMonthKey(new Date());
  const budgetSummary = useMemo(() => {
    const expenseCategoryIds = categories.filter(c => c.type === 'expense').map(c => c.id);
    let totalBudget = 0;
    let totalSpent = 0;
    let overCount = 0;
    for (const cid of expenseCategoryIds) {
      const u = calculateBudgetUsage(cid, currentMonth, transactions);
      if (u.budget > 0) {
        totalBudget += u.budget;
        totalSpent += u.spent;
        if (u.spent >= u.budget) overCount++;
      }
    }
    const percentage = totalBudget ? Math.min((totalSpent / totalBudget) * 100, 100) : 0;
    return { totalBudget, totalSpent, percentage, overCount };
  }, [categories, budgets, transactions, calculateBudgetUsage, currentMonth]);

  // 近 6 个月总资产趋势（用于 sparkline，仅 accounts/transactions 变化时重算）
  const assetsTrend = useMemo(() => getMonthlyAssetsTrend(6), [getMonthlyAssetsTrend, accounts, transactions]);

  // ─── Booky 财务秘书：洞察引擎 + 日常小秘书 ───
  // 1) 结构化洞察（引擎输出最多取前 1 条高优先级）
  const currentMonthStart = useMemo(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }, []);
  const monthTransactions = useMemo(
    () => transactions.filter((tx) => new Date(tx.createdAt) >= currentMonthStart),
    [transactions, currentMonthStart],
  );
  const bookyInsights: Insight[] = useMemo(
    () => generateInsights({
      currentMonthTransactions: monthTransactions,
      allTransactions: transactions,
      budgets: budgets.map((b) => ({ ...b })),
      categories,
    }),
    [monthTransactions, transactions, budgets, categories],
  );
  // 只拿第一条（danger > warning > info 自然优先级，引擎内部已按 severity 顺序输出）
  const topInsight: Insight | null = bookyInsights.length > 0 ? bookyInsights[0] : null;

  // 2) 日常小秘书：无洞察时的兜底文案（记账坚持天数 / 储蓄率 / 今日 vs 昨日）
  const bookyDailyBrief = useMemo(() => {
    if (transactions.length === 0) return null;

    // 连续记账天数（从今天往回数，中间不能断）
    const dateKeys = new Set(transactions.map((tx) => toDateKey(new Date(tx.createdAt))));
    let streak = 0;
    const cursor = new Date();
    while (dateKeys.has(toDateKey(cursor))) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }

    // 本月储蓄率 = 储蓄额 / 收入（收入为 0 跳过）
    const monthIncoming = monthTransactions.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const monthOutgoing = monthTransactions.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    const saved = monthIncoming - monthOutgoing;
    const savingsRate = monthIncoming > 0 ? Math.round((saved / monthIncoming) * 100) : null;

    // 今日 vs 昨日支出
    const todayKey = toDateKey(new Date());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayKey = toDateKey(yesterday);
    const todaySpent = transactions
      .filter((t) => t.type === 'expense' && toDateKey(new Date(t.createdAt)) === todayKey)
      .reduce((s, t) => s + t.amount, 0);
    const yesterdaySpent = transactions
      .filter((t) => t.type === 'expense' && toDateKey(new Date(t.createdAt)) === yesterdayKey)
      .reduce((s, t) => s + t.amount, 0);

    return { streak, saved, savingsRate, todaySpent, yesterdaySpent };
  }, [transactions, monthTransactions]);

  const [smartInput, setSmartInput] = useState('');
  const smartInputRef = useRef<HTMLInputElement>(null);

  // Booky 助手：形象等级 + 保存成功庆祝 + 输入框聚焦联动 + 卖萌
  const mascotLevel = useMemo(() => getModelProgress().level, [transactions]);
  const [bookyCheer, setBookyCheer] = useState(false);
  const [cheerLine, setCheerLine] = useState(0);
  const cheerTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (cheerTimerRef.current) window.clearTimeout(cheerTimerRef.current);
  }, []);

  // 输入框聚焦：Booky 从放松变"认真听讲"
  const [inputFocused, setInputFocused] = useState(false);

  // 点击 Booky 卖萌：随机脉冲 + 随机卖萌话
  const [bookyPoke, setBookyPoke] = useState(false);
  const [pokeLine, setPokeLine] = useState(0);
  const pokeTimerRef = useRef<{ outer: number | null; inner: number | null }>({ outer: null, inner: null });
  const handlePokeBooky = useCallback(() => {
    setPokeLine(Math.floor(Math.random() * 4));
    // 先 false 再 true — 确保连续点击也能重放 CSS 动画
    setBookyPoke(false);
    if (pokeTimerRef.current.outer) window.clearTimeout(pokeTimerRef.current.outer);
    if (pokeTimerRef.current.inner) window.clearTimeout(pokeTimerRef.current.inner);
    // hop CSS 动画 0.55s — 精确同步，结束立即移除 class 让 masoct-pulse 持续呼吸接棒
    pokeTimerRef.current.outer = window.setTimeout(() => {
      setBookyPoke(true);
      pokeTimerRef.current.inner = window.setTimeout(() => setBookyPoke(false), 560);
    }, 10);
  }, []);
  useEffect(() => () => {
    if (pokeTimerRef.current.outer) window.clearTimeout(pokeTimerRef.current.outer);
    if (pokeTimerRef.current.inner) window.clearTimeout(pokeTimerRef.current.inner);
  }, []);

  // 历史备注前缀补全候选（250ms 防抖，最多 5 条；无候选不显示）
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const smartAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = smartInput.trim();
    if (!q) {
      setSuggestions([]);
      setSuggestionsOpen(false);
      return;
    }
    const timer = setTimeout(() => {
      // 过滤与当前输入完全相同的候选（点击无变化）
      const list = getNoteSuggestions(transactions, q, 5).filter(
        (s) => s.trim().toLowerCase() !== q.toLowerCase(),
      );
      setSuggestions(list);
      setSuggestionsOpen(list.length > 0);
    }, 250);
    return () => clearTimeout(timer);
  }, [smartInput, transactions]);

  // 点击候选区外部或按 Esc 关闭下拉
  useEffect(() => {
    if (!suggestionsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (smartAreaRef.current && !smartAreaRef.current.contains(e.target as Node)) {
        setSuggestionsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSuggestionsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [suggestionsOpen]);

  const pickSuggestion = useCallback((text: string) => {
    setSmartInput(text);
    setSuggestionsOpen(false);
    smartInputRef.current?.focus();
  }, []);

  // 实时解析预览（轻量 parseSmartInput + 账户/分类反查，不走历史匹配避免输入卡顿）
  const [preview, setPreview] = useState<null | {
    amount: string;
    type: TransactionType;
    categoryId: string | null;
    categoryName: string | null;
    accountId: string | null;
    accountName: string | null;
    note: string;
    currency: string;
    confidence: number;
  }>(null);
  // 已输入但解析未完成：Booky 显示"思考中"
  const bookyThinking = !!smartInput.trim() && !preview;

  useEffect(() => {
    const text = smartInput.trim();
    if (!text) { setPreview(null); return; }
    const timer = setTimeout(() => {
      const r = parseSmartInput(text, accounts, categories);
      let categoryId: string | null = null;
      let accountId: string | null = null;
      if (r.categoryKeyword) categoryId = findCategoryByIdentifier(categories, r.type, r.categoryKeyword);
      if (r.accountKeyword) accountId = findAccountByKeyword(accounts, r.accountKeyword);
      const category = categoryId ? categories.find(c => c.id === categoryId) : null;
      const account = accountId ? accounts.find(a => a.id === accountId) : null;
      setPreview({
        amount: r.amount,
        type: r.type,
        categoryId,
        categoryName: category?.name ?? null,
        accountId,
        accountName: account?.name ?? null,
        note: r.note,
        currency: r.currency,
        confidence: r.confidence,
      });
    }, 280);
    return () => clearTimeout(timer);
  }, [smartInput, accounts, categories]);

  useEffect(() => {
    // 滚动位置由 App.tsx 统一管理；仅首次启动时自动聚焦，返回首页不弹键盘
    const shouldFocus = !hasAutoFocusedOnLaunch;
    hasAutoFocusedOnLaunch = true;
    const timer = setTimeout(() => {
      if (shouldFocus) {
        smartInputRef.current?.focus();
      }
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  // 智能记账核对浮层数据（完全识别时先弹核对，不再直接入账）
  const [confirmData, setConfirmData] = useState<SmartConfirmData | null>(null);
  const [trendDetailOpen, setTrendDetailOpen] = useState(false);

  const handleSmartSubmit = useCallback((text?: string, opts?: { forceEdit?: boolean }) => {
    const inputText = text ?? smartInput;
    if (!inputText.trim()) {
      // 空输入直接进入记账页
      onFabRecord?.();
      return;
    }

    const result = parseSmartInputWithHistory(inputText, transactions, accounts, categories);
    let autoCategoryId: string | null = null;

    if (result.categoryKeyword) {
      autoCategoryId = findCategoryByIdentifier(categories, result.type, result.categoryKeyword);
    }

    // 识别账户
    let autoAccountId: string | null = null;
    if (result.accountKeyword) {
      autoAccountId = findAccountByKeyword(accounts, result.accountKeyword);
    }

    // 解析日期时间
    let parsedDateTime: Date | undefined;
    if (result.date || result.time) {
      parsedDateTime = new Date();
      if (result.date) {
        const [y, m, d] = result.date.split('-').map(Number);
        parsedDateTime.setFullYear(y, m - 1, d);
      }
      if (result.time) {
        const [h, min] = result.time.split(':').map(Number);
        parsedDateTime.setHours(h, min, 0, 0);
      }
    }

    // ★ 识别到金额即弹核对浮层（分类/账户缺失时浮层内补选），避免直接记错账
    if (result.amount && !opts?.forceEdit) {
      setConfirmData({
        type: result.type,
        amount: result.amount,
        categoryId: autoCategoryId,
        accountId: autoAccountId,
        note: result.note,
        currency: result.currency || undefined,
        dateTime: parsedDateTime,
      });
      return;
    }

    // 金额无法识别或用户要求再改改：跳转到记账页并预填已解析结果，继续编辑
    onGoToRecord?.({
      type: result.type,
      amount: result.amount,
      categoryId: autoCategoryId,
      note: result.note,
      accountId: autoAccountId,
      currency: result.currency || undefined,
      dateTime: parsedDateTime,
    });

    setSmartInput('');
    setPreview(null);
  }, [smartInput, categories, transactions, accounts, onGoToRecord, onFabRecord]);

  // 核对浮层确认：真正入账（浮层已保证分类/账户非空）
  const handleConfirmSave = useCallback((d: SmartConfirmData) => {
    if (!d.categoryId || !d.accountId) return;
    onSmartQuickSave({
      type: d.type,
      amount: d.amount,
      categoryId: d.categoryId,
      accountId: d.accountId,
      note: d.note,
      currency: d.currency,
      dateTime: d.dateTime,
    });
    // Booky 庆祝：跳一下 + 爱心 + 随机夸奖
    setCheerLine(Math.floor(Math.random() * 3));
    setBookyCheer(true);
    if (cheerTimerRef.current) window.clearTimeout(cheerTimerRef.current);
    cheerTimerRef.current = window.setTimeout(() => setBookyCheer(false), 950);
    setConfirmData(null);
    setSmartInput('');
    setPreview(null);
  }, [onSmartQuickSave]);

  // 核对浮层「再改改」：携带（可能已调整的）预填数据跳完整记账页
  const handleConfirmEdit = useCallback((d: SmartConfirmData) => {
    onGoToRecord?.({
      type: d.type,
      amount: d.amount,
      categoryId: d.categoryId,
      note: d.note,
      accountId: d.accountId,
      currency: d.currency,
      dateTime: d.dateTime,
    });
    setConfirmData(null);
    setSmartInput('');
    setPreview(null);
  }, [onGoToRecord]);

  // 处理来自桌面小组件的快速输入
  useEffect(() => {
    if (widgetQuickInput && onClearWidgetQuickInput) {
      setSmartInput(widgetQuickInput);
      handleSmartSubmit(widgetQuickInput);
      onClearWidgetQuickInput();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgetQuickInput]);

  // 近三日记录（今天/昨天/前天），按时间倒序
  const recentTransactions = useMemo(() => {
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - 2);
    return [...transactions]
      .filter((tx) => new Date(tx.createdAt).getTime() >= cutoff.getTime())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [transactions]);
  // 是否还有更早的记录：有则显示「上拉展开全部账单」提示并启用手势
  const hasOlderRecords = useMemo(
    () => transactions.length > recentTransactions.length,
    [transactions, recentTransactions],
  );

  // 记录操作菜单
  const [actionTransaction, setActionTransaction] = useState<Transaction | null>(null);

  // 上拉展开手势：页面滚动到底后继续上拉，无缝跳转账单页
  const pullIndicatorRef = useRef<HTMLDivElement>(null);
  const pullStateRef = useRef<{ startY: number; pull: number; active: boolean }>({ startY: 0, pull: 0, active: false });
  const PULL_THRESHOLD = 72;
  const onGoToRecordsRef = useRef(onGoToRecords);
  onGoToRecordsRef.current = onGoToRecords;
  // 首页最后一条记录 id：上拉进入账单页时作为定位锚点，令两页内容无缝衔接
  const lastRecordIdRef = useRef<string | null>(null);
  lastRecordIdRef.current = recentTransactions.length
    ? recentTransactions[recentTransactions.length - 1].id
    : null;
  const hasOlderRef = useRef(hasOlderRecords);
  hasOlderRef.current = hasOlderRecords;
  // 弹窗（操作菜单/智能核对/趋势明细）打开时禁用上拉跳转，避免误触
  const modalOpenRef = useRef(false);
  modalOpenRef.current = actionTransaction !== null || confirmData !== null || trendDetailOpen;
  // 提示条文案随语言切换
  const pullTextsRef = useRef({ pull: '', release: '' });
  pullTextsRef.current = {
    pull: t('dashboard.pullToAllRecords'),
    release: t('dashboard.releaseToAllRecords'),
  };

  useEffect(() => {
    if (!hasOlderRecords) return;
    const atBottom = () =>
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;

    const onTouchStart = (e: TouchEvent) => {
      pullStateRef.current = { startY: e.touches[0].clientY, pull: 0, active: !modalOpenRef.current && atBottom() };
    };
    const onTouchMove = (e: TouchEvent) => {
      const s = pullStateRef.current;
      if (!s.active) return;
      // 是否到底只在 touchstart 判定一次：拖动时指示器撑高会改变 scrollHeight，重复判断会抖动
      const dy = s.startY - e.touches[0].clientY;
      s.pull = dy > 0 ? Math.min(dy, 140) : 0;
      const el = pullIndicatorRef.current;
      if (el) {
        el.style.transition = 'none';
        el.style.height = `${Math.min(s.pull, 72)}px`;
        el.style.opacity = `${Math.min(s.pull / 40, 1)}`;
        el.dataset.ready = s.pull >= PULL_THRESHOLD ? '1' : '0';
        const arrow = el.firstElementChild as HTMLElement | null;
        if (arrow) arrow.style.transform = s.pull >= PULL_THRESHOLD ? 'rotate(180deg)' : 'rotate(0deg)';
        const label = el.lastElementChild as HTMLElement | null;
        if (label) label.textContent = s.pull >= PULL_THRESHOLD ? pullTextsRef.current.release : pullTextsRef.current.pull;
      }
    };
    const onTouchEnd = () => {
      const s = pullStateRef.current;
      const el = pullIndicatorRef.current;
      if (s.pull >= PULL_THRESHOLD && hasOlderRef.current) {
        // 携带最后一条记录及其在当前视口中的位置：账单页据此把同一条记录放到同样的高度
        const id = lastRecordIdRef.current;
        if (id) {
          const cardEl = document.querySelector<HTMLElement>(`[data-record-id="${id}"]`);
          onGoToRecordsRef.current?.({ id, offsetY: cardEl ? cardEl.getBoundingClientRect().top : 0 });
        } else {
          onGoToRecordsRef.current?.();
        }
      }
      s.pull = 0;
      s.active = false;
      if (el) {
        el.style.transition = '';
        el.style.height = '0px';
        el.style.opacity = '0';
        el.dataset.ready = '0';
        const arrow = el.firstElementChild as HTMLElement | null;
        if (arrow) arrow.style.transform = 'rotate(0deg)';
      }
    };
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [hasOlderRecords]);

  const balance = monthIncome - monthExpense;
  const animatedBalance = useCountUp(balance);
  const animatedTotalAssets = useCountUp(totalAssets);

  const quickTools = [
    { icon: ArrowLeftRight, labelKey: 'dashboard.toolTransfer', onClick: onGoToTransfer, color: 'var(--accent-transfer)', bg: 'var(--accent-transfer-soft)' },
    { icon: Repeat, labelKey: 'dashboard.toolRecurring', onClick: onGoToRecurring, color: 'var(--accent-recurring)', bg: 'var(--accent-recurring-soft)' },
    { icon: Bookmark, labelKey: 'dashboard.toolTemplates', onClick: onGoToTemplates, color: 'var(--accent-template)', bg: 'var(--accent-template-soft)' },
    { icon: PiggyBank, labelKey: 'dashboard.toolBudget', onClick: onGoToBudgets, color: 'var(--accent-budget)', bg: 'var(--accent-budget-soft)' },
  ];

  // 首页可配置卡片：仅渲染可见的，按 order 升序
  const sortedHomeCards = useMemo(
    () => homeCards.filter((c) => c.visible).sort((a, b) => a.order - b.order),
    [homeCards],
  );

  // 长按 500ms 触发拖拽（移动端友好，未长按时不拦截页面滚动）
  const cardsAreaRef = useRef<HTMLDivElement>(null);
  const { draggingId, draggingOffset } = useCardDragSort(cardsAreaRef, reorderHomeCards);

  const quickToolsLayoutRaw = homeCards.find((c) => c.id === 'quickTools')?.layout ?? '1x4';
  const quickToolsLayout: '1x4' | '2x2' = quickToolsLayoutRaw === '2x2' ? '2x2' : '1x4';

  // 快速记账卡片（智能输入 + 预览），作为可排序卡片渲染
  // ── Booky 财务秘书：分析条（优先洞察 > 日常小秘书 > 兜底 idle） ──
  // 当输入框激活 / 交互状态时，秘书条让位于交互状态语
  const isInteracting = bookyCheer || bookyPoke || !!smartInput.trim() || inputFocused;

  // 把 Insight title/description 合成为一条短句（UI 只显示一行）
  const insightBrief = useMemo(() => {
    if (!topInsight) return null;
    return t(topInsight.titleKey, topInsight.titleParams) +
      (topInsight.descriptionKey ? ' — ' + t(topInsight.descriptionKey, topInsight.descriptionParams) : '');
  }, [topInsight, t]);

  // 日常小秘书（引擎没东西时的兜底）
  const dailyBrief = useMemo(() => {
    const d = bookyDailyBrief;
    if (!d) return null;
    // 优先级：坚持天数 ≥ 储蓄率 ≥ 今日对比
    if (d.streak >= 3) return t('dashboard.booky.dailyStreak', { days: d.streak });
    if (d.savingsRate !== null && d.savingsRate < 0) {
      return t('dashboard.booky.dailyOverspent', { rate: Math.abs(d.savingsRate) });
    }
    if (d.savingsRate !== null && d.savingsRate >= 20) {
      return t('dashboard.booky.dailySaved', { rate: d.savingsRate, amount: formatCurrencyShort(d.saved) });
    }
    if (d.todaySpent > d.yesterdaySpent * 1.6 && d.yesterdaySpent > 0) {
      return t('dashboard.booky.dailyUp', {
        amount: formatCurrencyShort(d.todaySpent),
        diff: formatCurrencyShort(d.todaySpent - d.yesterdaySpent),
      });
    }
    return null;
  }, [bookyDailyBrief, t]);

  // 最终秘书条文本 + 严重度
  const secretaryLine = insightBrief ?? dailyBrief ?? bookyIdleLine;
  const secretarySeverity = topInsight?.severity ?? ('info' as const);

  const renderQuickRecord = () => (
    <div className="px-4 mt-3">
      <div className="card overflow-visible p-4">
        {/* 整体：左栏（name+orb 上下排） + 右栏（秘书条+输入 上下排）*/}
        <div className="flex gap-3 items-start">
          {/* 左栏：Name 在上 + Orb 在下（orb 稍微往下靠）*/}
          <div className="flex flex-col items-center gap-2 flex-shrink-0">
            {/* Name + Level chip（竖排居中，和 orb 对齐）*/}
            <div className="flex flex-col items-center gap-0.5">
              <p className="font-semibold text-sm" style={{ color: 'var(--ink)' }}>Booky</p>
              <span
                className="text-[10px] px-1.5 py-0.5 rounded-full"
                style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
              >
                {t(`settings.data.learn.levels.${mascotLevel}`)}
              </span>
            </div>

            {/* Orb 按钮 — 点击卖萌 */}
            <button
              type="button"
              onClick={handlePokeBooky}
              aria-label={t('dashboard.booky.pokeMe')}
              className={`booky-avatar-wrapper relative ${inputFocused ? 'is-attentive' : ''}`}
              style={{ width: 60, height: 60, cursor: 'pointer' }}
            >
              <AiMascot
                level={mascotLevel}
                size={60}
                animated
                celebrate={bookyCheer}
                attentive={inputFocused || !!smartInput.trim()}
                hop={bookyPoke}
                mood={
                  bookyCheer
                    ? 'happy'
                    : preview && preview.amount
                      ? (preview.confidence < 0.55 ? 'worried' : 'happy')
                      : bookyThinking
                        ? 'thinking'
                        : (topInsight?.severity === 'danger' ||
                           (bookyDailyBrief?.savingsRate !== null && bookyDailyBrief.savingsRate < 0))
                          ? 'worried'
                          : 'auto'
                }
              />
              {/* 保存成功时冒出爱心 */}
              {bookyCheer &&
                [0, 1, 2].map((i) => (
                  <Heart
                    key={i}
                    size={11}
                    fill="#FF7A9C"
                    className="mascot-heart absolute pointer-events-none"
                    style={{ left: 14 + i * 14, top: 6, color: '#FF7A9C', animationDelay: `${i * 0.08}s` }}
                  />
                ))}
              {/* 卖萌时冒出小星花 */}
              {bookyPoke &&
                [0, 1].map((i) => (
                  <span
                    key={i}
                    className="mascot-heart absolute pointer-events-none text-[12px] font-bold"
                    style={{ left: 18 + i * 18, top: 2, color: '#E7B34A', animationDelay: `${i * 0.06}s` }}
                  >
                    ✦
                  </span>
                ))}
            </button>
          </div>

          {/* 右栏：秘书条/状态语 + 输入 */}
          <div className="flex-1 min-w-0 flex flex-col gap-2 pt-6">

            {/* 固定高度容器 — 秘书条和状态语切换不跳动输入框 */}
            <div className="h-[40px] flex items-stretch min-w-0">
              {/* 秘书分析条（空闲时显示，交互时让位给状态语） */}
              {!isInteracting && (
                <div
                  className="booky-secretary-line flex items-center gap-1.5 px-2.5 py-1 rounded-button animate-fade-in flex-1 min-w-0"
                  style={{
                    background: secretarySeverity === 'danger'
                      ? 'var(--expense-soft)'
                      : secretarySeverity === 'warning'
                        ? 'rgba(231, 179, 74, 0.14)'
                        : 'var(--paper-deep)',
                    border: '1px solid var(--line)',
                    cursor: topInsight ? 'pointer' : 'default',
                  }}
                  onClick={() => {
                    if (!topInsight) return;
                    const type = topInsight.payload?.type ?? topInsight.type;
                    if (type === 'budget_overrun' || type === 'budget_warning') onGoToBudgets?.();
                    else onGoToStats?.();
                  }}
                  role={topInsight ? 'button' : undefined}
                  aria-label={secretaryLine}
                >
                  <span
                    className="flex-shrink-0 rounded-full"
                    style={{
                      width: 6, height: 6,
                      background: secretarySeverity === 'danger'
                        ? 'var(--expense)'
                        : secretarySeverity === 'warning'
                          ? '#E7B34A'
                          : 'var(--primary)',
                    }}
                  />
                  <p className="text-xs leading-tight line-clamp-2 break-words min-w-0 flex-1" style={{ color: 'var(--ink)' }}>
                    {secretaryLine}
                  </p>
                </div>
              )}

              {/* 交互状态语（输入/保存/卖萌时） */}
              {isInteracting && (
                <p className="booky-idle-line text-xs leading-snug self-center flex-1 min-w-0 line-clamp-2" style={{ color: 'var(--ink-2)' }}>
                  {bookyCheer
                    ? t(`dashboard.booky.cheer${cheerLine + 1}`)
                    : bookyPoke
                      ? t(`dashboard.booky.poke${pokeLine + 1}`)
                      : smartInput.trim()
                        ? bookyThinking
                          ? t('dashboard.booky.thinking')
                          : preview && preview.confidence < 0.55
                            ? t('dashboard.booky.lowConfidence')
                            : t('dashboard.booky.ready')
                        : bookyIdleLine}
                </p>
              )}
            </div>

            {/* 智能输入 */}
            <div ref={smartAreaRef}>
              <div className="booky-composer flex items-center gap-2 rounded-button px-2.5 py-2 transition-all">
                <Sparkles size={15} className="flex-shrink-0" style={{ color: 'var(--primary)' }} />
                <input
                  ref={smartInputRef}
                  type="text"
                  value={smartInput}
                  onChange={(e) => setSmartInput(e.target.value)}
                  onFocus={() => setInputFocused(true)}
                  onBlur={() => setInputFocused(false)}
                  onKeyPress={(e) => { if (e.key === 'Enter') handleSmartSubmit(); }}
                  placeholder={t('dashboard.booky.placeholder')}
                  className="flex-1 min-w-0 bg-transparent outline-none text-sm py-1.5"
                  style={{ color: 'var(--ink)' }}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={suggestionsOpen}
                  aria-controls="smart-suggestion-list"
                />
                <button
                  onClick={() => handleSmartSubmit()}
                  aria-label={t('dashboard.save')}
                  className="w-8 h-8 rounded-full flex items-center justify-center transition-all flex-shrink-0"
                  style={
                    smartInput.trim()
                      ? { background: 'var(--primary)', color: '#fff' }
                      : { background: 'var(--paper-deep)', color: 'var(--ink-2)' }
                  }
                >
                  <Send size={15} />
                </button>
              </div>

              {/* 历史备注前缀补全候选 */}
              {suggestionsOpen && suggestions.length > 0 && (
                <div
                  id="smart-suggestion-list"
                  role="listbox"
                  className="mt-1.5 rounded-button overflow-hidden animate-fade-in divide-y divide-[color:var(--line)]"
                  style={{ background: 'var(--card)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-card)' }}
                >
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => pickSuggestion(s)}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 text-sm text-left transition-colors card-press hover:brightness-95"
                      style={{ color: 'var(--ink)' }}
                    >
                      <History size={14} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
                      <span className="truncate min-w-0 flex-1">{s}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 智能解析预览：助手回复气泡 */}
        {preview && (preview.amount || preview.categoryName || preview.accountName) && (
          <div
            className="relative rounded-button px-2.5 py-2.5 mt-3 animate-stagger-in"
            style={{ background: 'var(--paper-deep)', border: '1px solid var(--line)' }}
          >
            {/* 指向 Booky 的小尾巴（位置调整：现在 Booky 在左侧中部） */}
            <span
              className="absolute w-2.5 h-2.5 -top-1.5 left-5"
              style={{
                transform: 'rotate(45deg)',
                background: 'var(--paper-deep)',
                borderLeft: '1px solid var(--line)',
                borderTop: '1px solid var(--line)',
              }}
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2 min-w-0">
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold flex-shrink-0"
                  style={{
                    background: preview.type === 'income' ? 'var(--primary-soft)' : 'var(--expense-soft)',
                    color: preview.type === 'income' ? 'var(--primary)' : 'var(--expense)',
                  }}
                >
                  {preview.type === 'income' ? t('common.income') : t('common.expense')}
                </span>
                <span className="amount-num text-base font-bold truncate" style={{ color: 'var(--ink)' }}>
                  {preview.amount ? `¥${preview.amount}` : t('dashboard.incomplete')}
                </span>
                {preview.currency && preview.currency !== 'CNY' && (
                  <span className="text-[10px] flex-shrink-0" style={{ color: 'var(--ink-2)' }}>{preview.currency}</span>
                )}
              </div>
              <span className="text-[10px] flex-shrink-0" style={{ color: 'var(--primary)' }}>
                {t('dashboard.booky.confidence', { value: Math.round(preview.confidence * 100) })}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap mt-2 text-xs">
              {preview.categoryName ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full" style={{ background: 'var(--card)', color: 'var(--ink)' }}>
                  <Tag size={11} style={{ color: 'var(--ink-2)' }} />{preview.categoryName}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full opacity-60" style={{ color: 'var(--ink-2)' }}>
                  <Tag size={11} /> {t('dashboard.categoryNotFound')}
                </span>
              )}
              {preview.accountName ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full" style={{ background: 'var(--card)', color: 'var(--ink)' }}>
                  <CreditCardIcon size={11} style={{ color: 'var(--ink-2)' }} />{preview.accountName}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full opacity-60" style={{ color: 'var(--ink-2)' }}>
                  <CreditCardIcon size={11} /> {t('dashboard.accountNotFound')}
                </span>
              )}
              {preview.note && (
                <span className="px-1 py-0.5 truncate max-w-[10rem]" style={{ color: 'var(--ink-2)' }}>{preview.note}</span>
              )}
            </div>

            <div className="flex gap-2 mt-2.5">
              <button
                onClick={() => handleSmartSubmit()}
                disabled={!(preview.amount && preview.categoryId && preview.accountId)}
                className="flex-1 py-1.5 rounded-button text-xs font-semibold transition-all flex items-center justify-center gap-1"
                style={
                  preview.amount && preview.categoryId && preview.accountId
                    ? { background: 'var(--primary)', color: '#fff' }
                    : { background: 'var(--paper)', color: 'var(--ink-2)' }
                }
              >
                <Check size={13} />
                {preview.amount && preview.categoryId && preview.accountId ? t('dashboard.save') : t('dashboard.incomplete')}
              </button>
              <button
                onClick={() => handleSmartSubmit(undefined, { forceEdit: true })}
                className="flex-1 py-1.5 rounded-button text-xs font-medium transition-all flex items-center justify-center gap-1"
                style={{ background: 'var(--card)', color: 'var(--ink)', border: '1px solid var(--line)' }}
              >
                <Pencil size={13} />
                {t('dashboard.edit')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const renderHomeCard = (id: string) => {
    switch (id) {
      case 'quickRecord':
        return renderQuickRecord();
      case 'monthOverview':
        return (
          <MonthOverviewCard
            balance={balance}
            animatedBalance={animatedBalance}
            monthIncome={monthIncome}
            monthExpense={monthExpense}
            assetsTrend={assetsTrend}
            onViewDetail={(f) => onViewDetail(f)}
            onTrendClick={() => setTrendDetailOpen(true)}
          />
        );
      case 'budget':
        return (
          <BudgetCard
            budgetSummary={budgetSummary}
            onGoToBudgets={() => onGoToBudgets?.()}
          />
        );
      case 'quickTools':
        return <QuickToolsCard tools={quickTools} layout={quickToolsLayout} templates={templates} onQuickTemplate={onQuickTemplate} />;
      case 'today':
        return (
          <TodayOverviewCard
            todayIncome={todayIncome}
            todayExpense={todayExpense}
            totalAssets={totalAssets}
            animatedTotalAssets={animatedTotalAssets}
            totalIncome={totalIncome}
            totalExpense={totalExpense}
            onViewDetail={(f) => onViewDetail(f)}
          />
        );
      case 'recent':
        return (
          <RecentRecordsCard
            transactions={recentTransactions}
            hasOlderRecords={hasOlderRecords}
            pullIndicatorRef={pullIndicatorRef}
            onEdit={(tx) => onEditTransaction?.(tx)}
            onDelete={(tx) => (onDeleteTransaction ?? ((t: Transaction) => deleteTransaction(t.id)))(tx)}
            onAction={(tx) => setActionTransaction(tx)}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="page-root pb-nav overflow-y-auto">
      {/* 头部：问候 + 快捷图标 */}
      <div className="safe-top px-5 pt-2 pb-1 flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight truncate" style={{ color: 'var(--ink)' }}>
            {t(greetingKey())}
          </h1>
          <p className="text-sm mt-0.5 truncate" style={{ color: 'var(--ink-2)' }}>
            {new Date().toLocaleDateString(i18n.language.startsWith('en') ? 'en-US' : 'zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button onClick={onGoToSearch} className="icon-btn" aria-label={t('dashboard.search')}>
            <Search size={19} />
          </button>
          <button onClick={() => onGoToCurrencyConverter?.()} className="icon-btn" aria-label={t('dashboard.currencyConverter')}>
            <Globe size={19} />
          </button>
          <button onClick={onGoToSettings} className="icon-btn" aria-label={t('dashboard.settings')}>
            <Settings size={19} />
          </button>
        </div>
      </div>

      {/* 首页可配置卡片：长按拖拽排序，按 order/visible 渲染 */}
      <div ref={cardsAreaRef} style={draggingId ? { userSelect: 'none' } : undefined}>
        {sortedHomeCards.map((card) => (
          <div
            key={card.id}
            data-card-id={card.id}
            style={
              draggingId === card.id
                ? {
                    transform: `translateY(${draggingOffset}px) scale(1.02)`,
                    transition: 'none',
                    position: 'relative',
                    zIndex: 20,
                    boxShadow: '0 12px 28px rgba(0, 0, 0, 0.16)',
                  }
                : undefined
            }
          >
            {renderHomeCard(card.id)}
          </div>
        ))}
      </div>

      {/* 智能记账核对浮层：确认后才入账，或跳完整记账页再改 */}
      <SmartConfirmSheet
        open={confirmData !== null}
        data={confirmData}
        categories={categories}
        accounts={accounts}
        onClose={() => setConfirmData(null)}
        onConfirm={handleConfirmSave}
        onEdit={handleConfirmEdit}
      />

      {/* 近 6 月资产趋势明细 */}
      <TrendDetailSheet
        open={trendDetailOpen}
        data={assetsTrend}
        onClose={() => setTrendDetailOpen(false)}
      />

      {/* 记录操作菜单：编辑 / 复制记一笔 / 存为模板 / 删除 */}
      <RecordActionSheet
        transaction={actionTransaction}
        onClose={() => setActionTransaction(null)}
        onEdit={onEditTransaction}
        onDuplicate={onDuplicateTransaction}
        onCreateTemplate={onCreateTemplate}
        onDelete={onDeleteTransaction}
      />
    </div>
  );
};

export const Dashboard = memo(DashboardComponent);
