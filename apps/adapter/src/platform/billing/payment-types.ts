/** Shared payment provider types (no runtime deps — avoids circular imports). */

export type PaymentChannel = 'wechat' | 'alipay' | 'mock';

export interface PrepayOrderInput {
  id: string;
  amountCents: number;
}

export interface PrepayArtifacts {
  provider: 'wechat' | 'alipay' | 'mock';
  /** 客户端调起支付所需字段 */
  payload: Record<string, string>;
}

export type PaymentHttpPost = (
  url: string,
  body: unknown,
  headers: Record<string, string>,
) => Promise<{ status: number; data: unknown }>;

export interface PaymentProvider {
  readonly channel: PaymentChannel;
  configured(): boolean;
  createPrepay(order: PrepayOrderInput): PrepayArtifacts | Promise<PrepayArtifacts>;
}
