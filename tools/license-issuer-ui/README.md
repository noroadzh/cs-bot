# 私有化授权签发 UI（仅签发机）

本机可视化签发，**不进入客户部署包**，私钥不内嵌。

完整现场流程见 [`docs/03-交付实施/授权操作手册-私有化.md`](../../docs/03-交付实施/授权操作手册-私有化.md)。

## 启动

```bash
cd /path/to/cs-bot
export ISSUER_KEY_PATH=/secure/issuer-private.pem   # 权限 600；生产勿用 test_keys
export ISSUER_BASIC_USER=issuer
export ISSUER_BASIC_PASS='用 openssl rand -base64 24 生成'
# 可选：BIND=127.0.0.1 PORT=8787 NODE_ENV=production
node tools/license-issuer-ui/server.mjs
```

浏览器打开 `http://127.0.0.1:8787`，浏览器会弹出 Basic Auth。填指纹 / 到期日 / 群数 → 下载 `license.lic`。

## 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `ISSUER_KEY_PATH` | 是 | Ed25519 私钥 PEM 路径 |
| `ISSUER_BASIC_USER` | 是 | Basic Auth 用户名 |
| `ISSUER_BASIC_PASS` | 是 | Basic Auth 口令 |
| `BIND` | 否 | 默认 `127.0.0.1`；绑 `0.0.0.0` 会 WARN |
| `PORT` | 否 | 默认 `8787` |

CLI 签发仍可用：`tools/license-issuer/license-issuer.mjs`（与本 UI 同源签名）。
