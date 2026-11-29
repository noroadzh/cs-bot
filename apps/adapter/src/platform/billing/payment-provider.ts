/**
 * 支付渠道适配（mock | 微信 Native | 支付宝）
 * 真实 SDK 预下单与验签在渠道实现中隔离；无凭证时走 mock。
 */
import { createHmac } from 'node:crypto';
import { ConfigService } from '../../config/config.service.js';
import { WechatPaymentProvider } from './wechat-native.provider.js';
import { AlipayPaymentProvider } from './alipay-native.provider.js';
import type {
  PaymentChannel,
  PaymentHttpPost,
  PaymentProvider,
  PrepayArtifacts,
  PrepayOrderInput,
} from './payment-types.js';

export type {
  PaymentChannel,
  PaymentHttpPost,
  PaymentProvider,
  PrepayArtifacts,
  PrepayOrderInput,
};
export { WechatPaymentProvider, parseAndVerifyNotify } from './wechat-native.provider.js';
export {
  AlipayPaymentProvider,
  parseAndVerifyNotify as parseAndVerifyAlipayNotify,
} from './alipay-native.provider.js';

export class MockPaymentProvider implements PaymentProvider {
  readonly channel = 'mock' as const;

  configured(): boolean {
    return true;
  }

  createPrepay(order: PrepayOrderInput): PrepayArtifacts {
    return {
      provider: 'mock',
      payload: { orderId: order.id, hint: 'POST /self-serve/orders/:id/pay' },
    };
  }
}

export function resolvePaymentProvider(
  channel: PaymentChannel,
  opts?: { httpPost?: PaymentHttpPost },
): PaymentProvider {
  switch (channel) {
    case 'wechat':
      return new WechatPaymentProvider(opts?.httpPost);
    case 'alipay':
      return new AlipayPaymentProvider(opts?.httpPost);
    default:
      return new MockPaymentProvider();
  }
}

/** Webhook 验签占位：HMAC-SHA256(secret, `${orderId}:${amountCents}`) — Task 4 将改为官方通知 */
export function paymentWebhookSecret(channel: 'wechat' | 'alipay'): string {
  const cfg = ConfigService.instance;
  if (channel === 'wechat') return cfg.PAYMENT_WECHAT_API_KEY;
  return cfg.PAYMENT_ALIPAY_PRIVATE_KEY;
}

export function signPaymentWebhook(
  channel: 'wechat' | 'alipay',
  orderId: string,
  amountCents: number,
): string {
  const secret = paymentWebhookSecret(channel);
  return createHmac('sha256', secret).update(`${orderId}:${amountCents}`).digest('hex');
}

export function verifyPaymentWebhook(
  channel: 'wechat' | 'alipay',
  orderId: string,
  amountCents: number,
  signature: string,
): boolean {
  if (!signature || !paymentWebhookSecret(channel)) return false;
  const expected = signPaymentWebhook(channel, orderId, amountCents);
  return timingSafeEqualHex(expected, signature);
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
