## Context

`AsrService` 已支持 voice / video（含抽音轨与关键帧 VL 兜底）。企微有时把音视频以 `MsgType=file` 推送，现有 media-recognition 对 file 一律 guidance+miss，导致可 ASR 的附件无法进 QA。

## Goals / Non-Goals

**Goals:**

- `@`-提及的 file 消息，按扩展名/MIME 白名单分流到既有 ASR 路径再进 routing/QA
- 失败与未启用 ASR 时行为可验收且可测

**Non-Goals:**

- 办公文档 / PDF OCR
- `IMAGE_CHAT_MODE=describe` 行为变更
- 企微会话存档 SDK（ALS / archive）
- 放宽 R-1 / R-3

## Decisions

1. **白名单**：音频 `amr,mp3,wav,m4a,aac,ogg,opus,wma` → 按 voice 走 ASR；视频容器 `mp4,mov,mkv,avi,webm` → 按 video（抽音轨；关键帧 VL 兜底允许沿用现有实现）。
2. **命名优先**：判定扩展名时优先 `FileName` / `MediaFileName`（回调字段若存在），否则回退 MIME / 其它可得文件名。
3. **失败口径**：白名单 file 进入 ASR 后若失败（含超时、超限、空转写且无可用 VL 文本），仍发 guidance 并记 miss，**`media_type=file`**（不得记为 voice/video）。
4. **ASR 关闭**：ASR 未配置/禁用时，file 与今日一致：guidance+miss，不下载走 ASR。
5. **大小**：音频类复用 `MAX_VOICE_BYTES`；视频类复用 `MAX_VIDEO_BYTES`。
6. **接线**：主要改 `wecom.controller.ts` file 分支；可选在 `asr.service` 增加按文件名分类 helper。下载仍只经 `WecomClient`（R-1）；成功转写进 QA 后动态出站仍过 filter（R-3）。

## Risks / Trade-offs

- 扩展名伪造 → 白名单仅降低误进 ASR；失败仍 file miss。
- 与「Media type filtering」既有「file 一律忽略」文案冲突 → 本 change 以 delta 明确白名单例外。

## Migration Plan

默认：非白名单 file 与 ASR 关闭时行为不变。启用 ASR 后白名单音视频 file 才进入 ASR。

## Ownership

| 区域 | 代理 |
|---|---|
| `src/wecom`（controller file 分流） | `wecom-adapter` |
| `src/media`（asr helper / 复用 prepare 路径） | `media-assets` |

**不可并行共享文件：** 若 helper 签名变更需两端接线，`wecom.controller.ts` 与 `asr.service.ts` 同一时刻只允许一个写者完成接口契约后再交接。
