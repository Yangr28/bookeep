import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../store/useStore';
import { TransactionType, Category } from '../types';
import { Plus, X, Palette, Pencil } from 'lucide-react';
import { HsvColorPicker, HexColorInput } from 'react-colorful';
import { getIcon, CATEGORY_ICONS } from '../utils/iconMap';

// react-colorful v5.8 未导出 hsvToHex/hexToHsv，本地实现（s/v 均为 0-100）
const hsvToHex = ({ h, s, v }: { h: number; s: number; v: number }): string => {
  const sN = s / 100, vN = v / 100;
  const c = vN * sN;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = vN - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
};

const hexToHsv = (hex: string): { h: number; s: number; v: number } => {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : (d / max) * 100, v: max * 100 };
};

interface CategoriesProps {
  onViewCategoryDetail: (categoryId: string) => void;
  onColorPickerOpenChange?: (open: boolean) => void;
}

export const Categories = ({ onViewCategoryDetail, onColorPickerOpenChange }: CategoriesProps) => {
  const { t } = useTranslation();

  useEffect(() => {
    // 滚动位置由 App.tsx 统一管理
  }, []);

  const [showAddModal, setShowAddModal] = useState(false);
  // 非空表示正在编辑该分类（复用添加弹层，仅换标题与保存动作）
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const colorPickerRef = useRef<HTMLDivElement>(null);

  // 调色板开关时通知 App.tsx 禁用侧滑返回（拖动调色板不应误触返回）。
  // App.tsx 收到 colorPickerOpen=true 后会让 useSwipeBack 的 enabled=false，
  // 因此这里无需再在调色板容器上 stopPropagation —— 否则会反过来阻断
  // react-colorful 在 window 上注册的 touchmove 监听器，导致只能点击不能滑动。
  useEffect(() => {
    onColorPickerOpenChange?.(showColorPicker);
  }, [showColorPicker, onColorPickerOpenChange]);
  const [iconGroup, setIconGroup] = useState<string>('全部');
  const [newCategory, setNewCategory] = useState({
    name: '',
    type: 'expense' as TransactionType,
    icon: 'Circle',
    color: '#EF4444',
  });

  const categories = useStore((state) => state.categories);
  const transactions = useStore((state) => state.transactions);
  const addCategory = useStore((state) => state.addCategory);
  const updateCategory = useStore((state) => state.updateCategory);
  const deleteCategory = useStore((state) => state.deleteCategory);
  const restoreCategory = useStore((state) => state.restoreCategory);

  // 待确认删除的分类 / 刚删除可撤销的分类
  const [categoryToDelete, setCategoryToDelete] = useState<Category | null>(null);
  const [recentDeleted, setRecentDeleted] = useState<{ category: Category; index: number } | null>(null);

  // 撤销窗口 5 秒后自动消失
  useEffect(() => {
    if (!recentDeleted) return;
    const timer = setTimeout(() => setRecentDeleted(null), 5000);
    return () => clearTimeout(timer);
  }, [recentDeleted]);

  const recordCountOf = (categoryId: string) =>
    transactions.filter((t) => t.categoryId === categoryId).length;

  const confirmDeleteCategory = () => {
    if (!categoryToDelete) return;
    const index = categories.findIndex((c) => c.id === categoryToDelete.id);
    deleteCategory(categoryToDelete.id);
    setRecentDeleted({ category: categoryToDelete, index });
    setCategoryToDelete(null);
  };

  const handleUndoDelete = () => {
    if (!recentDeleted) return;
    restoreCategory(recentDeleted.category, recentDeleted.index);
    setRecentDeleted(null);
  };

  const incomeCategories = categories.filter((c) => c.type === 'income');
  const expenseCategories = categories.filter((c) => c.type === 'expense');

  // 图标分组展示
  const GROUP_KEY: Record<string, string> = {
    '全部': 'all',
    '收入': 'income',
    '餐饮': 'food',
    '交通': 'transport',
    '购物': 'shopping',
    '居住': 'housing',
    '生活': 'life',
    '娱乐': 'entertainment',
    '教育': 'education',
    '通讯': 'communication',
    '其他': 'other',
  };
  const iconGroups: { [key: string]: string[] } = {
    全部: CATEGORY_ICONS,
    收入: ['Wallet', 'TrendingUp', 'Briefcase', 'Gift', 'Award', 'Banknote', 'CreditCard', 'Landmark', 'PiggyBank', 'Coins', 'Receipt', 'FileText'],
    餐饮: ['UtensilsCrossed', 'Utensils', 'Coffee', 'Cake', 'Wine', 'IceCream'],
    交通: ['Car', 'Plane', 'Train', 'Bus', 'Bike', 'CarTaxiFront', 'Fuel', 'ParkingCircle'],
    购物: ['ShoppingBag', 'ShoppingCart', 'Shirt', 'Watch', 'Gem', 'Package'],
    居住: ['Home', 'Key', 'Paintbrush', 'Wrench', 'Lightbulb', 'Flame', 'Wifi'],
    生活: ['Baby', 'HeartPulse', 'Pill', 'Dumbbell', 'Scissors', 'PawPrint'],
    娱乐: ['Gamepad2', 'Film', 'Music', 'Headphones', 'Tv', 'Camera', 'Image', 'Palette', 'Brush'],
    教育: ['GraduationCap', 'BookOpen'],
    通讯: ['Phone', 'Laptop', 'MessageCircle'],
    其他: ['Heart', 'Star', 'Bell', 'Calendar', 'Globe', 'Users', 'Flag', 'Circle', 'MoreHorizontal'],
  };
  const currentIconList = iconGroups[iconGroup] || CATEGORY_ICONS;

  // 预设推荐色（常用 17 色）
  const presetColors = [
    '#EF4444', '#F97316', '#F59E0B', '#EAB308', '#84CC16', '#22C55E',
    '#10B981', '#14B8A6', '#06B6D4', '#0EA5E9', '#3B82F6', '#6366F1',
    '#8B5CF6', '#A855F7', '#D946EF', '#EC4899', '#F43F5E',
  ];

  const resetForm = () => {
    setShowAddModal(false);
    setEditingCategory(null);
    setIconGroup('全部');
    setShowColorPicker(false);
    setNewCategory({
      name: '',
      type: 'expense',
      icon: 'Circle',
      color: '#EF4444',
    });
  };

  const handleSaveCategory = () => {
    const name = newCategory.name.trim();
    if (!name) return;
    if (editingCategory) {
      // 只改分类本身；历史记录只存 categoryId，展示时会自动用新图标
      updateCategory(editingCategory.id, { name, icon: newCategory.icon, color: newCategory.color });
    } else {
      addCategory({ ...newCategory, name });
    }
    resetForm();
  };

  const handleEditCategory = (category: Category) => {
    setEditingCategory(category);
    setNewCategory({
      name: category.name,
      type: category.type,
      icon: category.icon,
      color: category.color,
    });
    setIconGroup('全部');
    setShowColorPicker(false);
    setShowAddModal(true);
  };

  return (
    <div className="page-root pb-nav">
      {/* 页头 */}
      <div className="safe-top px-4 pt-2 pb-1 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="page-title">{t('categories.title')}</h1>
          <p className="page-subtitle">{t('categories.subtitle')}</p>
        </div>
      </div>

      <div className="px-4 mt-4">
        {/* 支出分类 */}
        <div className="card p-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="section-title mb-0 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: 'var(--expense)' }} />
              {t('categories.expenseTitle')}
            </h2>
            <button
              onClick={() => {
                setNewCategory((prev) => ({ ...prev, type: 'expense' }));
                setEditingCategory(null);
                setShowAddModal(true);
              }}
              className="icon-btn w-9 h-9"
              aria-label={t('categories.addExpense')}
            >
              <Plus size={18} />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {expenseCategories.map((category, i) => {
              const IconComponent = getIcon(category.icon);
              return (
                <button
                  key={category.id}
                  onClick={() => onViewCategoryDetail(category.id)}
                  className="flex flex-col items-center p-3 rounded-button relative group min-h-[80px] transition-colors active:scale-95 animate-stagger-in"
                  style={{ background: 'var(--paper)', animationDelay: `${Math.min(i * 40, 400)}ms` }}
                >
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setCategoryToDelete(category);
                    }}
                    className="absolute -top-1 -right-1 w-6 h-6 flex items-center justify-center rounded-full opacity-0 group-hover:opacity-100 transition-opacity z-10"
                    style={{ background: 'var(--expense)', color: '#fff' }}
                    aria-label={t('categories.deleteCategory')}
                  >
                    <X size={12} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleEditCategory(category);
                    }}
                    className="absolute top-1 left-1 w-6 h-6 flex items-center justify-center rounded-full z-10"
                    style={{ background: 'var(--card-solid)', color: 'var(--ink-2)', border: '1px solid var(--line)' }}
                    aria-label={t('categories.editCategory')}
                  >
                    <Pencil size={11} />
                  </button>
                  <div
                    className="p-3 rounded-full mb-2"
                    style={{ backgroundColor: `${category.color}15` }}
                  >
                    <IconComponent size={22} style={{ color: category.color }} />
                  </div>
                  <span className="text-xs font-medium text-center leading-tight max-w-[60px] truncate" style={{ color: 'var(--ink)' }}>
                    {category.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 收入分类 */}
        <div className="card p-4 mt-3">
          <div className="flex items-center justify-between mb-4">
            <h2 className="section-title mb-0 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: 'var(--primary)' }} />
              {t('categories.incomeTitle')}
            </h2>
            <button
              onClick={() => {
                setNewCategory((prev) => ({ ...prev, type: 'income' }));
                setEditingCategory(null);
                setShowAddModal(true);
              }}
              className="icon-btn w-9 h-9"
              aria-label={t('categories.addIncome')}
            >
              <Plus size={18} />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {incomeCategories.map((category, i) => {
              const IconComponent = getIcon(category.icon);
              return (
                <button
                  key={category.id}
                  onClick={() => onViewCategoryDetail(category.id)}
                  className="flex flex-col items-center p-3 rounded-button relative group min-h-[80px] transition-colors active:scale-95 animate-stagger-in"
                  style={{ background: 'var(--paper)', animationDelay: `${Math.min(i * 40, 400)}ms` }}
                >
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setCategoryToDelete(category);
                    }}
                    className="absolute -top-1 -right-1 w-6 h-6 flex items-center justify-center rounded-full opacity-0 group-hover:opacity-100 transition-opacity z-10"
                    style={{ background: 'var(--expense)', color: '#fff' }}
                    aria-label={t('categories.deleteCategory')}
                  >
                    <X size={12} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleEditCategory(category);
                    }}
                    className="absolute top-1 left-1 w-6 h-6 flex items-center justify-center rounded-full z-10"
                    style={{ background: 'var(--card-solid)', color: 'var(--ink-2)', border: '1px solid var(--line)' }}
                    aria-label={t('categories.editCategory')}
                  >
                    <Pencil size={11} />
                  </button>
                  <div
                    className="p-3 rounded-full mb-2"
                    style={{ backgroundColor: `${category.color}15` }}
                  >
                    <IconComponent size={22} style={{ color: category.color }} />
                  </div>
                  <span className="text-xs font-medium text-center leading-tight max-w-[60px] truncate" style={{ color: 'var(--ink)' }}>
                    {category.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 添加 / 编辑分类底部弹层 */}
      {showAddModal && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={resetForm}
        >
          <div
            className="sheet w-full max-w-md max-h-[85vh] overflow-y-auto animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="sticky top-0 z-10 px-5 py-4 flex items-center justify-between"
              style={{ background: 'var(--card)', borderBottom: '1px solid var(--line)' }}
            >
              <h2 className="text-lg font-semibold" style={{ color: 'var(--ink)' }}>
                {editingCategory ? t('categories.editTitle') : t('categories.addTitle')}
              </h2>
              <button
                onClick={resetForm}
                className="icon-btn w-9 h-9"
                aria-label={t('categories.close')}
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 pb-6 space-y-3">
              <div>
                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--ink)' }}>{t('categories.nameLabel')}</label>
                <input
                  type="text"
                  value={newCategory.name}
                  onChange={(e) => setNewCategory((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder={t('categories.namePlaceholder')}
                  maxLength={10}
                  className="input-field"
                />
              </div>

              {/* 图标选择 - 带分组标签 */}
              <div>
                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--ink)' }}>{t('categories.iconLabel')}</label>
                <div className="flex gap-1.5 mb-3 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-thin">
                  {Object.keys(iconGroups).map((group) => (
                    <button
                      key={group}
                      onClick={() => setIconGroup(group)}
                      className="px-3 py-1 text-xs rounded-full whitespace-nowrap transition-colors"
                      style={
                        iconGroup === group
                          ? { background: 'var(--primary)', color: '#fff' }
                          : { background: 'var(--paper)', color: 'var(--ink-2)' }
                      }
                    >
                      {t('categories.groups.' + (GROUP_KEY[group] ?? 'other'))}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-6 gap-2">
                  {currentIconList.map((icon) => {
                    const IconComponent = getIcon(icon);
                    const selected = newCategory.icon === icon;
                    return (
                      <button
                        key={icon}
                        onClick={() => setNewCategory((prev) => ({ ...prev, icon }))}
                        className="p-2.5 rounded-button transition-all flex items-center justify-center border-2"
                        style={
                          selected
                            ? { background: 'var(--primary-soft)', borderColor: 'var(--primary)', color: 'var(--primary)', transform: 'scale(1.05)' }
                            : { background: 'var(--paper)', borderColor: 'transparent', color: 'var(--ink-2)' }
                        }
                      >
                        <IconComponent size={20} />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 颜色选择 - 推荐色 + 无极调色板 */}
              <div>
                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--ink)' }}>{t('categories.colorLabel')}</label>
                <div className="flex flex-wrap gap-2">
                  {presetColors.map((color) => {
                    const selected = newCategory.color === color;
                    return (
                      <button
                        key={color}
                        onClick={() => setNewCategory((prev) => ({ ...prev, color }))}
                        className="w-10 h-10 rounded-full transition-transform active:scale-95"
                        style={{
                          backgroundColor: color,
                          outline: selected ? '2px solid var(--ink)' : 'none',
                          outlineOffset: 2,
                          transform: selected ? 'scale(1.1)' : undefined,
                        }}
                        aria-label={t('categories.colorOption', { color })}
                      />
                    );
                  })}
                  <button
                    onClick={() => setShowColorPicker(!showColorPicker)}
                    className="w-10 h-10 rounded-full border-2 flex items-center justify-center transition-transform active:scale-95 relative"
                    style={{
                      borderColor: showColorPicker ? 'var(--primary)' : 'var(--line)',
                      background: showColorPicker ? 'var(--primary-soft)' : 'transparent',
                    }}
                    aria-label={t('categories.customColor')}
                  >
                    <Palette size={16} style={{ color: showColorPicker ? 'var(--primary)' : 'var(--ink-2)' }} />
                  </button>
                </div>

                {/* HSV 无极调色板 */}
                {showColorPicker && (
                  <div ref={colorPickerRef} className="mt-4 p-4 rounded-button animate-fade-in" style={{ background: 'var(--paper)' }}>
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-sm font-medium" style={{ color: 'var(--ink)' }}>{t('categories.colorPicker')}</p>
                      <div
                        className="w-8 h-8 rounded-full border-2 shadow"
                        style={{ backgroundColor: newCategory.color, borderColor: 'var(--card)' }}
                      />
                    </div>
                    {/* 主调色板（HSV 无极）：color 用 {h,s,v} 对象，onChange 转回 HEX 存储，保证实时预览 */}
                    <HsvColorPicker
                      color={/^#[0-9A-Fa-f]{6}$/.test(newCategory.color) ? hexToHsv(newCategory.color) : { h: 0, s: 80, v: 90 }}
                      onChange={(hsv) => setNewCategory((prev) => ({ ...prev, color: hsvToHex(hsv).toUpperCase() }))}
                      className="color-picker"
                    />
                    {/* HEX 输入 */}
                    <div className="flex items-center gap-2 mt-3">
                      <span className="text-xs" style={{ color: 'var(--ink-2)' }}>HEX</span>
                      <HexColorInput
                        color={newCategory.color}
                        onChange={(color) => {
                          const clean = color.startsWith('#') ? color : '#' + color;
                          if (/^#[0-9A-Fa-f]{0,6}$/.test(clean)) {
                            setNewCategory((prev) => ({ ...prev, color: clean.toUpperCase() }));
                          }
                        }}
                        className="input-field flex-1 uppercase font-mono"
                        placeholder="#RRGGBB"
                      />
                    </div>
                  </div>
                )}
              </div>

              <button
                onClick={handleSaveCategory}
                disabled={!newCategory.name.trim()}
                className="btn-primary w-full mt-2"
              >
                {editingCategory ? t('categories.saveEdit') : t('categories.addTitle')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 删除确认弹窗 */}
      {categoryToDelete && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={() => setCategoryToDelete(null)}
        >
          <div
            className="card w-full max-w-sm p-5 animate-bounce-in"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold" style={{ color: 'var(--ink)' }}>{t('categories.deleteCategory')}</h3>
            <p className="mt-3 text-sm" style={{ color: 'var(--ink-2)' }}>
              {t('categories.deleteConfirm', { name: categoryToDelete.name })}
            </p>
            <p className="text-sm mt-2" style={{ color: 'var(--expense)' }}>
              {t('categories.deleteWarning', { count: recordCountOf(categoryToDelete.id), unclassified: t('categories.unclassified') })}
            </p>
            <div className="flex gap-3 mt-4">
              <button
                onClick={() => setCategoryToDelete(null)}
                className="btn-ghost flex-1"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmDeleteCategory}
                className="btn-danger flex-1"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 撤销提示 */}
      {recentDeleted && (
        <div className="fixed inset-x-0 bottom-24 z-[95] flex justify-center px-4 pointer-events-none">
          <div
            className="pl-5 pr-2 py-2.5 rounded-full flex items-center gap-3 animate-slide-up pointer-events-auto"
            style={{ background: 'var(--ink)', color: 'var(--paper)', boxShadow: 'var(--shadow-card-hover)' }}
          >
            <span className="text-sm whitespace-nowrap">{t('categories.deletedToast', { name: recentDeleted.category.name })}</span>
            <button
              onClick={handleUndoDelete}
              className="px-4 py-1.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap"
              style={{ background: 'rgba(255,255,255,0.18)', color: '#fff' }}
            >
              {t('categories.undo')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
