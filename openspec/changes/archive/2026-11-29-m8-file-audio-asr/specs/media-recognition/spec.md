## MODIFIED Requirements

### Requirement: Media type filtering

The system MUST only invoke image recognition for image types (`image/jpeg`, `image/png`, `image/gif`, `image/webp`). Voice and video `MsgType` messages MUST NOT be sent to the image recognition API; when ASR is enabled they follow the voice/video transcription requirement, otherwise they receive fixed guidance and a miss with the matching media type. File messages addressed to the bot whose filename/MIME is **not** on the audio/video container whitelist MUST receive the fixed guidance text and MUST be recorded as misses with `media_type=file`; they MUST NOT be forwarded to the QA engine as text-only queries. File messages on the audio/video whitelist are governed by the file-as-media ASR requirement (not by blanket ignore). Media messages that do not address the bot remain silent.

#### Scenario: PDF attachment is ignored

- **WHEN** the user addresses the bot with a file attachment that is not on the audio/video whitelist (for example a PDF or office document)
- **THEN** the system does not call the recognition or ASR API; it replies with the guidance text and records a miss with `media_type=file`

#### Scenario: Voice message is ignored

- **WHEN** the user addresses the bot with a voice message
- **THEN** the system does not call the image recognition API; if ASR is disabled it replies with the guidance text and records a miss with `media_type=voice`, otherwise the voice/video transcription requirement applies

#### Scenario: Video receives guidance

- **WHEN** the user addresses the bot with a video message
- **THEN** the system does not call the image recognition API; if ASR is disabled (or the transcription path records a miss per that requirement) it replies with the guidance text and records a miss with `media_type=video`

#### Scenario: Unaddressed media stays silent

- **WHEN** the user sends an image, voice, video, or file without addressing the bot
- **THEN** the system neither replies nor records a miss

## ADDED Requirements

### Requirement: File attachment audio/video ASR

When the bot is @-mentioned with `MsgType=file` and ASR is enabled, the system MUST classify the attachment using a filename/MIME whitelist, preferring `FileName` or `MediaFileName` from the callback when present:

- Audio extensions `amr`, `mp3`, `wav`, `m4a`, `aac`, `ogg`, `opus`, `wma` MUST be treated as voice for the existing ASR path (size limit `MAX_VOICE_BYTES`).
- Video container extensions `mp4`, `mov`, `mkv`, `avi`, `webm` MUST be treated as video for the existing extract-audio ASR path (size limit `MAX_VIDEO_BYTES`); keyframe VL fallback MAY be used as for native video.

Successful transcripts or VL-derived text MUST enter the existing routing/QA pipeline as text. Outbound dynamic text MUST still pass the sensitive filter (R-3). Media download MUST go only through `WecomClient` (R-1).

When ASR is disabled, file messages MUST behave as today: guidance reply and miss with `media_type=file`, without invoking ASR.

When a whitelisted file enters the ASR path and ASR/extract (and optional keyframe VL) fails, size/timeout is exceeded, or usable text is empty, the system MUST send the guidance reply and record a miss with `media_type=file` (MUST NOT use `voice` or `video` for this miss).

#### Scenario: Whitelisted audio file becomes a question

- **WHEN** a user @-mentions the bot with `MsgType=file` whose `FileName`/`MediaFileName` ends in a whitelisted audio extension (for example `.mp3`) and ASR succeeds
- **THEN** the transcript is answered by the QA orchestrator as text

#### Scenario: Whitelisted video container file uses video ASR path

- **WHEN** a user @-mentions the bot with `MsgType=file` whose filename ends in a whitelisted video container extension (for example `.mp4`) and ASR (or keyframe VL fallback) succeeds
- **THEN** the derived text is answered by the QA orchestrator as text

#### Scenario: File ASR failure keeps media_type file

- **WHEN** a whitelisted audio or video file enters the ASR path and ASR/extract (and optional VL fallback) fails or yields no usable text
- **THEN** the system sends guidance, does not call QA successfully, and records a miss with `media_type=file`

#### Scenario: ASR disabled leaves file guidance unchanged

- **WHEN** ASR is disabled and a user @-mentions the bot with any `MsgType=file` attachment
- **THEN** the system sends guidance and records a miss with `media_type=file` without invoking ASR

#### Scenario: Oversize audio file miss

- **WHEN** a whitelisted audio file exceeds `MAX_VOICE_BYTES`
- **THEN** the system sends guidance, does not call QA, and records a miss with `media_type=file`
