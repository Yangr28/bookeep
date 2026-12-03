import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Dashboard } from './pages/Dashboard';
import { Record } from './pages/Record';
import { Categories } from './pages/Categories';
import { Statistics } from './pages/Statistics';
import { YearReview } from './pages/YearReview';
import { TransactionDetail } from './pages/TransactionDetail';
import { Accounts } from './pages/Accounts';
import { AccountDetail } from './pages/AccountDetail';
import { Transfer } from './pages/Transfer';
import { AllRecords } from './pages/AllRecords';
import { Settings } from './pages/Settings';
import { Profile } from './pages/Profile';
import { Search } from './pages/Search';
import { Budgets } from './pages/Budgets';
import { Stats } from './pages/Stats';
import RecurringRecords from './pages/RecurringRecords';
import Templates from './pages/Templates';
import { CurrencyConverter } from './pages/CurrencyConverter';
import { BottomNav } from './components/BottomNav';
import { UpdateModal } from './components/UpdateModal';
import { AppLock, isAppLocked } from './components/AppLock';
import { CalendarPicker } from './components/CalendarPicker';
import { TimePicker } from './components/TimePicker';
import { Transaction, TransactionType, RecordTemplate } from './types';
import { X, Wallet, CheckCircle } from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import { useStore } from './store/useStore';
import { setStorageErrorCallback } from './utils/storage';
import { getIcon } from './utils/iconMap';
import { useHistory } from './hooks/useHistory';
import { useModal } from './hooks/useModal';
import { useSwipeBack } from './hooks/useSwipeBack';
import { useTheme } from './hooks/useTheme';
import { useUpdateCheck } from './hooks/useUpdateCheck';
import { useToast } from './hooks/useToast';
import { useUndoableDelete } from './hooks/useUndoableDelete';
import Toast from './components/Toast';
import { SaveSuccessOverlay } from './components/SaveSuccessOverlay';
import { OnboardingModal } from './components/OnboardingModal';
import { isFirstLaunch, markOnboarded } from './utils/storage';
import { initialTransactions } from './data/initialData';
import { convertToCNY, getRate } from './utils/currency';
import { calcAmount } from './utils/calcAmount';
import WidgetLaunch from './plugins/widgetLaunch';

type FilterType = 'today-income' | 'today-expense' | 'month-income' | 'month-expense' | 'total-balance' | 'month-balance' | 'mom-compare';

export default function App() {
  const { t } = useTranslation();
  const { theme, isDark, toggleTheme } = useTheme();

  const {
    available: updateInfo,
    flow: updateFlow,
    check: checkUpdate,
    close: closeUpdateModal,
    skip: skipUpdate,
    startUpdate,
    startApkUpdate,
    markReady,
    rollback,
  } = useUpdateCheck();

  const [quickRecordAmount, setQuickRecordAmount] = useState('');
  const [quickRecordCategoryId, setQuickRecordCategoryId] = useState<string | null>(null);
  const [quickRecordType, setQuickRecordType] = useState<TransactionType>('expense');
  const [quickRecordNote, setQuickRecordNote] = useState('');
  const [quickRecordAccountId, setQuickRecordAccountId] = useState<string | null>(null);
  const [quickRecordDateTime, setQuickRecordDateTime] = useState(new Date());
  const [quickRecordCurrency, setQuickRecordCurrency] = useState('CNY');
  const [showQuickRecordDatePicker, setShowQuickRecordDatePicker] = useState(false);
  const [showQuickRecordTimePicker, setShowQuickRecordTimePicker] = useState(false);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  // 首次启动新手引导（应用锁解锁后才显示，避免在锁屏期间弹出）
  const [showOnboarding, setShowOnboarding] = useState(false);
  const { toast, show: showToast, showWithAction, triggerAction } = useToast();
  const [widgetQuickInput, setWidgetQuickInput] = useState('');
  const [appUnlocked, setAppUnlocked] = useState(!isAppLocked());
  // 连续记账（保存并继续）：开关在新增会话内保持；resetSignal 自增通知 Record 重新预选分类
  const [recordContinueMode, setRecordContinueMode] = useState(false);
  const [recordResetSignal, setRecordResetSignal] = useState(0);
  // 保存成功对勾动画触发键：每次保存成功 +1 重放
  const [saveSuccessTick, setSaveSuccessTick] = useState(0);

  // 存储写入失败时提示用户导出备份（防止数据丢失）
  useEffect(() => {
    setStorageErrorCallback(() => {
      showToast(t('app.toast.storageError'), 'error', 5000);
    });
    return () => setStorageErrorCallback(() => {});
  }, [t, showToast]);
  
  const { 
    currentPage, 
    handlePageChange, 
    goBack, 
    canGoBack,
    resetHistory 
  } = useHistory();
  
  const { 
    showExitConfirm, 
    showCalendar, 
    showRecordDatePicker, 
    showRecordTimePicker, 
    showAccountPicker, 
    showKeypad,
    calendarSelectedDate,
    recordDateTime,
    recordAccountId,
    recordAmount,
    recordNote,
    recordTags,
    recordCategoryId,
    recordType,
    recordCurrency,
    editTransaction,
    detailFilter,
    selectedCategoryId,
    selectedAccountId,
    setShowExitConfirm,
    setShowCalendar,
    setShowRecordDatePicker,
    setShowRecordTimePicker,
    setShowAccountPicker,
    setShowKeypad,
    setCalendarSelectedDate,
    setRecordDateTime,
    setRecordAccountId,
    setRecordAmount,
    setRecordNote,
    setRecordTags,
    setRecordCategoryId,
    setRecordType,
    setRecordCurrency,
    setEditTransaction,
    setDetailFilter,
    setSelectedCategoryId,
    setSelectedAccountId,
  } = useModal();

  const accounts = useStore((state) => state.accounts);
  const categories = useStore((state) => state.categories);
  const addTransaction = useStore((state) => state.addTransaction);
  const addTemplate = useStore((state) => state.addTemplate);
  const updateTransaction = useStore((state) => state.updateTransaction);
  const setTransactions = useStore((state) => state.setTransactions);
  const generateRecurringTransactions = useStore((state) => state.generateRecurringTransactions);
  // 智能洞察精准定位：携带具体交易 id 列表时，明细页仅显示这些记录
  const [insightTransactionIds, setInsightTransactionIds] = useState<string[] | null>(null);
  // 智能洞察环比对比：携带上月/本月支出数据，由 TransactionDetail 的 mom-compare 视图渲染
  const [insightMoMData, setInsightMoMData] = useState<{
    currentMonth: string;
    prevMonth: string;
    currentSpent: number;
    prevSpent: number;
  } | null>(null);

  // === 页面滚动位置保存/恢复：返回上一页时恢复到离开时的位置 ===
  // 注意：不能在页面切换瞬间读 window.scrollY——旧页卸载、新页（如记账页）内容变短后，
  // 浏览器会在绘制前把滚动位置钳制为 0，被动 effect 读到的永远是 0。
  // 因此用 scroll 监听持续记录「当前页」的最新滚动位置，切换时只负责恢复。
  const scrollPositions = useRef<Map<string, number>>(new Map());
  const currentPageRef = useRef(currentPage);
  const scrollRafRef = useRef<number | null>(null);
  const pendingScrollYRef = useRef(0);
  // 首页上拉进账单页的定位锚点（记录 id + 首页视口 y 偏移）与「跳过滚动恢复」标记
  const [recordsAnchor, setRecordsAnchor] = useState<{ id: string; offsetY: number } | null>(null);
  const anchorPendingRef = useRef(false);

  useEffect(() => {
    const onScroll = () => {
      pendingScrollYRef.current = window.scrollY;
      if (scrollRafRef.current != null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        scrollPositions.current.set(currentPageRef.current, pendingScrollYRef.current);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (scrollRafRef.current != null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    currentPageRef.current = currentPage;
    // 首页上拉进入账单页时交由 AllRecords 按锚点定位，跳过位置恢复避免互相覆盖
    if (anchorPendingRef.current && currentPage === '/records') return;
    anchorPendingRef.current = false;
    const target = scrollPositions.current.get(currentPage) ?? 0;
    // 立即恢复一次避免白闪；下一帧再补一次，兼容首帧后高度才撑开的列表
    window.scrollTo(0, target);
    const raf = requestAnimationFrame(() => window.scrollTo(0, target));
    return () => cancelAnimationFrame(raf);
  }, [currentPage]);

  const handleBack = useCallback(() => {
    // 更新弹窗打开时优先处理：强制更新/下载中拦截返回键，其余情况关闭弹窗
    if (updateInfo) {
      const updateBusy = updateFlow.phase === 'downloading' || updateFlow.phase === 'installing';
      if (!updateInfo.mandatory && !updateBusy) {
        closeUpdateModal();
      }
      return;
    }
    if (showExitConfirm) {
      setShowExitConfirm(false);
      return;
    }
    if (showKeypad) {
      setShowKeypad(false);
      return;
    }
    if (showAccountPicker) {
      setShowAccountPicker(false);
      return;
    }
    if (showRecordTimePicker) {
      setShowRecordTimePicker(false);
      return;
    }
    if (showRecordDatePicker) {
      setShowRecordDatePicker(false);
      return;
    }
    if (showCalendar) {
      setShowCalendar(false);
      return;
    }
    if (!canGoBack()) {
      setShowExitConfirm(true);
      return;
    }
    goBack();
  }, [canGoBack, goBack, setShowExitConfirm, setShowKeypad, setShowAccountPicker, setShowRecordTimePicker, setShowRecordDatePicker, setShowCalendar, showExitConfirm, showKeypad, showAccountPicker, showRecordTimePicker, showRecordDatePicker, showCalendar, updateInfo, updateFlow.phase, closeUpdateModal]);

  const handleRecordSuccess = useCallback(() => {
    if (editTransaction) {
      // 编辑保存：返回进入编辑前的页面（首页/全部记录/明细/搜索等）
      goBack();
    } else {
      resetHistory('/');
    }
    showToast(editTransaction ? t('app.toast.edited') : t('app.toast.saved'));
    setSaveSuccessTick((n) => n + 1);
    setEditTransaction(null);
    setRecordAmount('');
    setRecordCategoryId('');
    setRecordNote('');
    setRecordTags([]);
    setRecordType('expense');
    setShowKeypad(false);
  }, [resetHistory, setEditTransaction, setRecordAmount, setRecordCategoryId, setRecordNote, setRecordTags, setRecordType, setShowKeypad, editTransaction, t, showToast]);

  // 模板一键记账成功反馈：Toast + 保存成功对勾动画，与普通记账保持一致
  const handleUseTemplateRecord = useCallback(() => {
    showToast(t('app.toast.saved'));
    setSaveSuccessTick((n) => n + 1);
  }, [showToast, t]);

  // 从已有记录生成模板：沿用其分类的图标与配色，名称优先取备注，其次分类名
  const handleCreateTemplateFromTransaction = useCallback((transaction: Transaction) => {
    const category = categories.find((c) => c.id === transaction.categoryId);
    const name = transaction.note?.trim() || category?.name || t('common.unclassified');
    addTemplate({
      name: name.slice(0, 20),
      type: transaction.type,
      amount: transaction.amount,
      categoryId: transaction.categoryId,
      note: transaction.note || '',
      accountId: transaction.accountId,
      icon: category?.icon || 'Bookmark',
      color: category?.color || '#6366f1',
    });
    showToast(t('allRecords.templateCreated', { name: name.slice(0, 20) }));
  }, [addTemplate, categories, t, showToast]);

  const handleViewDetail = useCallback((filterType: FilterType) => {
    setDetailFilter(filterType);
    setSelectedCategoryId(null);
    setInsightTransactionIds(null);
    handlePageChange('/detail');
  }, [handlePageChange, setDetailFilter, setSelectedCategoryId]);

  const handleViewCategoryDetail = useCallback((categoryId: string) => {
    setSelectedCategoryId(categoryId);
    setInsightTransactionIds(null);
    handlePageChange('/detail');
  }, [handlePageChange, setSelectedCategoryId]);

  // 智能洞察跳转：优先按 payload.transactionIds 精准定位；无 ids 时按分类/当月筛选
  // 智能洞察点击：按 payload.type 分流到不同视图
  // - anomaly_mom：跳到 /detail 走 'mom-compare' 视图（上月 vs 本月支出对比）
  // - recurring/budget_*：跳到 /detail 走 'month-expense' 视图，并用 insightTransactionIds 精准定位
  const handleInsightClick = useCallback((payload: {
    type?: string;
    categoryId?: string;
    transactionIds?: string[];
    month?: string;
    prevMonth?: string;
    prevSpent?: number;
    currentSpent?: number;
    amount?: number;
  }) => {
    if (payload.type === 'anomaly_mom') {
      // 环比对比视图：携带上月/本月数据，由 TransactionDetail 渲染对比卡片 + 两段列表
      setDetailFilter('mom-compare');
      setSelectedCategoryId(null);
      setInsightTransactionIds(null);
      setInsightMoMData({
        currentMonth: payload.month ?? '',
        prevMonth: payload.prevMonth ?? '',
        currentSpent: payload.currentSpent ?? 0,
        prevSpent: payload.prevSpent ?? 0,
      });
      handlePageChange('/detail');
      return;
    }
    // 其他类型走精准定位（含 transactionIds 时跨月显示这些流水）
    setDetailFilter('month-expense');
    setSelectedCategoryId(payload.categoryId ?? null);
    setInsightTransactionIds(
      payload.transactionIds && payload.transactionIds.length > 0 ? payload.transactionIds : null,
    );
    setInsightMoMData(null);
    handlePageChange('/detail');
  }, [handlePageChange, setDetailFilter, setSelectedCategoryId]);

  const handleEditTransaction = useCallback((transaction: Transaction) => {
    setEditTransaction(transaction);
    setRecordDateTime(new Date(transaction.createdAt));
    setRecordAccountId(transaction.accountId);
    // 外币记录：金额回填原始币种金额，保存时再按汇率折算
    setRecordCurrency(transaction.currency || 'CNY');
    setRecordAmount(
      (transaction.currency && transaction.currency !== 'CNY' && transaction.originalAmount !== undefined
        ? transaction.originalAmount
        : transaction.amount
      ).toString(),
    );
    setRecordNote(transaction.note || '');
    setRecordTags(transaction.tags ?? []);
    setRecordCategoryId(transaction.categoryId);
    setRecordType(transaction.type);
    handlePageChange('/record');
  }, [handlePageChange, setEditTransaction, setRecordCurrency, setRecordDateTime, setRecordAccountId, setRecordAmount, setRecordNote, setRecordTags, setRecordCategoryId, setRecordType]);

  // 复制流水：以现有交易为模板新建一笔，时间为当前（保留分类/账户/金额/备注）
  const handleCopyTransaction = useCallback((transaction: Transaction) => {
    setEditTransaction(null);
    setRecordType(transaction.type);
    setRecordCurrency(transaction.currency || 'CNY');
    setRecordAmount(
      (transaction.currency && transaction.currency !== 'CNY' && transaction.originalAmount !== undefined
        ? transaction.originalAmount
        : transaction.amount
      ).toString(),
    );
    setRecordCategoryId(transaction.categoryId);
    setRecordNote(transaction.note || '');
    setRecordTags(transaction.tags ?? []);
    setRecordAccountId(transaction.accountId);
    setRecordDateTime(new Date());
    handlePageChange('/record');
  }, [handlePageChange, setEditTransaction, setRecordType, setRecordCurrency, setRecordAmount, setRecordCategoryId, setRecordNote, setRecordTags, setRecordAccountId, setRecordDateTime]);

  // 首页上拉无缝进账单页：记录锚点由 AllRecords 定位，期间跳过通用滚动位置恢复
  const handleGoToRecords = useCallback((anchor?: { id: string; offsetY: number }) => {
    if (anchor) {
      anchorPendingRef.current = true;
      setRecordsAnchor(anchor);
    } else {
      // 无锚点（近三日无记录）则从顶部开始
      anchorPendingRef.current = false;
      setRecordsAnchor(null);
      scrollPositions.current.set('/records', 0);
    }
    handlePageChange('/records');
  }, [handlePageChange]);

  const handleRecordsAnchorApplied = useCallback(() => {
    anchorPendingRef.current = false;
    setRecordsAnchor(null);
  }, []);

  // 可撤销删除：交易删除后 5 秒内可点击 Toast 撤销，恢复原 ID 与账户余额
  // toastController 传入 App 的 showWithAction，确保撤销 Toast 与其它 Toast 共用同一队列
  const undoableDelete = useUndoableDelete({ showWithAction });
  // 暴露给子页面：单条删除走撤销流程
  const handleDeleteTransactionWithUndo = useCallback((transaction: Transaction) => {
    undoableDelete.deleteOne(transaction);
  }, [undoableDelete]);
  // 批量删除走撤销流程（先确认再批量删除 + 撤销 Toast）
  const handleDeleteTransactionsBatchWithUndo = useCallback((transactions: Transaction[]) => {
    undoableDelete.deleteBatch(transactions);
  }, [undoableDelete]);

  const handleViewAccountDetail = useCallback((accountId: string) => {
    setSelectedAccountId(accountId);
    setTimeout(() => {
      handlePageChange('/account-detail');
    }, 0);
  }, [handlePageChange, setSelectedAccountId]);

  // 底部导航中央「记一笔」：重置记账状态后进入记账页（保留上次使用的账户）；
  // 长按触发 continuous=true，直接以「保存并继续」模式进入
  const handleFabRecord = useCallback((continuous = false) => {
    setEditTransaction(null);
    setRecordAmount('');
    setRecordCategoryId(null);
    setRecordNote('');
    setRecordTags([]);
    setRecordType('expense');
    setRecordCurrency('CNY');
    setRecordDateTime(new Date());
    setRecordContinueMode(continuous);
    handlePageChange('/record');
  }, [handlePageChange, setEditTransaction, setRecordAmount, setRecordCategoryId, setRecordNote, setRecordTags, setRecordType, setRecordCurrency, setRecordDateTime, setRecordContinueMode]);

  // 首页模板一键入账：不进记账页，直接生成交易并给成功反馈
  const handleQuickTemplate = useCallback((template: RecordTemplate) => {
    addTransaction({
      type: template.type,
      amount: template.amount,
      categoryId: template.categoryId,
      note: template.note,
      accountId: template.accountId,
      createdAt: new Date().toISOString(),
    });
    handleUseTemplateRecord();
  }, [addTransaction, handleUseTemplateRecord]);

  // 首页智能输入解析后跳转到记账页并预填数据
  const handleQuickRecordToPage = useCallback((parsed: {
    type: TransactionType;
    amount?: string;
    categoryId?: string | null;
    note?: string;
    accountId?: string | null;
    currency?: string;
    dateTime?: Date;
  }) => {
    setEditTransaction(null);
    setRecordType(parsed.type);
    setRecordAmount(parsed.amount || '');
    setRecordCategoryId(parsed.categoryId || null);
    setRecordNote(parsed.note || '');
    setRecordTags([]);
    setRecordCurrency(parsed.currency || 'CNY');
    if (parsed.accountId) setRecordAccountId(parsed.accountId);
    setRecordDateTime(parsed.dateTime || new Date());
    handlePageChange('/record');
  }, [handlePageChange, setEditTransaction, setRecordType, setRecordAmount, setRecordCategoryId, setRecordNote, setRecordTags, setRecordCurrency, setRecordAccountId, setRecordDateTime]);

  const handleConfirmExit = useCallback(() => {
    CapApp.exitApp();
  }, []);

  const handleSwipeBack = useCallback(() => {
    if (!canGoBack()) {
      setShowExitConfirm(true);
      return;
    }
    handleBack();
  }, [canGoBack, handleBack, setShowExitConfirm]);

  const hasModalOpen = showCalendar || showRecordDatePicker || showRecordTimePicker || showAccountPicker || showKeypad || showQuickRecordDatePicker || showQuickRecordTimePicker || colorPickerOpen;

  const { swipeProgress, isSwiping, showLeftIndicator, showRightIndicator } = useSwipeBack({
    onSwipeBack: handleSwipeBack,
    enabled: !hasModalOpen && (canGoBack() || currentPage !== '/'),
    threshold: 30,
  });

  useEffect(() => {
    let listener: Awaited<ReturnType<typeof CapApp.addListener>> | undefined;

    const handleBackButton = () => {
      handleBack();
    };

    const setupListener = async () => {
      listener = await CapApp.addListener('backButton', handleBackButton);
    };

    setupListener();

    return () => {
      if (listener && typeof listener.remove === 'function') {
        listener.remove();
      }
    };
  }, [handleBack]);

  // 处理桌面小组件启动动作
  const checkWidgetAction = useCallback(async () => {
    try {
      const { quickInput } = await WidgetLaunch.getLaunchAction();
      if (quickInput) {
        // 从小组件输入界面传来的文本，填入智能记账输入框
        resetHistory('/');
        setWidgetQuickInput(quickInput);
      }
    } catch {
      // 插件不可用（如 Web 环境），忽略
    }
  }, [resetHistory]);

  // 热更新版本加载成功后确认（用于原生端失败回滚判断）
  useEffect(() => {
    markReady();
  }, [markReady]);

  // 对账迁移：老账户缺少 initialBalance 时按当前余额反推回填（方法内部幂等）
  const ensureInitialBalances = useStore((s) => s.ensureInitialBalances);
  useEffect(() => {
    ensureInitialBalances();
  }, [ensureInitialBalances]);

  // 周期记账生成：App 启动及回到前台时检查到期/错过的周期规则，自动生成交易
  const processRecurring = useCallback(() => {
    try {
      const generated = generateRecurringTransactions();
      if (generated.length === 0) return;
      generated.forEach((txn) => {
        addTransaction({
          type: txn.type,
          amount: txn.amount,
          categoryId: txn.categoryId,
          note: txn.note,
          accountId: txn.accountId,
          createdAt: txn.createdAt,
        });
      });
      showToast(t('app.toast.recurringGenerated', { count: generated.length }), 'info', 3000);
    } catch {
      // 生成失败不阻断正常启动
    }
  }, [generateRecurringTransactions, addTransaction, showToast, t]);

  // 启动解锁后延迟自动检查更新（api.github.com 国内不稳定，失败自动重试 2 次）
  // 每次启动都检查，跳过用户已"忽略此版本"的版本
  useEffect(() => {
    if (!appUnlocked) return;
    let retries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const attemptCheck = () => {
      checkUpdate(false).catch(() => {
        if (retries < 2) {
          retries += 1;
          retryTimer = setTimeout(attemptCheck, 2000);
        }
      });
    };
    const timer = setTimeout(attemptCheck, 300);
    return () => {
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [appUnlocked, checkUpdate]);

  // 设置页手动检查更新
  const handleManualCheckUpdate = useCallback(async () => {
    try {
      const result = await checkUpdate(true);
      if (result === 'latest') {
        showToast(t('app.toast.latestVersion'), 'info');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : t('app.toast.checkUpdateFailed'), 'error', 2500);
    }
  }, [checkUpdate, showToast, t]);

  useEffect(() => {
    if (!appUnlocked) return;
    checkWidgetAction();
    // 启动时处理周期记账（到期/错过的周期规则自动生成交易）
    processRecurring();
    // 首次启动：解锁后弹出新手指引（不写入示例流水）
    if (isFirstLaunch()) {
      setShowOnboarding(true);
    }

    let resumeListener: Awaited<ReturnType<typeof CapApp.addListener>> | undefined;
    const setupResume = async () => {
      resumeListener = await CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          setTimeout(() => checkWidgetAction(), 200);
          // 回到前台时重新检查周期记账（可能错过了若干天）
          setTimeout(() => processRecurring(), 300);
        }
      });
    };
    setupResume();

    return () => {
      if (resumeListener && typeof resumeListener.remove === 'function') {
        resumeListener.remove();
      }
    };
  }, [appUnlocked, checkWidgetAction, processRecurring]);

  const handleStatisticsDateChange = (date: Date) => {
    setCalendarSelectedDate(date);
    setShowCalendar(false);
  };

  const handleRecordDateChange = (date: Date) => {
    const time = recordDateTime;
    setRecordDateTime(new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes()));
    setShowRecordDatePicker(false);
  };

  const handleRecordTimeChange = (hours: number, minutes: number) => {
    const date = recordDateTime;
    setRecordDateTime(new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes));
    setShowRecordTimePicker(false);
  };

  const handleRecordAccountSelect = (accountId: string) => {
    setRecordAccountId(accountId);
    setShowAccountPicker(false);
  };

  const handleRecordSubmit = useCallback(() => {
    if (!recordAmount || !recordCategoryId || !recordAccountId) return;

    // 支持金额算式（12+8 / 25*4）；纯数字时 calcAmount 返回 null，走 parseFloat 原路径
    const originalAmount = calcAmount(recordAmount) ?? parseFloat(recordAmount);
    // 外币记账号按汇率折算成人民币存储；切回人民币时显式清空外币字段（编辑模式合并字段需要）
    const currencyFields = recordCurrency !== 'CNY' && isFinite(originalAmount)
      ? { currency: recordCurrency, originalAmount, exchangeRate: getRate(recordCurrency) }
      : { currency: undefined, originalAmount: undefined, exchangeRate: undefined };
    const cnyAmount = recordCurrency === 'CNY' ? originalAmount : convertToCNY(originalAmount, recordCurrency);

    if (editTransaction) {
      updateTransaction(editTransaction.id, {
        type: recordType,
        amount: cnyAmount,
        categoryId: recordCategoryId,
        accountId: recordAccountId,
        note: recordNote,
        tags: recordTags.length ? recordTags : undefined,
        createdAt: recordDateTime.toISOString(),
        ...currencyFields,
      });
      handleRecordSuccess();
      return;
    }

    addTransaction({
      type: recordType,
      amount: cnyAmount,
      categoryId: recordCategoryId,
      accountId: recordAccountId,
      note: recordNote,
      tags: recordTags.length ? recordTags : undefined,
      createdAt: recordDateTime.toISOString(),
      ...currencyFields,
    });

    if (recordContinueMode) {
      // 连续记账：留在本页；清空金额/备注，保留账户与收支类型，日期重置为现在；
      // 分类置空并发出信号，由 Record 按最新历史重新预选
      setRecordAmount('');
      setRecordNote('');
      setRecordTags([]);
      setRecordCategoryId(null);
      setRecordDateTime(new Date());
      setRecordResetSignal((n) => n + 1);
      setSaveSuccessTick((n) => n + 1);
      showToast(t('app.toast.savedContinue'));
    } else {
      handleRecordSuccess();
    }
  }, [recordAmount, recordCategoryId, recordAccountId, recordType, recordNote, recordTags, recordCurrency, recordDateTime, editTransaction, recordContinueMode, updateTransaction, addTransaction, setRecordAmount, setRecordNote, setRecordTags, setRecordCategoryId, setRecordDateTime, setRecordResetSignal, showToast, t, handleRecordSuccess]);

  const handleQuickRecordSubmit = useCallback(() => {
    if (!quickRecordAmount || !quickRecordCategoryId || !quickRecordAccountId) return;

    const originalAmount = parseFloat(quickRecordAmount);
    const rate = getRate(quickRecordCurrency);
    // 外币转人民币：记账金额统一以人民币存储
    const cnyAmount = quickRecordCurrency === 'CNY' ? originalAmount : convertToCNY(originalAmount, quickRecordCurrency);

    addTransaction({
      type: quickRecordType,
      amount: cnyAmount,
      categoryId: quickRecordCategoryId,
      accountId: quickRecordAccountId,
      note: quickRecordNote,
      createdAt: quickRecordDateTime.toISOString(),
      ...(quickRecordCurrency !== 'CNY' && {
        currency: quickRecordCurrency,
        originalAmount,
        exchangeRate: rate,
      }),
    });

    setQuickRecordAmount('');
    setQuickRecordCategoryId(null);
    setQuickRecordType('expense');
    setQuickRecordNote('');
    setQuickRecordAccountId(null);
    setQuickRecordDateTime(new Date());
    setQuickRecordCurrency('CNY');
    // 记账成功后回到页面顶部，确保余额卡片在可视区域内
    window.scrollTo(0, 0);

    setSaveSuccessTick((n) => n + 1);
    showToast(t('app.toast.saved'));
  }, [quickRecordAmount, quickRecordCategoryId, quickRecordAccountId, quickRecordType, quickRecordNote, quickRecordDateTime, quickRecordCurrency, addTransaction, showToast, t]);

  // 首页智能输入「快速保存」：绕过 quickRecord state，直接用解析结果完成记账
  const handleSmartQuickSave = useCallback((parsed: {
    type: TransactionType;
    amount: string;
    categoryId: string;
    accountId: string;
    note: string;
    currency?: string;
    dateTime?: Date;
  }) => {
    if (!parsed.amount || !parsed.categoryId || !parsed.accountId) return;
    const originalAmount = parseFloat(parsed.amount);
    const currency = parsed.currency || 'CNY';
    const rate = getRate(currency);
    const cnyAmount = currency === 'CNY' ? originalAmount : convertToCNY(originalAmount, currency);
    const createdAt = (parsed.dateTime || new Date()).toISOString();

    addTransaction({
      type: parsed.type,
      amount: cnyAmount,
      categoryId: parsed.categoryId,
      accountId: parsed.accountId,
      note: parsed.note,
      createdAt,
      ...(currency !== 'CNY' && {
        currency,
        originalAmount,
        exchangeRate: rate,
      }),
    });
    window.scrollTo(0, 0);
    setSaveSuccessTick((n) => n + 1);
    showToast(t('app.toast.saved'));
  }, [addTransaction, showToast, t]);

  const handleQuickRecordDateChange = useCallback((date: Date) => {
    const time = quickRecordDateTime;
    setQuickRecordDateTime(new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes()));
    setShowQuickRecordDatePicker(false);
  }, [quickRecordDateTime]);

  const handleQuickRecordTimeChange = useCallback((hours: number, minutes: number) => {
    const date = quickRecordDateTime;
    setQuickRecordDateTime(new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes));
    setShowQuickRecordTimePicker(false);
  }, [quickRecordDateTime]);

  const renderPage = () => {
    switch (currentPage) {
      case '/':
        return (
          <Dashboard
            onViewDetail={handleViewDetail}
            onGoToAccounts={() => handlePageChange('/accounts')}
            onGoToBudgets={() => handlePageChange('/budgets')}
            onGoToStats={() => handlePageChange('/records')}
            onGoToTransfer={() => handlePageChange('/transfer')}
            onGoToRecurring={() => handlePageChange('/recurring')}
            onGoToTemplates={() => handlePageChange('/templates')}
            onGoToCurrencyConverter={() => handlePageChange('/currency-converter')}
            onEditTransaction={handleEditTransaction}
            onDeleteTransaction={handleDeleteTransactionWithUndo}
            onDuplicateTransaction={handleCopyTransaction}
            onCreateTemplate={handleCreateTemplateFromTransaction}
            onQuickTemplate={handleQuickTemplate}
            onGoToRecords={handleGoToRecords}
            onGoToSettings={() => handlePageChange('/settings')}
            onGoToSearch={() => handlePageChange('/search')}
            onGoToRecord={handleQuickRecordToPage}
            onFabRecord={handleFabRecord}
            quickRecordAmount={quickRecordAmount}
            quickRecordCategoryId={quickRecordCategoryId}
            quickRecordType={quickRecordType}
            quickRecordNote={quickRecordNote}
            quickRecordAccountId={quickRecordAccountId}
            quickRecordDateTime={quickRecordDateTime}
            quickRecordCurrency={quickRecordCurrency}
            onQuickRecordAmountChange={setQuickRecordAmount}
            onQuickRecordCategoryChange={setQuickRecordCategoryId}
            onQuickRecordTypeChange={setQuickRecordType}
            onQuickRecordNoteChange={setQuickRecordNote}
            onQuickRecordAccountChange={setQuickRecordAccountId}
            onQuickRecordCurrencyChange={setQuickRecordCurrency}
            onQuickRecordSubmit={handleQuickRecordSubmit}
            onSmartQuickSave={handleSmartQuickSave}
            onShowDatePicker={() => setShowQuickRecordDatePicker(true)}
            onShowTimePicker={() => setShowQuickRecordTimePicker(true)}
            widgetQuickInput={widgetQuickInput}
            onClearWidgetQuickInput={() => setWidgetQuickInput('')}
          />
        );
      case '/record':
        return (
          <Record
            editTransaction={editTransaction}
            onBack={handleBack}
            onCopyTransaction={handleCopyTransaction}
            selectedDateTime={recordDateTime}
            selectedAccountId={recordAccountId}
            onShowDatePicker={() => setShowRecordDatePicker(true)}
            onShowTimePicker={() => setShowRecordTimePicker(true)}
            onShowAccountPicker={() => setShowAccountPicker(true)}
            onQuickDate={setRecordDateTime}
            amount={recordAmount}
            note={recordNote}
            tags={recordTags}
            onTagsChange={setRecordTags}
            onAmountChange={setRecordAmount}
            onNoteChange={setRecordNote}
            categoryId={recordCategoryId}
            type={recordType}
            onCategoryChange={setRecordCategoryId}
            onTypeChange={setRecordType}
            onAccountChange={setRecordAccountId}
            currency={recordCurrency}
            onCurrencyChange={setRecordCurrency}
            onSubmit={handleRecordSubmit}
            continueMode={recordContinueMode}
            onContinueModeChange={setRecordContinueMode}
            resetSignal={recordResetSignal}
          />
        );
      case '/categories':
        return <Categories onViewCategoryDetail={handleViewCategoryDetail} onColorPickerOpenChange={setColorPickerOpen} />;
      case '/statistics':
        return (
          <Statistics 
            selectedDate={calendarSelectedDate}
            onShowCalendar={() => setShowCalendar(true)}
            onGoToYearReview={() => handlePageChange('/year-review')}
          />
        );
      case '/year-review':
        return <YearReview onBack={handleBack} />;
      case '/records':
        return (
          <AllRecords
            isTab
            onBack={handleBack}
            onEditTransaction={handleEditTransaction}
            onDeleteTransaction={handleDeleteTransactionWithUndo}
            onDuplicateTransaction={handleCopyTransaction}
            onCreateTemplate={handleCreateTemplateFromTransaction}
            initialAnchor={recordsAnchor}
            onAnchorApplied={handleRecordsAnchorApplied}
            onToast={(msg) => showToast(msg)}
          />
        );
      case '/accounts':
        return (
          <Accounts
            isTab
            onViewAccountDetail={handleViewAccountDetail}
            onGoToBudgets={() => handlePageChange('/budgets')}
            onGoToRecurring={() => handlePageChange('/recurring')}
            onGoToTemplates={() => handlePageChange('/templates')}
            onGoToCurrencyConverter={() => handlePageChange('/currency-converter')}
          />
        );
      case '/account-detail':
        return (
          <AccountDetail 
            onBack={handleBack} 
            accountId={selectedAccountId || ''}
            onEditTransaction={handleEditTransaction}
          />
        );
      case '/transfer':
        return <Transfer onBack={handleBack} />;
      case '/detail':
        return (
          <TransactionDetail
            onBack={handleBack}
            filterType={detailFilter}
            categoryId={selectedCategoryId}
            insightTransactionIds={insightTransactionIds}
            insightMoMData={insightMoMData}
            onEditTransaction={handleEditTransaction}
            onDeleteTransaction={handleDeleteTransactionWithUndo}
            onDeleteBatch={handleDeleteTransactionsBatchWithUndo}
          />
        );
      case '/all-records':
        return (
          <AllRecords
            onBack={handleBack}
            onEditTransaction={handleEditTransaction}
            onDeleteTransaction={handleDeleteTransactionWithUndo}
            onDuplicateTransaction={handleCopyTransaction}
            onCreateTemplate={handleCreateTemplateFromTransaction}
            initialAnchor={recordsAnchor}
            onAnchorApplied={handleRecordsAnchorApplied}
            onToast={(msg) => showToast(msg)}
          />
        );
      case '/profile':
        return (
          <Profile
            onGoToSettings={() => handlePageChange('/settings')}
            onGoToCategories={() => handlePageChange('/categories')}
            onGoToStatistics={() => handlePageChange('/statistics')}
            onGoToDateSelect={() => setShowCalendar(true)}
            isDark={isDark}
            onToggleTheme={toggleTheme}
            selectedDate={calendarSelectedDate}
            onInsightClick={handleInsightClick}
          />
        );
      case '/settings':
        return <Settings onBack={handleBack} theme={theme} isDark={isDark} onToggleTheme={toggleTheme} onCheckUpdate={handleManualCheckUpdate} onRollback={rollback} rollbackFlow={updateFlow} onGoToCategories={() => handlePageChange('/categories')} />;
      case '/search':
        return <Search onBack={handleBack} onEditTransaction={handleEditTransaction} onDeleteTransaction={handleDeleteTransactionWithUndo} />;
      case '/budgets':
        return <Budgets onBack={handleBack} onToast={(msg) => showToast(msg, 'info')} />;
      case '/stats':
        return <Stats onBack={handleBack} />;
      case '/recurring':
        return <RecurringRecords onBack={handleBack} />;
      case '/templates':
        return <Templates onBack={handleBack} onUseTemplate={handleUseTemplateRecord} />;
      case '/currency-converter':
        return <CurrencyConverter onBack={handleBack} />;
      default:
        return null;
    }
  };

  const showBottomNav = currentPage !== '/detail' && currentPage !== '/account-detail' && currentPage !== '/transfer' && currentPage !== '/record';

  if (!appUnlocked) {
    return <AppLock onUnlock={() => setAppUnlocked(true)} />;
  }

  return (
    <div
      className={`min-h-screen relative page-enter ${isSwiping || hasModalOpen ? 'overflow-hidden' : ''}`}
      style={{ background: 'transparent', color: 'var(--ink)' }}
    >
      {/* 液态玻璃环境光斑：固定垫底，供半透明卡片折射出色彩 */}
      <div className="ambient-bg">
        <div className="ambient-orb" />
      </div>
      {/* 状态栏遮罩：边到边模式下保证白色状态栏图标在任何页面背景上都可读 */}
      <div className="status-bar-scrim" />
      {canGoBack() && (
        <>
          <div
            className={`fixed left-0 top-0 bottom-0 w-8 flex items-center justify-center z-20 transition-opacity duration-200 ${showLeftIndicator ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
            onClick={handleBack}
          >
            <div className="w-1.5 h-20 rounded-r-full" style={{ background: 'var(--primary)', opacity: 0.5 }} />
          </div>
          <div
            className={`fixed right-0 top-0 bottom-0 w-8 flex items-center justify-center z-20 transition-opacity duration-200 ${showRightIndicator ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
            onClick={handleBack}
          >
            <div className="w-1.5 h-20 rounded-l-full" style={{ background: 'var(--primary)', opacity: 0.5 }} />
          </div>
        </>
      )}

      <div 
        className={`transition-all duration-300 ease-out ${isSwiping ? '' : ''}`}
        style={{ 
          transform: canGoBack() && swipeProgress !== 0 ? `translateX(${swipeProgress * 120}px) scale(${1 - Math.abs(swipeProgress) * 0.05})` : 'none',
          opacity: canGoBack() ? 1 - Math.abs(swipeProgress) * 0.3 : 1,
          boxShadow: canGoBack() ? `-${Math.abs(swipeProgress) * 20}px 0 ${Math.abs(swipeProgress) * 30}px rgba(0,0,0,0.15)` : 'none',
        }}
      >
        {renderPage()}
      </div>

      {isSwiping && canGoBack() && (
        <div
          className="fixed inset-0 pointer-events-none z-10"
          style={{ background: 'rgba(43,41,37,0.35)', opacity: Math.abs(swipeProgress) * 0.5 }}
        />
      )}

      {showBottomNav && (
        <BottomNav
          currentPage={currentPage}
          onPageChange={handlePageChange}
          onRecord={() => handleFabRecord(false)}
          onRecordLongPress={() => handleFabRecord(true)}
        />
      )}

      {showCalendar && (
        <CalendarPicker
          selectedDate={calendarSelectedDate}
          onDateChange={handleStatisticsDateChange}
          onClose={() => setShowCalendar(false)}
        />
      )}

      {showRecordDatePicker && (
        <CalendarPicker
          selectedDate={recordDateTime}
          onDateChange={handleRecordDateChange}
          onClose={() => setShowRecordDatePicker(false)}
        />
      )}

      {showRecordTimePicker && (
        <TimePicker
          selectedTime={{ hours: recordDateTime.getHours(), minutes: recordDateTime.getMinutes() }}
          onTimeChange={handleRecordTimeChange}
          onClose={() => setShowRecordTimePicker(false)}
        />
      )}

      {showQuickRecordDatePicker && (
        <CalendarPicker
          selectedDate={quickRecordDateTime}
          onDateChange={handleQuickRecordDateChange}
          onClose={() => setShowQuickRecordDatePicker(false)}
        />
      )}

      {showQuickRecordTimePicker && (
        <TimePicker
          selectedTime={{ hours: quickRecordDateTime.getHours(), minutes: quickRecordDateTime.getMinutes() }}
          onTimeChange={handleQuickRecordTimeChange}
          onClose={() => setShowQuickRecordTimePicker(false)}
        />
      )}

      {showAccountPicker && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center animate-fade-in"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={() => setShowAccountPicker(false)}
        >
          <div
            className="sheet w-full max-w-md max-h-[75vh] overflow-hidden flex flex-col animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4" style={{ borderBottom: '1px solid var(--line)' }}>
              <h3 className="font-bold" style={{ color: 'var(--ink)' }}>{t('app.accountPicker.title')}</h3>
              <button onClick={() => setShowAccountPicker(false)} className="icon-btn w-9 h-9">
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2 pb-6 safe-bottom">
              {accounts.length === 0 ? (
                <div className="text-center py-12">
                  <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4" style={{ background: 'var(--paper-deep)' }}>
                    <Wallet size={28} style={{ color: 'var(--ink-2)' }} />
                  </div>
                  <p style={{ color: 'var(--ink-2)' }}>{t('app.accountPicker.empty')}</p>
                </div>
              ) : (
                accounts.map((account) => {
                  const IconComponent = getIcon(account.icon);
                  const isSelected = recordAccountId === account.id;
                  return (
                    <button
                      key={account.id}
                      onClick={() => handleRecordAccountSelect(account.id)}
                      className="w-full flex items-center gap-3 p-3 rounded-button transition-all"
                      style={{
                        background: isSelected ? 'var(--primary-soft)' : 'var(--paper)',
                        border: `2px solid ${isSelected ? 'var(--primary)' : 'transparent'}`,
                      }}
                    >
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
                        style={{ backgroundColor: `${account.color}30`, color: account.color }}
                      >
                        <IconComponent size={20} />
                      </div>
                      <div className="flex-1 text-left min-w-0">
                        <p className="font-medium" style={{ color: 'var(--ink)' }}>{account.name}</p>
                        <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{t('accounts.type.' + account.type)}</p>
                      </div>
                      <p className="font-semibold amount-num flex-shrink-0" style={{ color: 'var(--ink)' }}>
                        ¥{account.balance.toLocaleString()}
                      </p>
                      {isSelected && <CheckCircle size={18} className="flex-shrink-0" style={{ color: 'var(--primary)' }} />}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {showExitConfirm && createPortal(
        <div
          className="fixed inset-0 flex items-center justify-center z-[100] animate-fade-in"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={() => setShowExitConfirm(false)}
        >
          <div className="card w-full max-w-sm mx-4 p-4 animate-bounce-in" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-lg font-bold" style={{ color: 'var(--ink)' }}>{t('app.exit.title')}</h3>
              <button onClick={() => setShowExitConfirm(false)} className="icon-btn w-9 h-9">
                <X size={18} />
              </button>
            </div>
            <p className="text-sm mb-5" style={{ color: 'var(--ink-2)' }}>{t('app.exit.message')}</p>
            <div className="flex gap-3">
              <button onClick={() => setShowExitConfirm(false)} className="btn-ghost flex-1">{t('common.cancel')}</button>
              <button onClick={handleConfirmExit} className="btn-danger flex-1">{t('app.exit.confirm')}</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {updateInfo && (
        <UpdateModal
          result={updateInfo}
          flow={updateFlow}
          onUpdate={startUpdate}
          onApkUpdate={startApkUpdate}
          onClose={closeUpdateModal}
          onSkip={skipUpdate}
        />
      )}

      {/* 保存成功全屏对勾动画 */}
      <SaveSuccessOverlay triggerKey={saveSuccessTick} />

      {toast && (
        <Toast
          message={toast.message}
          variant={toast.variant}
          actionLabel={toast.actionLabel}
          onAction={toast.actionLabel ? triggerAction : undefined}
        />
      )}

      {/* 首次启动新手引导 */}
      <OnboardingModal
        isOpen={showOnboarding}
        onLoadSample={() => {
          setTransactions(initialTransactions);
          markOnboarded();
          setShowOnboarding(false);
          showToast(t('onboarding.sampleLoaded'));
        }}
        onSkip={() => {
          markOnboarded();
          setShowOnboarding(false);
        }}
      />
    </div>
  );
}