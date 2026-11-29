## Context

自助计费已有 `billing_order`、mock `POST .../pay` 与占位 HMAC 预下单/webhook。SaaS 生产收款需要微信 Native 与支付宝 precreate 的官方报文形状，但仍以离线 fixture 验收，不连真实商户网关。

## Goals / Non-Goals

**Goals:**

- 契约级 WeChat Pay APIv3 Native + Alipay trade.precreate
- 官方异步通知验签/解密 → 幂等 `BillingService.markPaid`
- 无完整商户凭证时行为与现网 mock 沙箱一致
- BillingPage 展示扫码 URL / 二维码字段并轮询订单状态

**Non-Goals:**

- H5 / JSAPI / App 支付
- 请求级 ALS 多租户
- 发票、分账、云账单
- 真实商户 live 支付作为 CI 门禁

## Decisions

1. **Provider 拆分**：保留 `PaymentProvider`；实现 `wechat-native` 与 `alipay-native`，HTTP 客户端可注入以便离线 fixture。
2. **微信 Native**：商户私钥签名请求 `POST /v3/pay/transactions/native`，响应取 `code_url`。通知：用 `PAYMENT_WECHAT_API_V3_KEY` 解密 resource，并用平台证书/公钥校验签名头。
3. **支付宝 precreate**：`alipay.trade.precreate` 响应取 `qr_code`；异步 notify 用 `PAYMENT_ALIPAY_PUBLIC_KEY` 验签。
4. **Webhook 路径不变**：`POST /self-serve/webhooks/wechat|alipay`；生产路径解析官方 body，占位 `{orderId,amountCents,signature}` 不得作为真实渠道结算依据。
5. **配置完备性**：微信真实渠道需要 `PAYMENT_WECHAT_MCH_ID`、`PAYMENT_WECHAT_APP_ID`、`PAYMENT_WECHAT_SERIAL_NO`、`PAYMENT_WECHAT_PRIVATE_KEY`、`PAYMENT_WECHAT_API_V3_KEY`、`PAYMENT_WECHAT_PLATFORM_CERT`（或平台公钥）、`PAYMENT_WECHAT_NOTIFY_URL`。支付宝需要 `PAYMENT_ALIPAY_APP_ID`、`PAYMENT_ALIPAY_PRIVATE_KEY`、`PAYMENT_ALIPAY_PUBLIC_KEY`、`PAYMENT_ALIPAY_NOTIFY_URL`。仅设置旧 `PAYMENT_WECHAT_API_KEY` **不得**计为已配置真实微信。
6. **降级**：任一渠道凭证不完整时该渠道走 mock；`POST /orders/:id/pay` 沙箱保留。
7. **结算**：验签通过后校验金额与 `out_trade_no`（映射订单 id），再幂等 `markPaid` → renew + 审计。

## Risks / Trade-offs

- 官方通知字段演变 → provider 内隔离解析，fixture 锁定当前字段集。
- 证书轮换 → 配置注入平台证书/公钥，单测覆盖验签失败分支。
- 重放与双通道回调 → 订单状态机 + `markPaid` 幂等。

## Migration Plan

无完整 Native/Alipay 凭证时，对外行为与现网 mock/沙箱一致。启用真实渠道后，创建订单返回 `code_url`/`qr_code`，仅 webhook 结算后才 renew。

## Ownership

| 区域 | 代理 |
|---|---|
| billing providers / webhook / BillingService / admin-web BillingPage | `platform-saas` |
| 控制面 env zod / ConfigService 接线 | `adapter-foundation` |
| 差距表笔记（deploy/docs 差距矩阵若在 scripts/docs） | `deploy-ops` 或实现代理备注；规格本身由 `spec-author` |

**不可并行共享文件：** 控制面支付 env schema、`BillingService` 装配、self-serve webhook controller（同一时刻单一写者）。
