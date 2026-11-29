# 微信群智能客服

适配层把企业微信群回调接到 FastGPT，并带租户运营台与 SaaS 控制面。同一代码基支持私有化单实例与 SaaS（每租户独立实例）。

行为契约以 `openspec/specs/` 为准。对外文档在 `docs/`：

| 目录 | 用途 |
|---|---|
| `docs/01-售前与商务/` | 方案、报价 |
| `docs/02-需求与设计/PRD-微信群智能客服机器人MVP需求文档.md` | 需求与验收 |
| `docs/03-交付实施/` | 部署包说明、部署手册、用户手册、企微申请资料 |

`docs/02-需求与设计/` 里的概要设计与详细设计仅内部使用。

## 仓库结构

| 路径 | 说明 |
|---|---|
| `apps/adapter` | 数据面 `src/main.ts`；控制面 `src/control-plane-main.ts`（同镜像、独立端口/库/鉴权） |
| `apps/admin-web` | 租户运营台与平台控制台（同源 `/console`） |
| `packages/shared` | `Result`、流水线错误码、脱敏 |
| `packages/license-native` | 验签 / 指纹 / 反回放（Rust napi-rs） |
| `deploy/` | Compose、镜像、备份与安装脚本 |
| `tools/license-issuer` | 交付方内部签发，不随客户包 |

## 快速启动（开发 mock）

Node 20、pnpm 10.27。mock 模式不连真实企微 / FastGPT / Redis / PostgreSQL，但仍要一份格式合法的 license。

```bash
pnpm install
cp .env.template .env
# 填 WECHAT_*、FASTGPT_*；开发可保持 USE_MOCK_LLM=true、USE_MOCK_LICENSE=true

node packages/license-native/bin/license.js issue --days 30 --output license/license.lic

pnpm -C packages/shared build
pnpm -C apps/adapter build
USE_MOCK_LLM=true USE_MOCK_LICENSE=true node apps/adapter/dist/main.js
```

运营台前端（mock API）：

```bash
pnpm -C apps/admin-web dev:tenant    # :5173
pnpm -C apps/admin-web dev:platform  # :5174
```

## License

`USE_MOCK_LICENSE` 只跳过 Ed25519 验签和反回放，**格式与机器指纹仍然校验**。

| 层 | mock | 生产 |
|---|---|---|
| 格式（两段 `base64.payload.base64sig`） | 校验 | 校验 |
| 机器指纹 | 校验 | 校验 |
| Ed25519 签名 | stub 通过 | 验签 |
| 反回放 | 跳过 | 校验 |

```bash
node packages/license-native/bin/license.js issue --days 30
node packages/license-native/bin/license.js issue --expires-at 2026-12-31
node packages/license-native/bin/license.js verify
```

开发签发钥在 `packages/license-native/test_keys/`。生产签发不得使用该 PEM。客户 license、私钥、`.env` 不要提交。

生产挂载示例：

```bash
docker run -v /srv/cs-bot/license/license.lic:/app/license/license.lic:ro ...
```

## 私有化 Compose

```bash
cp .env.template .env   # 生产把 USE_MOCK_LLM / USE_MOCK_LICENSE 改为 false
cd deploy && docker compose up -d
```

默认栈：nginx、adapter、FastGPT、PostgreSQL（pgvector）、Mongo、Redis。SaaS 控制面用 `deploy/docker-compose.saas.yml` 叠加。步骤与排障见 `docs/03-交付实施/部署手册-微信群智能客服机器人MVP.md`。

## 数据面管道

授权闸门在入口。受限模式不进 context / qa / filter。出站群文本（动态内容）必须过 `filter`。企微 HTTP 只走 `WecomClient`，FastGPT 只走 `FastGPTClient`。

```
企微回调 → wecom → routing → license
  ├─ 受限：固定话术，不进问答
  └─ 正常：context / media → qa → filter → IMessageSender → WecomClient
横切：miss、config、admin、health、import、archive ingest
```

## 命令

| 命令 | 用途 |
|---|---|
| `pnpm -C apps/adapter build` | 编译适配层（会先编 `@cs-bot/shared`） |
| `pnpm -C apps/adapter test` | 单测（不连真实外部服务） |
| `pnpm -C apps/adapter test:cov` | 覆盖率 + 全局门禁 |
| `pnpm -C apps/adapter test:integration` | 集成测试，需要 `TEST_PG_URL` |
| `pnpm -C apps/admin-web test` | 运营台前端单测 |
| `cd deploy && docker compose up -d` | 启动私有化栈 |
| `./deploy/backup.sh` | 备份 |

## 能力范围

一期范围含原增项：多媒体与素材、历史导入、SaaS 控制面、本地模型路由。会话存档拉取/回调解析后走现有导入管道。微信个人号不在范围内。
