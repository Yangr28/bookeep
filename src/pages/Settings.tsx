import { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useStore } from '../store/useStore';
import { ALWAYS_VISIBLE_CARDS } from '../store/preferencesSlice';
import {
  exportData,
  downloadExportFile,
  parseImportData,
  loadBackupRecords,
  saveBackupRecord,
  deleteBackupRecord,
  readBackupFile,
  BackupPasswordRequiredError,
  type BackupRecord,
} from '../utils/export';
import { getLocalVersions, compareVersions } from '../utils/update';
import { AppLock, isAppLockEnabled, disableAppLock } from '../components/AppLock';
import { exportToExcel } from '../utils/exportExcel';
import { decryptBackupText, isEncryptedBackup, BackupDecryptError } from '../utils/backupCrypto';
import { getModelProgress, resetModel, ensureBootstrapped } from '../utils/learnedModel';
import { AiMascot } from '../components/AiMascot';

import type { UpdateFlowState } from '../hooks/useUpdateCheck';
import {
  ArrowLeft,
  Download,
  Upload,
  Info,
  HelpCircle,
  Shield,
  ShieldCheck,
  Lock,
  FileSpreadsheet,
  Sun,
  Moon,
  X,
  RefreshCw,
  RotateCcw,
  Loader2,
  AlertCircle,
  Tags,
  ChevronRight,
  Trash2,
  FileText,
  History,
  CheckCircle2,
  Scale,
  LayoutGrid,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';

interface SettingsProps {
  /** 以 tab 形式渲染（/profile「我的」）：标题改为「我的」、无返回键、底部 pb-nav */
  isTab?: boolean;
  onBack?: () => void;
  theme: 'light' | 'dark';
  isDark: boolean;
  onToggleTheme: () => void;
  onCheckUpdate: () => void;
  /** 跳转到分类管理页 */
  onGoToCategories?: () => void;
  /** 手动回退到指定历史热更新版本 */
  onRollback?: (targetVersion: string) => void;
  /** 回退流程状态（与更新流程共用） */
  rollbackFlow?: UpdateFlowState;
}

const GITHUB_REPO = (import.meta.env.VITE_GITHUB_REPO as string | undefined)?.trim();

/** 从 GitHub Releases 拉取的更新日志条目 */
interface FetchedRelease {
  version: string;
  date: string;
  notes: string[];
  /** 是否附带热更新包（dist_v*.zip），可作为回退目标 */
  hasHotPackage: boolean;
}

export const Settings = ({ isTab = false, onBack, isDark, onToggleTheme, onCheckUpdate, onGoToCategories, onRollback, rollbackFlow }: SettingsProps) => {
  const { t } = useTranslation();
  const language = useStore((s) => s.language);
  const setLanguage = useStore((s) => s.setLanguage);
  const [showChangelog, setShowChangelog] = useState(false);
  // 回退目标版本（在更新日志内联触发）；null 表示弹窗关闭
  const [rollbackVersion, setRollbackVersion] = useState<string | null>(null);
  // 本次回退是否已点击「确认回退」开始下载（区分确认态与流程进度态）
  const [rollbackStarted, setRollbackStarted] = useState(false);
  const [subPage, setSubPage] = useState<'help' | 'privacy' | 'backups' | 'home' | null>(null);
  // 应用锁：setup 设置新密码 | disable 验证后关闭
  const [lockModal, setLockModal] = useState<'setup' | 'disable' | null>(null);
  const [lockEnabled, setLockEnabled] = useState(isAppLockEnabled());
  const [excelExporting, setExcelExporting] = useState(false);
  // Excel 导出：分类选择弹层与所选分类
  const [showExcelPicker, setShowExcelPicker] = useState(false);
  const [excelCategoryIds, setExcelCategoryIds] = useState<string[]>([]);
  const [nativeVersion, setNativeVersion] = useState('');
  const [hotVersion, setHotVersion] = useState('');

  /** 操作反馈弹窗（替代 alert） */
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; title: string; message: string } | null>(null);
  const showToast = useCallback((type: 'success' | 'error' | 'info', title: string, message: string) => {
    setToast({ type, title, message });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  /** 本地学习模型进度（打开设置页时读取一次） */
  const [modelStats, setModelStats] = useState(() => getModelProgress());
  const handleResetModel = useCallback(() => {
    resetModel();
    setModelStats(getModelProgress());
    showToast('info', t('settings.data.learn.resetTitle'), t('settings.data.learn.resetMessage'));
  }, [showToast, t]);

  /** 导入确认弹窗（覆盖当前数据） */
  const [importConfirm, setImportConfirm] = useState<{ data: ReturnType<typeof parseImportData> } | null>(null);
  // 导出加密选项弹窗
  const [showExportEncrypt, setShowExportEncrypt] = useState(false);
  const [encryptPassword, setEncryptPassword] = useState('');
  const [encryptPwError, setEncryptPwError] = useState('');
  // 加密备份密码弹窗（导入文件 / 应用内恢复共用）
  const [pwPrompt, setPwPrompt] = useState<
    { kind: 'import'; text: string } | { kind: 'restore'; record: BackupRecord } | null
  >(null);
  const [pwInput, setPwInput] = useState('');
  const [pwError, setPwError] = useState('');
  /** 备份管理：备份列表 */
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const refreshBackups = useCallback(() => setBackups(loadBackupRecords()), []);
  useEffect(() => {
    refreshBackups();
  }, [refreshBackups]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const transactions = useStore((state) => state.transactions);
  const accounts = useStore((state) => state.accounts);
  const categories = useStore((state) => state.categories);
  const transfers = useStore((state) => state.transfers);
  const recurringRecords = useStore((state) => state.recurringRecords);
  const templates = useStore((state) => state.templates);
  const budgets = useStore((state) => state.budgets);
  const fixedDeposits = useStore((state) => state.fixedDeposits);
  const loans = useStore((state) => state.loans);
  const setTransactions = useStore((state) => state.setTransactions);
  const setAccounts = useStore((state) => state.setAccounts);
  const setCategories = useStore((state) => state.setCategories);
  const setTransfers = useStore((state) => state.setTransfers);
  const setRecurringRecords = useStore((state) => state.setRecurringRecords);
  const setTemplates = useStore((state) => state.setTemplates);
  const setBudgets = useStore((state) => state.setBudgets);
  const setFixedDeposits = useStore((state) => state.setFixedDeposits);
  const setLoans = useStore((state) => state.setLoans);
  const homeCards = useStore((state) => state.homeCards);
  const toggleHomeCard = useStore((state) => state.toggleHomeCard);
  const moveHomeCard = useStore((state) => state.moveHomeCard);
  const setHomeCardLayout = useStore((state) => state.setHomeCardLayout);
  const getAccountReconciliation = useStore((state) => state.getAccountReconciliation);
  const recalculateAllBalances = useStore((state) => state.recalculateAllBalances);
  /** 余额与流水对不上的账户数 */
  const mismatchCount = accounts.filter((a) => Math.abs(getAccountReconciliation(a.id).diff) >= 0.005).length;

  /** 按流水重算所有账户余额 */
  const handleRecalculate = () => {
    const changed = recalculateAllBalances();
    if (changed > 0) {
      showToast('success', t('settings.toast.recalcDoneTitle'), t('settings.toast.recalcDoneMessage', { count: changed }));
    } else {
      showToast('success', t('settings.toast.balancedTitle'), t('settings.toast.balancedMessage'));
    }
  };

  const handleExport = () => {
    // 先弹加密选项：可留空导出明文，或输入密码生成加密备份
    setEncryptPassword('');
    setEncryptPwError('');
    setShowExportEncrypt(true);
  };

  const confirmExport = async () => {
    setShowExportEncrypt(false);
    const password = encryptPassword.trim() || undefined;
    if (password && password.length < 4) return; // 按钮已禁用，防御性兜底
    try {
      const data = exportData({ transactions, accounts, categories, transfers, recurringRecords, templates, budgets, fixedDeposits, loans });
      const { uri, fileName } = await downloadExportFile(data, password);

      // 保存备份记录到应用内
      saveBackupRecord({
        id: `${Date.now()}`,
        fileName,
        fileUri: uri,
        exportTime: data.exportTime,
        stats: {
          transactions: transactions.length,
          accounts: accounts.length,
          categories: categories.length,
          transfers: transfers.length,
          recurringRecords: recurringRecords.length,
          templates: templates.length,
          budgets: budgets.length,
          fixedDeposits: fixedDeposits.length,
          loans: loans.length,
        },
      });
      refreshBackups();

      showToast('success', t('settings.toast.exportSuccessTitle'), t('settings.toast.exportSuccessMessage'));
    } catch (error) {
      console.error('Export error:', error);
      showToast('error', t('settings.toast.exportFailedTitle'), t('settings.toast.exportFailedMessage'));
    }
  };

  const handleExportExcel = async (categoryIds: string[]) => {
    if (excelExporting) return;
    if (categoryIds.length === 0) return;
    setShowExcelPicker(false);
    setExcelExporting(true);
    try {
      // 全选时保留完整流水与转账；只选部分分类时仅导出这些分类的收支，转账不含分类故不导出
      const selected = new Set(categoryIds);
      const allSelected = categoryIds.length === categories.length;
      await exportToExcel({
        transactions: allSelected ? transactions : transactions.filter((tx) => selected.has(tx.categoryId)),
        transfers: allSelected ? transfers : [],
        accounts,
        categories,
      });
      showToast('success', t('settings.toast.excelSuccessTitle'), t('settings.toast.excelSuccessMessage'));
    } catch (error) {
      console.error('Excel export error:', error);
      showToast('error', t('settings.toast.excelFailedTitle'), t('settings.toast.excelFailedMessage'));
    } finally {
      setExcelExporting(false);
    }
  };

  const handleImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const jsonString = event.target?.result as string;
          // 加密备份：先要求输入密码解密，再进入确认流程
          if (isEncryptedBackup(jsonString)) {
            setPwInput('');
            setPwError('');
            setPwPrompt({ kind: 'import', text: jsonString });
            return;
          }
          const imported = parseImportData(jsonString);
          // 弹出确认覆盖弹窗
          setImportConfirm({ data: imported });
        } catch (err) {
          showToast('error', t('settings.toast.importFailedTitle'), err instanceof Error ? err.message : t('settings.toast.invalidFile'));
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };

  /** 密码弹窗提交：解密并进入导入确认，或直接恢复备份 */
  const submitPwPrompt = async () => {
    if (!pwPrompt || !pwInput) return;
    try {
      if (pwPrompt.kind === 'import') {
        const plain = await decryptBackupText(pwPrompt.text, pwInput);
        const imported = parseImportData(plain);
        setPwPrompt(null);
        setImportConfirm({ data: imported });
      } else {
        const imported = await readBackupFile(pwPrompt.record, pwInput);
        applyImported(imported);
        setPwPrompt(null);
        showToast('success', t('settings.toast.restoreSuccessTitle'), t('settings.toast.restoreSuccessMessage', { name: pwPrompt.record.fileName }));
      }
      setPwInput('');
      setPwError('');
    } catch (err) {
      setPwError(err instanceof BackupDecryptError ? t('settings.data.backupPw.wrongPw') : t('settings.data.backupPw.failed'));
    }
  };

  /** 将导入数据写入应用状态（导入确认 / 备份恢复共用） */
  const applyImported = (imported: ReturnType<typeof parseImportData>) => {
    setTransactions(imported.transactions);
    setAccounts(imported.accounts);
    setCategories(imported.categories);
    setTransfers(imported.transfers);
    setRecurringRecords(imported.recurringRecords);
    setTemplates(imported.templates);
    setBudgets(imported.budgets);
    setFixedDeposits(imported.fixedDeposits);
    setLoans(imported.loans);
    // 导入覆盖数据后重建学习模型：清空旧习惯，用新数据冷启动训练
    resetModel();
    ensureBootstrapped(imported.transactions);
    setModelStats(getModelProgress());
  };

  /** 确认导入：覆盖当前数据 */
  const confirmImport = () => {
    if (!importConfirm) return;
    const imported = importConfirm.data;
    applyImported(imported);

    setImportConfirm(null);
    showToast(
      'success',
      t('settings.toast.importSuccessTitle'),
      t('settings.toast.importSuccessMessage', {
        transactions: imported.transactions.length,
        accounts: imported.accounts.length,
        categories: imported.categories.length,
      }),
    );
  };

  /** 从备份记录恢复 */
  const handleRestoreBackup = async (record: BackupRecord) => {
    try {
      const imported = await readBackupFile(record);
      applyImported(imported);

      showToast('success', t('settings.toast.restoreSuccessTitle'), t('settings.toast.restoreSuccessMessage', { name: record.fileName }));
    } catch (err) {
      if (err instanceof BackupPasswordRequiredError) {
        // 加密备份：先输入密码再恢复
        setPwInput('');
        setPwError('');
        setPwPrompt({ kind: 'restore', record });
        return;
      }
      showToast('error', t('settings.toast.restoreFailedTitle'), err instanceof Error ? err.message : t('settings.toast.fileMissing'));
    }
  };

  /** 删除备份记录（及文件） */
  const handleDeleteBackup = async (record: BackupRecord) => {
    try {
      await deleteBackupRecord(record.id, true);
      refreshBackups();
      showToast('success', t('settings.toast.deletedTitle'), t('settings.toast.backupDeletedMessage', { name: record.fileName }));
    } catch (err) {
      showToast('error', t('settings.toast.deleteFailedTitle'), err instanceof Error ? err.message : t('settings.toast.pleaseRetry'));
    }
  };

  const [appVersion, setAppVersion] = useState(import.meta.env.APP_VERSION || '4.4.4');

  // 显示当前实际运行版本（热更新后为热更新版本号）
  useEffect(() => {
    getLocalVersions()
      .then((v) => {
        if (v.webVersion) setAppVersion(v.webVersion);
        setNativeVersion(v.nativeVersion || '');
        setHotVersion(v.hotVersion || '');
      })
      .catch(() => {
        // Web 环境使用构建版本号
      });
  }, []);

  // 从 GitHub Releases 拉取更新日志（与发版自动同步；失败时回退到内置日志）
  // 同时用于确定可回退的历史版本，因此在页面挂载时即拉取（非仅打开更新日志时）
  const [releases, setReleases] = useState<FetchedRelease[] | null>(null);

  useEffect(() => {
    if (!GITHUB_REPO) return;
    let cancelled = false;
    fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=30`, {
      headers: { Accept: 'application/vnd.github+json' },
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(
        (data: Array<{ tag_name: string; body: string | null; published_at: string; draft: boolean; assets?: Array<{ name: string }> }>) => {
          if (cancelled || !Array.isArray(data)) return;
          const list = data
            .filter((rel) => !rel.draft)
            .map((rel) => ({
              version: (rel.tag_name || '').replace(/^v/, ''),
              date: (rel.published_at || '').split('T')[0],
              hasHotPackage: (rel.assets || []).some((a) => /^dist_.*\.zip$/i.test(a.name)),
              notes: (rel.body || '')
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
                .map((l) => l.replace(/^\d+\.\s*/, '')),
            }))
            .filter((rel) => rel.version);
          if (list.length > 0) setReleases(list);
        },
      )
      .catch(() => {
        // 网络异常时保留内置更新日志
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * 可回退的历史版本列表：取比当前运行版本旧、且附带热更新包的所有 Release。
   * 当前运行版本 = 热更新版本（若有），否则为整包内置 Web 版本——
   * 纯整包安装（从未应用过热更新）也允许回退 Web 版本。
   */
  const rollbackTargets = (() => {
    if (!onRollback || !releases) return [];
    const runningWeb = hotVersion || appVersion;
    return releases.filter(
      (r) => r.hasHotPackage && compareVersions(r.version, runningWeb) < 0,
    );
  })();

  const rollbackBusy = rollbackFlow?.phase === 'downloading' || rollbackFlow?.phase === 'installing';
  /** 可回退版本号集合，供更新日志内联按钮快速判断 */
  const rollbackVersionSet = new Set(rollbackTargets.map((r) => r.version));
  /** 当前在回退弹窗中选中的目标 Release（含日期/更新条数） */
  const rollbackTarget = rollbackVersion ? rollbackTargets.find((r) => r.version === rollbackVersion) ?? null : null;

  /** 打开回退确认弹窗（不立即下载，等用户在弹窗内确认） */
  const openRollbackConfirm = (version: string) => {
    if (!onRollback || rollbackBusy) return;
    setRollbackVersion(version);
    setRollbackStarted(false);
  };

  const closeRollback = () => {
    if (rollbackBusy) return;
    setRollbackVersion(null);
    setRollbackStarted(false);
  };

  /** 内置更新日志（GitHub 拉取失败时回退显示），随语言切换更新 */
  const builtinReleases = useMemo<FetchedRelease[]>(() => {
    const obj = t('settings.builtinChangelog', { returnObjects: true }) as unknown as
      | Record<string, { date: string; notes: string[] }>
      | undefined;
    if (!obj || typeof obj !== 'object') return [];
    return Object.entries(obj).map(([key, v]) => ({
      version: key.replace(/^v/, '').replace(/_plus$/, '+').replace(/_/g, '.'),
      date: v.date,
      notes: v.notes,
      hasHotPackage: false,
    }));
  }, [t]);

  /** 确认回退：触发下载并激活选中版本的热更新包（激活后 WebView 自动重载） */
  const handleRollback = (version: string) => {
    if (!version || !onRollback || rollbackBusy) return;
    setRollbackStarted(true);
    onRollback(version);
  };

  return (
    <div className={`page-root ${isTab ? 'pb-nav' : 'pb-24'}`}>
      {/* 帮助与反馈子页面 */}
      {subPage === 'help' && (
        <>
          <div className="safe-top px-4 pt-2 pb-1 flex items-center gap-3">
            <button onClick={() => setSubPage(null)} className="icon-btn" aria-label={t('settings.back')}>
              <ArrowLeft size={20} />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="page-title">{t('settings.help.title')}</h1>
            </div>
          </div>
          <div className="px-4 mt-3 space-y-2.5">
            <div className="card p-3.5">
              <h3 className="font-bold mb-2.5" style={{ color: 'var(--ink)' }}>{t('settings.help.quickStart')}</h3>
              <div className="space-y-2.5 text-sm" style={{ color: 'var(--ink-2)' }}>
                <div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.help.recordTitle')}</p>
                  <p>{t('settings.help.recordBody')}</p>
                </div>
                <div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.help.accountTitle')}</p>
                  <p>{t('settings.help.accountBody')}</p>
                </div>
                <div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.help.statsTitle')}</p>
                  <p>{t('settings.help.statsBody')}</p>
                </div>
                <div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.help.backupTitle')}</p>
                  <p>{t('settings.help.backupBody')}</p>
                </div>
              </div>
            </div>

            <div className="card p-3.5">
              <h3 className="font-bold mb-2.5" style={{ color: 'var(--ink)' }}>{t('settings.help.faqTitle')}</h3>
              <div className="space-y-2.5 text-sm" style={{ color: 'var(--ink-2)' }}>
                <div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.help.faq1q')}</p>
                  <p>{t('settings.help.faq1a')}</p>
                </div>
                <div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.help.faq2q')}</p>
                  <p>{t('settings.help.faq2a')}</p>
                </div>
                <div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.help.faq3q')}</p>
                  <p>{t('settings.help.faq3a')}</p>
                </div>
              </div>
            </div>

            <div className="card p-3.5">
              <h3 className="font-bold mb-2.5" style={{ color: 'var(--ink)' }}>{t('settings.help.feedbackTitle')}</h3>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>{t('settings.help.feedbackIntro')}</p>
              <div className="space-y-2">
                {GITHUB_REPO && (
                  <a
                    href={`https://github.com/${GITHUB_REPO}/issues`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 p-3 rounded-button transition-all"
                    style={{ background: 'var(--paper)' }}
                  >
                    <div className="w-10 h-10 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                      <Info size={20} />
                    </div>
                    <div className="flex-1 text-left">
                      <p className="font-semibold" style={{ color: 'var(--ink)' }}>GitHub Issues</p>
                      <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{t('settings.help.githubIssuesDesc')}</p>
                    </div>
                    <ChevronRight size={18} style={{ color: 'var(--ink-2)' }} />
                  </a>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* 隐私政策子页面 */}
      {subPage === 'privacy' && (
        <>
          <div className="safe-top px-4 pt-2 pb-1 flex items-center gap-3">
            <button onClick={() => setSubPage(null)} className="icon-btn" aria-label={t('settings.back')}>
              <ArrowLeft size={20} />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="page-title">{t('settings.about.privacy')}</h1>
            </div>
          </div>
          <div className="px-4 mt-3 space-y-2.5 pb-6">
            {/* 应用锁 */}
            <div className="card p-3.5 flex items-center gap-3">
              <div
                className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0"
                style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
              >
                <Lock size={20} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.appLock.title')}</p>
                <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>
                  {lockEnabled ? t('settings.appLock.onDesc') : t('settings.appLock.offDesc')}
                </p>
              </div>
              <button
                onClick={() => setLockModal(lockEnabled ? 'disable' : 'setup')}
                className="flex-shrink-0 px-3 py-1.5 rounded-button text-xs font-semibold active:scale-95 transition-transform"
                style={lockEnabled
                  ? { background: 'var(--paper-deep)', color: 'var(--ink)' }
                  : { background: 'var(--primary)', color: '#fff' }}
              >
                {lockEnabled ? t('settings.appLock.disable') : t('settings.appLock.enable')}
              </button>
            </div>

            <div className="card p-3.5 space-y-3 text-sm" style={{ color: 'var(--ink-2)' }}>
              <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{t('settings.privacy.updated')}</p>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s1Title')}</h3>
                <p>{t('settings.privacy.s1Lead')}<strong>{t('settings.privacy.s1Strong')}</strong>{t('settings.privacy.s1Tail')}</p>
              </div>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s2Title')}</h3>
                <ul className="list-disc pl-5 space-y-1">
                  <li>{t('settings.privacy.s2Item1')}</li>
                  <li>{t('settings.privacy.s2Item2')}</li>
                  <li>{t('settings.privacy.s2Item3')}</li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s3Title')}</h3>
                <ul className="list-disc pl-5 space-y-1">
                  <li>{t('settings.privacy.s3Item1')}</li>
                  <li>{t('settings.privacy.s3Item2')}</li>
                  <li>{t('settings.privacy.s3Item3')}</li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s4Title')}</h3>
                <ul className="list-disc pl-5 space-y-1">
                  <li><strong>{t('settings.privacy.s4StorageTitle')}</strong>{t('settings.privacy.s4StorageBody')}</li>
                  <li><strong>{t('settings.privacy.s4NotifyTitle')}</strong>{t('settings.privacy.s4NotifyBody')}</li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s5Title')}</h3>
                <p>{t('settings.privacy.s5Intro')}</p>
                <ul className="list-disc pl-5 space-y-1 mt-1">
                  <li>GitHub（{t('settings.privacy.s5GithubDesc')}）：https://github.com</li>
                  <li>{t('settings.privacy.s5RateDesc')}</li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s6Title')}</h3>
                <p>{t('settings.privacy.s6Body')}</p>
              </div>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s7Title')}</h3>
                <p>{t('settings.privacy.s7Body')}</p>
              </div>

              <div>
                <h3 className="font-bold mb-2" style={{ color: 'var(--ink)' }}>{t('settings.privacy.s8Title')}</h3>
                <p>{t('settings.privacy.s8Body')}</p>
              </div>
            </div>
          </div>
          {lockModal && createPortal(
            <AppLock
              isSetupMode={lockModal === 'setup'}
              onUnlock={() => {
                disableAppLock();
                setLockEnabled(false);
                setLockModal(null);
              }}
              onSetupComplete={() => {
                setLockEnabled(true);
                setLockModal(null);
              }}
              onCancel={() => setLockModal(null)}
            />,
            document.body
          )}
        </>
      )}

      {/* 已导出数据管理子页面 */}
      {subPage === 'backups' && (
        <>
          <div className="safe-top px-4 pt-2 pb-1 flex items-center gap-3">
            <button onClick={() => setSubPage(null)} className="icon-btn" aria-label={t('settings.back')}>
              <ArrowLeft size={20} />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="page-title">{t('settings.backupPage.title')}</h1>
            </div>
          </div>
          <div className="px-4 mt-3 space-y-2.5 pb-6">
            <div className="card p-3.5 text-sm" style={{ color: 'var(--ink-2)' }}>
              {t('settings.backupPage.intro')}
            </div>

            {backups.length === 0 ? (
              <div className="card p-6 flex flex-col items-center text-center">
                <div
                  className="w-14 h-14 rounded-full flex items-center justify-center mb-3"
                  style={{ background: 'var(--paper-deep)' }}
                >
                  <FileText size={28} style={{ color: 'var(--ink-2)' }} />
                </div>
                <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.backupPage.emptyTitle')}</p>
                <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.backupPage.emptyHint')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {backups.map((b) => {
                  const date = new Date(b.exportTime);
                  const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
                  const totalItems = b.stats.transactions + b.stats.transfers + b.stats.recurringRecords;
                  return (
                    <div key={b.id} className="card overflow-hidden">
                      <div className="p-4">
                        <div className="flex items-start gap-3">
                          <div
                            className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0"
                            style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                          >
                            <FileText size={21} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold truncate" style={{ color: 'var(--ink)' }}>{b.fileName}</p>
                            <p className="text-xs mt-0.5" style={{ color: 'var(--ink-2)' }}>{dateStr}</p>
                          </div>
                          {b.fileUri.startsWith('downloads://') && (
                            <span
                              className="text-[10px] px-2 py-0.5 rounded-full flex-shrink-0"
                              style={{ background: 'var(--paper-deep)', color: 'var(--ink-2)' }}
                            >
                              {t('settings.backupPage.browserBadge')}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-2 mt-3 text-center">
                          <div className="rounded-button py-1.5" style={{ background: 'var(--paper-deep)' }}>
                            <p className="text-base font-bold" style={{ color: 'var(--ink)' }}>{b.stats.transactions}</p>
                            <p className="text-[10px]" style={{ color: 'var(--ink-2)' }}>{t('settings.backupPage.statTransactions')}</p>
                          </div>
                          <div className="rounded-button py-1.5" style={{ background: 'var(--paper-deep)' }}>
                            <p className="text-base font-bold" style={{ color: 'var(--ink)' }}>{b.stats.accounts}</p>
                            <p className="text-[10px]" style={{ color: 'var(--ink-2)' }}>{t('settings.backupPage.statAccounts')}</p>
                          </div>
                          <div className="rounded-button py-1.5" style={{ background: 'var(--paper-deep)' }}>
                            <p className="text-base font-bold" style={{ color: 'var(--ink)' }}>{totalItems}</p>
                            <p className="text-[10px]" style={{ color: 'var(--ink-2)' }}>{t('settings.backupPage.statOthers')}</p>
                          </div>
                        </div>
                      </div>
                      <div className="flex" style={{ borderTop: '1px solid var(--line)' }}>
                        <button
                          onClick={() => handleRestoreBackup(b)}
                          disabled={b.fileUri.startsWith('downloads://')}
                          className="flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 active:brightness-95 disabled:opacity-40"
                          style={{ color: 'var(--primary)' }}
                        >
                          <RotateCcw size={15} />
                          {t('settings.backupPage.restore')}
                        </button>
                        <button
                          onClick={() => handleDeleteBackup(b)}
                          className="flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 active:brightness-95"
                          style={{ borderLeft: '1px solid var(--line)', color: 'var(--expense)' }}
                        >
                          <Trash2 size={15} />
                          {t('common.delete')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* 首页管理子页面 */}
      {subPage === 'home' && (
        <>
          <div className="safe-top px-4 pt-2 pb-1 flex items-center gap-3">
            <button onClick={() => setSubPage(null)} className="icon-btn" aria-label={t('settings.back')}>
              <ArrowLeft size={20} />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="page-title">{t('settings.home.title')}</h1>
            </div>
          </div>
          <div className="px-4 mt-3 space-y-2.5 pb-6">
            <div className="card p-3.5 text-sm" style={{ color: 'var(--ink-2)' }}>
              {t('settings.home.intro')}
            </div>

            <div className="card overflow-hidden">
              {[...homeCards]
                .sort((a, b) => a.order - b.order)
                .map((card, index, arr) => {
                  const alwaysVisible = ALWAYS_VISIBLE_CARDS.has(card.id);
                  const cardLayout: '1x4' | '2x2' = card.layout === '2x2' ? '2x2' : '1x4';
                  return (
                  <div
                    key={card.id}
                    className="flex items-center gap-3 p-3.5"
                    style={index > 0 ? { borderTop: '1px solid var(--line)' } : undefined}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold truncate" style={{ color: 'var(--ink)' }}>
                        {t(`settings.home.cards.${card.id}` as const)}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--ink-2)' }}>
                        {alwaysVisible
                          ? t('settings.home.alwaysVisible')
                          : card.visible ? t('settings.home.visibleOn') : t('settings.home.visibleOff')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {card.id === 'quickTools' && (
                        <button
                          onClick={() =>
                            setHomeCardLayout(
                              card.id,
                              cardLayout === '1x4' ? '2x2' : '1x4'
                            )
                          }
                          className="px-2 h-9 rounded-button text-xs font-semibold flex items-center justify-center active:brightness-95"
                          style={{ background: 'var(--paper-deep)', color: 'var(--ink)' }}
                          aria-label={t('settings.home.toggleLayout')}
                        >
                          {cardLayout === '1x4'
                            ? t('settings.home.layout1x4')
                            : t('settings.home.layout2x2')}
                        </button>
                      )}
                      <button
                        onClick={() => moveHomeCard(card.id, 'up')}
                        disabled={index === 0}
                        className="w-9 h-9 rounded-button flex items-center justify-center active:brightness-95 disabled:opacity-30"
                        style={{ background: 'var(--paper-deep)', color: 'var(--ink-2)' }}
                        aria-label={t('settings.home.moveUp')}
                      >
                        <ChevronUp size={18} />
                      </button>
                      <button
                        onClick={() => moveHomeCard(card.id, 'down')}
                        disabled={index === arr.length - 1}
                        className="w-9 h-9 rounded-button flex items-center justify-center active:brightness-95 disabled:opacity-30"
                        style={{ background: 'var(--paper-deep)', color: 'var(--ink-2)' }}
                        aria-label={t('settings.home.moveDown')}
                      >
                        <ChevronDown size={18} />
                      </button>
                      {alwaysVisible ? (
                        <span
                          className="ml-1 text-xs font-medium px-2 py-1 rounded-button"
                          style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                        >
                          {t('settings.home.locked')}
                        </span>
                      ) : (
                        <button
                          onClick={() => toggleHomeCard(card.id)}
                          role="switch"
                          aria-checked={card.visible}
                          aria-label={t('settings.home.toggleVisible')}
                          className="relative w-12 h-6 rounded-full transition-colors flex-shrink-0 ml-1"
                          style={{ background: card.visible ? 'var(--primary)' : 'var(--paper-deep)' }}
                        >
                          <div
                            className="absolute top-1 w-4 h-4 bg-white rounded-full shadow-sm transition-transform"
                            style={{ transform: card.visible ? 'translateX(28px)' : 'translateX(4px)' }}
                          />
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
            </div>

            <p className="text-xs px-1" style={{ color: 'var(--ink-2)' }}>
              {t('settings.home.hint')}
            </p>
          </div>
        </>
      )}

      {!subPage && (
      <>
      <div className="safe-top px-4 pt-2 pb-1 flex items-center gap-3">
        {!isTab && onBack && (
          <button onClick={onBack} className="icon-btn" aria-label={t('settings.back')}>
            <ArrowLeft size={20} />
          </button>
        )}
        <div className="flex-1 min-w-0">
          <h1 className="page-title">{isTab ? t('settings.profileTitle') : t('settings.title')}</h1>
        </div>
      </div>

      <div className="px-4 mt-3 space-y-2.5">
        {/* 数据管理 */}
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
            <h3 className="text-sm font-medium" style={{ color: 'var(--ink-2)' }}>{t('settings.data.sectionTitle')}</h3>
          </div>

          {/* 数据零上传说明 */}
          <div className="flex items-start gap-2.5 px-4 py-3" style={{ background: 'var(--primary-soft)' }}>
            <ShieldCheck size={18} className="flex-shrink-0 mt-0.5" style={{ color: 'var(--primary)' }} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold" style={{ color: 'var(--primary-ink)' }}>{t('settings.data.zeroUpload.title')}</p>
              <p className="text-xs leading-relaxed mt-0.5" style={{ color: 'var(--primary-ink)' }}>{t('settings.data.zeroUpload.desc')}</p>
            </div>
          </div>

          <button
            onClick={handleExport}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
              <Download size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.data.export')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.data.exportDesc')}</p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          <button
            onClick={() => {
              setExcelCategoryIds(categories.map((c) => c.id));
              setShowExcelPicker(true);
            }}
            disabled={excelExporting}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95 disabled:opacity-60"
            style={{ borderTop: '1px solid var(--line)' }}
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
              <FileSpreadsheet size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.data.exportExcel')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>
                {excelExporting ? t('settings.data.exportExcelBusy') : t('settings.data.exportExcelDesc')}
              </p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          {/* 本地学习模型：AI 形象 + 学习进度 + 重置 */}
          <div className="w-full p-3.5" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)' }}>
                <AiMascot level={modelStats.level} size={34} />
              </div>
              <div className="flex-1 text-left min-w-0">
                <p className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--ink)' }}>
                  {t('settings.data.learn.title')}
                  <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-full" style={{ background: 'var(--primary-soft)', color: 'var(--primary-ink)' }}>
                    {t(`settings.data.learn.levels.${modelStats.level}`)}
                  </span>
                </p>
                <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>
                  {t('settings.data.learn.desc', { count: modelStats.trained })}
                </p>
              </div>
              <button
                onClick={handleResetModel}
                className="flex-shrink-0 text-xs px-2.5 py-1.5 rounded-full active:brightness-95"
                style={{ background: 'var(--paper)', color: 'var(--ink-2)' }}
              >
                {t('settings.data.learn.reset')}
              </button>
            </div>
            <div className="mt-3">
              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--paper-deep)' }}>
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${modelStats.percent}%`, background: 'var(--primary)' }}
                />
              </div>
              <p className="text-[11px] mt-1.5" style={{ color: 'var(--ink-2)' }}>
                {modelStats.nextAt === null
                  ? t('settings.data.learn.maxLevel')
                  : t('settings.data.learn.nextLevel', { count: modelStats.nextAt })}
              </p>
            </div>
          </div>

          <button
            onClick={handleImport}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
            style={{ borderTop: '1px solid var(--line)' }}
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
              <Upload size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.data.import')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.data.importDesc')}</p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          <button
            onClick={() => setSubPage('backups')}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
            style={{ borderTop: '1px solid var(--line)' }}
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
              <History size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.data.backups')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>
                {backups.length > 0 ? t('settings.data.backupCount', { count: backups.length }) : t('settings.data.backupsDesc')}
              </p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          <button
            onClick={handleRecalculate}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
            style={{ borderTop: '1px solid var(--line)' }}
          >
            <div
              className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0"
              style={mismatchCount > 0
                ? { background: 'var(--expense-soft)', color: 'var(--expense)' }
                : { background: 'var(--primary-soft)', color: 'var(--primary)' }}
            >
              <Scale size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.data.recalculate')}</p>
              <p className="text-sm" style={{ color: mismatchCount > 0 ? 'var(--expense)' : 'var(--ink-2)' }}>
                {mismatchCount > 0 ? t('settings.data.recalculateMismatch', { count: mismatchCount }) : t('settings.data.recalculateDesc')}
              </p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>
        </div>

        {/* 记账管理 */}
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
            <h3 className="text-sm font-medium" style={{ color: 'var(--ink-2)' }}>{t('settings.manage.sectionTitle')}</h3>
          </div>
          {onGoToCategories && (
            <button
              onClick={onGoToCategories}
              className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
            >
              <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                <Tags size={21} />
              </div>
              <div className="flex-1 text-left min-w-0">
                <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.manage.categories')}</p>
                <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.manage.categoriesDesc')}</p>
              </div>
              <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
            </button>
          )}
          <button
            onClick={() => setSubPage('home')}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
            style={onGoToCategories ? { borderTop: '1px solid var(--line)' } : undefined}
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
              <LayoutGrid size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.manage.homeCards')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.manage.homeCardsDesc')}</p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>
        </div>

        {/* 外观 */}
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
            <h3 className="text-sm font-medium" style={{ color: 'var(--ink-2)' }}>{t('settings.appearance.sectionTitle')}</h3>
          </div>

          <button
            onClick={onToggleTheme}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
          >
            <div
              className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0"
              style={isDark
                ? { background: 'var(--primary-soft)', color: 'var(--primary)' }
                : { background: 'var(--primary-soft)', color: 'var(--primary-ink)' }}
            >
              {isDark ? <Moon size={21} /> : <Sun size={21} />}
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.appearance.darkMode')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{isDark ? t('settings.appearance.darkOn') : t('settings.appearance.darkOff')}</p>
            </div>
            <div
              className="relative w-12 h-6 rounded-full transition-colors flex-shrink-0"
              style={{ background: isDark ? 'var(--primary)' : 'var(--paper-deep)' }}
            >
              <div
                className="absolute top-1 w-4 h-4 bg-white rounded-full shadow-sm transition-transform"
                style={{ transform: isDark ? 'translateX(28px)' : 'translateX(4px)' }}
              />
            </div>
          </button>

          {/* 语言选择：跟随系统 / 中文 / English */}
          <div className="w-full flex items-center gap-3 p-3.5" style={{ borderTop: '1px solid var(--line)' }}>
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary-ink)' }}>
              <FileText size={21} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.language.title')}</p>
              <div className="flex gap-1.5 mt-2">
                {(['system', 'zh-CN', 'en-US'] as const).map((lang) => (
                  <button
                    key={lang}
                    onClick={() => setLanguage(lang)}
                    className={`chip px-3 py-1 text-xs ${language === lang ? 'chip-active' : 'chip-inactive'}`}
                  >
                    {lang === 'system' ? t('settings.language.system') : lang === 'zh-CN' ? t('settings.language.zh') : t('settings.language.en')}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 关于 */}
        <div className="card overflow-hidden">
          <div className="px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
            <h3 className="text-sm font-medium" style={{ color: 'var(--ink-2)' }}>{t('settings.about.sectionTitle')}</h3>
          </div>

          <button
            onClick={() => setShowChangelog(true)}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
              <Info size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.about.version')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>
                {t('settings.about.currentVersion', { version: appVersion })}
                {hotVersion && nativeVersion && (
                  <span style={{ color: 'var(--primary)' }}>{t('settings.about.hotVersion', { version: nativeVersion })}</span>
                )}
                {rollbackTargets.length > 0 && (
                  <span style={{ color: 'var(--expense)' }}>{t('settings.about.rollbackAvailable', { count: rollbackTargets.length })}</span>
                )}
                {t('settings.about.changelogLink')}
              </p>
            </div>
            <span
              role="button"
              aria-label={t('settings.about.ariaCheckUpdate')}
              onClick={(e) => {
                e.stopPropagation();
                onCheckUpdate();
              }}
              className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-full flex-shrink-0 active:brightness-95"
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
            >
              <RefreshCw size={12} />
              {t('settings.about.checkUpdate')}
            </span>
          </button>

          <button
            onClick={() => setSubPage('help')}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
            style={{ borderTop: '1px solid var(--line)' }}
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--expense-soft)', color: 'var(--expense)' }}>
              <HelpCircle size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.about.help')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.about.helpDesc')}</p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>

          <button
            onClick={() => setSubPage('privacy')}
            className="w-full flex items-center gap-3 p-3.5 active:brightness-95"
            style={{ borderTop: '1px solid var(--line)' }}
          >
            <div className="w-11 h-11 rounded-button flex items-center justify-center flex-shrink-0" style={{ background: 'var(--expense-soft)', color: 'var(--expense)' }}>
              <Shield size={21} />
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.about.privacy')}</p>
              <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.about.privacyDesc')}</p>
            </div>
            <ChevronRight size={18} className="flex-shrink-0" style={{ color: 'var(--ink-2)' }} />
          </button>
        </div>
      </div>

      {showChangelog && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center animate-fade-in sheet-scrim"
          onClick={() => setShowChangelog(false)}
        >
          <div
            className="card w-full max-w-md max-h-[80vh] overflow-hidden flex flex-col animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4" style={{ borderBottom: '1px solid var(--line)' }}>
              <h3 className="text-lg font-bold" style={{ color: 'var(--ink)' }}>{t('settings.changelog.title')}</h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={onCheckUpdate}
                  className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-full active:brightness-95"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <RefreshCw size={12} />
                  {t('settings.about.checkUpdate')}
                </button>
                <button onClick={() => setShowChangelog(false)} className="icon-btn w-9 h-9">
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-6">
              {(releases ?? builtinReleases).map((rel) => {
                const canRollback = rollbackVersionSet.has(rel.version);
                return (
                <div key={rel.version}>
                  <div className="flex items-center gap-2 mb-3 flex-wrap">
                    <span className={`px-2 py-1 text-xs font-medium rounded-full ${rel.version.endsWith('+') ? 'bg-[var(--paper-deep)] text-[var(--ink)]' : 'bg-[var(--primary-soft)] text-[var(--primary-ink)]'}`}>v{rel.version}</span>
                    {rel.version === appVersion && (
                      <span className="px-2 py-1 bg-[var(--primary-soft)] text-[var(--primary-ink)] text-xs font-medium rounded-full">{t('settings.changelog.currentBadge')}</span>
                    )}
                    <span className="text-sm text-[var(--ink-2)]">{rel.date}</span>
                    {/* 可回退版本：版本号后直接给出回退按钮，无需再进二级列表 */}
                    {canRollback && (
                      <button
                        onClick={() => openRollbackConfirm(rel.version)}
                        disabled={rollbackBusy}
                        className="ml-auto flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full active:scale-95 transition-all disabled:opacity-50"
                        style={{ background: 'var(--expense-soft)', color: 'var(--expense)' }}
                      >
                        <RotateCcw size={12} />
                        {t('settings.changelog.rollbackInline')}
                      </button>
                    )}
                  </div>
                  <ul className="space-y-2 text-sm text-[var(--ink)]">
                    {rel.notes.map((line, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className={`w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0 ${rel.version.endsWith('+') ? 'bg-[var(--ink-2)]' : 'bg-[var(--primary)]'}`} />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                );
              })}
            </div>
            <div className="p-3.5 space-y-2.5" style={{ borderTop: '1px solid var(--line)' }}>
              <button
                onClick={() => setShowChangelog(false)}
                className="btn-primary w-full py-3 font-medium"
              >
                {t('settings.changelog.gotIt')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 回退版本确认/进度弹窗（由更新日志中某个版本后的「回退」按钮触发） */}
      {rollbackTarget && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-fade-in sheet-scrim"
          onClick={closeRollback}
        >
          <div
            className="card w-full max-w-md max-h-[80vh] overflow-hidden flex flex-col animate-bounce-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 pt-6 pb-4" style={{ background: 'var(--expense-soft)' }}>
              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-12 rounded-card flex items-center justify-center flex-shrink-0"
                  style={{ background: 'var(--card-solid)', color: 'var(--expense)' }}
                >
                  <RotateCcw size={26} />
                </div>
                <div>
                  <h3 className="text-lg font-bold" style={{ color: 'var(--ink)' }}>{t('settings.rollback.title')}</h3>
                  <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.rollback.subtitle', { version: rollbackTarget.version })}</p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 overflow-y-auto flex-1">
              {rollbackStarted && (rollbackFlow?.phase === 'downloading' || rollbackFlow?.phase === 'installing') ? (
                <div className="py-2">
                  <div className="flex items-center gap-3 mb-4">
                    <Loader2 size={22} className="animate-spin flex-shrink-0" style={{ color: 'var(--expense)' }} />
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold" style={{ color: 'var(--ink)' }}>{t('settings.rollback.downloading')}</p>
                      <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.rollback.downloadProgress', { percent: rollbackFlow.percent })}</p>
                    </div>
                  </div>
                  <div className="w-full h-2.5 rounded-full overflow-hidden" style={{ background: 'var(--paper-deep)' }}>
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(rollbackFlow?.percent ?? 2, 2)}%`, background: 'var(--expense)' }}
                    />
                  </div>
                </div>
              ) : rollbackStarted && rollbackFlow?.phase === 'error' ? (
                <div className="flex flex-col items-center text-center py-4">
                  <div
                    className="w-14 h-14 rounded-full flex items-center justify-center mb-3"
                    style={{ background: 'var(--expense-soft)' }}
                  >
                    <AlertCircle size={28} style={{ color: 'var(--expense)' }} />
                  </div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.rollback.failed')}</p>
                  <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{rollbackFlow.error}</p>
                </div>
              ) : rollbackStarted && rollbackFlow?.phase === 'done' ? (
                <div className="flex flex-col items-center text-center py-4">
                  <div
                    className="w-14 h-14 rounded-full flex items-center justify-center mb-3"
                    style={{ background: 'var(--primary-soft)' }}
                  >
                    <RotateCcw size={28} style={{ color: 'var(--primary)' }} />
                  </div>
                  <p className="font-semibold mb-1" style={{ color: 'var(--ink)' }}>{t('settings.rollback.done')}</p>
                  <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.rollback.doneHint')}</p>
                </div>
              ) : (
                <div className="py-2">
                  <p className="font-semibold text-base mb-1" style={{ color: 'var(--ink)' }}>
                    {t('settings.rollback.confirmTitle', { version: rollbackTarget.version })}
                  </p>
                  <p className="text-sm mb-4" style={{ color: 'var(--ink-2)' }}>
                    {t('settings.rollback.confirmHint', { date: rollbackTarget.date, count: rollbackTarget.notes.length })}
                  </p>
                  <ul className="text-xs space-y-1.5" style={{ color: 'var(--ink-2)' }}>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0" style={{ background: 'var(--expense)' }} />
                      <span>{t('settings.rollback.notice1')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0" style={{ background: 'var(--expense)' }} />
                      <span>{t('settings.rollback.notice2')}</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0" style={{ background: 'var(--expense)' }} />
                      <span>{t('settings.rollback.notice3')}</span>
                    </li>
                  </ul>
                </div>
              )}
            </div>

            {/* 确认态：取消 + 确认回退；失败态：关闭 + 重试；下载/完成态无按钮（完成自动重载） */}
            {(!rollbackStarted || rollbackFlow?.phase === 'idle' || rollbackFlow?.phase === 'error') && (
              <div className="px-6 py-4" style={{ borderTop: '1px solid var(--line)' }}>
                {rollbackStarted && rollbackFlow?.phase === 'error' ? (
                  <div className="flex gap-3">
                    <button onClick={closeRollback} className="btn-ghost flex-1">{t('settings.rollback.close')}</button>
                    <button onClick={() => rollbackVersion && handleRollback(rollbackVersion)} className="btn-danger flex-1 flex items-center justify-center gap-2">
                      <RefreshCw size={18} />
                      {t('common.retry')}
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-3">
                    <button onClick={closeRollback} className="btn-ghost flex-1">{t('common.cancel')}</button>
                    <button
                      onClick={() => handleRollback(rollbackTarget.version)}
                      className="btn-danger flex-[2] flex items-center justify-center gap-2"
                    >
                      <RotateCcw size={16} />
                      {t('settings.rollback.confirmButton')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
      </>
      )}

      {/* 导入数据确认弹窗 */}
      {/* 导出加密选项弹窗 */}
      {showExportEncrypt && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-fade-in"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={() => setShowExportEncrypt(false)}
        >
          <div
            className="card w-full max-w-md overflow-hidden animate-bounce-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 pt-6 pb-4" style={{ background: 'var(--primary-soft)' }}>
              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-12 rounded-card flex items-center justify-center flex-shrink-0"
                  style={{ background: 'var(--card)', color: 'var(--primary)' }}
                >
                  <Lock size={26} />
                </div>
                <div>
                  <h3 className="text-lg font-bold" style={{ color: 'var(--ink)' }}>{t('settings.data.backupEncrypt.title')}</h3>
                  <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.data.backupEncrypt.subtitle')}</p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4">
              <input
                type="password"
                value={encryptPassword}
                onChange={(e) => {
                  setEncryptPassword(e.target.value);
                  setEncryptPwError('');
                }}
                placeholder={t('settings.data.backupEncrypt.placeholder')}
                autoFocus
                className="w-full rounded-button px-4 py-3 text-base outline-none"
                style={{ background: 'var(--paper-deep)', color: 'var(--ink)' }}
              />
              <p className="text-xs leading-relaxed mt-2.5" style={{ color: 'var(--ink-2)' }}>
                {t('settings.data.backupEncrypt.hint')}
              </p>
              {encryptPassword.trim().length > 0 && encryptPassword.trim().length < 4 && (
                <p className="text-xs mt-2" style={{ color: 'var(--expense)' }}>{t('settings.data.backupEncrypt.tooShort')}</p>
              )}
            </div>
            <div className="px-6 py-4" style={{ borderTop: '1px solid var(--line)' }}>
              <div className="flex gap-3">
                <button onClick={() => setShowExportEncrypt(false)} className="btn-ghost flex-1">{t('common.cancel')}</button>
                <button onClick={confirmExport} className="btn-primary flex-1">{t('settings.data.backupEncrypt.exportPlain')}</button>
              </div>
              <button
                onClick={confirmExport}
                disabled={encryptPassword.trim().length > 0 && encryptPassword.trim().length < 4}
                className="w-full mt-2.5 py-3 rounded-button font-semibold text-white active:scale-[0.99] transition-transform disabled:opacity-50"
                style={{ background: 'var(--primary)' }}
              >
                {t('settings.data.backupEncrypt.exportEncrypted')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Excel 导出：选择分类 */}
      {showExcelPicker && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-end justify-center animate-fade-in"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={() => setShowExcelPicker(false)}
        >
          <div
            className="w-full max-w-md rounded-t-card animate-slide-up"
            style={{
              background: 'var(--card-solid)',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 pt-5 pb-3">
              <div className="flex items-center gap-3">
                <div
                  className="w-10 h-10 rounded-button flex items-center justify-center flex-shrink-0"
                  style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                >
                  <FileSpreadsheet size={20} />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-bold" style={{ color: 'var(--ink)' }}>{t('settings.data.excelPicker.title')}</h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--ink-2)' }}>{t('settings.data.excelPicker.subtitle')}</p>
                </div>
              </div>
            </div>

            <div className="px-5 pb-3 flex items-center justify-between">
              <span className="text-xs" style={{ color: 'var(--ink-2)' }}>
                {t('settings.data.excelPicker.selected', { count: excelCategoryIds.length })}
              </span>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setExcelCategoryIds(categories.map((c) => c.id))}
                  className="text-xs font-medium"
                  style={{ color: 'var(--primary)' }}
                >
                  {t('settings.data.excelPicker.selectAll')}
                </button>
                <button
                  onClick={() => setExcelCategoryIds([])}
                  className="text-xs font-medium"
                  style={{ color: 'var(--ink-2)' }}
                >
                  {t('settings.data.excelPicker.clearAll')}
                </button>
              </div>
            </div>

            <div className="px-5 pb-4 flex flex-wrap gap-2 max-h-[42vh] overflow-y-auto">
              {categories.map((c) => {
                const active = excelCategoryIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    onClick={() =>
                      setExcelCategoryIds((prev) =>
                        prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium active:scale-95 transition-transform"
                    style={{
                      background: active ? 'var(--primary-soft)' : 'var(--paper)',
                      color: active ? 'var(--primary-ink)' : 'var(--ink-2)',
                      border: `1px solid ${active ? 'var(--primary)' : 'var(--line)'}`,
                    }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: c.color }} />
                    {c.name}
                  </button>
                );
              })}
            </div>

            <div className="px-5 pt-3 flex gap-3" style={{ borderTop: '1px solid var(--line)' }}>
              <button onClick={() => setShowExcelPicker(false)} className="btn-ghost flex-1">
                {t('common.cancel')}
              </button>
              <button
                onClick={() => handleExportExcel(excelCategoryIds)}
                disabled={excelExporting || excelCategoryIds.length === 0}
                className="btn-primary flex-1 disabled:opacity-50"
              >
                {excelExporting ? t('settings.data.exportExcelBusy') : t('settings.data.excelPicker.confirm')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 加密备份密码弹窗（导入 / 恢复共用） */}
      {pwPrompt && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-fade-in"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={() => setPwPrompt(null)}
        >
          <div
            className="card w-full max-w-md overflow-hidden animate-bounce-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 pt-6 pb-4" style={{ background: 'var(--primary-soft)' }}>
              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-12 rounded-card flex items-center justify-center flex-shrink-0"
                  style={{ background: 'var(--card)', color: 'var(--primary)' }}
                >
                  <Lock size={26} />
                </div>
                <div>
                  <h3 className="text-lg font-bold" style={{ color: 'var(--ink)' }}>
                    {pwPrompt.kind === 'import' ? t('settings.data.backupPw.importTitle') : t('settings.data.backupPw.restoreTitle')}
                  </h3>
                  <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.data.backupPw.subtitle')}</p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4">
              <input
                type="password"
                value={pwInput}
                onChange={(e) => {
                  setPwInput(e.target.value);
                  setPwError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitPwPrompt();
                }}
                placeholder={t('settings.data.backupPw.placeholder')}
                autoFocus
                className="w-full rounded-button px-4 py-3 text-base outline-none"
                style={{ background: 'var(--paper-deep)', color: 'var(--ink)' }}
              />
              {pwError && (
                <p className="text-xs mt-2" style={{ color: 'var(--expense)' }}>{pwError}</p>
              )}
            </div>
            <div className="px-6 py-4" style={{ borderTop: '1px solid var(--line)' }}>
              <div className="flex gap-3">
                <button onClick={() => setPwPrompt(null)} className="btn-ghost flex-1">{t('common.cancel')}</button>
                <button onClick={() => void submitPwPrompt()} disabled={!pwInput} className="btn-primary flex-1 disabled:opacity-50">
                  {t('settings.data.backupPw.confirm')}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {importConfirm && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-fade-in"
          style={{ background: 'rgba(43,41,37,0.45)' }}
          onClick={() => setImportConfirm(null)}
        >
          <div
            className="card w-full max-w-md overflow-hidden animate-bounce-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 pt-6 pb-4" style={{ background: 'var(--expense-soft)' }}>
              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-12 rounded-card flex items-center justify-center flex-shrink-0"
                  style={{ background: 'var(--card)', color: 'var(--expense)' }}
                >
                  <AlertCircle size={26} />
                </div>
                <div>
                  <h3 className="text-lg font-bold" style={{ color: 'var(--ink)' }}>{t('settings.importConfirm.title')}</h3>
                  <p className="text-sm truncate" style={{ color: 'var(--ink-2)' }}>{t('settings.importConfirm.subtitle')}</p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4">
              <p className="text-sm leading-relaxed mb-3" style={{ color: 'var(--ink-2)' }}>
                {t('settings.importConfirm.intro')}
              </p>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-button py-2" style={{ background: 'var(--paper-deep)' }}>
                  <p className="text-base font-bold" style={{ color: 'var(--ink)' }}>{importConfirm.data.transactions.length}</p>
                  <p style={{ color: 'var(--ink-2)' }}>{t('settings.importConfirm.statTransactions')}</p>
                </div>
                <div className="rounded-button py-2" style={{ background: 'var(--paper-deep)' }}>
                  <p className="text-base font-bold" style={{ color: 'var(--ink)' }}>{importConfirm.data.accounts.length}</p>
                  <p style={{ color: 'var(--ink-2)' }}>{t('settings.importConfirm.statAccounts')}</p>
                </div>
                <div className="rounded-button py-2" style={{ background: 'var(--paper-deep)' }}>
                  <p className="text-base font-bold" style={{ color: 'var(--ink)' }}>{importConfirm.data.categories.length}</p>
                  <p style={{ color: 'var(--ink-2)' }}>{t('settings.importConfirm.statCategories')}</p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4" style={{ borderTop: '1px solid var(--line)' }}>
              <div className="flex gap-3">
                <button onClick={() => setImportConfirm(null)} className="btn-ghost flex-1">{t('common.cancel')}</button>
                <button onClick={confirmImport} className="btn-primary flex-1">{t('settings.importConfirm.confirm')}</button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 操作反馈 Toast */}
      {toast && (
        <div className="fixed inset-x-0 bottom-24 z-[120] flex justify-center px-4 pointer-events-none">
          <div
            className="card flex items-center gap-3 px-4 py-3 shadow-lg animate-slide-up pointer-events-auto"
            style={{ minWidth: '280px', maxWidth: '90vw' }}
          >
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0"
              style={{
                background: toast.type === 'success' ? 'var(--primary-soft)' : toast.type === 'error' ? 'var(--expense-soft)' : 'var(--paper-deep)',
                color: toast.type === 'success' ? 'var(--primary)' : toast.type === 'error' ? 'var(--expense)' : 'var(--ink-2)',
              }}
            >
              {toast.type === 'success' ? <CheckCircle2 size={20} /> : toast.type === 'error' ? <AlertCircle size={20} /> : <Info size={20} />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-sm" style={{ color: 'var(--ink)' }}>{toast.title}</p>
              <p className="text-xs" style={{ color: 'var(--ink-2)' }}>{toast.message}</p>
            </div>
            <button onClick={() => setToast(null)} className="icon-btn w-7 h-7 -mr-1">
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};