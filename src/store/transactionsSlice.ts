import { StateCreator } from 'zustand';
import { Transaction, Account } from '../types';
import { initialTransactions } from '../data/initialData';
import { loadTransactions, saveTransactions, saveAccounts, isFirstLaunch } from '../utils/storage';
import { learnFromTransactions } from '../utils/learnedModel';

export interface TransactionsSlice {
  transactions: Transaction[];
  addTransaction: (transaction: Omit<Transaction, 'id'>) => void;
  updateTransaction: (id: string, transaction: Omit<Transaction, 'id'>) => void;
  /** 批量把多条记录移动到指定分类（仅改分类，不影响账户余额） */
  moveTransactionsToCategory: (ids: string[], categoryId: string) => void;
  /** 批量把多条记录移动到指定账户（同步调整原账户与新账户余额） */
  moveTransactionsToAccount: (ids: string[], accountId: string) => void;
  /** 退款关联：把退款收入（income）关联到原支出（expense），并归入原支出的分类；已关联会覆盖 */
  linkTransactions: (refundId: string, expenseId: string) => void;
  /** 解除某条退款记录的关联 */
  unlinkTransaction: (id: string) => void;
  deleteTransaction: (id: string) => void;
  /** 撤销删除：用原 ID 与原 createdAt 恢复交易并还原账户余额 */
  restoreTransaction: (transaction: Transaction) => void;
  /** 批量删除多条交易并扣减账户余额 */
  deleteTransactionsBatch: (ids: string[]) => void;
  reorderTransactions: (fromIndex: number, toIndex: number) => void;
  setTransactions: (transactions: Transaction[]) => void;
}

interface TransactionsSliceDependencies {
  accounts: Account[];
}

const generateId = () => `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

/** 消除浮点精度误差：0.1+0.2 → 0.3 */
const round2 = (n: number) => Math.round(n * 100) / 100;

export const createTransactionsSlice: StateCreator<
  TransactionsSliceDependencies & TransactionsSlice,
  [],
  [],
  TransactionsSlice
> = (set) => ({
  // 首次启动不自动写入示例流水（用户可在新手引导中选择"加载示例"）
  transactions: isFirstLaunch() ? [] : loadTransactions(initialTransactions),

  addTransaction: (transaction) => {
    const newTransaction: Transaction = {
      ...transaction,
      id: generateId(),
    };
    set((state) => {
      const updatedTransactions = [...state.transactions, newTransaction];
      saveTransactions(updatedTransactions);

      let updatedAccounts = state.accounts;
      if (transaction.accountId) {
        updatedAccounts = state.accounts.map((account) => {
          if (account.id === transaction.accountId) {
            return {
              ...account,
              balance: transaction.type === 'income'
                ? round2(account.balance + transaction.amount)
                : round2(account.balance - transaction.amount),
            };
          }
          return account;
        });
        saveAccounts(updatedAccounts);
      }

      return { transactions: updatedTransactions, accounts: updatedAccounts };
    });
    // 本地学习模型：用户保存即训练一条（离线增量学习，数据不出设备）
    learnFromTransactions([newTransaction]);
  },

  updateTransaction: (id, transaction) => {
    let learned: Transaction | null = null;
    set((state) => {
      const oldTransaction = state.transactions.find((t) => t.id === id);
      const updatedAt = new Date().toISOString();
      if (oldTransaction) learned = { ...oldTransaction, ...transaction, updatedAt };
      const updatedTransactions = state.transactions.map((t) =>
        // 记录编辑时间：智能记忆按"最近一次修改"优先，用户纠正后立即生效
        t.id === id ? { ...t, ...transaction, updatedAt } : t
      );
      saveTransactions(updatedTransactions);

      let updatedAccounts = state.accounts;

      if (oldTransaction && oldTransaction.accountId) {
        updatedAccounts = updatedAccounts.map((account) => {
          if (account.id === oldTransaction.accountId) {
            return {
              ...account,
              balance: oldTransaction.type === 'income'
                ? round2(account.balance - oldTransaction.amount)
                : round2(account.balance + oldTransaction.amount),
            };
          }
          return account;
        });
      }

      if (transaction.accountId) {
        updatedAccounts = updatedAccounts.map((account) => {
          if (account.id === transaction.accountId) {
            return {
              ...account,
              balance: transaction.type === 'income'
                ? round2(account.balance + transaction.amount)
                : round2(account.balance - transaction.amount),
            };
          }
          return account;
        });
        saveAccounts(updatedAccounts);
      }

      return { transactions: updatedTransactions, accounts: updatedAccounts };
    });
    if (learned) learnFromTransactions([learned]);
  },

  moveTransactionsToCategory: (ids, categoryId) => {
    if (ids.length === 0) return;
    let learned: Transaction[] = [];
    set((state) => {
      const idSet = new Set(ids);
      const now = new Date().toISOString();
      const updatedTransactions = state.transactions.map((t) =>
        // 批量改分类同样视为用户纠正，写入 updatedAt 让智能记忆立即以新分类为准
        idSet.has(t.id) ? { ...t, categoryId, updatedAt: now } : t
      );
      learned = updatedTransactions.filter((t) => idSet.has(t.id));
      saveTransactions(updatedTransactions);
      return { transactions: updatedTransactions };
    });
    // 用户的批量纠正也喂给学习模型
    learnFromTransactions(learned);
  },

  moveTransactionsToAccount: (ids, accountId) => {
    if (ids.length === 0) return;
    set((state) => {
      const idSet = new Set(ids);
      // 原账户余额回冲、新账户余额计入：收入 +金额，支出 -金额
      const deltaByAccount = new Map<string, number>();
      const updatedTransactions = state.transactions.map((t) => {
        if (!idSet.has(t.id) || t.accountId === accountId) return t;
        const signed = t.type === 'income' ? t.amount : -t.amount;
        if (t.accountId) {
          deltaByAccount.set(t.accountId, round2((deltaByAccount.get(t.accountId) ?? 0) - signed));
        }
        deltaByAccount.set(accountId, round2((deltaByAccount.get(accountId) ?? 0) + signed));
        return { ...t, accountId };
      });
      if (deltaByAccount.size === 0) return {};

      const updatedAccounts = state.accounts.map((account) => {
        const delta = deltaByAccount.get(account.id);
        if (delta === undefined) return account;
        return { ...account, balance: round2(account.balance + delta) };
      });
      saveTransactions(updatedTransactions);
      saveAccounts(updatedAccounts);
      return { transactions: updatedTransactions, accounts: updatedAccounts };
    });
  },

  linkTransactions: (refundId, expenseId) => {
    set((state) => {
      const refund = state.transactions.find((t) => t.id === refundId);
      const expense = state.transactions.find((t) => t.id === expenseId);
      // 只允许「收入 ← 支出」方向，避免把支出关联到收入造成语义反转
      if (!refund || !expense || refund.type !== 'income' || expense.type !== 'expense') {
        return {};
      }
      // 只关联 id，不改变退款收入的分类；退款信息通过反向查找在原支出卡片上显示
      const updatedTransactions = state.transactions.map((t) =>
        t.id === refundId ? { ...t, linkedTransactionId: expenseId } : t,
      );
      saveTransactions(updatedTransactions);
      return { transactions: updatedTransactions };
    });
  },

  unlinkTransaction: (id) => {
    set((state) => {
      const updatedTransactions = state.transactions.map((t) =>
        t.id === id ? { ...t, linkedTransactionId: undefined } : t,
      );
      saveTransactions(updatedTransactions);
      return { transactions: updatedTransactions };
    });
  },

  deleteTransaction: (id) => {
    set((state) => {
      const transactionToDelete = state.transactions.find((t) => t.id === id);
      // 删除时一并清理指向该记录的退款关联，避免悬空引用
      const updatedTransactions = state.transactions
        .filter((t) => t.id !== id)
        .map((t) => (t.linkedTransactionId === id ? { ...t, linkedTransactionId: undefined } : t));
      saveTransactions(updatedTransactions);

      let updatedAccounts = state.accounts;
      if (transactionToDelete && transactionToDelete.accountId) {
        updatedAccounts = state.accounts.map((account) => {
          if (account.id === transactionToDelete.accountId) {
            return {
              ...account,
              balance: transactionToDelete.type === 'income'
                ? round2(account.balance - transactionToDelete.amount)
                : round2(account.balance + transactionToDelete.amount),
            };
          }
          return account;
        });
        saveAccounts(updatedAccounts);
      }

      return { transactions: updatedTransactions, accounts: updatedAccounts };
    });
  },

  restoreTransaction: (transaction) => {
    set((state) => {
      // 已存在同 ID（极少发生）则跳过
      if (state.transactions.some((t) => t.id === transaction.id)) {
        return state;
      }
      const updatedTransactions = [...state.transactions, transaction];
      saveTransactions(updatedTransactions);

      let updatedAccounts = state.accounts;
      if (transaction.accountId) {
        updatedAccounts = state.accounts.map((account) => {
          if (account.id === transaction.accountId) {
            return {
              ...account,
              balance: transaction.type === 'income'
                ? round2(account.balance + transaction.amount)
                : round2(account.balance - transaction.amount),
            };
          }
          return account;
        });
        saveAccounts(updatedAccounts);
      }

      return { transactions: updatedTransactions, accounts: updatedAccounts };
    });
  },

  deleteTransactionsBatch: (ids) => {
    if (ids.length === 0) return;
    set((state) => {
      const idSet = new Set(ids);
      const toDelete = state.transactions.filter((t) => idSet.has(t.id));
      const updatedTransactions = state.transactions.filter((t) => !idSet.has(t.id));
      saveTransactions(updatedTransactions);

      let updatedAccounts = state.accounts;
      // 累计每账户的净变更（收入减余额，支出加余额）
      const deltaByAccount = new Map<string, number>();
      for (const t of toDelete) {
        if (!t.accountId) continue;
        const delta = t.type === 'income' ? -t.amount : t.amount;
        deltaByAccount.set(t.accountId, round2((deltaByAccount.get(t.accountId) ?? 0) + delta));
      }
      if (deltaByAccount.size > 0) {
        updatedAccounts = state.accounts.map((account) => {
          const delta = deltaByAccount.get(account.id);
          if (delta === undefined) return account;
          return { ...account, balance: round2(account.balance + delta) };
        });
        saveAccounts(updatedAccounts);
      }

      return { transactions: updatedTransactions, accounts: updatedAccounts };
    });
  },

  reorderTransactions: (fromIndex, toIndex) => {
    set((state) => {
      const updated = [...state.transactions];
      const [removed] = updated.splice(fromIndex, 1);
      updated.splice(toIndex, 0, removed);
      saveTransactions(updated);
      return { transactions: updated };
    });
  },

  setTransactions: (transactions) => {
    saveTransactions(transactions);
    set({ transactions });
  },
});