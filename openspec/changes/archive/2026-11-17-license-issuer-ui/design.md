# Design: license-issuer-ui

## Context

签发 CLI 已存在于 `tools/license-issuer/license-issuer.mjs`。需要本机 Web 包装，不引入 Nest/Electron，不扩大客户攻击面。

## Decisions

1. **独立 Node `http` 服务**（`tools/license-issuer-ui/server.mjs`）+ 单页 HTML，无新 npm 依赖。
2. **签名核心**抽到 `tools/license-issuer/lib.mjs`；CLI 与 UI 共用。
3. **鉴权**：Basic Auth；缺凭据 fail-fast。默认 `BIND=127.0.0.1`；绑 `0.0.0.0` 时 WARN。
4. **密钥**：`ISSUER_KEY_PATH`；`NODE_ENV=production` 拒绝路径含 `test_keys`。
5. **打包**：`package-delivery` 白名单不含 `tools/`；单测断言无 `license-issuer-ui`。

## API

- `GET /healthz` — 无 Auth，200
- `GET /` — Basic Auth，静态表单
- `POST /api/issue` — Basic Auth，JSON → `license.lic` 下载流

## Risks

- 误绑公网 → 文档 + 启动 WARN；仍要求强 Basic 口令
- 私钥泄露 → 永不打包进客户产物；日志不写 PEM / license 正文
