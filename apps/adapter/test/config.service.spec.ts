/**
 * ConfigService 配置加载单元测试
 *
 * 策略：AppConfigSchema.safeParse 是真正的 fail-fast 校验逻辑，
 * 此 suite 直接测 schema（不调用 ConfigService.onModuleInit，避免 process.exit(1)）。
 */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { AppConfigSchema } from '../src/config/config.schema.js';
import { setConfig, resetConfig } from './__setup__/test-helpers.js';

const validEnv: Record<string, unknown> = {
  WECHAT_CORP_ID: 'ww1234567890abcdef',
  WECHAT_AGENT_ID: 1000001,
  WECHAT_AGENT_SECRET: 'test_secret_abcdefgh',
  WECHAT_TOKEN: 'TokenTest',
  WECHAT_ENCODING_AES_KEY: 'A'.repeat(43),
  FASTGPT_BASE_URL: 'https://fastgpt.example.com',
  FASTGPT_API_KEY: 'fastgpt-mock-key-1234',
  LLM_PRIMARY_BASE_URL: 'https://llm-primary.example.com',
  LLM_PRIMARY_API_KEY: 'llm-primary-mock-1234',
  LLM_FALLBACK_BASE_URL: 'https://llm-fallback.example.com',
  LLM_FALLBACK_API_KEY: 'llm-fallback-mock-1234',
  ADMIN_PASSWORD: 'admin-test-pwd',
  USE_MOCK_LLM: true,
  USE_MOCK_LICENSE: true,
  ALLOWED_ADMIN_IPS: '127.0.0.1/32,10.0.0.0/8',
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: 6379,
  DATABASE_URL: 'postgresql://cs:cs@127.0.0.1:5432/csbot',
};

const makeEnv = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ ...validEnv, ...overrides });

describe('AppConfigSchema', () => {
  it('3.2.a 必填字段缺失：safeParse 返回 success=false 且 issues 数 > 0', () => {
    const { WECHAT_CORP_ID, ...rest } = validEnv;
    const result = AppConfigSchema.safeParse(rest);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.length).toBeGreaterThan(0);
      // 至少有一处是 WECHAT_CORP_ID 缺失
      const paths = result.error.issues.map((i: any) => i.path.join('.'));
      expect(paths).toContain('WECHAT_CORP_ID');
    }
  });

  it('3.2.b 字段类型错误：WECHAT_AGENT_ID 是字符串而非数字 → success=false', () => {
    const bad = makeEnv({ WECHAT_AGENT_ID: 'not-a-number' });
    const result = AppConfigSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((i: any) => i.path.join('.'));
      expect(paths).toContain('WECHAT_AGENT_ID');
    }
  });

  it('3.2.c WECHAT_ENCODING_AES_KEY 长度错误（非 43 字符）→ success=false', () => {
    const bad = makeEnv({ WECHAT_ENCODING_AES_KEY: 'too-short' });
    const result = AppConfigSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((i: any) => i.path.join('.'));
      expect(paths).toContain('WECHAT_ENCODING_AES_KEY');
    }
  });

  it('3.2.d FASTGPT_BASE_URL 不是合法 URL → success=false', () => {
    const bad = makeEnv({ FASTGPT_BASE_URL: 'not-a-url' });
    const result = AppConfigSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((i: any) => i.path.join('.'));
      expect(paths).toContain('FASTGPT_BASE_URL');
    }
  });

  it('3.2.e 多个字段同时错误：safeParse 在首处失败即停止，仍返回 issues', () => {
    const bad = makeEnv({ WECHAT_CORP_ID: '', WECHAT_TOKEN: 'x' });
    const result = AppConfigSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('3.2.f 正常实例化：safeParse 返回 success=true，输出包含全部字段', () => {
    const result = AppConfigSchema.safeParse(validEnv);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.WECHAT_CORP_ID).toBe('ww1234567890abcdef');
      expect(result.data.WECHAT_AGENT_ID).toBe(1000001);
      expect(result.data.CONFIDENCE_THRESHOLD).toBeCloseTo(0.75, 2);
      expect(result.data.USE_MOCK_LLM).toBe(true);
      expect(result.data.ALLOWED_ADMIN_IPS).toBe('127.0.0.1/32,10.0.0.0/8');
    }
  });

  it('3.2.g 默认值生效：ADMIN_USER 不传 → 默认 "admin"', () => {
    const { ADMIN_USER: _omit, ...rest } = validEnv;
    const result = AppConfigSchema.safeParse(rest);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.ADMIN_USER).toBe('admin');
    }
  });

  it('3.2.h 可选字段不传：WECHAT_BOT_USER_ID 不传 → 默认空字符串', () => {
    const { WECHAT_BOT_USER_ID: _omit, ...rest } = validEnv;
    const result = AppConfigSchema.safeParse(rest);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.WECHAT_BOT_USER_ID).toBe('');
    }
  });

  const paymentNativeKeys = [
    'PAYMENT_WECHAT_APP_ID',
    'PAYMENT_WECHAT_SERIAL_NO',
    'PAYMENT_WECHAT_PRIVATE_KEY',
    'PAYMENT_WECHAT_API_V3_KEY',
    'PAYMENT_WECHAT_PLATFORM_CERT',
    'PAYMENT_WECHAT_NOTIFY_URL',
    'PAYMENT_ALIPAY_PUBLIC_KEY',
    'PAYMENT_ALIPAY_NOTIFY_URL',
  ] as const;

  it('payment native deepen: 新支付字段未传 → 默认空字符串', () => {
    const result = AppConfigSchema.safeParse(validEnv);
    expect(result.success).toBe(true);
    if (result.success) {
      for (const key of paymentNativeKeys) {
        expect(result.data[key]).toBe('');
      }
      expect(result.data.PAYMENT_WECHAT_MCH_ID).toBe('');
      expect(result.data.PAYMENT_WECHAT_API_KEY).toBe('');
      expect(result.data.PAYMENT_ALIPAY_APP_ID).toBe('');
      expect(result.data.PAYMENT_ALIPAY_PRIVATE_KEY).toBe('');
    }
  });

  it('payment native deepen: 新支付字段传入 → safeParse 保留原值', () => {
    const paymentOverrides = Object.fromEntries(
      paymentNativeKeys.map((k, i) => [k, `value-${i}`]),
    ) as Record<string, string>;
    const result = AppConfigSchema.safeParse({
      ...validEnv,
      PAYMENT_WECHAT_MCH_ID: 'mch-test',
      PAYMENT_WECHAT_API_KEY: 'legacy-api-key',
      ...paymentOverrides,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.PAYMENT_WECHAT_MCH_ID).toBe('mch-test');
      for (const key of paymentNativeKeys) {
        expect(result.data[key]).toBe(paymentOverrides[key]);
      }
    }
  });
});

describe('ConfigService.instance 静态访问器', () => {
  afterEach(() => resetConfig());

  it('未初始化时访问 instance → 抛 "not initialized yet"', () => {
    resetConfig();
    const { ConfigService } = require('../src/config/config.service.js');
    expect(() => ConfigService.instance).toThrow(/not initialized/);
  });

  it('注入 _instance 后访问 instance → 返回注入的配置值', () => {
    setConfig({ WECHAT_CORP_ID: 'ww-test-12345678', ADMIN_PASSWORD: 'pwd' });
    const { ConfigService } = require('../src/config/config.service.js');
    expect(ConfigService.instance.WECHAT_CORP_ID).toBe('ww-test-12345678');
    expect(ConfigService.instance.ADMIN_PASSWORD).toBe('pwd');
  });

  it('payment native deepen: setConfig 可读写新支付字段', () => {
    setConfig({
      PAYMENT_WECHAT_APP_ID: 'wx-app',
      PAYMENT_WECHAT_SERIAL_NO: 'serial-1',
      PAYMENT_WECHAT_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----',
      PAYMENT_WECHAT_API_V3_KEY: 'v3-key-32chars-long-enough-here',
      PAYMENT_WECHAT_PLATFORM_CERT: '-----BEGIN CERTIFICATE-----',
      PAYMENT_WECHAT_NOTIFY_URL: 'https://pay.example.com/wechat/notify',
      PAYMENT_ALIPAY_PUBLIC_KEY: 'alipay-pub',
      PAYMENT_ALIPAY_NOTIFY_URL: 'https://pay.example.com/alipay/notify',
    });
    const { ConfigService } = require('../src/config/config.service.js');
    const inst = ConfigService.instance;
    expect(inst.PAYMENT_WECHAT_APP_ID).toBe('wx-app');
    expect(inst.PAYMENT_WECHAT_SERIAL_NO).toBe('serial-1');
    expect(inst.PAYMENT_WECHAT_NOTIFY_URL).toBe('https://pay.example.com/wechat/notify');
    expect(inst.PAYMENT_ALIPAY_PUBLIC_KEY).toBe('alipay-pub');
    expect(inst.PAYMENT_ALIPAY_NOTIFY_URL).toBe('https://pay.example.com/alipay/notify');
  });
});

describe('ConfigService.onModuleInit', () => {
  const ORIGINAL_EXIT = process.exit;

  beforeEach(() => resetConfig()); // onModuleInit 从 process.env 重新解析，不依赖已有 _instance
  afterEach(() => {
    resetConfig();
    process.exit = ORIGINAL_EXIT;
  });

  it('环境变量齐备 → safeParse 成功 → 写入 _instance', async () => {
    const { ConfigService } = require('../src/config/config.service.js');
    const svc = new ConfigService();

    await svc.onModuleInit();

    expect(ConfigService.instance).toBeDefined();
    // 值来自 test/__setup__/env.ts 的 ENV_OVERRIDES
    expect(ConfigService.instance.WECHAT_CORP_ID).toBe('ww1234567890abcdef');
  });

  it('环境变量缺失 → safeParse 失败 → console.error 后 process.exit(1)', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    // 模拟真实 exit 语义：立即中断后续执行，避免读到 undefined.USE_MOCK_LLM
    const exitSpy = jest.fn(() => {
      throw new Error('__process_exit__');
    }) as unknown as typeof process.exit;
    process.exit = exitSpy;

    const saved = { ...process.env };
    for (const k of ['WECHAT_CORP_ID', 'WECHAT_AGENT_SECRET', 'ADMIN_PASSWORD', 'DATABASE_URL']) {
      delete process.env[k];
    }
    try {
      const { ConfigService } = require('../src/config/config.service.js');
      const svc = new ConfigService();
      // 真实 process.exit(1) 会杀进程；stub 成抛错以便断言（onModuleInit 是同步函数）
      expect(() => svc.onModuleInit()).toThrow('__process_exit__');
    } finally {
      Object.assign(process.env, saved);
    }

    expect(errSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
    errSpy.mockRestore();
  });
});