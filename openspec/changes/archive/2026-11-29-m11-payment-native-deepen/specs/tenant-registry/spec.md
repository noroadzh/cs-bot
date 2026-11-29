## MODIFIED Requirements

### Requirement: Self-serve registration and billing

The control plane MUST provide self-serve tenant registration (email verification MAY be placeholder), WeChat Native and Alipay precreate payment configuration via environment variables, and renew orders persisted in durable storage.

When WeChat Native credentials are fully configured (`PAYMENT_WECHAT_MCH_ID`, `PAYMENT_WECHAT_APP_ID`, `PAYMENT_WECHAT_SERIAL_NO`, `PAYMENT_WECHAT_PRIVATE_KEY`, `PAYMENT_WECHAT_API_V3_KEY`, `PAYMENT_WECHAT_PLATFORM_CERT` or platform public key, and `PAYMENT_WECHAT_NOTIFY_URL`), creating an order with `channel=wechat` MUST call WeChat Pay APIv3 `POST /v3/pay/transactions/native`, return the provider `code_url` as a prepay artifact, and MUST NOT mark the order paid until a verified WeChat notify succeeds. The presence of only legacy `PAYMENT_WECHAT_API_KEY` MUST NOT count as a configured real WeChat channel.

When Alipay credentials are fully configured (`PAYMENT_ALIPAY_APP_ID`, `PAYMENT_ALIPAY_PRIVATE_KEY`, `PAYMENT_ALIPAY_PUBLIC_KEY`, and `PAYMENT_ALIPAY_NOTIFY_URL`), creating an order with `channel=alipay` MUST call `alipay.trade.precreate`, return the provider `qr_code` as a prepay artifact, and MUST NOT mark the order paid until a verified Alipay notify succeeds.

Payment providers MUST keep the existing `PaymentProvider` interface, with separate injectable-HTTP `wechat-native` and `alipay-native` implementations suitable for offline fixture tests (no live merchant gate required for CI).

Webhooks MUST remain at `POST /self-serve/webhooks/wechat` and `POST /self-serve/webhooks/alipay`. For real channels they MUST parse official notify bodies: WeChat notify MUST decrypt with the APIv3 key and verify the platform signature; Alipay notify MUST verify with the Alipay public key. Placeholder HMAC bodies of the shape `{orderId,amountCents,signature}` MUST NOT be accepted as the production settlement path for a configured real channel. After verification, webhooks MUST check amount and `out_trade_no` (order id mapping), then call the existing idempotent `markPaid` → tenant renew path with billing audit. Duplicate notifications MUST NOT double-renew.

When real-channel credentials are absent or incomplete, a mock/sandbox channel MUST still allow marking an order paid via the existing `POST /orders/:id/pay` endpoint. Successful payment MUST call the existing tenant renew flow and record a billing audit entry.

#### Scenario: Paid renew extends subscription

- **WHEN** payment for a renew order succeeds (including mock/sandbox pay or verified provider webhook)
- **THEN** the control plane persists the order as paid, invokes tenant renew for the paid days, and records a billing audit entry

#### Scenario: Order durable across process restart

- **WHEN** a renew order is created
- **THEN** it is stored in the control-plane database (not only process memory) and can be loaded by id afterward

#### Scenario: Real channel prepay without immediate paid

- **WHEN** payment env is fully configured for wechat or alipay and the client creates an order with `channel=wechat` or `alipay`
- **THEN** the order stays `created`, the response includes Native/QR prepay artifacts (`code_url` or `qr_code`), and renew does not run until webhook settlement

#### Scenario: Invalid webhook rejected

- **WHEN** a provider webhook has invalid signature/decrypt failure or amount mismatch
- **THEN** order state does not change and the response uses `{ errCode: 'PAYMENT_SIGNATURE_INVALID' }` or `PAYMENT_AMOUNT_MISMATCH`

#### Scenario: WeChat Native returns code_url

- **WHEN** WeChat Native credentials are fully configured and the client creates an order with `channel=wechat`
- **THEN** the control plane requests APIv3 native prepay, the order response includes `code_url`, and the order is not marked paid

#### Scenario: Alipay precreate returns qr_code

- **WHEN** Alipay credentials are fully configured and the client creates an order with `channel=alipay`
- **THEN** the control plane requests `alipay.trade.precreate`, the order response includes `qr_code`, and the order is not marked paid

#### Scenario: Legacy WeChat API key alone is not real channel

- **WHEN** only `PAYMENT_WECHAT_API_KEY` is set without the Native APIv3 credential set
- **THEN** `channel=wechat` MUST NOT be treated as a configured real WeChat Native provider (mock/sandbox rules apply)

#### Scenario: Official notify settles idempotently

- **WHEN** a verified WeChat or Alipay official notify arrives twice for the same paid `out_trade_no` with matching amount
- **THEN** the first success marks paid and renews once; the duplicate does not change paid state or double-renew

#### Scenario: Mock pay preserved without credentials

- **WHEN** real WeChat/Alipay credentials are absent and the client uses mock/`POST /orders/:id/pay`
- **THEN** the order can be marked paid via the existing sandbox pay path as before

## ADDED Requirements

### Requirement: Native QR payment notify shapes

Real-channel webhooks MUST accept official provider notify payloads rather than the legacy placeholder HMAC JSON as the production path. WeChat notify handling MUST decrypt the encrypted resource with `PAYMENT_WECHAT_API_V3_KEY` and verify the platform certificate/public-key signature headers before reading trade state. Alipay notify handling MUST verify the signature with `PAYMENT_ALIPAY_PUBLIC_KEY` before reading trade state. Providers MUST be unit-testable with offline HTTP fixtures; CI MUST NOT require a live merchant gateway.

#### Scenario: WeChat notify decrypt and platform signature

- **WHEN** a WeChat APIv3 payment notify is posted to `/self-serve/webhooks/wechat` with a valid platform signature and decryptable resource for a matching unpaid order
- **THEN** the control plane marks the order paid via idempotent `markPaid` and returns a success acknowledge shape expected by WeChat

#### Scenario: Alipay notify public-key verify

- **WHEN** an Alipay async notify is posted to `/self-serve/webhooks/alipay` with a valid Alipay public-key signature for a matching unpaid order
- **THEN** the control plane marks the order paid via idempotent `markPaid` and returns the success acknowledge string/shape expected by Alipay

#### Scenario: Placeholder HMAC body rejected for real channel

- **WHEN** a real WeChat or Alipay channel is configured and the webhook body is only the placeholder `{orderId,amountCents,signature}` HMAC shape
- **THEN** the order is not marked paid as a successful real-channel settlement
