/**
 * 学习闭环：未命中聚类建议 + 可开关零审核自动入库 + 审计持久化
 */
import { Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Pool } from 'pg';
import { ConfigService } from '../config/config.service.js';
import { KnowledgeService } from '../admin/knowledge.service.js';
import { MissExportService } from '../miss/miss-export.service.js';
import { AppLogger } from '../common/logger.js';
import { currentTenantId } from '../common/tenant-scope.js';

export interface MissCluster {
  key: string;
  questions: string[];
  suggestedAnswer?: string;
  risk: 'low' | 'high';
  status?: 'queued' | 'ingested';
}

const HIGH_RISK_HINT =
  /密码|身份证|银行卡|验证码|转账|私下|加微|微信红包|色情|赌博/i;

/** 轻量归一化：同义词 + 去标点空白，供簇键使用 */
export function normalizeQuestion(raw: string): string {
  let s = raw.normalize('NFKC').toLowerCase().trim();
  s = s.replace(/如何|怎样/g, '怎么');
  s = s.replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, '');
  return s;
}

@Injectable()
export class LearningService implements OnModuleDestroy {
  private readonly logger = new AppLogger('LearningService');
  private readonly memoryAudit: Array<Record<string, unknown>> = [];
  private lastQueue: MissCluster[] = [];
  private lastAutoClusterAt: string | null = null;
  private readonly pool: Pool;

  constructor(
    private readonly knowledge: KnowledgeService,
    private readonly missExport: MissExportService,
    @Optional() pool?: Pool,
  ) {
    this.pool =
      pool ??
      new Pool({ connectionString: ConfigService.instance.DATABASE_URL, max: 3 });
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }

  isAutoLearningEnabled(): boolean {
    return Boolean(ConfigService.instance.AUTO_LEARNING_ENABLED);
  }

  isAutoClusterEnabled(): boolean {
    return Boolean(ConfigService.instance.LEARNING_AUTO_CLUSTER_ENABLED);
  }

  getLastAutoClusterAt(): string | null {
    return this.lastAutoClusterAt;
  }

  markAutoClusterRan(at = new Date().toISOString()): void {
    this.lastAutoClusterAt = at;
  }

  /** 归一化前缀聚类；含敏感词或样本过少 → high；questions 保留原文 */
  cluster(questions: readonly string[]): MissCluster[] {
    const map = new Map<string, string[]>();
    for (const q of questions) {
      const norm = normalizeQuestion(q);
      const key = norm.slice(0, 4) || '_empty';
      const list = map.get(key) ?? [];
      list.push(q);
      map.set(key, list);
    }
    return [...map.entries()].map(([key, qs]) => {
      const risky = qs.some((q) => HIGH_RISK_HINT.test(q));
      return {
        key,
        questions: qs,
        risk: risky || qs.length < 3 ? ('high' as const) : ('low' as const),
        status: 'queued' as const,
        suggestedAnswer: this.draftAnswer(qs),
      };
    });
  }

  draftAnswer(questions: readonly string[]): string {
    const sample = questions[0]?.trim() || '（空问题）';
    return `【建议草稿】针对「${sample.slice(0, 80)}」请补充标准答复后入库。`;
  }

  /** 控制器与定时任务共用：拉未命中 → 聚类 → 入队/可选自动入库 */
  async runClusterFromMisses(
    days?: number,
    answers: Record<string, string> = {},
  ): Promise<{ ingested: number; queued: number; clusters: MissCluster[] }> {
    const window =
      days ??
      (Number(ConfigService.instance.LEARNING_CLUSTER_DAYS) > 0
        ? Number(ConfigService.instance.LEARNING_CLUSTER_DAYS)
        : 7);
    const items = await this.missExport.queryItems(window);
    const clusters = this.cluster(items.map((i) => i.question));
    return this.suggestAndMaybeIngest(clusters, answers);
  }

  async getQueue(): Promise<MissCluster[]> {
    try {
      const res = await this.pool.query(
        `SELECT cluster_key AS key, questions, suggested_answer AS "suggestedAnswer", risk, status
           FROM learning_queue
          WHERE tenant_id = $1 AND status = 'queued'
          ORDER BY updated_at DESC`,
        [currentTenantId()],
      );
      if (res.rows.length > 0) {
        return res.rows.map(mapQueueRow);
      }
    } catch (err) {
      this.logger.warn({ detail: 'learning-queue-read-fail', err: (err as Error).message });
    }
    return this.lastQueue.filter((c) => c.status !== 'ingested').map((c) => ({ ...c }));
  }

  async suggestAndMaybeIngest(
    clusters: MissCluster[],
    answers: Record<string, string> = {},
  ): Promise<{ ingested: number; queued: number; clusters: MissCluster[] }> {
    let ingested = 0;
    let queued = 0;
    const auto = this.isAutoLearningEnabled();
    const out: MissCluster[] = [];

    for (const c of clusters) {
      const answer = (answers[c.key] ?? c.suggestedAnswer ?? this.draftAnswer(c.questions)).trim();
      const item: MissCluster = {
        ...c,
        suggestedAnswer: answer,
        status: 'queued',
      };

      if (c.risk === 'high') {
        queued += 1;
        out.push(item);
        continue;
      }

      if (auto && answers[c.key]?.trim()) {
        await this.knowledge.ingestQa([{ question: c.questions[0], answer }]);
        await this.appendAudit({
          action: 'auto-learn',
          clusterKey: c.key,
          question: c.questions[0],
          answer,
          risk: c.risk,
        });
        item.status = 'ingested';
        ingested += 1;
      } else {
        queued += 1;
      }
      out.push(item);
    }

    this.lastQueue = out.filter((c) => c.status === 'queued');
    await this.persistQueue(out);
    this.logger.log({ detail: 'learning-pass', ingested, queued, auto });
    return { ingested, queued, clusters: out };
  }

  async approve(input: { key: string; answer?: string }): Promise<MissCluster> {
    const found =
      this.lastQueue.find((c) => c.key === input.key) ??
      ({ key: input.key, questions: [input.key], risk: 'high' as const, suggestedAnswer: '' });
    const answer = (input.answer ?? found.suggestedAnswer ?? this.draftAnswer(found.questions)).trim();
    if (!answer) throw new Error('answer required');
    await this.knowledge.ingestQa([{ question: found.questions[0], answer }]);
    await this.appendAudit({
      action: 'manual-approve',
      clusterKey: found.key,
      question: found.questions[0],
      answer,
      risk: found.risk,
    });
    const ingested: MissCluster = { ...found, suggestedAnswer: answer, status: 'ingested' };
    this.lastQueue = this.lastQueue.filter((c) => c.key !== input.key);
    await this.persistQueue([ingested]);
    return ingested;
  }

  async getAudit(limit = 100): Promise<readonly Record<string, unknown>[]> {
    try {
      const res = await this.pool.query(
        `SELECT id, action, cluster_key AS "clusterKey", question, answer, risk, detail, created_at AS "createdAt"
           FROM learning_audit
          WHERE tenant_id = $1
          ORDER BY created_at DESC
          LIMIT $2`,
        [currentTenantId(), Math.min(Math.max(limit, 1), 500)],
      );
      if (res.rows.length > 0) return res.rows;
    } catch (err) {
      this.logger.warn({ detail: 'learning-audit-read-fail', err: (err as Error).message });
    }
    return this.memoryAudit.slice(-limit).reverse();
  }

  private async persistQueue(items: MissCluster[]): Promise<void> {
    for (const item of items) {
      try {
        await this.pool.query(
          `INSERT INTO learning_queue
             (tenant_id, cluster_key, questions, suggested_answer, risk, status, updated_at)
           VALUES ($1,$2,$3::jsonb,$4,$5,$6,now())
           ON CONFLICT (tenant_id, cluster_key) DO UPDATE SET
             questions = EXCLUDED.questions,
             suggested_answer = EXCLUDED.suggested_answer,
             risk = EXCLUDED.risk,
             status = EXCLUDED.status,
             updated_at = now()`,
          [
            currentTenantId(),
            item.key,
            JSON.stringify(item.questions),
            item.suggestedAnswer ?? '',
            item.risk,
            item.status ?? 'queued',
          ],
        );
      } catch (err) {
        this.logger.warn({ detail: 'learning-queue-write-fail', err: (err as Error).message });
      }
    }
  }

  private async appendAudit(row: {
    action: string;
    clusterKey: string;
    question: string;
    answer: string;
    risk: string;
  }): Promise<void> {
    const entry = {
      at: new Date().toISOString(),
      ...row,
    };
    this.memoryAudit.push(entry);
    try {
      await this.pool.query(
        `INSERT INTO learning_audit (tenant_id, action, cluster_key, question, answer, risk, detail, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,now())`,
        [
          currentTenantId(),
          row.action,
          row.clusterKey,
          row.question,
          row.answer,
          row.risk,
          JSON.stringify({}),
        ],
      );
    } catch (err) {
      this.logger.warn({ detail: 'learning-audit-write-fail', err: (err as Error).message });
    }
  }
}

function mapQueueRow(row: Record<string, unknown>): MissCluster {
  const questions = Array.isArray(row.questions)
    ? (row.questions as string[])
    : typeof row.questions === 'string'
      ? (JSON.parse(row.questions) as string[])
      : [];
  return {
    key: String(row.key),
    questions,
    suggestedAnswer: row.suggestedAnswer == null ? undefined : String(row.suggestedAnswer),
    risk: row.risk === 'high' ? 'high' : 'low',
    status: row.status === 'ingested' ? 'ingested' : 'queued',
  };
}
