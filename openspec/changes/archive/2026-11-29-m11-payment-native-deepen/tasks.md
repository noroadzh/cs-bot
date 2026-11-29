## 1. 规格与施工单

- [x] 1.1 对齐本 change 的 tenant-registry / admin-console delta 与已批准设计
- [x] 1.2 维护 `.cursor/plan/m11-payment-native-deepen.md`（引用本 change 路径与 Scenario）

## 2. 配置与 env

- [x] 2.1 控制面 zod：微信/支付宝 Native 全量字段；缺项 fail-fast 或明确「未配置真实渠道」
- [x] 2.2 仅有 `PAYMENT_WECHAT_API_KEY` 时不得视为 wechat-native 已配置（`adapter-foundation`）

## 3. Providers 与离线 fixture

- [x] 3.1 保留 `PaymentProvider`；新增 `wechat-native` / `alipay-native`，HTTP 可注入（`platform-saas`）
- [x] 3.2 微信 Native 预下单 → `code_url`；支付宝 precreate → `qr_code`；fixture 覆盖成功/失败形状
- [x] 3.3 无完整凭证时回落 mock；`POST /orders/:id/pay` 行为不变

## 4. Webhook 改写

- [x] 4.1 `POST /self-serve/webhooks/wechat|alipay` 解析官方通知体（非生产路径伪 HMAC body）
- [x] 4.2 微信：APIv3 解密 + 平台签名校验；支付宝：公钥验签
- [x] 4.3 金额 / `out_trade_no` 校验失败拒绝结算；成功幂等 `markPaid` → renew + 审计

## 5. BillingService 接线

- [x] 5.1 按渠道选择 provider；真实渠道创建订单不 markPaid
- [x] 5.2 预下单产物写入订单响应供 UI 展示

## 6. admin-web UI

- [x] 6.1 BillingPage 展示 `code_url` / `qr_code`；保留订单轮询
- [x] 6.2 mock 渠道「模拟支付」按钮行为不变

## 7. 测试与差距表

- [x] 7.1 离线 fixture 聚焦单测（预下单、验签失败、金额不匹配、幂等 markPaid）；无 live 商户门禁
- [x] 7.2 更新差距矩阵中支付/Native 项备注为本 change