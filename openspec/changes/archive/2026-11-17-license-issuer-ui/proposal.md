# Proposal: license-issuer-ui

## Why

私有化授权目前只能靠签发机 CLI，交付方希望有本机可视化页面填指纹/到期/群数并下载 `license.lic`，同时把客户采指纹→放置→reload 写成完整操作手册。私钥仍只能在签发机，不得进客户包或运行时镜像。

## What Changes

- 新增交付侧独立小服务 `tools/license-issuer-ui`（默认 `127.0.0.1:8787` + Basic Auth）
- 复用 `tools/license-issuer` 同源签名逻辑（抽出 `lib.mjs`），产物格式不变
- 新增《授权操作手册-私有化》；CLI README 链到可视化入口
- 明确 issuer-ui / 私钥不进入客户交付包与 adapter 镜像

## Capabilities

### Modified Capabilities

- `license-build`: 交付侧 MUST 提供本机 Issuer UI；MUST 与 CLI 同格式；MUST NOT 进入 runtime / 客户包
- `deployment-suite`: 操作手册 MUST 覆盖指纹采集→签发→放置→reload

## Impact

- 代码：`tools/license-issuer/`、`tools/license-issuer-ui/`、相关单测、交付文档
- 非目标：Electron、私钥内嵌、签发历史库、客户管理台签发入口、SaaS provision 路径变更
- 施工单：`.cursor/plan/license-issuer-ui.md`
