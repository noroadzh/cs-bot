## MODIFIED Requirements

### Requirement: Self-serve billing console

The platform (or dedicated self-serve) admin-web surface MUST expose `/register`, `/billing`, and `/billing/orders/:id` calling control-plane self-serve APIs. When an order response includes WeChat Native `code_url` or Alipay `qr_code`, the Billing page MUST display that value (as text and/or scannable presentation) so the user can complete payment outside the SPA. The UI MUST keep polling order status until `paid` (or a terminal failure). Mock channel MUST offer an explicit simulate-pay action calling the existing mock pay endpoint; that button behavior MUST remain unchanged when credentials are absent. When self-serve is disabled, the UI MUST surface the API `errCode`.

#### Scenario: Register then create order

- **WHEN** a user completes register on `/register`
- **THEN** the UI shows `tenantId` and can navigate to order creation on `/billing`

#### Scenario: Mock pay from UI

- **WHEN** the order channel is mock
- **THEN** simulate-pay succeeds and the UI polls order status until `paid`

#### Scenario: Billing page shows WeChat code_url

- **WHEN** order creation returns channel wechat with a `code_url` prepay artifact
- **THEN** the Billing page displays `code_url` and continues polling without marking paid locally

#### Scenario: Billing page shows Alipay qr_code

- **WHEN** order creation returns channel alipay with a `qr_code` prepay artifact
- **THEN** the Billing page displays `qr_code` and continues polling without marking paid locally

#### Scenario: Mock simulate-pay button unchanged

- **WHEN** payment credentials are absent and the order channel is mock
- **THEN** the simulate-pay control remains available and still calls the existing mock pay endpoint
