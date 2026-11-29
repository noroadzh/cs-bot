# M8 文件音视频 ASR Implementation Plan

- **OpenSpec**: `openspec/changes/archive/2026-11-29-m8-file-audio-asr/`
- **状态**: 已验证归档（`openspec list` → No active changes；主规格已 sync）
- **openspec CLI**: `openspec archive m8-file-audio-asr --yes` → synced+moved；`openspec validate --specs` → 36 passed, 0 failed

**Status:** 已归档

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. TDD per `adapter-testing`. **Do not commit unless the user explicitly asks.** **Execute only after `m11-payment-native-deepen` is verified** (or user explicitly reorders).

**Goal:** `@` + `MsgType=file` 且文件名/MIME 在音视频白名单时走现有 `AsrService` → QA；其它文件仍 guidance + miss（`media_type=file`）。

**Architecture:** 在 `wecom.controller` 的 file 分支增加白名单分流；可选 `asr.service` helper 判定扩展名。下载仅 `WecomClient`（R-1）；成功出站过 filter（R-3）。ASR 失败 miss 仍记 `file`。

**Tech Stack:** NestJS wecom + media、Jest stubs。

**OpenSpec:** `openspec/changes/archive/2026-11-29-m8-file-audio-asr/`（主规格：`media-recognition`）

## Global Constraints

- 音频白名单：`amr,mp3,wav,m4a,aac,ogg,opus,wma` → voice 限额 `MAX_VOICE_BYTES`
- 视频白名单：`mp4,mov,mkv,avi,webm` → video 限额 `MAX_VIDEO_BYTES`；关键帧 VL 可复用
- 优先 `FileName` / `MediaFileName`
- 非目标：办公文档 OCR、describe 变更、存档 SDK
- 写权限：`wecom-adapter`、`media-assets`；改 helper 接口时两端串行

---

## File map

| Path | Action |
|---|---|
| `apps/adapter/src/media/asr.service.ts`（或 `media/file-media-kind.ts`） | **Create/Modify** `classifyFileMedia(filename?, mime?): 'voice'\|'video'\|null` |
| `apps/adapter/src/wecom/wecom.controller.ts` | file 分支：白名单 → `processVoiceOrVideo` 同类路径；失败 miss=`file` |
| `apps/adapter/test/asr-media.spec.ts` | helper 单测 |
| `apps/adapter/test/wecom.controller.spec.ts` | file 分流场景 |
| `.cursor/plan/design-gap-matrix.md` | M8 file/ASR 备注 |

---

### Task 1: 分类 helper（media-assets）

**Files:**
- Create or Modify: `apps/adapter/src/media/asr.service.ts`（导出纯函数亦可单独文件）
- Test: `apps/adapter/test/asr-media.spec.ts`

**Produces:**
```ts
export function classifyFileMedia(input: {
  fileName?: string;
  mime?: string;
}): 'voice' | 'video' | null
```

- [x] **Step 1:** 测试：`report.mp3` → `voice`；`clip.mp4` → `video`；`doc.pdf` → `null`；无扩展名 + `audio/mpeg` → `voice`
- [x] **Step 2:** 跑 `pnpm -C apps/adapter test -- asr-media` → FAIL
- [x] **Step 3:** 实现扩展名/MIME 映射（大小写不敏感）
- [x] **Step 4:** PASS

---

### Task 2: Controller 分流 — 成功路径（wecom-adapter）

**Files:**
- Modify: `apps/adapter/src/wecom/wecom.controller.ts`（约 file 分支 164–198 行一带）
- Test: `apps/adapter/test/wecom.controller.spec.ts`

**Consumes:** `classifyFileMedia`；现有 `processVoiceOrVideo` / `transcribeMedia` / miss / guidance

- [x] **Step 1:** 失败测试：`MsgType=file`、`mentioned`、`FileName: 'q.mp3'`、ASR stub 返回文本 → 进入 QA（或 orchestrator stub 被调用），**不**立即发 MEDIA_GUIDANCE
- [x] **Step 2:** 失败测试：`FileName: 'a.pdf'` → miss `media_type=file` + guidance
- [x] **Step 3:** 实现：白名单且 `asr.enabled()` → ack 后异步走与 voice/video 相同下载转写路径；传入 kind
- [x] **Step 4:** `pnpm -C apps/adapter test -- wecom.controller` → 相关 PASS

---

### Task 3: 失败 / 关闭 / 超限口径（wecom-adapter）

**Scenario 锚点:** File ASR failure keeps media_type file; ASR disabled; Oversize audio file miss; Whitelisted video container

- [x] **Step 1:** 测试：白名单 mp3 但 ASR throw → guidance + miss **`media_type=file`**（不是 voice）
- [x] **Step 2:** 测试：ASR disabled + 任意 file → 与今日一致 guidance+miss file，不调用 transcribe
- [x] **Step 3:** 测试：超大音频（stub assertWithinLimit throw）→ miss file
- [x] **Step 4:** 测试：`clip.mp4` 走 video 准备路径（extract stub）
- [x] **Step 5:** 实现调整 process 路径：对 `MsgType=file` 记录 miss 时强制 `mediaType: 'file'`
- [x] **Step 6:** Run: `pnpm -C apps/adapter test -- wecom.controller asr-media` → 全绿

---

### Task 4: 收尾

- [x] 勾选 `openspec/changes/m8-file-audio-asr/tasks.md`
- [x] 更新差距矩阵 M8「文件仍引导+miss」→ 白名单音视频已进 ASR
- [x] Run 约定测试再确认；本 plan 标完成待 sync/归档

---

## Spec coverage checklist

| Scenario | Task |
|---|---|
| Whitelisted audio file → QA | 2 |
| Whitelisted video container | 3 |
| File ASR failure media_type=file | 3 |
| ASR disabled unchanged | 3 |
| Oversize audio miss file | 3 |
| PDF / non-whitelist ignored | 2 |
| Unaddressed silent | 既有回归 |
