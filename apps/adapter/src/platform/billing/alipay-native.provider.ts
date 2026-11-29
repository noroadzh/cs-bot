/**
 * Alipay trade.precreate：预下单 qr_code + 异步通知 RSA2 验签（离线可注入 HTTP）
 */
import { createSign, createVerify, createPublicKey } from 'node:crypto';
import axios from 'axios';
import { ConfigService } from '../../config/config.service.js';
import type {
  PaymentHttpPost,
  PaymentProvider,
  PrepayArtifacts,
  PrepayOrderInput,
} from './payment-types.js';

const ALIPAY_GATEWAY = 'https://openapi.alipay.com/gateway.do';

/** Alipay `timestamp` param: Asia/Shanghai wall clock `yyyy-MM-dd HH:mm:ss`. */
export function formatAlipayPrecreateTimestamp(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

type AlipayPrecreateGatewayBody = {
  alipay_trade_precreate_response?: { code?: string; qr_code?: string; sub_code?: string };
};

function parseAlipayPrecreateResponse(data: unknown): AlipayPrecreateGatewayBody {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as AlipayPrecreateGatewayBody;
    } catch {
      throw new Error('alipay precreate invalid json');
    }
  }
  return data as AlipayPrecreateGatewayBody;
}

function allNonEmpty(...values: string[]): boolean {
  return values.every((v) => v.trim().length > 0);
}

async function defaultHttpPost(
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<{ status: number; data: unknown }> {
  const payload =
    typeof body === 'string' || body instanceof URLSearchParams ? body : body;
  const res = await axios.post(url, payload, { headers, validateStatus: () => true });
  return { status: res.status, data: res.data };
}

/** Wrap raw base64 keys as PEM when env stores bare key material. */
function ensurePem(key: string, kind: 'PRIVATE KEY' | 'PUBLIC KEY'): string {
  const trimmed = key.trim();
  if (trimmed.includes('BEGIN')) return trimmed;
  const body = trimmed.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') ?? trimmed;
  return `-----BEGIN ${kind}-----\n${body}\n-----END ${kind}-----`;
}

function signContent(params: Record<string, string>, exclude: string[]): string {
  return Object.keys(params)
    .filter((k) => !exclude.includes(k) && params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

function rsa2Sign(content: string, privateKeyPem: string): string {
  const signer = createSign('RSA-SHA256');
  signer.update(content, 'utf8');
  signer.end();
  return signer.sign(ensurePem(privateKeyPem, 'PRIVATE KEY'), 'base64');
}

function rsa2Verify(content: string, signature: string, publicKeyPem: string): boolean {
  let publicKey;
  try {
    publicKey = createPublicKey(ensurePem(publicKeyPem, 'PUBLIC KEY'));
  } catch {
    throw new Error('alipay public key invalid');
  }
  const verifier = createVerify('RSA-SHA256');
  verifier.update(content, 'utf8');
  verifier.end();
  return verifier.verify(publicKey, signature, 'base64');
}

export interface AlipayNotifyParsed {
  outTradeNo: string;
  amountCents: number;
}

/**
 * 校验支付宝异步通知表单字段签名（RSA2 + PAYMENT_ALIPAY_PUBLIC_KEY）。
 * 失败抛错（供 Task 4 webhook 映射 errCode）。
 */
export function parseAndVerifyNotify(
  formFields: Record<string, string>,
): AlipayNotifyParsed {
  const cfg = ConfigService.instance;
  const sign = formFields.sign;
  if (!sign) {
    throw new Error('alipay notify signature missing');
  }
  const content = signContent(formFields, ['sign', 'sign_type']);
  const ok = rsa2Verify(content, sign, cfg.PAYMENT_ALIPAY_PUBLIC_KEY);
  if (!ok) {
    throw new Error('alipay notify signature invalid');
  }
  const tradeStatus = formFields.trade_status;
  if (tradeStatus !== 'TRADE_SUCCESS' && tradeStatus !== 'TRADE_FINISHED') {
    throw new Error('alipay notify trade_status not success');
  }
  const outTradeNo = formFields.out_trade_no;
  const totalAmount = formFields.total_amount;
  if (!outTradeNo || !totalAmount) {
    throw new Error('alipay notify missing out_trade_no/total_amount');
  }
  const amountCents = Math.round(Number(totalAmount) * 100);
  if (!Number.isFinite(amountCents)) {
    throw new Error('alipay notify total_amount invalid');
  }
  return { outTradeNo, amountCents };
}

export class AlipayPaymentProvider implements PaymentProvider {
  readonly channel = 'alipay' as const;

  constructor(private readonly httpPost: PaymentHttpPost = defaultHttpPost) {}

  configured(): boolean {
    const cfg = ConfigService.instance;
    return allNonEmpty(
      cfg.PAYMENT_ALIPAY_APP_ID,
      cfg.PAYMENT_ALIPAY_PRIVATE_KEY,
      cfg.PAYMENT_ALIPAY_PUBLIC_KEY,
      cfg.PAYMENT_ALIPAY_NOTIFY_URL,
    );
  }

  async createPrepay(order: PrepayOrderInput): Promise<PrepayArtifacts> {
    if (!this.configured()) {
      throw new Error('alipay payment not configured');
    }
    const cfg = ConfigService.instance;
    const amountYuan = (order.amountCents / 100).toFixed(2);
    const timestamp = formatAlipayPrecreateTimestamp();
    const bizContent = JSON.stringify({
      out_trade_no: order.id,
      total_amount: amountYuan,
      subject: 'cs-bot-renew',
    });
    const params: Record<string, string> = {
      app_id: cfg.PAYMENT_ALIPAY_APP_ID,
      method: 'alipay.trade.precreate',
      format: 'JSON',
      charset: 'utf-8',
      sign_type: 'RSA2',
      timestamp,
      version: '1.0',
      notify_url: cfg.PAYMENT_ALIPAY_NOTIFY_URL,
      biz_content: bizContent,
    };
    params.sign = rsa2Sign(signContent(params, ['sign']), cfg.PAYMENT_ALIPAY_PRIVATE_KEY);

    const formBody = new URLSearchParams(params).toString();
    const res = await this.httpPost(ALIPAY_GATEWAY, formBody, {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`alipay precreate http ${res.status}`);
    }
    const data = parseAlipayPrecreateResponse(res.data);
    const precreate = data?.alipay_trade_precreate_response;
    if (!precreate || precreate.code !== '10000') {
      const detail = precreate?.sub_code ?? precreate?.code ?? 'missing';
      throw new Error(`alipay precreate failed: ${detail}`);
    }
    const qrCode = precreate.qr_code?.trim();
    if (!qrCode) {
      throw new Error('alipay precreate missing qr_code');
    }
    return {
      provider: 'alipay',
      payload: {
        qr_code: qrCode,
        outTradeNo: order.id,
      },
    };
  }
}
