import { describe, it, expect, afterEach, jest } from '@jest/globals';
import { LearningService, normalizeQuestion } from '../src/learning/learning.service.js';
import { LearningClusterScheduler } from '../src/learning/learning-cluster.scheduler.js';
import { setConfig, resetConfig } from './__setup__/test-helpers.js';

function mockPool(rows: unknown[] = []) {
  return {
    query: jest.fn(async () => ({ rows })),
    end: jest.fn(async () => undefined),
  };
}

function svc(knowledge: any, pool: any, missExport?: any) {
  return new LearningService(
    knowledge,
    missExport ?? { queryItems: jest.fn(async () => []) },
    pool,
  );
}

describe('LearningService auto-learning', () => {
  afterEach(() => resetConfig());

  it('默认关闭：有答案也不自动入库，但仍生成建议草稿', async () => {
    setConfig({ AUTO_LEARNING_ENABLED: false, DATABASE_URL: 'postgres://x' });
    const knowledge = { ingestQa: jest.fn(async () => ({ datasetId: 'd', ids: ['1'] })) };
    const learning = svc(knowledge as any, mockPool() as any);
    const clusters = learning.cluster(['怎么退款', '怎么退款啊', '怎么退款呢']);
    expect(clusters[0].suggestedAnswer).toContain('建议草稿');
    const res = await learning.suggestAndMaybeIngest(clusters, { [clusters[0].key]: '按订单退款' });
    expect(learning.isAutoLearningEnabled()).toBe(false);
    expect(res.ingested).toBe(0);
    expect(knowledge.ingestQa).not.toHaveBeenCalled();
    expect((await learning.getQueue()).length).toBeGreaterThan(0);
  });

  it('如何/怎么 归一化后同簇', () => {
    setConfig({ DATABASE_URL: 'postgres://x' });
    expect(normalizeQuestion('如何退款？').slice(0, 4)).toBe(
      normalizeQuestion('怎么退款啊').slice(0, 4),
    );
    const learning = svc({ ingestQa: jest.fn() } as any, mockPool() as any);
    const clusters = learning.cluster(['如何退款？', '怎么退款啊', '怎么退款呢']);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].questions).toHaveLength(3);
  });

  it('标点噪声归一化后同簇', () => {
    setConfig({ DATABASE_URL: 'postgres://x' });
    const learning = svc({ ingestQa: jest.fn() } as any, mockPool() as any);
    const clusters = learning.cluster(['怎么退款！！', '怎么退款...', '怎么退款？？']);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].questions).toHaveLength(3);
  });

  it('队列写入后可被新实例从存储读出', async () => {
    setConfig({ AUTO_LEARNING_ENABLED: false, DATABASE_URL: 'postgres://x', TENANT_ID: 't1' });
    const store: Record<string, Record<string, unknown>> = {};
    const pool = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        if (String(sql).includes('INSERT INTO learning_queue')) {
          const key = String(params?.[1]);
          store[key] = {
            key,
            questions: JSON.parse(String(params?.[2] ?? '[]')),
            suggestedAnswer: params?.[3],
            risk: params?.[4],
            status: params?.[5],
          };
          return { rows: [] };
        }
        if (String(sql).includes('FROM learning_queue')) {
          return {
            rows: Object.values(store).filter((r) => r.status === 'queued'),
          };
        }
        return { rows: [] };
      }),
      end: jest.fn(async () => undefined),
    };
    const knowledge = { ingestQa: jest.fn(async () => ({ datasetId: 'd', ids: ['1'] })) };
    const first = svc(knowledge as any, pool as any);
    const clusters = first.cluster(['怎么退款', '怎么退款啊', '怎么退款呢']);
    await first.suggestAndMaybeIngest(clusters, {});
    const restarted = svc(knowledge as any, pool as any);
    const queued = await restarted.getQueue();
    expect(queued.length).toBeGreaterThan(0);
    expect(queued[0].questions[0]).toContain('退款');
  });

  it('开启后低风险且提供答案时自动入库并写审计', async () => {
    setConfig({ AUTO_LEARNING_ENABLED: true, DATABASE_URL: 'postgres://x' });
    const knowledge = { ingestQa: jest.fn(async () => ({ datasetId: 'd', ids: ['1'] })) };
    const pool = mockPool();
    const learning = svc(knowledge as any, pool as any);
    const clusters = learning.cluster(['怎么退款', '怎么退款啊', '怎么退款呢']);
    expect(clusters[0].risk).toBe('low');
    const res = await learning.suggestAndMaybeIngest(clusters, { [clusters[0].key]: '按订单退款' });
    expect(res.ingested).toBe(1);
    expect(knowledge.ingestQa).toHaveBeenCalled();
    const insertSql = (pool.query.mock.calls as unknown as Array<[string]>).map((c) => c[0]).join('\n');
    expect(insertSql).toContain('INSERT INTO learning_audit');
  });

  it('高风险即使开启也不自动入库', async () => {
    setConfig({ AUTO_LEARNING_ENABLED: true, DATABASE_URL: 'postgres://x' });
    const knowledge = { ingestQa: jest.fn(async () => ({ datasetId: 'd', ids: ['1'] })) };
    const learning = svc(knowledge as any, mockPool() as any);
    const clusters = learning.cluster(['银行卡密码是多少']);
    expect(clusters[0].risk).toBe('high');
    const res = await learning.suggestAndMaybeIngest(clusters, { [clusters[0].key]: '勿泄露' });
    expect(res.ingested).toBe(0);
    expect(knowledge.ingestQa).not.toHaveBeenCalled();
  });

  it('人工 approve 可入库高风险并写审计', async () => {
    setConfig({ AUTO_LEARNING_ENABLED: true, DATABASE_URL: 'postgres://x' });
    const knowledge = { ingestQa: jest.fn(async () => ({ datasetId: 'd', ids: ['1'] })) };
    const pool = mockPool();
    const learning = svc(knowledge as any, pool as any);
    const clusters = learning.cluster(['怎么退']);
    await learning.suggestAndMaybeIngest(clusters, {});
    const approved = await learning.approve({ key: clusters[0].key, answer: '人工标准答' });
    expect(approved.status).toBe('ingested');
    expect(knowledge.ingestQa).toHaveBeenCalled();
  });

  it('runClusterFromMisses 走 miss 导出', async () => {
    setConfig({ AUTO_LEARNING_ENABLED: false, DATABASE_URL: 'postgres://x', LEARNING_CLUSTER_DAYS: 7 });
    const queryItems = jest.fn(async (_days: number) => [
      { question: '如何退款' },
      { question: '怎么退款' },
      { question: '怎么退款呢' },
    ]);
    const learning = svc({ ingestQa: jest.fn() } as any, mockPool() as any, { queryItems } as any);
    const res = await learning.runClusterFromMisses();
    expect(queryItems.mock.calls[0]?.[0]).toBe(7);
    expect(res.queued).toBeGreaterThan(0);
  });
});

describe('LearningClusterScheduler', () => {
  afterEach(() => resetConfig());

  it('开关关闭时不跑聚类', async () => {
    setConfig({ LEARNING_AUTO_CLUSTER_ENABLED: false, DATABASE_URL: 'postgres://x' });
    const learning = {
      isAutoClusterEnabled: () => false,
      runClusterFromMisses: jest.fn(async () => ({ ingested: 0, queued: 0, clusters: [] })),
      markAutoClusterRan: jest.fn(),
    };
    await new LearningClusterScheduler(learning as any).tick();
    expect(learning.runClusterFromMisses).not.toHaveBeenCalled();
  });

  it('开关开启时跑共享路径并记录时间', async () => {
    setConfig({ LEARNING_AUTO_CLUSTER_ENABLED: true, DATABASE_URL: 'postgres://x' });
    const learning = {
      isAutoClusterEnabled: () => true,
      runClusterFromMisses: jest.fn(async () => ({ ingested: 0, queued: 2, clusters: [{}, {}] })),
      markAutoClusterRan: jest.fn(),
    };
    await new LearningClusterScheduler(learning as any).tick();
    expect(learning.runClusterFromMisses).toHaveBeenCalled();
    expect(learning.markAutoClusterRan).toHaveBeenCalled();
  });
});
