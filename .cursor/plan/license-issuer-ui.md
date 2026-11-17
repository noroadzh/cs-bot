# 私有化授权签发可视化小服务

- **OpenSpec**: `openspec/changes/archive/2026-11-17-license-issuer-ui/`
- **状态**: 已验证归档（无 active change；无需再跑 `openspec archive`）
- **验证**: `pnpm -C apps/adapter test -- license-issuer package-delivery` → exit 0，3 suites / 12 tests passed（2026-11-17 复跑）
- **openspec CLI** (`/home/noroadzh/.local/node/bin/openspec` **2.1.0**):
  - `openspec list` → No active changes found
  - `openspec validate --specs` → **36 passed, 0 failed**, exit 0（`--strict` 因仓库内既有长 requirement 警告整体 exit 1，与本 change 无关）
  - `openspec validate license-build|deployment-suite --type spec` → valid（warnings only）
  - `openspec validate --archived` → `✓ change/2026-11-17-license-issuer-ui`（tasks 全勾）；整体 exit 1 因另 2 个历史 archive 未勾任务
  - 主规格已含 ADDED：`Delivery-side license issuer UI`（`openspec/specs/license-build`）、`Privatization license operations guide`（`openspec/specs/deployment-suite`）

## 目标

签发机独立小服务（Basic Auth + `127.0.0.1`），复用 `license-issuer` 签名逻辑下载 `license.lic`；补《授权操作手册-私有化》。

## 文件

| 路径 | 动作 |
|---|---|
| `tools/license-issuer/lib.mjs` | 新增：签名核心 |
| `tools/license-issuer/license-issuer.mjs` | 改：调用 lib |
| `tools/license-issuer-ui/server.mjs` | 新增 |
| `tools/license-issuer-ui/public/index.html` | 新增 |
| `tools/license-issuer-ui/README.md` | 新增 |
| `docs/03-交付实施/授权操作手册-私有化.md` | 新增 |
| `tools/license-issuer/README.md` | 链到 UI |
| `apps/adapter/test/license-issuer*.spec.ts` | 扩展/新增 |
| `apps/adapter/test/package-delivery.spec.ts` | 断言无 issuer-ui |

## 测试

```bash
pnpm -C apps/adapter test -- license-issuer package-delivery
```

## 非目标

Electron、私钥内嵌、客户管理台签发、SaaS provision 变更。
