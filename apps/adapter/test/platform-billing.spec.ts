import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import {
  createCipheriv,
  createSign,
  generateKeyPairSync,
  randomBytes,
} from 'node:crypto';
import { BillingService } from '../src/platform/billing.service.js';
import {
  resolvePaymentProvider,
  signPaymentWebhook,
  type PaymentHttpPost,
} from '../src/platform/billing/payment-provider.js';
import {
  WechatPaymentProvider,
  parseAndVerifyNotify,
} from '../src/platform/billing/wechat-native.provider.js';
import {
  AlipayPaymentProvider,
  formatAlipayPrecreateTimestamp,
  parseAndVerifyNotify as parseAndVerifyAlipayNotify,
} from '../src/platform/billing/alipay-native.provider.js';
import { SelfServeWebhooksController } from '../src/platform/self-serve-webhooks.controller.js';
import { setConfig, resetConfig } from './__setup__/test-helpers.js';

const CODE_URL = 'weixin://wxpay/bizpayurl?pr=test';
const QR_CODE = 'https://qr.alipay.com/bax00000test';

/** APIv3 key must be 32 bytes for AES-256-GCM */
const API_V3_KEY = '0123456789abcdef0123456789abcdef';

function generateRsaPemPair() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

/** Native v3 全量凭证桩（真实 RSA，离线 fixture） */
function wechatNativeEnvStub(extra: Record<string, string> = {}) {
  const merchant = generateRsaPemPair();
  const platform = generateRsaPemPair();
  return {
    env: {
      PAYMENT_WECHAT_MCH_ID: 'mch-1',
      PAYMENT_WECHAT_API_KEY: 'wx-key-12345678',
      PAYMENT_WECHAT_APP_ID: 'wx-app-1',
      PAYMENT_WECHAT_SERIAL_NO: 'serial-1',
      PAYMENT_WECHAT_PRIVATE_KEY: merchant.privateKeyPem,
      PAYMENT_WECHAT_API_V3_KEY: API_V3_KEY,
      PAYMENT_WECHAT_PLATFORM_CERT: platform.publicKeyPem,
      PAYMENT_WECHAT_NOTIFY_URL: 'https://pay.example.com/wechat/notify',
      ...extra,
    },
    merchant,
    platform,
  };
}

function stubWechatHttp(codeUrl = CODE_URL): PaymentHttpPost {
  return jest.fn(async () => ({
    status: 200,
    data: { code_url: codeUrl },
  })) as PaymentHttpPost;
}

/** Alipay trade.precreate 全量凭证桩（真实 RSA，离线 fixture） */
function alipayNativeEnvStub(extra: Record<string, string> = {}) {
  const merchant = generateRsaPemPair();
  const alipayPlatform = generateRsaPemPair();
  return {
    env: {
      PAYMENT_ALIPAY_APP_ID: 'ali-app-1',
      PAYMENT_ALIPAY_PRIVATE_KEY: merchant.privateKeyPem,
      PAYMENT_ALIPAY_PUBLIC_KEY: alipayPlatform.publicKeyPem,
      PAYMENT_ALIPAY_NOTIFY_URL: 'https://pay.example.com/alipay/notify',
      ...extra,
    },
    merchant,
    alipayPlatform,
  };
}

function stubAlipayHttp(qrCode = QR_CODE): PaymentHttpPost {
  return jest.fn(async () => ({
    status: 200,
    data: {
      alipay_trade_precreate_response: {
        code: '10000',
        msg: 'Success',
        out_trade_no: 'ignored-by-client',
        qr_code: qrCode,
      },
      sign: 'stub-sign',
    },
  })) as PaymentHttpPost;
}

function parseAlipayFormBody(raw: unknown): Record<string, string> {
  if (typeof raw === 'string') {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  return raw as Record<string, string>;
}

function parseWechatJsonBody(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as Record<string, unknown>;
  }
  return raw as Record<string, unknown>;
}

/** Build Alipay async notify form fields (self-consistent RSA2 fixture). */
function buildAlipayNotifyFixture(opts: {
  outTradeNo: string;
  amountCents: number;
  alipayPrivateKeyPem: string;
  badSignature?: boolean;
  tradeStatus?: string;
}) {
  const totalAmount = (opts.amountCents / 100).toFixed(2);
  const fields: Record<string, string> = {
    notify_time: new Date().toISOString().replace('T', ' ').slice(0, 19),
    notify_type: 'trade_status_sync',
    notify_id: 'notify-1',
    app_id: 'ali-app-1',
    charset: 'utf-8',
    version: '1.0',
    sign_type: 'RSA2',
    trade_no: '2024112922001100000001',
    out_trade_no: opts.outTradeNo,
    trade_status: opts.tradeStatus ?? 'TRADE_SUCCESS',
    total_amount: totalAmount,
    receipt_amount: totalAmount,
    seller_id: '2088seller',
  };
  const content = Object.keys(fields)
    .filter((k) => k !== 'sign' && k !== 'sign_type')
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('&');
  const signer = createSign('RSA-SHA256');
  signer.update(content, 'utf8');
  signer.end();
  let signature = signer.sign(opts.alipayPrivateKeyPem, 'base64');
  if (opts.badSignature) {
    signature = Buffer.from('bad-alipay-signature-xxxxxxxxxxxx').toString('base64');
  }
  return { ...fields, sign: signature };
}

function makeBillingPool() {
  const store = new Map<string, Record<string, unknown>>();
  return {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO billing_order')) {
        const row = {
          id: params[0],
          tenant_id: params[1],
          days: params[2],
          amount_cents: params[3],
          channel: params[4],
          status: 'created',
          created_at: new Date().toISOString(),
          paid_at: null,
        };
        store.set(String(params[0]), row);
        return { rows: [row] };
      }
      if (sql.includes('FROM billing_order WHERE id')) {
        const row = store.get(String(params[0]));
        return { rows: row ? [row] : [] };
      }
      if (sql.includes('UPDATE billing_order')) {
        const row = store.get(String(params[0]));
        if (!row || row.status === 'paid') return { rows: row ? [row] : [] };
        row.status = 'paid';
        row.paid_at = new Date().toISOString();
        return { rows: [row] };
      }
      return { rows: [] };
    }),
    end: jest.fn(async () => undefined),
  };
}

/** Build WeChat APIv3 notify body + headers (self-consistent fixture). */
function buildWechatNotifyFixture(opts: {
  outTradeNo: string;
  amountCents: number;
  apiV3Key: string;
  platformPrivateKeyPem: string;
  badSignature?: boolean;
  tradeState?: string;
}) {
  const plaintext = JSON.stringify({
    out_trade_no: opts.outTradeNo,
    amount: { total: opts.amountCents, currency: 'CNY' },
    trade_state: opts.tradeState ?? 'SUCCESS',
  });
  // APIv3: resource.nonce UTF-8 bytes are the AES-GCM IV (12 bytes)
  const nonceStr = randomBytes(12).toString('hex').slice(0, 12);
  const associatedData = 'transaction';
  const cipher = createCipheriv(
    'aes-256-gcm',
    Buffer.from(opts.apiV3Key, 'utf8'),
    Buffer.from(nonceStr, 'utf8'),
  );
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const resource = {
    algorithm: 'AEAD_AES_256_GCM',
    ciphertext: Buffer.concat([encrypted, authTag]).toString('base64'),
    associated_data: associatedData,
    nonce: nonceStr,
    original_type: 'transaction',
  };

  const bodyObj = {
    id: 'ev-1',
    create_time: new Date().toISOString(),
    resource_type: 'encrypt-resource',
    event_type: 'TRANSACTION.SUCCESS',
    resource,
  };
  const rawBody = JSON.stringify(bodyObj);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const headerNonce = randomBytes(8).toString('hex');
  const message = `${timestamp}\n${headerNonce}\n${rawBody}\n`;
  const signer = createSign('RSA-SHA256');
  signer.update(message);
  signer.end();
  let signature = signer.sign(opts.platformPrivateKeyPem, 'base64');
  if (opts.badSignature) {
    signature = Buffer.from('bad-signature-bytes-xxxxxxxxxxxx').toString('base64');
  }
  return {
    rawBody,
    headers: {
      'wechatpay-timestamp': timestamp,
      'wechatpay-nonce': headerNonce,
      'wechatpay-signature': signature,
      'wechatpay-serial': 'plat-serial-1',
    },
  };
}

describe('platform billing providers', () => {
  beforeEach(() => setConfig({ SELF_SERVE_ENABLED: true }));
  afterEach(() => resetConfig());

  it('仅旧版 MCH_ID+API_KEY 时 wechat configured 为 false', () => {
    setConfig({
      PAYMENT_WECHAT_MCH_ID: 'mch-1',
      PAYMENT_WECHAT_API_KEY: 'wx-key-12345678',
    });
    expect(resolvePaymentProvider('wechat').configured()).toBe(false);
    expect(resolvePaymentProvider('alipay').configured()).toBe(false);
  });

  it('微信 Native createPrepay 返回 code_url 且不 markPaid', async () => {
    const { env } = wechatNativeEnvStub();
    setConfig(env);
    const httpPost = stubWechatHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);

    const created = await billing.createOrder({
      tenantId: 't1',
      days: 30,
      amountCents: 9900,
      channel: 'wechat',
    });

    expect(created.status).toBe('created');
    expect(created.prepay?.provider).toBe('wechat');
    expect(created.prepay?.payload.code_url).toBe(CODE_URL);
    expect(created.prepay?.payload.outTradeNo).toBe(created.id);
    expect(renew).not.toHaveBeenCalled();
    expect(httpPost).toHaveBeenCalled();
    const [, rawBody, headers] = (httpPost as jest.Mock).mock.calls[0] as [
      string,
      unknown,
      Record<string, string>,
    ];
    expect(typeof rawBody).toBe('string');
    const body = parseWechatJsonBody(rawBody);
    expect(String(headers.Authorization ?? headers.authorization)).toContain(
      'WECHATPAY2-SHA256-RSA2048',
    );
    expect(body).toMatchObject({
      appid: 'wx-app-1',
      mchid: 'mch-1',
      description: expect.any(String),
      out_trade_no: created.id,
      notify_url: 'https://pay.example.com/wechat/notify',
      amount: { total: 9900, currency: 'CNY' },
    });
  });

  it('parseAndVerifyNotify 解密 resource 得到金额；坏签名 / 非 SUCCESS 拒绝', () => {
    const { env, platform } = wechatNativeEnvStub();
    setConfig(env);
    const outTradeNo = 'order-uuid-001';
    const amountCents = 9900;
    const good = buildWechatNotifyFixture({
      outTradeNo,
      amountCents,
      apiV3Key: API_V3_KEY,
      platformPrivateKeyPem: platform.privateKeyPem,
    });
    const parsed = parseAndVerifyNotify(good.rawBody, good.headers);
    expect(parsed).toEqual({ outTradeNo, amountCents });

    const bad = buildWechatNotifyFixture({
      outTradeNo,
      amountCents,
      apiV3Key: API_V3_KEY,
      platformPrivateKeyPem: platform.privateKeyPem,
      badSignature: true,
    });
    expect(() => parseAndVerifyNotify(bad.rawBody, bad.headers)).toThrow(/invalid|signature/i);

    const notSuccess = buildWechatNotifyFixture({
      outTradeNo,
      amountCents,
      apiV3Key: API_V3_KEY,
      platformPrivateKeyPem: platform.privateKeyPem,
      tradeState: 'CLOSED',
    });
    expect(() => parseAndVerifyNotify(notSuccess.rawBody, notSuccess.headers)).toThrow(
      /trade_state/i,
    );
  });

  it('真实渠道配置下占位 HMAC body 不得 markPaid', async () => {
    const { env } = wechatNativeEnvStub();
    setConfig(env);
    const httpPost = stubWechatHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);
    const created = await billing.createOrder({
      tenantId: 't1',
      days: 30,
      amountCents: 9900,
      channel: 'wechat',
    });
    const sig = signPaymentWebhook('wechat', created.id, 9900);
    const webhooks = new SelfServeWebhooksController(billing);
    const fakeReq = {
      body: { orderId: created.id, amountCents: 9900, signature: sig },
    } as any;
    await expect(
      webhooks.wechat(fakeReq, {}, { orderId: created.id, amountCents: 9900, signature: sig }),
    ).rejects.toMatchObject({
      response: { errCode: 'PAYMENT_SIGNATURE_INVALID' },
    });
    expect(renew).not.toHaveBeenCalled();
    const still = await billing.getOrder(created.id);
    expect(still?.status).toBe('created');
  });

  it('官方微信 notify → markPaid 一次；重复不双续费；金额不符拒绝', async () => {
    const { env, platform } = wechatNativeEnvStub();
    setConfig(env);
    const httpPost = stubWechatHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);
    const created = await billing.createOrder({
      tenantId: 't1',
      days: 30,
      amountCents: 9900,
      channel: 'wechat',
    });
    expect(created.status).toBe('created');
    expect(renew).not.toHaveBeenCalled();

    const webhooks = new SelfServeWebhooksController(billing);
    const good = buildWechatNotifyFixture({
      outTradeNo: created.id,
      amountCents: 9900,
      apiV3Key: API_V3_KEY,
      platformPrivateKeyPem: platform.privateKeyPem,
    });
    const res = await webhooks.handleWechatNotify(good.rawBody, good.headers);
    expect(res).toEqual({ code: 'SUCCESS', message: '成功' });
    expect(renew).toHaveBeenCalledTimes(1);
    expect(audit.append).toHaveBeenCalledTimes(1);
    expect((await billing.getOrder(created.id))?.status).toBe('paid');

    const dup = await webhooks.handleWechatNotify(good.rawBody, good.headers);
    expect(dup).toEqual({ code: 'SUCCESS', message: '成功' });
    expect(renew).toHaveBeenCalledTimes(1);

    const mismatchOrder = await billing.createOrder({
      tenantId: 't1',
      days: 7,
      amountCents: 100,
      channel: 'wechat',
    });
    const mismatch = buildWechatNotifyFixture({
      outTradeNo: mismatchOrder.id,
      amountCents: 999,
      apiV3Key: API_V3_KEY,
      platformPrivateKeyPem: platform.privateKeyPem,
    });
    try {
      await webhooks.handleWechatNotify(mismatch.rawBody, mismatch.headers);
      throw new Error('expected throw');
    } catch (e: unknown) {
      expect((e as BadRequestException).getResponse()).toMatchObject({
        errCode: 'PAYMENT_AMOUNT_MISMATCH',
      });
    }
    expect(renew).toHaveBeenCalledTimes(1);
    expect((await billing.getOrder(mismatchOrder.id))?.status).toBe('created');
  });

  it('官方支付宝 notify → markPaid 一次；重复不双续费；金额不符拒绝', async () => {
    const { env, alipayPlatform } = alipayNativeEnvStub();
    setConfig(env);
    const httpPost = stubAlipayHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);
    const created = await billing.createOrder({
      tenantId: 't1',
      days: 30,
      amountCents: 9900,
      channel: 'alipay',
    });
    const webhooks = new SelfServeWebhooksController(billing);
    const good = buildAlipayNotifyFixture({
      outTradeNo: created.id,
      amountCents: 9900,
      alipayPrivateKeyPem: alipayPlatform.privateKeyPem,
    });
    const res = await webhooks.handleAlipayNotify(good);
    expect(res).toBe('success');
    expect(renew).toHaveBeenCalledTimes(1);
    expect(audit.append).toHaveBeenCalledTimes(1);

    expect(await webhooks.handleAlipayNotify(good)).toBe('success');
    expect(renew).toHaveBeenCalledTimes(1);

    const mismatchOrder = await billing.createOrder({
      tenantId: 't1',
      days: 7,
      amountCents: 100,
      channel: 'alipay',
    });
    const mismatch = buildAlipayNotifyFixture({
      outTradeNo: mismatchOrder.id,
      amountCents: 999,
      alipayPrivateKeyPem: alipayPlatform.privateKeyPem,
    });
    try {
      await webhooks.handleAlipayNotify(mismatch);
      throw new Error('expected throw');
    } catch (e: unknown) {
      expect((e as BadRequestException).getResponse()).toMatchObject({
        errCode: 'PAYMENT_AMOUNT_MISMATCH',
      });
    }
    expect((await billing.getOrder(mismatchOrder.id))?.status).toBe('created');
  });

  it('无效 webhook 签名拒绝且订单不变', async () => {
    const { env, platform } = wechatNativeEnvStub();
    setConfig(env);
    const httpPost = stubWechatHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);
    const created = await billing.createOrder({
      tenantId: 't1',
      days: 7,
      amountCents: 100,
      channel: 'wechat',
    });
    const webhooks = new SelfServeWebhooksController(billing);
    const bad = buildWechatNotifyFixture({
      outTradeNo: created.id,
      amountCents: 100,
      apiV3Key: API_V3_KEY,
      platformPrivateKeyPem: platform.privateKeyPem,
      badSignature: true,
    });
    try {
      await webhooks.handleWechatNotify(bad.rawBody, bad.headers);
      throw new Error('expected throw');
    } catch (e: unknown) {
      expect((e as BadRequestException).getResponse()).toMatchObject({
        errCode: 'PAYMENT_SIGNATURE_INVALID',
      });
    }
    expect(renew).not.toHaveBeenCalled();
    expect((await billing.getOrder(created.id))?.status).toBe('created');
  });

  it('微信非 SUCCESS trade_state 不得 markPaid', async () => {
    const { env, platform } = wechatNativeEnvStub();
    setConfig(env);
    const httpPost = stubWechatHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);
    const created = await billing.createOrder({
      tenantId: 't1',
      days: 7,
      amountCents: 100,
      channel: 'wechat',
    });
    const webhooks = new SelfServeWebhooksController(billing);
    const notSuccess = buildWechatNotifyFixture({
      outTradeNo: created.id,
      amountCents: 100,
      apiV3Key: API_V3_KEY,
      platformPrivateKeyPem: platform.privateKeyPem,
      tradeState: 'NOTPAY',
    });
    try {
      await webhooks.handleWechatNotify(notSuccess.rawBody, notSuccess.headers);
      throw new Error('expected throw');
    } catch (e: unknown) {
      expect((e as BadRequestException).getResponse()).toMatchObject({
        errCode: 'PAYMENT_TRADE_STATE_INVALID',
      });
    }
    expect(renew).not.toHaveBeenCalled();
    expect((await billing.getOrder(created.id))?.status).toBe('created');
  });

  it('支付宝占位 HMAC body 在真实渠道下拒绝', async () => {
    const { env } = alipayNativeEnvStub();
    setConfig(env);
    const httpPost = stubAlipayHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);
    const created = await billing.createOrder({
      tenantId: 't1',
      days: 14,
      amountCents: 500,
      channel: 'alipay',
    });
    const webhooks = new SelfServeWebhooksController(billing);
    const sig = signPaymentWebhook('alipay', created.id, 500);
    await expect(
      webhooks.alipay({ orderId: created.id, amountCents: 500, signature: sig }),
    ).rejects.toMatchObject({
      response: { errCode: 'PAYMENT_SIGNATURE_INVALID' },
    });
    expect(renew).not.toHaveBeenCalled();
  });

  it('无凭证 mock 通道可走 pay 端点', async () => {
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any);
    const order = await billing.createOrder({
      tenantId: 't1',
      days: 14,
      amountCents: 500,
      channel: 'mock',
    });
    expect(order.prepay).toBeUndefined();
    const paid = await billing.mockPay(order.id);
    expect(paid.status).toBe('paid');
    expect(renew.mock.calls[0]).toEqual(['t1', 14, 'mock-pay']);
  });

  it('已配置真实支付时 mock pay 拒绝', async () => {
    const { env } = wechatNativeEnvStub();
    setConfig({
      SELF_SERVE_ENABLED: true,
      ...env,
    });
    const httpPost = stubWechatHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);
    const order = await billing.createOrder({
      tenantId: 't1',
      days: 30,
      amountCents: 1000,
      channel: 'wechat',
    });
    try {
      await billing.mockPay(order.id);
      throw new Error('expected throw');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect((e as BadRequestException).getResponse()).toMatchObject({
        errCode: 'PAYMENT_USE_WEBHOOK',
      });
    }
  });

  it('WechatPaymentProvider 可直接注入 httpPost', async () => {
    const { env } = wechatNativeEnvStub();
    setConfig(env);
    const httpPost = stubWechatHttp();
    const provider = new WechatPaymentProvider(httpPost);
    expect(provider.configured()).toBe(true);
    const prepay = await provider.createPrepay({ id: 'ord-1', amountCents: 100 });
    expect(prepay).toEqual({
      provider: 'wechat',
      payload: { code_url: CODE_URL, outTradeNo: 'ord-1' },
    });
  });

  it('支付宝 precreate 返回 qr_code 且不 markPaid', async () => {
    const { env } = alipayNativeEnvStub();
    setConfig(env);
    const httpPost = stubAlipayHttp();
    const renew = jest.fn(async (_id: string, _days: number, _actor?: string) => ({ id: 't1' }));
    const tenants = { renew };
    const audit = { append: jest.fn(async () => undefined) };
    const pool = makeBillingPool();
    const billing = new BillingService(tenants as any, audit as any, pool as any, httpPost);

    const created = await billing.createOrder({
      tenantId: 't1',
      days: 30,
      amountCents: 9900,
      channel: 'alipay',
    });

    expect(created.status).toBe('created');
    expect(created.prepay?.provider).toBe('alipay');
    expect(created.prepay?.payload.qr_code).toBe(QR_CODE);
    expect(created.prepay?.payload.outTradeNo).toBe(created.id);
    expect(renew).not.toHaveBeenCalled();
    expect(httpPost).toHaveBeenCalled();
    const [url, rawBody] = (httpPost as jest.Mock).mock.calls[0] as [string, unknown];
    expect(typeof rawBody).toBe('string');
    const body = parseAlipayFormBody(rawBody);
    expect(url).toContain('openapi.alipay.com');
    expect(body.method).toBe('alipay.trade.precreate');
    expect(body.app_id).toBe('ali-app-1');
    expect(body.sign_type).toBe('RSA2');
    expect(body.sign).toBeTruthy();
    const biz = JSON.parse(body.biz_content) as {
      out_trade_no: string;
      total_amount: string;
      subject: string;
    };
    expect(biz.out_trade_no).toBe(created.id);
    expect(biz.total_amount).toBe('99.00');
  });

  it('支付宝 parseAndVerifyNotify 验签成功得到金额；坏签名拒绝', () => {
    const { env, alipayPlatform } = alipayNativeEnvStub();
    setConfig(env);
    const outTradeNo = 'order-ali-001';
    const amountCents = 9900;
    const good = buildAlipayNotifyFixture({
      outTradeNo,
      amountCents,
      alipayPrivateKeyPem: alipayPlatform.privateKeyPem,
    });
    const parsed = parseAndVerifyAlipayNotify(good);
    expect(parsed).toEqual({ outTradeNo, amountCents });

    const bad = buildAlipayNotifyFixture({
      outTradeNo,
      amountCents,
      alipayPrivateKeyPem: alipayPlatform.privateKeyPem,
      badSignature: true,
    });
    expect(() => parseAndVerifyAlipayNotify(bad)).toThrow(/invalid|signature/i);
  });

  it('formatAlipayPrecreateTimestamp 使用 Asia/Shanghai 而非 UTC', () => {
    const utc = new Date('2024-06-15T10:30:45.123Z');
    expect(formatAlipayPrecreateTimestamp(utc)).toBe('2024-06-15 18:30:45');
    expect(formatAlipayPrecreateTimestamp(utc)).not.toBe('2024-06-15 10:30:45');
  });

  it('支付宝 precreate 响应 body 为 JSON 字符串时解析 qr_code', async () => {
    const { env } = alipayNativeEnvStub();
    setConfig(env);
    const httpPost = jest.fn(async () => ({
      status: 200,
      data: JSON.stringify({
        alipay_trade_precreate_response: {
          code: '10000',
          msg: 'Success',
          qr_code: QR_CODE,
        },
        sign: 'stub-sign',
      }),
    })) as PaymentHttpPost;
    const provider = new AlipayPaymentProvider(httpPost);
    const prepay = await provider.createPrepay({ id: 'ord-str-body', amountCents: 200 });
    expect(prepay).toEqual({
      provider: 'alipay',
      payload: { qr_code: QR_CODE, outTradeNo: 'ord-str-body' },
    });
  });

  it('AlipayPaymentProvider 可直接注入 httpPost', async () => {
    const { env } = alipayNativeEnvStub();
    setConfig(env);
    const httpPost = stubAlipayHttp();
    const provider = new AlipayPaymentProvider(httpPost);
    expect(provider.configured()).toBe(true);
    const prepay = await provider.createPrepay({ id: 'ord-ali-1', amountCents: 100 });
    expect(prepay).toEqual({
      provider: 'alipay',
      payload: { qr_code: QR_CODE, outTradeNo: 'ord-ali-1' },
    });
  });

  it('支付宝 precreate 缺少 qr_code 或空 qr_code 时抛错', async () => {
    const { env } = alipayNativeEnvStub();
    setConfig(env);

    const missingQr = jest.fn(async () => ({
      status: 200,
      data: {
        alipay_trade_precreate_response: {
          code: '10000',
          msg: 'Success',
          out_trade_no: 'x',
        },
        sign: 'stub-sign',
      },
    })) as PaymentHttpPost;
    const emptyQr = stubAlipayHttp('   ');
    const badCode = jest.fn(async () => ({
      status: 200,
      data: {
        alipay_trade_precreate_response: {
          code: '40004',
          msg: 'Business Failed',
          sub_code: 'ACQ.SYSTEM_ERROR',
        },
        sign: 'stub-sign',
      },
    })) as PaymentHttpPost;

    const providerMissing = new AlipayPaymentProvider(missingQr);
    await expect(providerMissing.createPrepay({ id: 'ord-miss', amountCents: 100 })).rejects.toThrow(
      /missing qr_code/i,
    );

    const providerEmpty = new AlipayPaymentProvider(emptyQr);
    await expect(providerEmpty.createPrepay({ id: 'ord-empty', amountCents: 100 })).rejects.toThrow(
      /missing qr_code/i,
    );

    const providerBadCode = new AlipayPaymentProvider(badCode);
    await expect(providerBadCode.createPrepay({ id: 'ord-bad', amountCents: 100 })).rejects.toThrow(
      /precreate failed/i,
    );
  });
});
