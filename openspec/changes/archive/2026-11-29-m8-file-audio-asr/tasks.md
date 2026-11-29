## 1. 规格与施工单

- [x] 1.1 对齐本 change 的 media-recognition delta 与已批准设计
- [x] 1.2 维护 `.cursor/plan/m8-file-audio-asr.md`（引用本 change 路径与 Scenario）

## 2. 文件类型判定

- [x] 2.1 音频/视频扩展名白名单 helper（优先 FileName/MediaFileName）（`media-assets` 或 `wecom-adapter` 按交接）
- [x] 2.2 大小上限复用 `MAX_VOICE_BYTES` / `MAX_VIDEO_BYTES`

## 3. 企微 file 分流

- [x] 3.1 `@`-提及 + `MsgType=file`：白名单音频走既有 voice ASR → QA（`wecom-adapter`）
- [x] 3.2 白名单视频容器走既有 video 路径（抽音轨；关键帧 VL 兜底可沿用）
- [x] 3.3 非白名单 file 保持 guidance+miss（`media_type=file`）
- [x] 3.4 ASR 未启用时 file 行为与今日一致
- [x] 3.5 ASR/抽帧失败：guidance+miss 且 `media_type=file`（不是 voice/video）
- [x] 3.6 下载仅经 WecomClient（R-1）；动态出站过 filter（R-3）

## 4. 测试与差距表

- [x] 4.1 聚焦单测：白名单音频成功进 QA、视频容器分流、非白名单 miss、ASR 失败 media_type=file、ASR 关闭回归
- [x] 4.2 更新差距矩阵中 file/ASR 项备注为本 change