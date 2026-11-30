import { Transaction } from '../types';

/**
 * 本地在线学习模型（可训练、持续进步）。
 *
 * 说明：这里没有用神经网络——端上训练网络需要大量标注数据与大包体积，
 * 对"个人记账"这种小样本场景收益有限。实际采用的是多项逻辑回归（softmax）
 * + 在线 SGD：每次保存/修改流水都会更新一次参数，参数持久化在本地，
 * 完全不出设备。它学的是"用户自己的用词 → 分类"的习惯，配合规则词典做冷启动。
 */

const STORAGE_KEY = 'bookeep.learnedModel.v1';
const MODEL_VERSION = 1;
/** 权重特征上限：控制本地存储体积（约几百 KB 以内） */
const MAX_FEATURES = 5000;
const LEARNING_RATE = 0.2;
const L2 = 0.001;
/** 每学习这么多条做一次条目清理，防止权重表无限膨胀 */
const CLEANUP_INTERVAL = 20;
/** 低于该绝对值的权重视为噪声直接删除 */
const WEIGHT_EPSILON = 0.01;
/** 至少学习过这么多条才启用预测，避免 1-2 条就把结果带偏 */
const MIN_TRAINED = 3;
/** 规则未命中时采用模型的置信度阈值 */
export const ADOPT_CONFIDENCE = 0.5;
/** 与规则冲突时，模型要显著更自信才覆盖 */
export const OVERRIDE_CONFIDENCE = 0.7;
export const OVERRIDE_MARGIN = 0.25;

interface ModelState {
  trained: number;
  labels: string[];
  weights: Map<string, Map<string, number>>;
}

interface PersistedModel {
  version: number;
  trained: number;
  labels: string[];
  weights: [string, [string, number][]][];
}

const emptyModel = (): ModelState => ({ trained: 0, labels: [], weights: new Map() });

let model: ModelState | null = null;
let dirty = false;

const load = (): ModelState => {
  if (model) return model;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      model = emptyModel();
      return model;
    }
    const parsed = JSON.parse(raw) as PersistedModel;
    if (!parsed || parsed.version !== MODEL_VERSION || !Array.isArray(parsed.labels)) {
      model = emptyModel();
      return model;
    }
    const weights = new Map<string, Map<string, number>>();
    for (const [feature, entries] of parsed.weights ?? []) {
      weights.set(feature, new Map(entries));
    }
    model = {
      trained: parsed.trained || 0,
      labels: parsed.labels,
      weights,
    };
  } catch {
    model = emptyModel();
  }
  return model;
};

const persist = () => {
  if (!dirty) return;
  const m = load();
  const payload: PersistedModel = {
    version: MODEL_VERSION,
    trained: m.trained,
    labels: m.labels,
    weights: [...m.weights.entries()].map(([feature, row]) => [feature, [...row.entries()]]),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    dirty = false;
  } catch (e) {
    // 容量不足时对外忽略，不影响记账主流程
    console.warn('学习模型保存失败:', e);
  }
};

const normalizeText = (text: string): string =>
  text.toLowerCase().replace(/[^\u4e00-\u9fa5a-z]+/g, '');

const amountBucket = (amount: number): string => {
  const a = Math.abs(amount);
  if (a < 10) return '<10';
  if (a < 30) return '10-30';
  if (a < 100) return '30-100';
  if (a < 300) return '100-300';
  if (a < 1000) return '300-1000';
  if (a < 5000) return '1000-5000';
  return '5000+';
};

const hourBucket = (d: Date): string => {
  const h = d.getHours();
  if (h < 6) return 'night';
  if (h < 11) return 'morning';
  if (h < 14) return 'noon';
  if (h < 18) return 'afternoon';
  if (h < 22) return 'evening';
  return 'late';
};

export interface FeatureContext {
  note: string;
  merchant?: string;
  amount: number;
  createdAt?: string;
  accountId?: string;
}

/** 特征抽取：文本 1~3 字片段 + 金额/时段/星期/账户上下文（去重） */
const extractFeatures = (ctx: FeatureContext): string[] => {
  const features = new Set<string>();
  const text = normalizeText(`${ctx.note} ${ctx.merchant ?? ''}`);
  for (let i = 0; i < text.length; i++) {
    features.add(`u:${text[i]}`);
    if (i + 1 < text.length) features.add(`b:${text.slice(i, i + 2)}`);
    if (i + 2 < text.length) features.add(`t:${text.slice(i, i + 3)}`);
  }
  const when = ctx.createdAt ? new Date(ctx.createdAt) : new Date();
  features.add(`a:${amountBucket(ctx.amount)}`);
  features.add(`h:${hourBucket(when)}`);
  const dow = when.getDay();
  features.add(`d:${dow === 0 || dow === 6 ? 'weekend' : 'weekday'}`);
  if (ctx.accountId) features.add(`ac:${ctx.accountId}`);
  return [...features];
};

const scoreOf = (m: ModelState, features: string[], label: string): number => {
  let s = 0;
  for (const f of features) {
    const w = m.weights.get(f)?.get(label);
    if (w) s += w;
  }
  return s;
};

/** 一次 softmax + SGD 参数更新 */
const trainOne = (m: ModelState, features: string[], label: string) => {
  if (!m.labels.includes(label)) m.labels.push(label);
  const scores = m.labels.map((l) => scoreOf(m, features, l));
  const max = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - max));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;

  m.labels.forEach((l, i) => {
    const gradient = exps[i] / sum - (l === label ? 1 : 0);
    if (Math.abs(gradient) < 1e-4) return;
    for (const f of features) {
      let row = m.weights.get(f);
      if (!row) {
        row = new Map();
        m.weights.set(f, row);
      }
      const w = row.get(l) ?? 0;
      row.set(l, w - LEARNING_RATE * (gradient + L2 * w));
    }
  });
};

/** 控制模型体积：删掉接近 0 的权重，超上限时再删权重最弱的特征 */
const prune = (m: ModelState) => {
  for (const [feature, row] of [...m.weights.entries()]) {
    for (const [label, w] of [...row.entries()]) {
      if (Math.abs(w) < WEIGHT_EPSILON) row.delete(label);
    }
    if (row.size === 0) m.weights.delete(feature);
  }
  if (m.weights.size <= MAX_FEATURES) return;
  const scored = [...m.weights.entries()].map(([feature, row]) => {
    let norm = 0;
    for (const w of row.values()) norm = Math.max(norm, Math.abs(w));
    return { feature, norm };
  });
  scored.sort((a, b) => b.norm - a.norm);
  const keep = new Set(scored.slice(0, MAX_FEATURES).map((s) => s.feature));
  for (const feature of [...m.weights.keys()]) {
    if (!keep.has(feature)) m.weights.delete(feature);
  }
};

/** 学习一条已保存的流水（用户手动选定的分类即训练标签） */
export const learnFromTransaction = (tx: Transaction) => {
  if (!tx.categoryId) return;
  const m = load();
  const features = extractFeatures({
    note: tx.note ?? '',
    amount: tx.amount,
    createdAt: tx.updatedAt ?? tx.createdAt,
    accountId: tx.accountId,
  });
  trainOne(m, features, tx.categoryId);
  m.trained += 1;
  if (m.trained % CLEANUP_INTERVAL === 0) prune(m);
  dirty = true;
};

/** 批量学习（初始化或批量修改时，只落盘一次） */
export const learnFromTransactions = (transactions: Transaction[]) => {
  for (const tx of transactions) learnFromTransaction(tx);
  persist();
};

/** 首次使用时用已有历史做一次冷启动训练（幂等） */
export const ensureBootstrapped = (transactions: Transaction[]) => {
  const m = load();
  if (m.trained > 0 || transactions.length === 0) return;
  // 时间升序取最近 300 条，让较新的习惯权重更高
  const recent = transactions
    .slice()
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-300);
  for (const tx of recent) learnFromTransaction(tx);
  persist();
};

export interface ModelPrediction {
  categoryId: string;
  confidence: number;
  margin: number;
}

/** 用学习到的模型预测分类（只在该分类仍有效时返回） */
export const predictByModel = (
  transactions: Transaction[],
  ctx: FeatureContext,
  validCategoryIds: Set<string>,
): ModelPrediction | null => {
  ensureBootstrapped(transactions);
  const m = load();
  if (m.trained < MIN_TRAINED) return null;

  const candidates = m.labels.filter((l) => validCategoryIds.has(l));
  if (candidates.length === 0) return null;

  const features = extractFeatures(ctx);
  const scores = candidates.map((l) => scoreOf(m, features, l));
  const max = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - max));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  const ranked = candidates
    .map((label, i) => ({ label, p: exps[i] / sum }))
    .sort((a, b) => b.p - a.p);

  const top = ranked[0];
  return {
    categoryId: top.label,
    confidence: top.p,
    margin: top.p - (ranked[1]?.p ?? 0),
  };
};

/** 学习进度（设置页展示用） */
export const getModelStats = () => {
  const m = load();
  return {
    trained: m.trained,
    features: m.weights.size,
    labels: m.labels.length,
  };
};

export type ModelLevel = 'starter' | 'learner' | 'skilled' | 'expert';

export interface ModelProgress {
  trained: number;
  features: number;
  labels: number;
  level: ModelLevel;
  /** 0~100 的学习进度 */
  percent: number;
  /** 距离下一等级还需学习多少笔，已满级为 null */
  nextAt: number | null;
}

/** 学习等级门槛：50 / 200 / 500 笔 */
const LEVEL_STEPS: { level: ModelLevel; min: number }[] = [
  { level: 'expert', min: 500 },
  { level: 'skilled', min: 200 },
  { level: 'learner', min: 50 },
  { level: 'starter', min: 0 },
];

export const getModelProgress = (): ModelProgress => {
  const { trained, features, labels } = getModelStats();
  const current = LEVEL_STEPS.find((s) => trained >= s.min) ?? LEVEL_STEPS[LEVEL_STEPS.length - 1];
  const index = LEVEL_STEPS.indexOf(current);
  // 下一级（LEVEL_STEPS 按门槛降序，index-1 是更高一级）
  const next = index > 0 ? LEVEL_STEPS[index - 1] : null;
  return {
    trained,
    features,
    labels,
    level: current.level,
    percent: Math.min(100, Math.round((trained / 500) * 100)),
    nextAt: next ? Math.max(0, next.min - trained) : null,
  };
};

/** 重置学习数据（用户可随时清空，回到规则词典） */
export const resetModel = () => {
  model = emptyModel();
  dirty = true;
  persist();
};
