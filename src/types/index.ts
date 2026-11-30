export type TransactionType = 'income' | 'expense';

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  icon: string;
  color: string;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  amount: number;           // 人民币金额（记账金额）
  categoryId: string;
  note: string;
  createdAt: string;
  /** 最近一次被编辑的时间。用于让用户的修正优先于旧记录参与智能记忆 */
  updatedAt?: string;
  accountId: string;
  currency?: string;        // 原始货币代码（如 'USD', 'JPY'），默认 'CNY'
  originalAmount?: number;  // 原始货币金额
  exchangeRate?: number;    // 记账时汇率（1外币 = ?人民币）
  /** 交易标签（最多 3 个），用于跨分类的灵活归类与筛选 */
  tags?: string[];
  /** 退款关联：退款收入记录指向被退款的原支出记录 id */
  linkedTransactionId?: string;
}

export interface RecurringRecord {
  id: string;
  type: TransactionType;
  amount: number;
  categoryId: string;
  note: string;
  accountId: string;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  dayOfMonth?: number;
  dayOfWeek?: number;
  startDate: string;
  endDate?: string;
  lastGenerated?: string;
  enabled: boolean;
  createdAt: string;
}

export interface RecordTemplate {
  id: string;
  type: TransactionType;
  amount: number;
  categoryId: string;
  note: string;
  accountId: string;
  name: string;
  icon: string;
  color: string;
  createdAt: string;
}

export interface Transfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  note: string;
  createdAt: string;
}

export interface Account {
  id: string;
  name: string;
  type: 'bank' | 'alipay' | 'wechat' | 'cash' | 'other';
  balance: number;
  initialBalance?: number;   // 开户初始余额（对账基准：理论余额 = 初始余额 + 收入 - 支出 + 转入 - 转出）
  color: string;
  icon: string;
}

export interface FixedDeposit {
  id: string;
  name: string;
  bank: string;
  principal: number;
  rate: number;
  term: number;
  startDate: string;
  endDate: string;
  maturityAmount: number;
  status: 'active' | 'mature';
}

export interface Loan {
  id: string;
  name: string;
  bank: string;
  principal: number;
  rate: number;
  term: number;
  startDate: string;
  monthlyPayment: number;
  paidAmount: number;
  remainingAmount: number;
  status: 'active' | 'paid';
}

export const AccountIcons: Record<string, string> = {
  bank: 'Building2',
  alipay: 'Wallet',
  wechat: 'MessageCircle',
  cash: 'Banknote',
  other: 'CreditCard'
};