import { useState, useRef, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Transaction } from '../types';
import { useStore } from '../store/useStore';
import { formatCurrencyShort, formatDateTime } from '../utils/format';
import { Trash2, Edit3, Check } from 'lucide-react';
import { getIcon } from '../utils/iconMap';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { getCurrencySymbol } from '../utils/currency';

interface TransactionCardProps {
  transaction: Transaction;
  onDelete?: () => void;
  onEdit?: () => void;
  /** 点击卡片（非多选模式）时触发，用于打开记录操作菜单 */
  onPress?: () => void;
  disabled?: boolean;
  /** 多选模式：禁用滑动/编辑，整卡点击切换选中，左侧显示勾选圈 */
  selectMode?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
}

const TransactionCardComponent = ({ transaction, onDelete, onEdit, onPress, disabled, selectMode = false, selected = false, onToggleSelect }: TransactionCardProps) => {
  const { t } = useTranslation();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [translateX, setTranslateX] = useState(0);
  const startX = useRef(0);
  const startY = useRef(0);
  const currentX = useRef(0);
  const axis = useRef<'x' | 'y' | null>(null);
  // 侧滑过程中不触发点击，避免滑动结束误开操作菜单
  const moved = useRef(false);

  // 多选模式下禁用滑动手势
  const gestureDisabled = disabled || selectMode;

  const handleDelete = () => setShowDeleteConfirm(true);
  const confirmDelete = () => { onDelete?.(); setShowDeleteConfirm(false); };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (gestureDisabled) return;
    startX.current = e.touches[0].clientX;
    startY.current = e.touches[0].clientY;
    currentX.current = translateX;
    axis.current = null;
    moved.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (gestureDisabled) return;
    const dx = e.touches[0].clientX - startX.current;
    const dy = e.touches[0].clientY - startY.current;
    if (!axis.current) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { axis.current = 'y'; }
      else if (Math.abs(dx) > 8) { axis.current = 'x'; }
    }
    if (axis.current !== 'x') return;
    moved.current = true;
    let newTranslate = currentX.current + dx;
    newTranslate = Math.max(-64, Math.min(64, newTranslate));
    setTranslateX(newTranslate);
  };

  const handleTouchEnd = () => {
    if (gestureDisabled) return;
    if (translateX > 40) { setTranslateX(64); }
    else if (translateX < -40) { setTranslateX(-64); }
    else { setTranslateX(0); }
    axis.current = null;
  };

  const category = useStore((state) => state.getCategoryById(transaction.categoryId));
  const account = useStore((state) => state.getAccountById(transaction.accountId));
  const allTransactions = useStore((state) => state.transactions);
  const IconComponent = getIcon(category?.icon || 'Circle');
  const isIncome = transaction.type === 'income';
  const amountColor = isIncome ? 'var(--primary)' : 'var(--expense)';

  // 原支出卡片：反查有多少退款收入关联到它
  const linkedRefunds = isIncome
    ? []
    : allTransactions.filter((x) => x.linkedTransactionId === transaction.id);
  const refundTotal = linkedRefunds.reduce((sum, x) => sum + x.amount, 0);
  const hasRefund = refundTotal > 0;

  return (
    <div className="relative overflow-hidden rounded-card mb-1.5">
      {!selectMode && (
        <div className="absolute inset-0 flex items-center">
          <div className="absolute right-0 top-0 bottom-0 flex items-center justify-center w-16" style={{ background: 'var(--expense)' }}>
            <button onClick={(e) => { e.stopPropagation(); handleDelete(); setTranslateX(0); }} className="w-full h-full flex flex-col items-center justify-center gap-1 text-white" aria-label={t('common.delete')}>
              <Trash2 size={20} />
              <span className="text-xs">{t('common.delete')}</span>
            </button>
          </div>
          <div className="absolute left-0 top-0 bottom-0 flex items-center justify-center w-16" style={{ background: 'var(--primary)' }}>
            <button onClick={(e) => { e.stopPropagation(); onEdit?.(); setTranslateX(0); }} className="w-full h-full flex flex-col items-center justify-center gap-1 text-white" aria-label={t('common.edit')}>
              <Edit3 size={20} />
              <span className="text-xs">{t('common.edit')}</span>
            </button>
          </div>
        </div>
      )}
      <div
        role={selectMode ? 'button' : onPress ? 'button' : undefined}
        aria-pressed={selectMode ? selected : undefined}
        onClick={
          selectMode
            ? onToggleSelect
            : onPress
              ? () => {
                  // 侧滑已展开时先收起，本次点击不打开菜单
                  if (translateX !== 0) { setTranslateX(0); return; }
                  if (moved.current) return;
                  onPress();
                }
              : undefined
        }
        className={`relative p-2.5 transition-transform duration-200 ease-out ${selectMode ? 'cursor-pointer active:opacity-80' : ''}`}
        style={{
          transform: `translateX(${selectMode ? 0 : translateX}px)`,
          // 侧滑操作按钮在本层正下方，必须用不透明面，否则编辑/删除会透过玻璃卡面叠在图标与金额上
          background: 'var(--card-solid)',
          boxShadow: selected ? '0 0 0 2px var(--primary), var(--shadow-card)' : 'var(--shadow-card)',
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <div className="flex items-center gap-3">
          {selectMode && (
            <div
              className="w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 border-2 transition-colors"
              style={{
                borderColor: selected ? 'var(--primary)' : 'var(--ink-2)',
                background: selected ? 'var(--primary)' : 'transparent',
              }}
            >
              {selected && <Check size={12} color="#fff" strokeWidth={3} />}
            </div>
          )}
          <div className="p-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: category ? `${category.color}30` : 'var(--paper-deep)' }}>
            <IconComponent size={20} style={{ color: category?.color || 'var(--ink-2)' }} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="font-medium truncate" style={{ color: 'var(--ink)' }}>{category?.name || t('common.unclassified')}</p>
                {/* 收支账户：小胶囊标注该笔记录从哪个账户进出 */}
                {account && (
                  <span
                    className="flex items-center gap-1 flex-shrink-0 max-w-[7.5rem] pl-1.5 pr-2 py-0.5 rounded-full text-[11px]"
                    style={{ background: 'var(--paper)', color: 'var(--ink-2)', border: '1px solid var(--line)' }}
                    title={account.name}
                  >
                    <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: account.color }} />
                    <span className="truncate">{account.name}</span>
                  </span>
                )}
              </div>
              <span className="font-semibold amount-num flex-shrink-0 ml-1 truncate" style={{ color: amountColor }}>
                {isIncome ? '+' : '-'}
                {formatCurrencyShort(hasRefund ? Math.max(0, transaction.amount - refundTotal) : transaction.amount)}
                {hasRefund && (
                  <span className="text-xs font-normal ml-1.5" style={{ color: 'var(--primary)' }}>
                    ({t('allRecords.refundAmountShort', { amount: formatCurrencyShort(refundTotal) })})
                  </span>
                )}
                {transaction.currency && transaction.currency !== 'CNY' && transaction.originalAmount !== undefined && !hasRefund && (
                  <span className="text-xs font-normal ml-1" style={{ color: 'var(--ink-2)' }}>({getCurrencySymbol(transaction.currency)}{transaction.originalAmount})</span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              {transaction.note && <p className="text-xs truncate flex-1 min-w-0" style={{ color: 'var(--ink-2)' }}>{transaction.note}</p>}
              {/* 已关联原支出的退款收入，标一个「退款」角标 */}
              {!!transaction.linkedTransactionId && (
                <span
                  className="text-xs flex-shrink-0 px-1.5 py-0.5 rounded-full"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary-ink)' }}
                >
                  {t('allRecords.refundBadge')}
                </span>
              )}
              {/* 标签：跨分类的灵活归类，随备注行展示 */}
              {!!transaction.tags?.length && (
                <span
                  className="text-xs flex-shrink-0 max-w-[7rem] truncate"
                  style={{ color: 'var(--primary)' }}
                  title={transaction.tags.map((tag) => `#${tag}`).join(' ')}
                >
                  {transaction.tags.map((tag) => `#${tag}`).join(' ')}
                </span>
              )}
              <span className="text-xs amount-num flex-shrink-0 whitespace-nowrap" style={{ color: 'var(--ink-2)' }}>{formatDateTime(transaction.createdAt)}</span>
            </div>
          </div>
        </div>
      </div>
      <DeleteConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={confirmDelete}
        title={t('common.deleteTransactionTitle')}
        itemName={`${isIncome ? t('common.income') : t('common.expense')} ¥${transaction.amount}`}
      />
    </div>
  );
};

export const TransactionCard = memo(TransactionCardComponent);
