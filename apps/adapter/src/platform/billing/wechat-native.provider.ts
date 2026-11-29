/**
 * WeChat Pay APIv3 Native：预下单 code_url + 异步通知验签/解密（离线可注入 HTTP）
 */
import {
  createDecipheriv,
  createSign,
  createVerify,
  createPublicKey,
  randomBytes,
} from 'node:crypto';
import axios from 'axios';
import { ConfigService } from '../../config/config.service.js';
import type {
  PaymentHttpPost,
  PaymentProvider,
  PrepayArtifacts,
  PrepayOrderInput,
} from './payment-types.js';

const WECHAT_NATIVE_URL = 'https://api.mch.weixin.qq.com/v3/pay/transactions/native';
const WECHAT_NATIVE_PATH = '/v3/pay/transactions/native';

function allNonEmpty(...values: string[]): boolean {
  return values.every((v) => v.trim().length > 0);
}

async function defaultHttpPost(
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<{ status: number; data: unknown }> {
  const res = await axios.post(url, body, { headers, validateStatus: () => true });
  return { status: res.status, data: res.data };
}

function headerGet(headers: Record<string, string | string[] | undefined>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
    }
  }
  return '';
}

function buildAuthorization(opts: {
  mchId: string;
  serialNo: string;
  privateKeyPem: string;
  method: string;
  path: string;
  body: string;
  timestamp?: string;
  nonceStr?: string;
}): string {
  const timestamp = opts.timestamp ?? String(Math.floor(Date.now() / 1000));
  const nonceStr = opts.nonceStr ?? randomBytes(16).toString('hex');
  const message = `${opts.method}\n${opts.path}\n${timestamp}\n${nonceStr}\n${opts.body}\n`;
  const signer = createSign('RSA-SHA256');
  signer.update(message);
  signer.end();
  const signature = signer.sign(opts.privateKeyPem, 'base64');
  return (
    `WECHATPAY2-SHA256-RSA2048 mchid="${opts.mchId}",` +
    `nonce_str="${nonceStr}",` +
    `signature="${signature}",` +
    `timestamp="${timestamp}",` +
    `serial_no="${opts.serialNo}"`
  );
}

function decryptResource(opts: {
  apiV3Key: string;
  ciphertext: string;
  nonce: string;
  associatedData: string;
}): string {
  const key = Buffer.from(opts.apiV3Key, 'utf8');
  if (key.length !== 32) {
    throw new Error('wechat api v3 key must be 32 bytes');
  }
  const data = Buffer.from(opts.ciphertext, 'base64');
  if (data.length < 16) {
    throw new Error('wechat notify ciphertext too short');
  }
  const authTag = data.subarray(data.length - 16);
  const encrypted = data.subarray(0, data.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(opts.nonce, 'utf8'));
  decipher.setAuthTag(authTag);
  decipher.setAAD(Buffer.from(opts.associatedData, 'utf8'));
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export interface WechatNotifyParsed {
  outTradeNo: string;
  amountCents: number;
}

/**
 * 校验 Wechatpay-* 签名并用 APIv3 key AES-GCM 解密 resource。
 * 失败抛错（供 Task 4 webhook 映射 errCode）。
 */
export function parseAndVerifyNotify(
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
): WechatNotifyParsed {
  const cfg = ConfigService.instance;
  const timestamp = headerGet(headers, 'wechatpay-timestamp');
  const nonce = headerGet(headers, 'wechatpay-nonce');
  const signature = headerGet(headers, 'wechatpay-signature');
  if (!timestamp || !nonce || !signature) {
    throw new Error('wechat notify signature headers missing');
  }
  const message = `${timestamp}\n${nonce}\n${rawBody}\n`;
  const platformPem = cfg.PAYMENT_WECHAT_PLATFORM_CERT;
  let publicKey;
  try {
    publicKey = createPublicKey(platformPem);
  } catch {
    throw new Error('wechat platform cert/public key invalid');
  }
  const verifier = createVerify('RSA-SHA256');
  verifier.update(message);
  verifier.end();
  const ok = verifier.verify(publicKey, signature, 'base64');
  if (!ok) {
    throw new Error('wechat notify signature invalid');
  }

  let body: {
    resource?: {
      ciphertext?: string;
      nonce?: string;
      associated_data?: string;
    };
  };
  try {
    body = JSON.parse(rawBody) as typeof body;
  } catch {
    throw new Error('wechat notify body invalid json');
  }
  const resource = body.resource;
  if (!resource?.ciphertext || !resource.nonce) {
    throw new Error('wechat notify resource missing');
  }
  const plaintext = decryptResource({
    apiV3Key: cfg.PAYMENT_WECHAT_API_V3_KEY,
    ciphertext: resource.ciphertext,
    nonce: resource.nonce,
    associatedData: resource.associated_data ?? '',
  });
  const tx = JSON.parse(plaintext) as {
    out_trade_no?: string;
    amount?: { total?: number };
    trade_state?: string;
  };
  if (tx.trade_state !== 'SUCCESS') {
    throw new Error('wechat notify trade_state not SUCCESS');
  }
  const outTradeNo = tx.out_trade_no;
  const amountCents = tx.amount?.total;
  if (!outTradeNo || typeof amountCents !== 'number') {
    throw new Error('wechat notify plaintext missing out_trade_no/amount');
  }
  return { outTradeNo, amountCents };
}

export class WechatPaymentProvider implements PaymentProvider {
  readonly channel = 'wechat' as const;

  constructor(private readonly httpPost: PaymentHttpPost = defaultHttpPost) {}

  configured(): boolean {
    const cfg = ConfigService.instance;
    return allNonEmpty(
      cfg.PAYMENT_WECHAT_MCH_ID,
      cfg.PAYMENT_WECHAT_APP_ID,
      cfg.PAYMENT_WECHAT_SERIAL_NO,
      cfg.PAYMENT_WECHAT_PRIVATE_KEY,
      cfg.PAYMENT_WECHAT_API_V3_KEY,
      cfg.PAYMENT_WECHAT_PLATFORM_CERT,
      cfg.PAYMENT_WECHAT_NOTIFY_URL,
    );
  }

  async createPrepay(order: PrepayOrderInput): Promise<PrepayArtifacts> {
    if (!this.configured()) {
      throw new Error('wechat payment not configured');
    }
    const cfg = ConfigService.instance;
    const bodyObj = {
      appid: cfg.PAYMENT_WECHAT_APP_ID,
      mchid: cfg.PAYMENT_WECHAT_MCH_ID,
      description: 'cs-bot-renew',
      out_trade_no: order.id,
      notify_url: cfg.PAYMENT_WECHAT_NOTIFY_URL,
      amount: { total: order.amountCents, currency: 'CNY' },
    };
    const body = JSON.stringify(bodyObj);
    const authorization = buildAuthorization({
      mchId: cfg.PAYMENT_WECHAT_MCH_ID,
      serialNo: cfg.PAYMENT_WECHAT_SERIAL_NO,
      privateKeyPem: cfg.PAYMENT_WECHAT_PRIVATE_KEY,
      method: 'POST',
      path: WECHAT_NATIVE_PATH,
      body,
    });
    const res = await this.httpPost(WECHAT_NATIVE_URL, body, {
      Authorization: authorization,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`wechat native prepay http ${res.status}`);
    }
    const data = res.data as { code_url?: string };
    if (!data?.code_url) {
      throw new Error('wechat native prepay missing code_url');
    }
    return {
      provider: 'wechat',
      payload: {
        code_url: data.code_url,
        outTradeNo: order.id,
      },
    };
  }
}
