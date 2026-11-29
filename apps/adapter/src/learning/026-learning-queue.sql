CREATE TABLE IF NOT EXISTS learning_queue (
  tenant_id TEXT NOT NULL DEFAULT '',
  cluster_key TEXT NOT NULL,
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  suggested_answer TEXT,
  risk VARCHAR(8) NOT NULL DEFAULT 'low',
  status VARCHAR(16) NOT NULL DEFAULT 'queued',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, cluster_key)
);

CREATE INDEX IF NOT EXISTS idx_learning_queue_tenant_status
  ON learning_queue (tenant_id, status, updated_at DESC);

COMMENT ON TABLE learning_queue IS '学习闭环待审队列（进程重启后仍可审核）';
