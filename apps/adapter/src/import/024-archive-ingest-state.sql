CREATE TABLE IF NOT EXISTS archive_ingest_state (
  tenant_id UUID PRIMARY KEY,
  source VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  job_id UUID NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  reused BOOLEAN NOT NULL DEFAULT FALSE,
  err_code VARCHAR(64) NULL,
  source_hash VARCHAR(64) NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_archive_ingest_state_updated_at
  ON archive_ingest_state (updated_at DESC);

COMMENT ON TABLE archive_ingest_state IS '会话存档最近一次 ingest 结果：供运营台解释新入队/复用/失败状态';
