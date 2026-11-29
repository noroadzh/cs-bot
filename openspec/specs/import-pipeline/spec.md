# import-pipeline Specification

## Purpose
把历史会话文件（企微存档/客服表格）经内容嗅探、清洗、切分与 QA 配对、脱敏、黑名单剔除、近似去重、审核清单，最终写入 FastGPT 独立数据集的完整管线，使运营方能把原始会话合规地转化为可回滚的问答语料。

## Requirements

### Requirement: Upload content sniffing

The system MUST sniff uploaded import files to identify their source shape — 企微会话存档 JSON (a message array) or a three-column table with headers 时间/说话方/内容 — before parsing, and MUST reject files whose shape cannot be recognized with HTTP 415.

#### Scenario: Wecom archive JSON recognized

- **WHEN** an operator uploads a `.json` whose top level is a message array with sender/time fields
- **THEN** the job records source shape `wecom-archive` and proceeds with archive parsing

#### Scenario: Three-column table recognized

- **WHEN** an operator uploads a `.csv`/`.xlsx` whose header row is 时间/说话方/内容
- **THEN** the job records source shape `conversation-table` and proceeds with table parsing

#### Scenario: Unrecognized shape rejected

- **WHEN** an operator uploads a file whose shape matches neither pattern
- **THEN** the system returns HTTP 415 and creates no job

### Requirement: Import message cleaning

The system MUST apply configurable cleaning rules to every parsed message, dropping system messages (join/leave/recall), placeholder messages (image/voice/video/file/emoji), the bot's own messages, repeated messages from the same sender within 60 seconds, and messages whose effective character count is below 4.

#### Scenario: System and placeholder messages dropped

- **WHEN** a parsed conversation contains join/leave system lines and image placeholders
- **THEN** those lines are excluded from pairing and do not appear in any item

#### Scenario: Repeat within 60s collapsed

- **WHEN** the same sender posts identical text twice within 60 seconds
- **THEN** only one copy is retained for pairing

#### Scenario: Cleaning rules are configurable

- **WHEN** `config/import-rules.yml` disables the short-message rule
- **THEN** messages with fewer than 4 effective characters are retained

### Requirement: Conversation segmentation and QA pairing

The system MUST group cleaned messages by (conversation id + customer id), split windows on gaps longer than 30 minutes, pair consecutive customer messages as the question with the first substantive customer-service reply (length ≥ 6, not pure emoji/thanks) as the answer, merge multi-turn same-topic exchanges, and place unpaired messages into an unpaired pool rather than auto-importing them.

#### Scenario: Customer question paired with service answer

- **WHEN** a window contains customer messages followed by a service reply of at least 6 characters
- **THEN** one item is produced with the customer text as question and the service reply as answer

#### Scenario: Multi-turn topic merged

- **WHEN** a topic spans several customer/service exchanges within one window
- **THEN** the item uses the first customer message as question and the last service reply as answer

#### Scenario: Unpaired messages pooled

- **WHEN** a customer message has no substantive service reply in its window
- **THEN** it is recorded in the unpaired pool and creates no import item

### Requirement: Import blacklist screening

The system MUST screen each paired item against `config/import-blacklist.txt` (price/discount promises, promotions, internal policy, legal/compensation promises, competitor disparagement, profanity), mark hits `auto_blocked=true`, and MUST NOT allow auto-blocked items to be bulk-approved. This blacklist MUST be independent of the outbound sensitive-word library.

#### Scenario: Blacklisted item auto-blocked

- **WHEN** a paired item matches a blacklist entry
- **THEN** its `auto_blocked` is set true and it is excluded from bulk approval

#### Scenario: Outbound filter unaffected

- **WHEN** an import item is auto-blocked by the import blacklist
- **THEN** the outbound sensitive-word filter behaviour is unchanged

### Requirement: Near-duplicate detection

The system MUST query FastGPT retrieval with each item's question, and when the top hit scores ≥ 0.9 MUST record `similar_qa_id` and default the item's suggested action to discard.

#### Scenario: Similar existing QA flagged

- **WHEN** an item's question retrieves an existing QA with score ≥ 0.9
- **THEN** the item stores `similar_qa_id` and defaults to discard suggestion

#### Scenario: No similar QA

- **WHEN** the top retrieval score is below 0.9 (or no hit)
- **THEN** the item has no `similar_qa_id` and defaults to keep suggestion

### Requirement: Review manifest generation

The system MUST generate a `review.xlsx` manifest for a job whose columns are 序号/会话哈希/发生时间/问题/答案/脱敏标记/敏感标记/近似已有/建议动作/审核结果, serve it at `GET /admin/import-jobs/:id/review.xlsx`, and retain it for 30 days before scheduled cleanup. 会话哈希 MUST come from the item's `session_hash` and 发生时间 MUST be the original conversation time (`occurred_at`) rendered in ISO-8601 UTC; when an item has no captured metadata the cell MUST show `—` rather than substituting the job id or import time.

#### Scenario: Manifest downloadable

- **WHEN** an operator requests `review.xlsx` for a parsed job within 30 days
- **THEN** the system returns a redacted xlsx with one row per paired item

#### Scenario: Manifest expired

- **WHEN** an operator requests `review.xlsx` after the 30-day retention
- **THEN** the system returns HTTP 410 or 404 indicating the manifest is gone

#### Scenario: Manifest carries each item's own session and time

- **WHEN** a job contains items from two conversations at different times
- **THEN** each row shows that item's own session hash and original conversation time, and rows from different sessions do not share a hash

#### Scenario: Missing metadata rendered as placeholder

- **WHEN** an item parsed from a directly-paired file has no session or conversation time
- **THEN** the 会话哈希 and 发生时间 cells show `—`

### Requirement: Review submission and dataset import

The system MUST accept `POST /admin/import-jobs/:id/confirm` with review results, and for each approved or modified, non-auto-blocked item MUST write it to a dedicated FastGPT dataset named `历史语料-{jobId}` in batches of 50 with exponential-backoff retry (3 attempts), storing `imported_qa_id` on success. Items marked rejected MUST have their `question`, `answer_raw`, and `answer_redacted` cleared so that only `source_hash` and review status remain. Modified items MUST be written using their revised question and answer.

#### Scenario: Approved items written to dataset

- **WHEN** an operator confirms a review with 120 approved items
- **THEN** the system writes them to `历史语料-{jobId}` in batches and records `imported_qa_id` per item

#### Scenario: Discarded item body not stored

- **WHEN** an item is marked rejected and confirmed
- **THEN** its question and answer columns become NULL and only `source_hash`, review status, and review metadata remain

#### Scenario: Modified item written with revised text

- **WHEN** an item is marked modified with a revised answer
- **THEN** the dataset receives the revised answer, not the originally parsed answer

### Requirement: Batch rollback

The system MUST provide `POST /admin/import-jobs/:id/rollback` that removes the job's items from the FastGPT dataset (delete the `历史语料-{jobId}` collection or delete by batch tag), clears `imported_qa_id`, sets `imported` to 0, marks the job status `rolled_back`, and refreshes retrieval cache, without restarting the service.

#### Scenario: Rollback removes imported items

- **WHEN** an operator calls rollback on an imported job
- **THEN** its dataset collection (or batch tag) is deleted, `imported_qa_id` is cleared, and the job status is `rolled_back`

#### Scenario: Rolled-back job cannot be re-rolled back destructively

- **WHEN** rollback is called again on a job already in `rolled_back`
- **THEN** the system returns HTTP 200 without deleting another dataset or changing item rows

### Requirement: Failed item retry

The system MUST provide `POST /admin/import-jobs/:id/retry` that retries only failed dataset writes, and the retry MUST be idempotent — already-imported items are skipped by `source_hash`.

#### Scenario: Retry failed only

- **WHEN** an operator calls retry after 3 of 120 items failed to import
- **THEN** only those 3 are retried and the already-imported 117 are skipped

### Requirement: Import cleanup policy

The system MUST delete `data/import/{jobId}/source.*` immediately after a job ends (success or failure) and MUST retain only the `review.xlsx` output for the configured retention window.

#### Scenario: Source removed after job ends

- **WHEN** an import job reaches a terminal state
- **THEN** its uploaded source file is deleted from disk

### Requirement: Import capacity limits

The import API MUST reject uploads larger than 200 MB or batches exceeding 50,000 messages with a clear error, and MUST stream-parse without loading the whole file into memory.

#### Scenario: Oversized upload rejected

- **WHEN** a file larger than 200 MB is uploaded
- **THEN** the API returns a size-limit error and creates no job

### Requirement: Import retention and memory guard

The system MUST clean review manifests older than 30 days and import item metadata older than 180 days, and MUST pause import processing when its incremental working set exceeds 200 MB or process RSS exceeds 80% of the configured limit, resuming after memory recovers.

#### Scenario: Expired manifests removed

- **WHEN** the daily cleanup runs
- **THEN** review files older than 30 days and item metadata older than 180 days are deleted

#### Scenario: Memory pressure pauses import

- **WHEN** the job's incremental working set exceeds 200 MB (or RSS exceeds 80% of the configured limit) during a job
- **THEN** the job pauses and resumes later without losing progress

### Requirement: Item-level source hash deduplication

Every import item MUST store a `source_hash` computed as the SHA-256 of the normalized question and answer (trimmed, internal whitespace collapsed, joined by a single newline), and the hash MUST be unique across items so that re-importing the same pair is idempotent. The number of pairs skipped by this rule MUST be counted in the job's `dedup` counter, and an item rejected during review MUST retain its `source_hash` after its body is cleared.

#### Scenario: Duplicate pair within one batch skipped

- **WHEN** a parsed batch contains the same normalized question/answer pair twice
- **THEN** only one item is stored and `dedup` is 1

#### Scenario: Duplicate pair across batches skipped

- **WHEN** a later job parses a pair already stored by an earlier job
- **THEN** the pair is not stored again and the later job's `dedup` counts the skip

#### Scenario: Rejected item keeps its dedup key

- **WHEN** a rejected item's body is cleared after confirmation
- **THEN** its `source_hash` remains and still prevents the same pair from being re-imported

### Requirement: Item session metadata

Every import item produced from a conversation MUST store a `session_hash` derived irreversibly from the conversation identifier and the original conversation time as `occurred_at`. Items produced from directly-paired files MUST store NULL for both fields.

#### Scenario: Metadata captured per item

- **WHEN** an item is produced from a conversation message
- **THEN** it stores the session hash and the original conversation time, not the import time

#### Scenario: Directly-paired file has no conversation metadata

- **WHEN** an item is parsed from a `.csv` with a `question,answer` header
- **THEN** its `session_hash` and `occurred_at` are NULL

### Requirement: Unpaired message review and pairing

The system MUST expose the unpaired-message pool of a job and allow an operator to pair a customer message with a service reply. Pairing MUST create a `pending` import item, remove the paired messages from the pool, and count it in the job's paired counter; unmatched messages MUST remain reviewable and MUST NOT be auto-imported.

#### Scenario: List unpaired messages

- **WHEN** an operator requests the unpaired pool of a job with unpaired messages
- **THEN** the response lists them with conversation, sender, content, and original time

#### Scenario: Manual pairing creates a pending item

- **WHEN** an operator pairs a customer message with a service reply
- **THEN** a `pending` item is created with those texts and the messages leave the unpaired pool

#### Scenario: Unpaired messages stay out of the corpus

- **WHEN** a job is confirmed without pairing its unpaired messages
- **THEN** those messages are not written to the FastGPT dataset

### Requirement: Rollback dataset identifier persistence

The system MUST persist the FastGPT dataset identifier (or a stable collection name usable for deletion) on the import job when the dataset is created, and rollback MUST be able to delete the dataset after a service restart without relying on in-memory state.

#### Scenario: Rollback after restart

- **WHEN** the adapter restarts after a job imported items, then rollback is called
- **THEN** the dataset is found from persisted state and deleted, and `imported_qa_id` is cleared

#### Scenario: Rollback remains idempotent

- **WHEN** rollback is called twice
- **THEN** the second call returns success without deleting another dataset or changing item rows

### Requirement: Optional zero-review auto learning

The system MUST support a configuration switch (default off) that allows low-risk miss clusters or import items to be written into FastGPT without human confirm. Clustering MUST produce suggested answers for operator review. High-risk items (sensitive hits or policy-marked clusters) MUST remain in a human review queue even when the switch is on. Every auto-ingest MUST write a queryable audit entry. The tenant console MUST expose a learning review page listing suggestions, queue state, and auto-learning audit history.

#### Scenario: Auto learning off by default

- **WHEN** the auto-learning switch is unset
- **THEN** import confirm and miss ingest still require an explicit operator action

#### Scenario: Suggested answers for clusters

- **WHEN** an operator runs miss clustering for a recent window
- **THEN** each cluster includes a suggested answer draft suitable for review before ingest

#### Scenario: High-risk stays in queue

- **WHEN** auto-learning is on and a cluster is marked high-risk
- **THEN** the system does not auto-ingest that cluster and keeps it in the human review queue

#### Scenario: Auto-learning audit queryable

- **WHEN** an auto-ingest occurs
- **THEN** an audit entry is recorded and available via the learning audit API/UI

### Requirement: Durable learning review queue

The learning review queue MUST persist cluster key, sample questions, suggested answer, risk, and status (`queued` or `ingested`) so operators can list and approve after process restart. Clustering and ingest MUST stay off the realtime QA path (R-8). High-risk clusters MUST remain `queued` even when auto-learning is on.

#### Scenario: Queue survives restart

- **WHEN** an operator runs clustering and some clusters remain queued
- **THEN** a subsequent `GET /admin/learning/queue` after service restart still returns those queued items

#### Scenario: Approve persists ingested status

- **WHEN** an authenticated operator approves a queued cluster
- **THEN** the cluster leaves the queued list, knowledge ingest runs through the existing FastGPT proxy, and an audit row is written

#### Scenario: Cluster does not block QA

- **WHEN** clustering runs while the bot is answering a live group question
- **THEN** clustering MUST NOT run inside the inbound message pipeline and MUST NOT take the import lock away from a higher-priority live path beyond existing R-8 import deferral

### Requirement: Scheduled miss clustering

The system MUST support a configuration switch that enables a scheduled job to cluster recent miss questions into the durable learning review queue. The job MUST reuse the same clustering and enqueue path as the admin cluster API, MUST run outside the inbound QA pipeline (R-8), and MUST NOT auto-ingest high-risk clusters. When the switch is off, only manual clustering runs.

#### Scenario: Cron enqueues queued clusters

- **WHEN** auto-cluster is enabled and the schedule fires with recent unresolved misses
- **THEN** low/high-risk clusters are written to the durable queue using the shared cluster path and high-risk items remain queued

#### Scenario: Auto-cluster disabled is a no-op

- **WHEN** the auto-cluster switch is off and the schedule fires
- **THEN** the job does not mutate the learning queue

### Requirement: Light question normalization before clustering

Before computing a cluster key, the system MUST normalize each question by trimming, lowercasing, removing punctuation/whitespace noise, and applying a small fixed synonym map (for example mapping 如何/怎样 to 怎么). Clustering MUST use the normalized form for the key while preserving original sample questions for operator review.

#### Scenario: Synonym questions share a cluster

- **WHEN** misses include 「如何退款」 and 「怎么退款啊」
- **THEN** clustering places them in the same cluster key for review

### Requirement: Session archive realtime ingest

The system MUST accept WeCom session-archive payloads from admin push ingest, scheduled/manual pull, and optional callbacks, normalize messages into the import pipeline schema (wecom-archive JSON), create a real `import_job` via the existing import create path without requiring a manual multipart upload, and support online quality checks with ops alerts per quality-inspection when that capability is enabled. Synchronous full parse on the ingest/pull request MUST NOT be required (R-8).

#### Scenario: Archive batch enqueued

- **WHEN** a valid archive payload arrives at the archive ingest API or from a successful pull/callback normalization
- **THEN** the system creates an `import_job` (or reuses by source hash) and returns that job id without requiring a manual file upload

#### Scenario: Archive quality sample

- **WHEN** operators submit a quality-check sample with sensitive hits, refusal rate, or high p95 latency above thresholds
- **THEN** the system records corresponding quality alerts for ops follow-up (durable when quality-inspection is applied)

### Requirement: Archive ingest jobs expose compliance-facing metadata

Import jobs created from session-archive ingest MUST expose enough metadata for operators to trace the compliance path of a batch, including archive source kind, whether the batch created a new job or reused an existing one, the normalized message count, and the last enqueue outcome visible from archive operations APIs/UI.

#### Scenario: Archive batch creates a new job

- **WHEN** an archive pull or callback produces a previously unseen batch
- **THEN** the resulting import job metadata identifies it as archive-originated and reports a fresh enqueue outcome

#### Scenario: Archive batch reuses an existing job

- **WHEN** a later archive ingest hits an already known source hash
- **THEN** operators can see that the batch reused an existing import job rather than assuming it was silently dropped

#### Scenario: Archive batch blocked or failed

- **WHEN** archive ingest cannot enqueue because of validation or upstream error
- **THEN** the archive-visible outcome reports the blocked/failed state without requiring operators to inspect raw logs

