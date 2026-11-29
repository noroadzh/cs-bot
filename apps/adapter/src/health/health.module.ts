import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { MetricsController } from './metrics.controller.js';
import { MetricsService } from './metrics.service.js';
import { ConfigService } from '../config/config.service.js';
import { UsageModule } from '../usage/usage.module.js';
import { LicenseModule } from '../license/license.module.js';

const HealthRedis = {
  provide: 'HEALTH_REDIS',
  useFactory: () => {
    const cfg = ConfigService.instance;
    const Redis = require('ioredis').Redis;
    return new Redis({ host: cfg.REDIS_HOST, port: cfg.REDIS_PORT, password: cfg.REDIS_PASSWORD || undefined, lazyConnect: true, connectTimeout: 20_000 });
  },
};

const HealthPg = {
  provide: 'HEALTH_PG',
  useFactory: () => {
    const cfg = ConfigService.instance;
    const { Client } = require('pg');
    return new Client({ connectionString: cfg.DATABASE_URL, connectionTimeoutMillis: 20_000 });
  },
};

@Module({
  // 必须 import LicenseModule：禁止在此再 providers: [LicenseService]，
  // 否则与闸门各持一份缓存，验收里 revalidate() 改不到入口实例。
  imports: [UsageModule, LicenseModule],
  controllers: [HealthController, MetricsController],
  providers: [HealthRedis, HealthPg, MetricsService],
})
export class HealthModule {}
