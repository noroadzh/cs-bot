# 二期剩余清单（2026-11-29）

对照：`openspec/changes/archive/2026-11-29-phase2-roadmap/` 三条主线 + 各批次 Non-Goals / `design-gap-matrix.md`。

**口径**：主线批次与加深项已交付的算「已关」；下列为仍开放、或需外部资源才能关的项。当前 `openspec list` 无活动 change。

---

## 已关闭（勿再立项重复做）

| 批次 | 归档 |
|---|---|
| 路线图边界 | `archive/2026-11-29-phase2-roadmap` |
| 商业闭环（注册/试用/首购/续费/订单兜底） | `archive/2026-11-29-phase2-commercial-loop` |
| 运营闭环（学习队列持久 + 质检 breach + 看板值班） | `archive/2026-11-29-phase2-operations-loop` |
| 存档合规闭环（ingest 可追溯 + Archive 页） | `archive/2026-11-29-phase2-archive-compliance-loop` |
| 定时聚类 + 轻量归一化 | `archive/2026-11-29-phase2-learning-cluster-automation` |
| 支付 Native/QR 契约级（fixture） | `archive/2026-11-29-m11-payment-native-deepen` |
| 白名单 file 音视频 ASR | `archive/2026-11-29-m8-file-audio-asr` |

---

## 仍开放（加深 / 联调）

### P0 — 有真实环境就能关

| # | 项 | 说明 | 阻塞 |
|---|---|---|---|
| 1 | **支付 live 商户联调** | 微信 Native + 支付宝 precreate 已有代码路径；需真实商户凭证、notify URL、沙箱/生产扫码验收。非 CI 门禁。 | 商户号 / 证书 / 公网回调 |
| 2 | **开启定时聚类的运维配置** | 代码默认关；生产设 `LEARNING_AUTO_CLUSTER_ENABLED=true`（可选 `LEARNING_CLUSTER_DAYS`）并观察 04:10 入队。 | 运维决策，非开发 |

### P1 — 可单独立项的加深

| # | 项 | 说明 | 来源 |
|---|---|---|---|
| 3 | **企微会话存档官方 SDK 替换** | 现有 adapter/pull 可用；官方 SDK 深度绑定仍未做。 | ops/archive 非目标；`remaining-gaps-roadmap` |
| 4 | **学习：embedding / LLM 簇与建议答** | 当前仅轻量同义词+前 4 字键；复杂 NLP / 模型草稿未做。 | learning change 非目标；ops Non-Goals |
| 5 | **ACME 全自动续签加深** | 通配证书挂载已有；全自动 ACME 流程仍可加深。 | design-gap-matrix P2 |
| 6 | **非白名单音视频 / 办公文档 OCR** | 非白名单仍 guidance+miss；OCR 明确未做。 | m8 Non-Goals；matrix M8 |
| 7 | **支付渠道扩展** | H5 / JSAPI / 发票税务 / 完整财务后台未做。 | m11 / commercial Non-Goals |

### P2 — 平台增强（可选）

| # | 项 | 说明 |
|---|---|---|
| 8 | **k8s GPU Operator / 编排** | 现有 probe + skip unhealthy；无 k8s/swarm provisioner |
| 9 | **LoRA 训练执行器** | 保持外部 worker；仓库内不跑训练执行 |
| 10 | **定价 / 税务 / 开票工作流** | 商业闭环有意 defer |

---

## 明确非目标（不立项）

- 单进程多租户 ALS
- OAuth / SSO、细粒度权限点矩阵、跨库身份联邦（admin/operator 已交付）
- 微信个人号
- 在企微回调 / QA 热路径上同步聚类（违反 R-8）
- 另起 `M12/M13` 模块编号

---

## 建议下一刀

1. 有商户材料 → **#1 支付 live 联调**（环境 + 手册步骤，少改代码）。
2. 无商户、要产品增量 → **#3 存档官方 SDK** 或 **#4 embedding 聚类**（需先 OpenSpec change + `.cursor/plan/`）。
3. 纯运维 → **#2 打开定时聚类** 观察一周队列质量。

更新本清单时：关一项就勾掉并链到对应 archive；新立项必须引用 `phase2-roadmap` 三条主线之一。
