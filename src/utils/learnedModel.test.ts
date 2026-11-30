import { describe, it, expect, beforeEach } from 'vitest';
import {
  learnFromTransactions,
  predictByModel,
  getModelStats,
  resetModel,
} from './learnedModel';
import { Transaction, TransactionType } from '../types';

const makeTx = (
  note: string,
  categoryId: string,
  amount = 30,
  type: TransactionType = 'expense',
): Transaction => ({
  id: Math.random().toString(36).slice(2),
  type,
  amount,
  categoryId,
  note,
  accountId: 'acc-1',
  createdAt: '2026-11-01T10:00:00.000Z',
});

describe('learnedModel 本地在线学习', () => {
  beforeEach(() => {
    resetModel();
  });

  it('学习 3 条同类用词后，能按用词预测分类', () => {
    learnFromTransactions([
      makeTx('星巴克咖啡', 'c-coffee'),
      makeTx('星巴克', 'c-coffee'),
      makeTx('星巴克拿铁', 'c-coffee'),
    ]);
    const p = predictByModel([], { note: '星巴克', amount: 35 }, new Set(['c-coffee', 'c-food']));
    expect(p?.categoryId).toBe('c-coffee');
    expect(p!.confidence).toBeGreaterThan(0.5);
  });

  it('样本不足 3 条时不启用预测', () => {
    learnFromTransactions([makeTx('老王', 'c-food'), makeTx('老王', 'c-food')]);
    const p = predictByModel([], { note: '老王', amount: 20 }, new Set(['c-food']));
    expect(p).toBeNull();
  });

  it('用户纠正后模型跟着改：后学的分类胜出', () => {
    const valid = new Set(['c-food', 'c-travel']);
    learnFromTransactions([
      makeTx('路边摊', 'c-food'),
      makeTx('路边摊', 'c-food'),
      makeTx('路边摊', 'c-food'),
    ]);
    expect(predictByModel([], { note: '路边摊', amount: 20 }, valid)?.categoryId).toBe('c-food');

    learnFromTransactions(
      Array.from({ length: 6 }, () => makeTx('路边摊', 'c-travel')),
    );
    expect(predictByModel([], { note: '路边摊', amount: 20 }, valid)?.categoryId).toBe('c-travel');
  });

  it('只在与仍有效的分类比较时返回结果', () => {
    learnFromTransactions([
      makeTx('健身', 'c-sport'),
      makeTx('健身', 'c-sport'),
      makeTx('健身', 'c-sport'),
    ]);
    expect(predictByModel([], { note: '健身', amount: 50 }, new Set(['c-sport']))).not.toBeNull();
    expect(predictByModel([], { note: '健身', amount: 50 }, new Set(['c-food']))).toBeNull();
  });

  it('重置后学习进度归零', () => {
    learnFromTransactions([makeTx('早餐', 'c-food'), makeTx('早餐', 'c-food'), makeTx('早餐', 'c-food')]);
    expect(getModelStats().trained).toBe(3);
    resetModel();
    expect(getModelStats().trained).toBe(0);
    expect(predictByModel([], { note: '早餐', amount: 10 }, new Set(['c-food']))).toBeNull();
  });
});
