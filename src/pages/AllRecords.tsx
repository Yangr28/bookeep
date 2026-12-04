import { useState, useLayoutEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { toDateKey } from '../utils/date';
import { createPortal } from 'react-dom';
import { useStore } from '../store/useStore';
import { TransactionCard } from '../components/TransactionCard';
import { CalendarPicker } from '../components/CalendarPicker';
import { formatCurrencyShort, formatDateTime } from '../utils/format';
import { getFrequentTags } from '../utils/recommender';
import { ArrowLeft, Calendar, ArrowRightLeft, Wallet, X, ChevronDown, ListChecks, FolderInput, Search as SearchIcon } from 'lucide-react';
import { Transaction, Transfer, Category } from '../types';
import { CategoryCard } from '../components/CategoryCard';
import { RecordActionSheet } from '../components/RecordActionSheet';
import { useInfiniteList } from '../hooks/useInfiniteList';
import { useDebounce } from '../hooks/useDebounce';
import { ListSkeleton } from '../components/Skeleton';

interface AllRecordsProps {
  isTab?: boolean;
  onBack?: () => void;
  onEditTransaction?: (transaction: Transaction) => void;
  onDeleteTransaction?: (transaction: Transaction) => void;
  /** 以该记录为模板复制记一笔（跳转记账页并预填） */
  onDuplicateTransaction?: (transaction: Transaction) => void;
  /** 将记录保存为记账模板 */
  onCreateTemplate?: (transaction: Transaction) => void;
  /** 从首页上拉进入时的锚点：记录 id + 该记录在首页视口中的 y 坐标（同屏对齐） */
  initialAnchor?: { id: string; offsetY: number } | null;
  /** 锚点定位完成通知（App 用于解除滚动位置恢复的跳过标记） */
  onAnchorApplied?: () => void;
  onToast?: (message: string) => void;
}

export const AllRecords = ({ isTab = false, onBack, onEditTransaction, onDeleteTransaction, onDuplicateTransaction, onCreateTemplate, initialAnchor, onAnchorApplied, onToast }: AllRecordsProps) => {
  const { t } = useTranslation();

  const transactions = useStore((state) => state.transactions);
  const transfers = useStore((state) => state.transfers);
  const accounts = useStore((state) => state.accounts);
  const categories = useStore((state) => state.categories);
  const deleteTransaction = useStore((state) => state.deleteTransaction);
  const deleteTransfer = useStore((state) => state.deleteTransfer);
  const moveTransactionsToCategory = useStore((state) => state.moveTransactionsToCategory);
  const moveTransactionsToAccount = useStore((state) => state.moveTransactionsToAccount);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  // 分类筛选：'all' 全部 | 'uncategorized' 未分类 | 分类 id
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  // 账户筛选：'all' 全部 | 账户 id
  const [accountFilter, setAccountFilter] = useState<string>('all');
  // 收支类型筛选：'all' 全部 | 'income' 只看收入 | 'expense' 只看支出
  const [typeFilter, setTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  // 标签筛选：'all' 全部 | 标签名
  const [tagFilter, setTagFilter] = useState<string>('all');
  // 金额范围筛选
  const [amountMin, setAmountMin] = useState('');
  const [amountMax, setAmountMax] = useState('');
  // 日期选择弹窗
  const [showDatePicker, setShowDatePicker] = useState<null | 'start' | 'end'>(null);
  // 关键词搜索：备注 / 分类 / 账户 / 金额
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query, 250);
  // 记录操作菜单（编辑 / 复制记一笔 / 存为模板 / 删除）
  const [actionRecord, setActionRecord] = useState<Transaction | null>(null);

  // 批量管理：多选记录后批量改分类 / 改账户（转账无分类，不参与）
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState(false);

  const getAccountById = (id: string) => accounts.find((a) => a.id === id);

  // 标签候选：历史使用过的标签，按频次排序（无标签时不显示标签筛选行）
  const allTags = useMemo(() => getFrequentTags(transactions, 20).map((r) => r.tag), [transactions]);

  interface Record {
    id: string;
    type: 'transaction' | 'transfer';
    amount: number;
    direction: 'in' | 'out' | 'transfer';
    categoryName?: string;
    relatedAccountName?: string;
    note?: string;
    createdAt: string;
    transaction?: Transaction;
    transfer?: Transfer;
  }

  const allRecords: Record[] = [
    ...transactions.map((tx) => {
      const category = useStore.getState().getCategoryById(tx.categoryId);
      return {
        id: tx.id,
        type: 'transaction' as const,
        amount: tx.amount,
        direction: tx.type === 'income' ? 'in' as const : 'out' as const,
        categoryName: category?.name || t('common.unclassified'),
        note: tx.note,
        createdAt: tx.createdAt,
        transaction: tx,
      };
    }),
    ...transfers.map((tr) => {
      const fromAccount = getAccountById(tr.fromAccountId);
      const toAccount = getAccountById(tr.toAccountId);
      return {
        id: tr.id,
        type: 'transfer' as const,
        amount: tr.amount,
        direction: 'transfer' as const,
        relatedAccountName: t('allRecords.transferPath', {
          from: fromAccount?.name || t('common.unknown'),
          to: toAccount?.name || t('common.unknown'),
        }),
        note: tr.note || t('allRecords.transfer'),
        createdAt: tr.createdAt,
        transfer: tr,
      };
    }),
  ];

  const baseRecords = allRecords.filter((record) => {
    const dateStr = toDateKey(new Date(record.createdAt));

    if (startDate && dateStr < startDate) return false;
    if (endDate && dateStr > endDate) return false;

    // 分类筛选：转账无分类，筛选分类时隐藏
    if (categoryFilter !== 'all') {
      if (record.type !== 'transaction' || !record.transaction) return false;
      const recordCategory = categories.find((c) => c.id === record.transaction!.categoryId);
      if (categoryFilter === 'uncategorized') {
        if (recordCategory) return false;
      } else if (record.transaction.categoryId !== categoryFilter) {
        return false;
      }
    }

    // 账户筛选：转账按 from/to 任一匹配
    if (accountFilter !== 'all') {
      if (record.type === 'transaction' && record.transaction) {
        if (record.transaction.accountId !== accountFilter) return false;
      } else if (record.type === 'transfer' && record.transfer) {
        const tr = record.transfer;
        if (tr.fromAccountId !== accountFilter && tr.toAccountId !== accountFilter) return false;
      } else {
        return false;
      }
    }

    // 标签筛选：转账无标签，筛选标签时隐藏
    if (tagFilter !== 'all') {
      if (record.type !== 'transaction' || !record.transaction) return false;
      if (!(record.transaction.tags ?? []).includes(tagFilter)) return false;
    }

    // 金额范围筛选
    if (amountMin && record.amount < parseFloat(amountMin)) return false;
    if (amountMax && record.amount > parseFloat(amountMax)) return false;

    // 关键词搜索：备注、分类名、账户名、金额数字
    const q = debouncedQuery.trim().toLowerCase();
    if (q) {
      const accountName = record.transaction
        ? getAccountById(record.transaction.accountId)?.name || ''
        : '';
      const haystack = [
        record.note,
        record.categoryName,
        record.relatedAccountName,
        accountName,
        record.transaction?.tags?.join(' ') ?? '',
        record.amount.toString(),
        record.amount.toFixed(2),
      ].filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  // 收支类型筛选：只看收入或只看支出；转账不属于收支，一并隐藏
  const filteredRecords = typeFilter === 'all'
    ? baseRecords
    : baseRecords.filter((r) => r.type === 'transaction' && r.transaction?.type === typeFilter);

  const sortedRecords = filteredRecords.sort((a, b) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  // 首页上拉锚点：把同一条记录放到与首页相同的屏幕高度，切换时画面原地衔接
  const anchorIndex = initialAnchor ? sortedRecords.findIndex((r) => r.id === initialAnchor.id) : -1;
  const anchorTarget = anchorIndex >= 0 ? sortedRecords[anchorIndex] : null;
  // 目标记录若在首屏 30 条之外，需先渲染到它
  const anchorMinCount = anchorTarget ? Math.max(30, anchorIndex + 4) : 0;

  // 增量加载：流水上千条时按 30 条增量渲染，IntersectionObserver 触底加载下一页
  const { visibleItems: visibleRecords, sentinelRef, hasMore } = useInfiniteList(
    sortedRecords,
    30,
    [startDate, endDate, categoryFilter, accountFilter, typeFilter, tagFilter, amountMin, amountMax, debouncedQuery, transactions, transfers],
    anchorMinCount,
  );

  // 锚点定位：等目标节点渲染后，把该记录滚动到它在首页视口中的同一高度
  const anchorAppliedRef = useRef(false);
  useLayoutEffect(() => {
    if (!anchorTarget || !initialAnchor || anchorAppliedRef.current) return;
    let frames = 0;
    let raf = 0;
    const tick = () => {
      frames += 1;
      const el = document.querySelector<HTMLElement>(`[data-record-id="${anchorTarget.id}"]`);
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY - initialAnchor.offsetY;
        window.scrollTo(0, Math.max(0, top));
        anchorAppliedRef.current = true;
        onAnchorApplied?.();
        return;
      }
      if (frames < 12) {
        raf = requestAnimationFrame(tick);
      } else {
        anchorAppliedRef.current = true;
        onAnchorApplied?.();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorTarget?.id, initialAnchor?.offsetY]);

  // 概览合计基于类型筛选之外的结果，切换收入/支出时两个数字保持不变，便于对比
  const totalIncome = baseRecords
    .filter((r) => r.type === 'transaction' && r.direction === 'in')
    .reduce((sum, r) => sum + r.amount, 0);

  const totalExpense = baseRecords
    .filter((r) => r.type === 'transaction' && r.direction === 'out')
    .reduce((sum, r) => sum + r.amount, 0);

  const hasFilter = !!(startDate || endDate || categoryFilter !== 'all' || accountFilter !== 'all' || typeFilter !== 'all' || tagFilter !== 'all' || amountMin || amountMax || query);

  const handleResetFilter = () => {
    setStartDate('');
    setEndDate('');
    setCategoryFilter('all');
    setAccountFilter('all');
    setTypeFilter('all');
    setTagFilter('all');
    setAmountMin('');
    setAmountMax('');
    setQuery('');
  };

  // 筛选单个账户时，按收入/支出双列展示该账户的资金变动
  const flowColumns = (() => {
    if (accountFilter === 'all' || batchMode) return null;
    const income: Record[] = [];
    const expense: Record[] = [];
    visibleRecords.forEach((record) => {
      if (record.type === 'transaction' && record.transaction) {
        (record.transaction.type === 'income' ? income : expense).push(record);
        return;
      }
      if (record.transfer) {
        if (record.transfer.toAccountId === accountFilter) income.push(record);
        else if (record.transfer.fromAccountId === accountFilter) expense.push(record);
      }
    });
    const total = (list: Record[]) => list.reduce((sum, r) => sum + r.amount, 0);
    return { income, expense, incomeTotal: total(income), expenseTotal: total(expense) };
  })();

  const renderFlowCard = (record: Record) => {
    if (record.type === 'transaction' && record.transaction) {
      const tx = record.transaction;
      const category = useStore.getState().getCategoryById(tx.categoryId);
      const isIncome = tx.type === 'income';
      return (
        <button
          key={record.id}
          data-record-id={record.id}
          onClick={() => setActionRecord(tx)}
          className="card w-full p-2.5 text-left active:scale-[0.98] transition-transform"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: category?.color || 'var(--ink-2)' }}
            />
            <span className="text-xs font-medium truncate min-w-0" style={{ color: 'var(--ink)' }}>
              {record.categoryName}
            </span>
          </div>
          <p
            className="text-sm font-semibold amount-num mt-1 truncate"
            style={{ color: isIncome ? 'var(--primary)' : 'var(--expense)' }}
          >
            {formatCurrencyShort(record.amount)}
          </p>
          <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--ink-2)' }}>
            {record.note || formatDateTime(record.createdAt).slice(-5)}
          </p>
        </button>
      );
    }

    const transfer = record.transfer!;
    const isIn = transfer.toAccountId === accountFilter;
    const other = getAccountById(isIn ? transfer.fromAccountId : transfer.toAccountId);
    return (
      <div key={record.id} data-record-id={record.id} className="card w-full p-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <ArrowRightLeft size={12} className="flex-shrink-0" style={{ color: 'var(--primary)' }} />
          <span className="text-xs font-medium truncate min-w-0" style={{ color: 'var(--ink)' }}>
            {t('allRecords.transfer')}
          </span>
        </div>
        <p
          className="text-sm font-semibold amount-num mt-1 truncate"
          style={{ color: isIn ? 'var(--primary)' : 'var(--expense)' }}
        >
          {formatCurrencyShort(record.amount)}
        </p>
        <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--ink-2)' }}>
          {other?.name || record.note || formatDateTime(record.createdAt).slice(-5)}
        </p>
      </div>
    );
  };

  // 当前筛选结果中可参与批量操作的记录（仅收支记录，转账无分类）
  const selectableIds = sortedRecords
    .filter((r) => r.type === 'transaction')
    .map((r) => r.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id));

  const enterBatchMode = () => {
    setBatchMode(true);
    setSelectedIds(new Set());
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds(new Set());
    setShowCategoryPicker(false);
    setShowAccountPicker(false);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableIds));
    }
  };

  const handleMoveToCategory = (category: Category) => {
    const ids = [...selectedIds];
    moveTransactionsToCategory(ids, category.id);
    onToast?.(t('app.toast.batchMoved', { count: ids.length, category: category.name }));
    exitBatchMode();
  };

  const handleMoveToAccount = (account: { id: string; name: string }) => {
    const ids = [...selectedIds];
    moveTransactionsToAccount(ids, account.id);
    onToast?.(t('app.toast.batchMovedAccount', { count: ids.length, account: account.name }));
    exitBatchMode();
  };

  const categoryFilterChips = [
    { value: 'all', label: t('allRecords.filterAll') },
    ...categories.map((c) => ({ value: c.id, label: c.name, color: c.color })),
    { value: 'uncategorized', label: t('common.unclassified') },
  ];

  return (
    <div className={`page-root ${isTab ? 'pb-nav' : 'pb-24'}`}>
      {/* 头部 */}
      <div className="safe-top px-4 pt-2 pb-1 flex items-center gap-3">
        {batchMode ? (
          <button onClick={exitBatchMode} className="icon-btn" aria-label={t('allRecords.batchExit')}>
            <X size={20} />
          </button>
        ) : !isTab && onBack ? (
          <button onClick={onBack} className="icon-btn" aria-label={t('allRecords.back')}>
            <ArrowLeft size={20} />
          </button>
        ) : null}
        <div className="flex-1 min-w-0">
          <h1 className="page-title">
            {batchMode
              ? t('allRecords.selectedCount', { count: selectedIds.size })
              : isTab ? t('nav.records') : t('allRecords.title')}
          </h1>
          {!batchMode && (
            <p className="page-subtitle">{t('allRecords.recordCount', { count: sortedRecords.length })}</p>
          )}
        </div>
        {batchMode ? (
          <button
            onClick={toggleSelectAll}
            disabled={selectableIds.length === 0}
            className="text-sm font-medium px-1 py-1 whitespace-nowrap disabled:opacity-40"
            style={{ color: 'var(--primary)' }}
          >
            {allSelected ? t('allRecords.deselectAll') : t('allRecords.selectAll')}
          </button>
        ) : (
          <button onClick={enterBatchMode} className="icon-btn" aria-label={t('allRecords.batchManage')}>
            <ListChecks size={20} />
          </button>
        )}
      </div>

      {/* 关键词搜索 */}
      {!batchMode && (
        <div className="px-4 mt-3">
          <div
            className="flex items-center gap-2 rounded-card px-3 py-2.5"
            style={{ background: 'var(--card-solid)', boxShadow: 'var(--shadow-card)' }}
          >
            <SearchIcon size={17} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('allRecords.searchPlaceholder')}
              className="flex-1 min-w-0 bg-transparent outline-none text-sm"
              style={{ color: 'var(--ink)' }}
            />
            {query && (
              <button onClick={() => setQuery('')} className="flex-shrink-0" aria-label={t('allRecords.clearSearch')}>
                <X size={15} style={{ color: 'var(--ink-2)' }} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 收支概览：点击收入/支出卡片可只看对应明细 */}
      <div className="px-4 mt-3">
        <div className="card p-3">
          <div className="flex items-stretch gap-2">
            <button
              onClick={() => setTypeFilter((prev) => (prev === 'income' ? 'all' : 'income'))}
              className="flex-1 min-w-0 rounded-button px-2 py-1.5 text-center transition-colors"
              style={{
                background: typeFilter === 'income' ? 'var(--primary-soft)' : 'transparent',
                border: `1px solid ${typeFilter === 'income' ? 'var(--primary)' : 'transparent'}`,
              }}
            >
              <p className="text-xs truncate" style={{ color: 'var(--ink-2)' }}>{t('common.income')}</p>
              <p className="text-lg font-bold amount-num mt-0.5 truncate" style={{ color: 'var(--primary)' }}>
                +{formatCurrencyShort(totalIncome)}
              </p>
            </button>
            <div className="w-px flex-shrink-0" style={{ background: 'var(--line)' }} />
            <button
              onClick={() => setTypeFilter((prev) => (prev === 'expense' ? 'all' : 'expense'))}
              className="flex-1 min-w-0 rounded-button px-2 py-1.5 text-center transition-colors"
              style={{
                background: typeFilter === 'expense' ? 'var(--expense-soft)' : 'transparent',
                border: `1px solid ${typeFilter === 'expense' ? 'var(--expense)' : 'transparent'}`,
              }}
            >
              <p className="text-xs truncate" style={{ color: 'var(--ink-2)' }}>{t('common.expense')}</p>
              <p className="text-lg font-bold amount-num mt-0.5 truncate" style={{ color: 'var(--expense)' }}>
                -{formatCurrencyShort(totalExpense)}
              </p>
            </button>
          </div>
          <p className="text-[11px] text-center mt-1.5" style={{ color: 'var(--ink-2)' }}>
            {typeFilter === 'all' ? t('allRecords.typeFilterHint') : t('allRecords.typeFilterActive', {
              type: t(typeFilter === 'income' ? 'common.income' : 'common.expense'),
            })}
          </p>
        </div>
      </div>

      {/* 筛选 */}
      <div className="px-4 mt-3">
        <div className="card p-3.5">
          <div className="flex items-center gap-2 mb-2.5">
            <Calendar size={16} style={{ color: 'var(--ink-2)' }} />
            <span className="text-sm font-medium" style={{ color: 'var(--ink)' }}>{t('allRecords.filter')}</span>
            {hasFilter && (
              <button onClick={handleResetFilter} className="ml-auto flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--expense)' }}>
                <X size={12} />
                {t('allRecords.reset')}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2 mb-2.5">
            {[
              { label: t('allRecords.presetToday'), days: 0 },
              { label: t('allRecords.presetLast7'), days: 7 },
              { label: t('allRecords.presetLast30'), days: 30 },
              { label: t('allRecords.presetThisMonth'), days: 'month' },
              { label: t('allRecords.presetLastMonth'), days: 'lastMonth' },
            ].map((preset) => (
              <button
                key={preset.label}
                onClick={() => {
                  const today = new Date();
                  today.setHours(0, 0, 0, 0);
                  let start = new Date(today);
                  let end = new Date(today);

                  if (typeof preset.days === 'number') {
                    start.setDate(today.getDate() - preset.days);
                  } else if (preset.days === 'month') {
                    start = new Date(today.getFullYear(), today.getMonth(), 1);
                    end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
                  } else if (preset.days === 'lastMonth') {
                    start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
                    end = new Date(today.getFullYear(), today.getMonth(), 0);
                  }

                  setStartDate(toDateKey(start));
                  setEndDate(toDateKey(end));
                }}
                className="chip chip-inactive"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <div className="flex-1 min-w-0">
              <label className="block text-xs mb-1" style={{ color: 'var(--ink-2)' }}>{t('allRecords.startDate')}</label>
              <button
                onClick={() => setShowDatePicker('start')}
                className="input-field w-full py-2 text-sm flex items-center justify-between"
                style={{ textAlign: 'left' }}
              >
                <span className="truncate" style={{ color: startDate ? 'var(--ink)' : 'var(--ink-2)' }}>
                  {startDate || t('allRecords.pleaseSelect')}
                </span>
                <ChevronDown size={16} style={{ color: 'var(--ink-2)' }} />
              </button>
            </div>
            <div className="flex-1 min-w-0">
              <label className="block text-xs mb-1" style={{ color: 'var(--ink-2)' }}>{t('allRecords.endDate')}</label>
              <button
                onClick={() => setShowDatePicker('end')}
                className="input-field w-full py-2 text-sm flex items-center justify-between"
                style={{ textAlign: 'left' }}
              >
                <span className="truncate" style={{ color: endDate ? 'var(--ink)' : 'var(--ink-2)' }}>
                  {endDate || t('allRecords.pleaseSelect')}
                </span>
                <ChevronDown size={16} style={{ color: 'var(--ink-2)' }} />
              </button>
            </div>
          </div>

          <div className="mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="flex gap-1.5 overflow-x-auto pb-1 -mb-1 scrollbar-hide">
              {categoryFilterChips.map((chip) => {
                const active = categoryFilter === chip.value;
                return (
                  <button
                    key={chip.value}
                    onClick={() => setCategoryFilter(chip.value)}
                    className={`chip flex-shrink-0 ${active ? 'chip-active' : 'chip-inactive'}`}
                  >
                    {'color' in chip && chip.color && (
                      <span
                        className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                        style={{ backgroundColor: chip.color }}
                      />
                    )}
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 账户筛选 */}
          <div className="flex items-center gap-2 mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--line)' }}>
            <span className="text-sm font-medium flex-shrink-0" style={{ color: 'var(--ink)' }}>{t('common.account')}</span>
            <div className="flex-1 flex gap-1.5 overflow-x-auto pb-1 -mb-1 scrollbar-hide">
              <button
                onClick={() => setAccountFilter('all')}
                className={`chip flex-shrink-0 ${accountFilter === 'all' ? 'chip-active' : 'chip-inactive'}`}
              >
                {t('allRecords.filterAll')}
              </button>
              {accounts.map((account) => {
                const active = accountFilter === account.id;
                return (
                  <button
                    key={account.id}
                    onClick={() => setAccountFilter(account.id)}
                    className={`chip flex-shrink-0 ${active ? 'chip-active' : 'chip-inactive'}`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: account.color }}
                    />
                    {account.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 标签筛选（有标签历史时才显示） */}
          {allTags.length > 0 && (
            <div className="flex items-center gap-2 mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--line)' }}>
              <span className="text-sm font-medium flex-shrink-0" style={{ color: 'var(--ink)' }}>{t('allRecords.filterTag')}</span>
              <div className="flex-1 flex gap-1.5 overflow-x-auto pb-1 -mb-1 scrollbar-hide">
                <button
                  onClick={() => setTagFilter('all')}
                  className={`chip flex-shrink-0 ${tagFilter === 'all' ? 'chip-active' : 'chip-inactive'}`}
                >
                  {t('allRecords.filterAll')}
                </button>
                {allTags.map((tag) => (
                  <button
                    key={tag}
                    onClick={() => setTagFilter(tagFilter === tag ? 'all' : tag)}
                    className={`chip flex-shrink-0 ${tagFilter === tag ? 'chip-active' : 'chip-inactive'}`}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 金额范围 */}
          <div className="flex items-center gap-2 mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--line)' }}>
            <span className="text-sm font-medium flex-shrink-0" style={{ color: 'var(--ink)' }}>{t('common.amount')}</span>
            <div className="flex-1 flex items-center gap-2">
              <input
                type="number"
                inputMode="decimal"
                value={amountMin}
                onChange={(e) => setAmountMin(e.target.value)}
                placeholder={t('allRecords.amountMin')}
                className="input-field py-1.5 px-2 text-sm w-full amount-num"
                style={{ color: 'var(--ink)' }}
              />
              <span className="text-xs flex-shrink-0" style={{ color: 'var(--ink-2)' }}>—</span>
              <input
                type="number"
                inputMode="decimal"
                value={amountMax}
                onChange={(e) => setAmountMax(e.target.value)}
                placeholder={t('allRecords.amountMax')}
                className="input-field py-1.5 px-2 text-sm w-full amount-num"
                style={{ color: 'var(--ink)' }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 明细列表 */}
      <div className="px-4 mt-4">
        <h2 className="section-title">{t('allRecords.transactionDetails')}</h2>
        {sortedRecords.length > 0 ? (
          flowColumns ? (
            <div className="grid grid-cols-2 gap-2 items-start">
              {[
                { key: 'income', label: t('common.income'), color: 'var(--primary)', records: flowColumns.income, total: flowColumns.incomeTotal },
                { key: 'expense', label: t('common.expense'), color: 'var(--expense)', records: flowColumns.expense, total: flowColumns.expenseTotal },
              ].map((column) => (
                <div key={column.key}>
                  <div className="flex items-center justify-between gap-1 mb-1.5 px-0.5">
                    <span className="text-xs font-medium truncate" style={{ color: column.color }}>{column.label}</span>
                    <span className="text-xs font-semibold amount-num flex-shrink-0" style={{ color: column.color }}>
                      {formatCurrencyShort(column.total)}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {column.records.length === 0 ? (
                      <div className="card p-2.5 text-center text-xs" style={{ color: 'var(--ink-2)' }}>—</div>
                    ) : (
                      column.records.map((record) => renderFlowCard(record))
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
          <div>
            {visibleRecords.map((record) => {
              if (record.type === 'transaction' && record.transaction) {
                return (
                  <div key={record.id} data-record-id={record.id}>
                    <TransactionCard
                      transaction={record.transaction}
                      onDelete={() => (onDeleteTransaction ?? ((t: Transaction) => deleteTransaction(t.id)))(record.transaction!)}
                      onEdit={onEditTransaction ? () => onEditTransaction(record.transaction!) : undefined}
                      onPress={!batchMode ? () => setActionRecord(record.transaction!) : undefined}
                      selectMode={batchMode}
                      selected={selectedIds.has(record.id)}
                      onToggleSelect={() => toggleSelect(record.id)}
                    />
                  </div>
                );
              }

              return (
                <div
                  key={record.id}
                  data-record-id={record.id}
                  className="card p-3 mb-2"
                  style={batchMode ? { opacity: 0.45 } : undefined}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
                        style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                      >
                        <ArrowRightLeft size={17} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="text-sm font-medium truncate min-w-0" style={{ color: 'var(--ink)' }}>
                            {record.relatedAccountName || t('allRecords.transfer')}
                          </span>
                        </div>
                        <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--ink-2)' }}>
                          {record.note || t('allRecords.transfer')} · {formatDateTime(record.createdAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <p className="font-semibold amount-num" style={{ color: 'var(--primary)' }}>
                        {formatCurrencyShort(record.amount)}
                      </p>
                      {!batchMode && (
                        <button
                          onClick={() => deleteTransfer(record.id)}
                          className="text-xs px-2 py-1 rounded-button"
                          style={{ color: 'var(--expense)', background: 'var(--expense-soft)' }}
                        >
                          {t('common.delete')}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {/* 增量加载：哨兵节点进入视口加载下一页；加载期间显示骨架占位 */}
            {hasMore && (
              <>
                <ListSkeleton rows={3} />
                <div ref={sentinelRef} className="h-1" />
              </>
            )}
          </div>
          )
        ) : (
          <div className="card flex flex-col items-center py-12">
            <div className="w-16 h-16 rounded-full flex items-center justify-center mb-3" style={{ background: 'var(--paper-deep)' }}>
              <Wallet size={28} style={{ color: 'var(--ink-2)' }} />
            </div>
            <p className="text-sm" style={{ color: 'var(--ink-2)' }}>
              {debouncedQuery.trim() ? t('allRecords.noSearchResult') : t('allRecords.noRecords')}
            </p>
          </div>
        )}
      </div>

      {/* 记录操作菜单：编辑 / 复制记一笔 / 存为模板 / 删除 */}
      <RecordActionSheet
        transaction={actionRecord}
        onClose={() => setActionRecord(null)}
        onEdit={onEditTransaction}
        onDuplicate={onDuplicateTransaction}
        onCreateTemplate={onCreateTemplate}
        onDelete={onDeleteTransaction}
      />

      {/* 批量操作底栏：覆盖在底部导航之上 */}
      {batchMode && createPortal(
        <div
          className="fixed bottom-0 left-0 right-0 z-[60] animate-slide-up"
          style={{ background: 'var(--card)', boxShadow: '0 -2px 12px rgba(0,0,0,0.10)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <div className="px-4 py-3 flex items-center gap-2">
            <span className="text-sm font-medium flex-shrink-0 mr-auto" style={{ color: 'var(--ink-2)' }}>
              {t('allRecords.selectedCount', { count: selectedIds.size })}
            </span>
            <button
              onClick={() => setShowAccountPicker(true)}
              disabled={selectedIds.size === 0}
              className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-button text-sm font-medium disabled:opacity-40 active:scale-95 transition-transform"
              style={{ background: 'var(--paper)', color: 'var(--ink)' }}
            >
              <Wallet size={16} />
              {t('allRecords.moveToAccount')}
            </button>
            <button
              onClick={() => setShowCategoryPicker(true)}
              disabled={selectedIds.size === 0}
              className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-button text-sm font-medium text-white disabled:opacity-40 active:scale-95 transition-transform"
              style={{ background: 'var(--primary)' }}
            >
              <FolderInput size={16} />
              {t('allRecords.moveToCategory')}
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* 目标分类选择弹层 */}
      {showCategoryPicker && createPortal(
        <>
          <div
            className="fixed inset-0 z-[70]"
            style={{ background: 'rgba(0,0,0,0.45)' }}
            onClick={() => setShowCategoryPicker(false)}
          />
          <div
            className="fixed left-0 right-0 bottom-0 z-[71] animate-slide-up rounded-t-card p-4"
            style={{
              background: 'var(--card)',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)',
              maxHeight: '75vh',
              overflowY: 'auto',
            }}
          >
            <div className="flex items-center mb-4">
              <h2 className="text-base font-semibold flex-1" style={{ color: 'var(--ink)' }}>
                {t('allRecords.pickCategoryTitle')}
              </h2>
              <button onClick={() => setShowCategoryPicker(false)} className="icon-btn" aria-label={t('allRecords.batchExit')}>
                <X size={20} />
              </button>
            </div>
            {([
              { type: 'expense' as const, label: t('common.expense') },
              { type: 'income' as const, label: t('common.income') },
            ]).map((group) => {
              const groupCategories = categories.filter((c) => c.type === group.type);
              if (groupCategories.length === 0) return null;
              return (
                <div key={group.type} className="mb-4">
                  <p className="text-xs font-medium mb-2" style={{ color: 'var(--ink-2)' }}>{group.label}</p>
                  <div className="grid grid-cols-4 gap-2">
                    {groupCategories.map((category) => (
                      <CategoryCard
                        key={category.id}
                        category={category}
                        onClick={() => handleMoveToCategory(category)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </>,
        document.body
      )}

      {/* 目标账户选择弹层 */}
      {showAccountPicker && createPortal(
        <>
          <div
            className="fixed inset-0 z-[70]"
            style={{ background: 'rgba(0,0,0,0.45)' }}
            onClick={() => setShowAccountPicker(false)}
          />
          <div
            className="fixed left-0 right-0 bottom-0 z-[71] animate-slide-up rounded-t-card p-4"
            style={{
              background: 'var(--card)',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)',
              maxHeight: '75vh',
              overflowY: 'auto',
            }}
          >
            <div className="flex items-center mb-4">
              <h2 className="text-base font-semibold flex-1" style={{ color: 'var(--ink)' }}>
                {t('allRecords.pickAccountTitle')}
              </h2>
              <button onClick={() => setShowAccountPicker(false)} className="icon-btn" aria-label={t('allRecords.batchExit')}>
                <X size={20} />
              </button>
            </div>
            <div className="space-y-2">
              {accounts.map((account) => (
                <button
                  key={account.id}
                  onClick={() => handleMoveToAccount(account)}
                  className="w-full flex items-center gap-3 p-3 rounded-button text-left active:brightness-95"
                  style={{ background: 'var(--paper)' }}
                >
                  <span
                    className="w-1.5 h-8 rounded-full flex-shrink-0"
                    style={{ backgroundColor: account.color }}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--ink)' }}>{account.name}</p>
                    <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{formatCurrencyShort(account.balance)}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </>,
        document.body
      )}

      {/* 日期选择弹窗 */}
      {showDatePicker && createPortal(
        <CalendarPicker
          selectedDate={new Date(showDatePicker === 'start' ? startDate || new Date() : endDate || new Date())}
          onDateChange={(date) => {
            const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
            if (showDatePicker === 'start') {
              setStartDate(dateStr);
            } else {
              setEndDate(dateStr);
            }
            setShowDatePicker(null);
          }}
          onClose={() => setShowDatePicker(null)}
        />,
        document.body
      )}
    </div>
  );
};
