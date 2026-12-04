import { useEffect, useState, useCallback, useMemo, useRef, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../store/useStore';
import { CategoryCard } from '../components/CategoryCard';
import { TransactionType, Transaction } from '../types';
import { formatCurrency, formatDateTime } from '../utils/format';
import { isSameLocalDate } from '../utils/date';
import { parseSmartInput, findCategoryByIdentifier, findAccountByKeyword } from '../utils/smartParser';
import { getFrequentCategories, getFrequentAmounts, getFrequentTags, predictCategory, recommendAccount, getNoteSuggestions } from '../utils/recommender';
import { calcAmount } from '../utils/calcAmount';
import { predictByModel, ADOPT_CONFIDENCE, getModelProgress } from '../utils/learnedModel';
import { Check, Calendar, Clock, Wallet, Sparkles, ChevronRight, ChevronDown, ArrowLeft, Circle, CheckCircle2, Copy, X } from 'lucide-react';
import { getIcon } from '../utils/iconMap';
import { getCurrencySymbol, getRate, convertToCNY } from '../utils/currency';
import CurrencyPickerModal from '../components/CurrencyPickerModal';
import { AiMascot } from '../components/AiMascot';

interface RecordProps {
  editTransaction?: Transaction | null;
  onBack?: () => void;
  /** 复制当前编辑的交易为新流水（编辑模式下展示入口） */
  onCopyTransaction?: (transaction: Transaction) => void;
  selectedDateTime: Date;
  selectedAccountId: string | null;
  onShowDatePicker: () => void;
  /** 快捷改日期（昨天/前天 chips），不打开日历 */
  onQuickDate: (date: Date) => void;
  onShowTimePicker: () => void;
  onShowAccountPicker: () => void;
  amount: string;
  note: string;
  /** 交易标签（最多 3 个） */
  tags: string[];
  onTagsChange: (tags: string[]) => void;
  onAmountChange: (amount: string) => void;
  onNoteChange: (note: string) => void;
  categoryId: string | null;
  type: TransactionType;
  onCategoryChange: (categoryId: string | null) => void;
  onTypeChange: (type: TransactionType) => void;
  onAccountChange: (accountId: string | null) => void;
  /** 记账币种（金额按汇率折算成人民币保存） */
  currency: string;
  onCurrencyChange: (currency: string) => void;
  onSubmit: () => void;
  /** 连续记账开关（仅新增态生效） */
  continueMode: boolean;
  onContinueModeChange: (value: boolean) => void;
  /** 连续保存后自增，触发为下一笔重新预选分类 */
  resetSignal: number;
}

const RecordComponent = ({ editTransaction, onBack, onCopyTransaction, selectedDateTime, selectedAccountId, onShowDatePicker, onQuickDate, onShowTimePicker, onShowAccountPicker, amount, note, tags, onTagsChange, onAmountChange, onNoteChange, categoryId, type, onCategoryChange, onTypeChange, onAccountChange, currency, onCurrencyChange, onSubmit, continueMode, onContinueModeChange, resetSignal }: RecordProps) => {
  const { t } = useTranslation();
  const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);
  const [smartInput, setSmartInput] = useState('');
  // 智能解析结果提示（含置信度），2.6 秒后自动消失
  const [smartResult, setSmartResult] = useState<{ confidence: number } | null>(null);
  // 连续智能输入时清理上一个消失计时器，避免旧计时器提前关掉新提示
  const smartResultTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (smartResultTimerRef.current) clearTimeout(smartResultTimerRef.current);
    },
    [],
  );
  // 分类搜索（分类较多时快速过滤）
  const [categoryQuery, setCategoryQuery] = useState('');
  // 标签输入与聚焦态（聚焦时展示常用标签）
  const [tagInput, setTagInput] = useState('');
  const [tagFocused, setTagFocused] = useState(false);
  const smartInputRef = useRef<HTMLInputElement>(null);
  // 记录进入时的金额，用于判断是否为 FAB 空进入（无预填）
  const initialAmountRef = useRef(amount);
  // 用户是否手动选过分类：手动后不再用备注记忆覆盖
  const categoryTouchedRef = useRef(false);

  useEffect(() => {
    // 滚动位置由 App.tsx 统一管理
    if (editTransaction) {
      onTypeChange(editTransaction.type);
      onCategoryChange(editTransaction.categoryId);
    }
    // 非编辑模式不重置 type/categoryId，由外部入口（底部导航/首页智能输入）设置
  }, [editTransaction, onTypeChange, onCategoryChange]);

  const isEditMode = !!editTransaction;

  // FAB 空进入（无预填金额）时自动聚焦智能输入框，减少操作步骤
  useEffect(() => {
    if (editTransaction) return; // 编辑模式不聚焦
    if (initialAmountRef.current) return; // 首页智能输入跳来预填时不聚焦
    const timer = setTimeout(() => {
      smartInputRef.current?.focus();
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const categories = useStore((state) => state.categories);
  const accounts = useStore((state) => state.accounts);
  const transactions = useStore((state) => state.transactions);
  // AI 形象等级跟随学习进度（流水变化后重新读取）
  const mascotLevel = useMemo(() => getModelProgress().level, [transactions]);

  const selectedAccount = accounts.find(a => a.id === selectedAccountId);

  const currencySymbol = getCurrencySymbol(currency);
  const amountValue = parseFloat(amount);
  const cnyPreview = currency !== 'CNY' && isFinite(amountValue) && amountValue > 0
    ? convertToCNY(amountValue, currency)
    : null;

  const filteredCategories = categories.filter((c) => c.type === type);

  /**
   * 分类智能排序：近 30 天有使用频次的分类按加权得分排前，其余维持用户配置原序在后；
   * 前 3 名带"常用"角标。无历史时结果等于原序、无角标。
   */
  const { orderedCategories, frequentBadgeIds } = useMemo(() => {
    const rankedIds = getFrequentCategories(transactions, type)
      .map((r) => r.categoryId)
      .filter((id) => filteredCategories.some((c) => c.id === id));
    const rankIndex = new Map(rankedIds.map((id, i) => [id, i]));
    const ordered = [...filteredCategories].sort((a, b) => {
      const ia = rankIndex.get(a.id);
      const ib = rankIndex.get(b.id);
      if (ia === undefined && ib === undefined) return 0; // 均无历史：保持配置原序
      if (ia === undefined) return 1;
      if (ib === undefined) return -1;
      return ia - ib;
    });
    return { orderedCategories: ordered, frequentBadgeIds: new Set(rankedIds.slice(0, 3)) };
    // filteredCategories 派生自 categories + type
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions, categories, type]);

  // 分类搜索过滤（搜索时保留智能排序）
  const searchedCategories = useMemo(() => {
    const q = categoryQuery.trim().toLowerCase();
    if (!q) return orderedCategories;
    return orderedCategories.filter((c) => c.name.toLowerCase().includes(q));
  }, [orderedCategories, categoryQuery]);

  // 金额算式实时求值（12+8 → 20），纯数字/非法时为 null
  const calcResult = useMemo(() => calcAmount(amount), [amount]);

  // 备注联想：历史备注按前缀优先、包含补充，频次排序，点击填入（与当前输入相同的不展示）
  const noteSuggestions = useMemo(() => {
    const q = note.trim();
    if (!q) return [];
    return getNoteSuggestions(transactions, q, 4).filter(
      (s) => s.trim().toLowerCase() !== q.toLowerCase(),
    );
  }, [transactions, note]);

  /**
   * 备注记忆自动归类：输入备注时若历史有完全相同备注的记账（用户上次选的分类），
   * 且用户还未手动选分类，则自动套用该分类——"记不住的分类，记住一次下次自动填"。
   */
  useEffect(() => {
    if (isEditMode || categoryTouchedRef.current) return;
    const q = note.trim();
    if (q.length < 2) return;
    const timer = setTimeout(() => {
      const validIds = new Set(categories.filter((c) => c.type === type).map((c) => c.id));
      const prediction = predictCategory({ transactions, type, validCategoryIds: validIds, note: q });
      // 只接受强上下文信号（备注记忆/历史商家/备注词），高频兜底不覆盖用户选择
      if (
        prediction.categoryId &&
        (prediction.source === 'memory' ||
          prediction.source === 'merchant' ||
          prediction.source === 'note')
      ) {
        onCategoryChange(prediction.categoryId);
        return;
      }
      // 规则/词记忆都没命中时，交给本地学习模型（长期用词习惯）
      const modelPred = predictByModel(
        transactions,
        { note: q, amount: parseFloat(amount) || 0 },
        validIds,
      );
      if (modelPred && modelPred.confidence >= ADOPT_CONFIDENCE) {
        onCategoryChange(modelPred.categoryId);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [note, amount, type, transactions, categories, isEditMode, onCategoryChange]);

  // 常用金额（重复金额优先、最近补位），最多 4 个；当前已输入的金额不重复展示
  const frequentAmounts = useMemo(
    () => getFrequentAmounts(transactions, type, 4).filter((a) => a.toString() !== amount),
    [transactions, type, amount],
  );

  // 进入新增页且入口未预填（FAB 空进入）时做一次智能预选；
  // 编辑模式、首页智能输入带预填进入均不覆盖。
  // 预选只发生在"页面挂载"与"切换类型"两个重置点；网格手选/智能解析是离散事件，
  // 之后没有任何 effect 重跑预选，因此用户选择天然不会被覆盖。
  useEffect(() => {
    if (editTransaction) return;
    if (!categoryId) {
      const validIds = new Set(categories.filter((c) => c.type === type).map((c) => c.id));
      const prediction = predictCategory({ transactions, type, validCategoryIds: validIds, note });
      if (prediction.categoryId) onCategoryChange(prediction.categoryId);
    }
    if (!selectedAccountId) {
      const recommended = recommendAccount(transactions, accounts);
      if (recommended) onAccountChange(recommended.id);
    }
    // 仅在页面挂载时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 连续记账保存后：App 侧已清空金额/备注/分类并把日期重置为现在，
  // 这里按包含新流水在内的最新历史为下一笔重新预选分类（账户/类型已保留）
  const firstResetSignalRef = useRef(true);
  useEffect(() => {
    if (firstResetSignalRef.current) {
      firstResetSignalRef.current = false;
      return;
    }
    const validIds = new Set(categories.filter((c) => c.type === type).map((c) => c.id));
    const prediction = predictCategory({ transactions, type, validCategoryIds: validIds });
    if (prediction.categoryId) onCategoryChange(prediction.categoryId);
    categoryTouchedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  const handleTypeChange = (next: TransactionType) => {
    onTypeChange(next);
    onCategoryChange(null);
    categoryTouchedRef.current = false;
    if (isEditMode) return;
    // 切换类型即重置点：为新类型预选高频分类（无历史则留空，由用户手选）
    const validIds = new Set(categories.filter((c) => c.type === next).map((c) => c.id));
    const prediction = predictCategory({ transactions, type: next, validCategoryIds: validIds });
    if (prediction.categoryId) onCategoryChange(prediction.categoryId);
  };

  const isToday = () => {
    return isSameLocalDate(selectedDateTime, new Date());
  };

  const hasAmountError = amount !== '' && parseFloat(amount) <= 0;
  const hasCategoryError = !categoryId;
  const hasAccountError = !selectedAccountId;
  const canSubmit = !!amount && parseFloat(amount) > 0 && !!categoryId && !!selectedAccountId;

  // 常用标签：按历史使用频次排序，排除已选与输入不符的项
  const tagSuggestions = useMemo(() => {
    const q = tagInput.trim().toLowerCase().replace(/^#+/, '');
    return getFrequentTags(transactions, 12)
      .map((r) => r.tag)
      .filter((tag) => !tags.includes(tag) && (!q || tag.toLowerCase().includes(q)))
      .slice(0, 5);
  }, [transactions, tags, tagInput]);

  // 添加标签：去空白与 # 前缀，限长 12 字、最多 3 个、不可重复
  const handleAddTag = (raw: string) => {
    const tag = raw.trim().replace(/^#+/, '').slice(0, 12);
    setTagInput('');
    if (!tag || tags.includes(tag) || tags.length >= 3) return;
    onTagsChange([...tags, tag]);
  };

  const handleSmartSubmit = useCallback(() => {
    if (!smartInput.trim()) return;

    // ★ 必须传入用户账户和分类，否则 parseSmartInput 无法精确匹配用户自定义账户名/分类名
    // ★ 传入历史流水：同一备注此前记过的收支方向与分类会作为记忆自动沿用
    const result = parseSmartInput(smartInput, accounts, categories, transactions);
    let autoCategoryId: string | null = null;

    if (result.categoryKeyword) {
      autoCategoryId = findCategoryByIdentifier(categories, result.type, result.categoryKeyword);
    }

    // 文本未命中分类关键词时，按"备注记忆"补全（上次为同一备注选的分类）
    if (!autoCategoryId && result.note) {
      const validIds = new Set(categories.filter((c) => c.type === result.type).map((c) => c.id));
      const memory = predictCategory({
        transactions,
        type: result.type,
        validCategoryIds: validIds,
        note: result.note,
        merchant: result.merchant,
      });
      if (memory.categoryId && memory.source !== 'time' && memory.source !== 'frequency') {
        autoCategoryId = memory.categoryId;
      }
    }

    // ★ 账户识别：之前完全缺失，导致记账页智能输入永远识别不到账户
    let autoAccountId: string | null = null;
    if (result.accountKeyword) {
      autoAccountId = findAccountByKeyword(accounts, result.accountKeyword);
    }

    onTypeChange(result.type);

    if (result.amount) {
      onAmountChange(result.amount);
    }

    if (autoCategoryId) {
      onCategoryChange(autoCategoryId);
    }

    if (autoAccountId) {
      onAccountChange(autoAccountId);
    }

    if (result.note) {
      onNoteChange(result.note);
    }

    // 智能输入中识别的日期/时间（"昨天打车32""下午3点开会"）直接写入日期时间
    if (result.date || result.time) {
      const d = new Date();
      if (result.date) {
        const [y, m, dd] = result.date.split('-').map(Number);
        d.setFullYear(y, m - 1, dd);
      }
      if (result.time) {
        const [h, min] = result.time.split(':').map(Number);
        d.setHours(h, min, 0, 0);
      }
      onQuickDate(d);
    }

    setSmartResult({ confidence: result.confidence });
    if (smartResultTimerRef.current) clearTimeout(smartResultTimerRef.current);
    smartResultTimerRef.current = setTimeout(() => {
      setSmartResult(null);
      smartResultTimerRef.current = null;
    }, 2600);
    setSmartInput('');
  }, [smartInput, accounts, categories, transactions, onTypeChange, onAmountChange, onCategoryChange, onAccountChange, onNoteChange, onQuickDate]);

  const AccountIcon = selectedAccount ? getIcon(selectedAccount.icon) : Wallet;

  return (
    <div className="page-root flex flex-col" style={{ minHeight: '100vh' }}>
      {/* 头部 */}
      <div className="safe-top px-4 pt-2 pb-2 flex items-center gap-3">
        {onBack && (
          <button onClick={onBack} className="icon-btn" aria-label={t('record.back')}>
            <ArrowLeft size={20} />
          </button>
        )}
        <h1 className="text-xl font-bold flex-1 truncate" style={{ color: 'var(--ink)' }}>
          {isEditMode ? t('record.titleEdit') : t('record.titleNew')}
        </h1>
        {/* 编辑模式：复制本条为新流水（时间重置为当前） */}
        {isEditMode && editTransaction && onCopyTransaction && (
          <button
            onClick={() => onCopyTransaction(editTransaction)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-button text-sm font-medium whitespace-nowrap active:opacity-80 transition-opacity"
            style={{ background: 'var(--paper-deep)', color: 'var(--ink)' }}
            aria-label={t('common.copyRecord')}
          >
            <Copy size={15} />
            <span>{t('common.copyRecord')}</span>
          </button>
        )}
      </div>

      <div className="flex-1 px-4 pb-36 space-y-2.5">
        {/* 智能记账（仅新增） */}
        {!isEditMode && (
          <div className="card p-3">
            <div className="flex items-center rounded-button px-3 py-2.5" style={{ background: 'var(--paper)' }}>
              <Sparkles size={16} className="mr-2 flex-shrink-0" style={{ color: 'var(--primary-ink)' }} />
              <input
                ref={smartInputRef}
                type="text"
                value={smartInput}
                onChange={(e) => setSmartInput(e.target.value)}
                onKeyPress={(e) => {
                  if (e.key === 'Enter') {
                    handleSmartSubmit();
                  }
                }}
                placeholder={t('record.smartPlaceholder')}
                className="flex-1 min-w-0 bg-transparent outline-none text-sm"
                style={{ color: 'var(--ink)' }}
              />
              <button
                onClick={handleSmartSubmit}
                disabled={!smartInput.trim()}
                className="ml-2 w-8 h-8 rounded-full flex items-center justify-center transition-all flex-shrink-0"
                style={smartInput.trim()
                  ? { background: 'var(--primary)', color: '#fff' }
                  : { background: 'var(--paper-deep)', color: 'var(--ink-2)' }}
              >
                <Check size={16} />
              </button>
            </div>
            {smartResult && (
              <div className="mt-2 flex items-center justify-center gap-1.5 animate-fade-in">
                <AiMascot level={mascotLevel} size={20} />
                <span className="text-xs" style={{ color: 'var(--primary)' }}>
                  {t('record.smartParsed')} · {t('record.smartConfidence', { value: Math.round(smartResult.confidence * 100) })}
                </span>
              </div>
            )}
          </div>
        )}

        {/* 支出/收入切换 */}
        <div className="seg">
          <button
            onClick={() => handleTypeChange('expense')}
            className="seg-item"
            style={type === 'expense'
              ? { background: 'var(--expense)', color: '#fff', fontWeight: 600, boxShadow: '0 4px 12px rgba(224,104,79,0.3)' }
              : undefined}
          >
            {t('record.expense')}
          </button>
          <button
            onClick={() => handleTypeChange('income')}
            className="seg-item"
            style={type === 'income'
              ? { background: 'var(--primary)', color: '#fff', fontWeight: 600, boxShadow: '0 4px 12px rgba(46,133,222,0.3)' }
              : undefined}
          >
            {t('record.income')}
          </button>
        </div>

        {/* 分类 */}
        <div className="card p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <p className="text-sm font-medium flex-shrink-0" style={{ color: 'var(--ink-2)' }}>{t('record.selectCategory')}</p>
            {orderedCategories.length > 8 && (
              <div className="relative flex-1 min-w-0 max-w-[150px]">
                <input
                  type="text"
                  value={categoryQuery}
                  onChange={(e) => setCategoryQuery(e.target.value)}
                  placeholder={t('record.searchCategory')}
                  className="w-full rounded-full px-3 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--paper)', color: 'var(--ink)' }}
                />
                {categoryQuery && (
                  <button
                    type="button"
                    onClick={() => setCategoryQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2"
                    aria-label={t('common.clear')}
                  >
                    <Circle size={12} style={{ color: 'var(--ink-2)' }} />
                  </button>
                )}
              </div>
            )}
          </div>
          {searchedCategories.length > 0 ? (
            <div className="grid grid-cols-4 gap-2">
              {searchedCategories.map((category) => (
                <CategoryCard
                  key={category.id}
                  category={category}
                  isSelected={categoryId === category.id}
                  isFrequent={frequentBadgeIds.has(category.id)}
                  frequentLabel={t('record.frequentBadge')}
                  onClick={() => {
                    // 手动选分类：记为"用户意图"，不再被备注记忆覆盖
                    categoryTouchedRef.current = true;
                    onCategoryChange(category.id);
                  }}
                />
              ))}
            </div>
          ) : (
            <p className="text-xs py-4 text-center" style={{ color: 'var(--ink-2)' }}>{t('record.categoryNoMatch')}</p>
          )}
          {hasCategoryError && (
            <p className="text-xs mt-3 text-center" style={{ color: 'var(--expense)' }}>{t('record.categoryRequired')}</p>
          )}
        </div>

        {/* 金额 */}
        <div className="card p-3.5">
          <div className="flex items-center px-2">
            <button
              type="button"
              onClick={() => setShowCurrencyPicker(true)}
              className="flex items-center gap-1 mr-2 flex-shrink-0 active:opacity-70 transition-opacity"
              aria-label={t('record.currency')}
            >
              <span
                className="text-3xl font-bold amount-num"
                style={{ color: hasAmountError ? 'var(--expense)' : 'var(--ink-2)' }}
              >
                {currencySymbol}
              </span>
              <span className="text-xs font-semibold" style={{ color: 'var(--ink-2)' }}>{currency}</span>
              <ChevronDown size={13} style={{ color: 'var(--ink-2)' }} />
            </button>
            <input
              type="text"
              inputMode="decimal"
              pattern="[0-9.]*"
              value={amount}
              onChange={(e) => onAmountChange(e.target.value)}
              placeholder="0.00"
              className="text-4xl font-bold bg-transparent outline-none flex-1 min-w-0 amount-num"
              style={{ color: hasAmountError ? 'var(--expense)' : 'var(--ink)' }}
              autoFocus={isEditMode}
            />
          </div>
          {hasAmountError && (
            <p className="text-xs mt-2 text-center" style={{ color: 'var(--expense)' }}>{t('record.amountInvalid')}</p>
          )}
          {/* 算式实时求值预览：输入 12+8 时显示 = 20 */}
          {!hasAmountError && calcResult !== null && (
            <p className="text-xs mt-2 text-right amount-num" style={{ color: 'var(--primary)' }}>
              = {formatCurrency(calcResult)}
            </p>
          )}
          {cnyPreview !== null && (
            <p className="text-xs mt-1.5 text-center truncate" style={{ color: 'var(--ink-2)' }}>
              {t('record.currencyConverted', {
                amount: formatCurrency(cnyPreview),
                code: currency,
                rate: getRate(currency),
              })}
            </p>
          )}
          {!isEditMode && frequentAmounts.length > 0 && (
            <div
              className="flex gap-2 mt-3 overflow-x-auto -mx-1 px-1 [&::-webkit-scrollbar]:hidden"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              {frequentAmounts.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => onAmountChange(value.toString())}
                  className="flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium card-press amount-num"
                  style={{ background: 'var(--paper)', color: 'var(--ink-2)', border: '1px solid var(--line)' }}
                >
                  {currencySymbol}{value}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 账户 / 日期 / 时间 / 备注 */}
        <div className="card overflow-hidden">
          <button onClick={onShowAccountPicker} className="w-full flex items-center gap-3 p-3.5 active:brightness-95">
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
              style={selectedAccount
                ? { backgroundColor: `${selectedAccount.color}30`, color: selectedAccount.color }
                : { background: hasAccountError ? 'var(--expense-soft)' : 'var(--primary-soft)', color: hasAccountError ? 'var(--expense)' : 'var(--primary)' }}
            >
              <AccountIcon size={19} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{t('record.account')}</p>
              <p className="text-sm font-semibold mt-0.5 truncate" style={{ color: selectedAccount ? 'var(--ink)' : 'var(--expense)' }}>
                {selectedAccount ? selectedAccount.name : t('record.selectAccount')}
              </p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          <button onClick={onShowDatePicker} className="w-full flex items-center gap-3 p-3.5 active:brightness-95" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'var(--paper-deep)', color: 'var(--primary)' }}>
              <Calendar size={19} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{t('record.date')}</p>
              <p className="text-sm font-semibold mt-0.5 truncate" style={{ color: 'var(--ink)' }}>
                {isToday() ? t('record.today') : formatDateTime(selectedDateTime.toISOString()).split(' ')[0]}
              </p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          {/* 昨天 / 前天快捷补账（编辑模式不展示） */}
          {!editTransaction && (
            <div className="flex items-center gap-2 px-3.5 py-2" style={{ borderTop: '1px solid var(--line)' }}>
              <span className="text-xs flex-shrink-0" style={{ color: 'var(--ink-2)' }}>{t('record.quickDateLabel')}</span>
              {[1, 2].map((daysAgo) => {
                const d = new Date();
                d.setDate(d.getDate() - daysAgo);
                return (
                  <button
                    key={daysAgo}
                    type="button"
                    onClick={() => onQuickDate(d)}
                    className="flex-shrink-0 px-2.5 py-1 rounded-full text-xs font-medium card-press active:scale-95 transition-transform"
                    style={{
                      background: isSameLocalDate(selectedDateTime, d) ? 'var(--primary-soft)' : 'var(--paper)',
                      color: isSameLocalDate(selectedDateTime, d) ? 'var(--primary-ink)' : 'var(--ink-2)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    {daysAgo === 1 ? t('record.yesterday') : t('record.twoDaysAgo')}
                  </button>
                );
              })}
            </div>
          )}

          <button onClick={onShowTimePicker} className="w-full flex items-center gap-3 p-3.5 active:brightness-95" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'var(--paper-deep)', color: 'var(--primary)' }}>
              <Clock size={19} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{t('record.time')}</p>
              <p className="text-sm font-semibold mt-0.5 truncate" style={{ color: 'var(--ink)' }}>
                {formatDateTime(selectedDateTime.toISOString()).split(' ')[1]}
              </p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          <div className="flex items-center gap-3 p-3.5" style={{ borderTop: '1px solid var(--line)' }}>
            <input
              type="text"
              value={note}
              onChange={(e) => onNoteChange(e.target.value)}
              placeholder={t('record.notePlaceholder')}
              className="flex-1 min-w-0 bg-transparent outline-none text-sm"
              style={{ color: 'var(--ink)' }}
            />
          </div>

          {/* 交易标签：最多 3 个，回车确认；聚焦时展示常用标签快捷添加 */}
          <div className="flex items-start gap-2 px-3.5 py-2.5" style={{ borderTop: '1px solid var(--line)' }}>
            <span className="text-xs flex-shrink-0 mt-2" style={{ color: 'var(--ink-2)' }}>
              {t('record.tagsLabel')}
            </span>
            <div className="flex-1 flex items-center gap-1.5 flex-wrap min-w-0">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary-ink)' }}
                >
                  {tag}
                  <button
                    type="button"
                    onClick={() => onTagsChange(tags.filter((x) => x !== tag))}
                    aria-label={t('common.delete')}
                    className="flex-shrink-0 active:scale-90"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
              {tags.length < 3 && (
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onFocus={() => setTagFocused(true)}
                  onBlur={() => {
                    setTagFocused(false);
                    if (tagInput.trim()) handleAddTag(tagInput);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag(tagInput);
                    } else if (e.key === 'Backspace' && !tagInput && tags.length > 0) {
                      onTagsChange(tags.slice(0, -1));
                    }
                  }}
                  maxLength={12}
                  placeholder={t('record.tagPlaceholder')}
                  className="flex-1 min-w-[5rem] bg-transparent outline-none text-xs"
                  style={{ color: 'var(--ink)' }}
                />
              )}
            </div>
          </div>

          {/* 常用标签快捷添加（历史使用频次排序，排除已选） */}
          {tagFocused && tagSuggestions.length > 0 && tags.length < 3 && (
            <div className="flex items-center gap-1.5 px-3.5 pb-2.5 flex-wrap">
              {tagSuggestions.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleAddTag(tag)}
                  className="px-2.5 py-1 rounded-full text-xs font-medium active:scale-95 transition-transform"
                  style={{ background: 'var(--paper)', color: 'var(--ink-2)', border: '1px solid var(--line)' }}
                >
                  + {tag}
                </button>
              ))}
            </div>
          )}

          {/* 备注联想（历史备注 chips，输入时出现，点击填入） */}
          {noteSuggestions.length > 0 && (
            <div className="flex items-center gap-2 px-3.5 py-2 flex-wrap" style={{ borderTop: '1px solid var(--line)' }}>
              {noteSuggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onNoteChange(s)}
                  className="flex-shrink-0 max-w-[10rem] truncate px-2.5 py-1 rounded-full text-xs font-medium active:scale-95 transition-transform"
                  style={{
                    background: 'var(--paper)',
                    color: 'var(--ink-2)',
                    border: '1px solid var(--line)',
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 底部固定保存按钮 */}
      <div
        className="fixed bottom-0 left-0 right-0 z-50 px-4 pt-3 safe-bottom"
        style={{ background: 'var(--card)', borderTop: '1px solid var(--line)' }}
      >
        <button
          onClick={() => {
            if (canSubmit) {
              onSubmit();
            }
          }}
          disabled={!canSubmit}
          className="btn-primary w-full text-base py-3.5"
        >
          {isEditMode ? t('record.saveEdit') : continueMode ? t('record.saveAndContinue') : t('record.confirm')}
        </button>
        {!isEditMode && (
          <button
            type="button"
            role="switch"
            aria-checked={continueMode}
            onClick={() => onContinueModeChange(!continueMode)}
            className="mt-2 w-full flex items-center justify-center gap-1.5 text-xs py-1"
            style={{ color: continueMode ? 'var(--primary)' : 'var(--ink-2)' }}
          >
            {continueMode ? <CheckCircle2 size={13} /> : <Circle size={13} />}
            {t('record.continueToggle')}
          </button>
        )}
      </div>

      <CurrencyPickerModal
        open={showCurrencyPicker}
        selected={currency}
        onClose={() => setShowCurrencyPicker(false)}
        onSelect={onCurrencyChange}
      />
    </div>
  );
};

export const Record = memo(RecordComponent);
