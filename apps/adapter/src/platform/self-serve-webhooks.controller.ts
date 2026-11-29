/**
 * 微信 / 支付宝官方异步通知（无 Basic Auth；验签/解密后幂等 markPaid）
 * 真实渠道配置下拒绝占位 HMAC `{orderId,amountCents,signature}` 结算路径。
 */
import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { BillingService } from './billing.service.js';
import {
  parseAndVerifyNotify as parseAndVerifyWechatNotify,
  parseAndVerifyAlipayNotify,
} from './billing/payment-provider.js';

function isPlaceholderHmacBody(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const o = body as Record<string, unknown>;
  return (
    'orderId' in o &&
    'amountCents' in o &&
    'signature' in o &&
    !('resource' in o) &&
    !('out_trade_no' in o)
  );
}

function extractWechatRawBody(req: Request, body: unknown): string {
  const raw = (req as Request & { rawBody?: Buffer | string }).rawBody;
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (Buffer.isBuffer(raw) && raw.length > 0) return raw.toString('utf8');
  if (typeof req.body === 'string') return req.body;
  if (typeof body === 'string') return body;
  return JSON.stringify(body ?? {});
}

function normalizeFormFields(body: unknown): Record<string, string> {
  if (!body || typeof body !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === 'string' ? v : String(v);
  }
  return out;
}

function mapNotifyVerifyError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (/trade_state|trade_status/i.test(msg)) {
    throw new BadRequestException({ errCode: 'PAYMENT_TRADE_STATE_INVALID' });
  }
  throw new BadRequestException({ errCode: 'PAYMENT_SIGNATURE_INVALID' });
}

@Controller('self-serve/webhooks')
@ApiTags('self-serve')
export class SelfServeWebhooksController {
  constructor(private readonly billing: BillingService) {}

  @Post('wechat')
  @ApiOperation({ summary: '微信支付结果通知（APIv3 验签/解密）' })
  async wechat(
    @Req() req: Request,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ) {
    if (!this.billing.channelConfigured('wechat')) {
      throw new BadRequestException({ errCode: 'PAYMENT_NOT_CONFIGURED' });
    }
    if (isPlaceholderHmacBody(body)) {
      throw new BadRequestException({ errCode: 'PAYMENT_SIGNATURE_INVALID' });
    }
    const rawBody = extractWechatRawBody(req, body);
    return this.handleWechatNotify(rawBody, headers);
  }

  @Post('alipay')
  @ApiOperation({ summary: '支付宝支付结果通知（RSA2 验签）' })
  async alipay(@Body() body: unknown) {
    if (!this.billing.channelConfigured('alipay')) {
      throw new BadRequestException({ errCode: 'PAYMENT_NOT_CONFIGURED' });
    }
    if (isPlaceholderHmacBody(body)) {
      throw new BadRequestException({ errCode: 'PAYMENT_SIGNATURE_INVALID' });
    }
    return this.handleAlipayNotify(normalizeFormFields(body));
  }

  /** 单测入口：官方微信 notify rawBody + 签名头 */
  async handleWechatNotify(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ code: string; message: string }> {
    let parsed: { outTradeNo: string; amountCents: number };
    try {
      parsed = parseAndVerifyWechatNotify(rawBody, headers);
    } catch (err) {
      mapNotifyVerifyError(err);
    }
    await this.billing.settleOfficialNotify({
      channel: 'wechat',
      outTradeNo: parsed.outTradeNo,
      amountCents: parsed.amountCents,
      actor: 'wechat-webhook',
    });
    return { code: 'SUCCESS', message: '成功' };
  }

  /** 单测入口：官方支付宝表单字段；成功返回纯文本 success */
  async handleAlipayNotify(formFields: Record<string, string>): Promise<string> {
    let parsed: { outTradeNo: string; amountCents: number };
    try {
      parsed = parseAndVerifyAlipayNotify(formFields);
    } catch (err) {
      mapNotifyVerifyError(err);
    }
    await this.billing.settleOfficialNotify({
      channel: 'alipay',
      outTradeNo: parsed.outTradeNo,
      amountCents: parsed.amountCents,
      actor: 'alipay-webhook',
    });
    return 'success';
  }
}
