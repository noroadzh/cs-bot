/**
 * 低峰定时聚类：写入 durable learning_queue，不进 QA 热路径
 */
import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AppLogger } from '../common/logger.js';
import { LearningService } from './learning.service.js';

@Injectable()
export class LearningClusterScheduler {
  private readonly logger = new AppLogger('LearningClusterScheduler');

  constructor(private readonly learning: LearningService) {}

  /** 04:10 Asia/Shanghai — 避开 miss/import 清理窗口 */
  @Cron('10 4 * * *', { timeZone: 'Asia/Shanghai' })
  async tick(): Promise<void> {
    if (!this.learning.isAutoClusterEnabled()) {
      this.logger.log({ detail: 'auto-cluster-skip', reason: 'disabled' });
      return;
    }
    try {
      const res = await this.learning.runClusterFromMisses();
      this.learning.markAutoClusterRan();
      this.logger.log({
        detail: 'auto-cluster',
        ingested: res.ingested,
        queued: res.queued,
        clusters: res.clusters.length,
      });
    } catch (err) {
      this.logger.warn({ detail: 'auto-cluster-fail', err: (err as Error).message });
    }
  }
}
