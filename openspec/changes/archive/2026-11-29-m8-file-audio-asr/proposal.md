## Why

企微回调里部分音视频以 `MsgType=file` 投递（扩展名/MIME 为音视频容器），当前一律走 file 引导话术+miss，用户 @ 机器人发送常见音频/视频文件无法进入已有 ASR → QA 路径。

## What Changes

- `@`-提及且 `MsgType=file` 时，按文件名/MIME 白名单判定：音频容器走 voice ASR；视频容器走 video（抽音轨 ASR，关键帧 VL 兜底可沿用）
- 音频白名单：`amr,mp3,wav,m4a,aac,ogg,opus,wma`
- 视频白名单：`mp4,mov,mkv,avi,webm`
- 优先使用回调中的 `FileName` / `MediaFileName`（若存在）判定扩展名
- ASR 失败仍 guidance+miss，且 `media_type=file`（不是 voice/video）
- ASR 未启用时，file 行为与今日一致（guidance+miss）
- 大小上限复用 `MAX_VOICE_BYTES` / `MAX_VIDEO_BYTES`
- 非白名单文件（如办公文档）保持原 guidance+miss

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `media-recognition`: 补充 file 附件按白名单进入 ASR 的要求；与既有 voice/video 管线对齐

## Impact

- 代码：`wecom.controller.ts`（file 分支分流）、可选 `asr.service` helper；R-1（仅 WecomClient 下载）、R-3（动态出站仍过 filter）保持
- 写权限：`wecom-adapter`（controller）、`media-assets`（asr helper）
- 非目标：办公文档 OCR、describe 模式变更、企微会话存档 SDK
