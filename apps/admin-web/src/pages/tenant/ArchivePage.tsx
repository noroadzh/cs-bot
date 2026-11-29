import { Alert, Button, Space, Table, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api.js';

interface JobRow {
  id: string;
  count: number;
  createdAt: string;
  source?: 'pull' | 'callback' | 'admin_ingest';
  status?: 'enqueued' | 'reused' | 'failed';
  reused?: boolean;
  sourceHash?: string;
}

interface LatestOutcome {
  source: 'pull' | 'callback' | 'admin_ingest';
  status: 'enqueued' | 'reused' | 'failed';
  jobId?: string;
  count: number;
  reused: boolean;
  errCode?: string;
  sourceHash?: string;
  updatedAt: string;
}

interface PullState {
  enabled: boolean;
  cursor: string;
  inFlight: boolean;
  lastPullAt?: string;
  lastError?: string;
  latestOutcome?: LatestOutcome;
}

export function ArchivePage() {
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [state, setState] = useState<PullState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const [j, s] = await Promise.all([
        api<{ items: JobRow[] }>('/admin/archive/jobs'),
        api<PullState>('/admin/archive/pull-state'),
      ]);
      setJobs(j.items ?? []);
      setState(s);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : '加载失败');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function triggerPull() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api<{ errCode?: string; jobId?: string; count?: number }>(
        '/admin/archive/pull',
        { method: 'POST', body: '{}' },
      );
      if (res.errCode) setMsg(`拉取：${res.errCode}`);
      else setMsg(`已入队 job=${res.jobId ?? '-'} count=${res.count ?? 0}`);
      await reload();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : '拉取失败');
    } finally {
      setBusy(false);
    }
  }

  const latestOutcome = state?.latestOutcome;
  const latestOutcomeText =
    latestOutcome === undefined
      ? null
      : latestOutcome.status === 'failed'
        ? `最新结果：失败 · source=${labelSource(latestOutcome.source)} · ${latestOutcome.errCode ?? 'UNKNOWN'} · ${guidanceForError(latestOutcome.errCode)}`
        : latestOutcome.status === 'reused'
          ? `最新结果：已复用已有导入任务 · source=${labelSource(latestOutcome.source)} · job=${latestOutcome.jobId ?? '-'} · count=${latestOutcome.count}`
          : `最新结果：新入队 · source=${labelSource(latestOutcome.source)} · job=${latestOutcome.jobId ?? '-'} · count=${latestOutcome.count}`;

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="large">
      <h2>会话存档</h2>
      {error && <Alert type="error" message={error} showIcon />}
      {msg && <Alert type="info" message={msg} showIcon />}
      {state && (
        <Typography.Paragraph>
          拉取：{state.enabled ? '已启用' : '未启用'} · cursor={state.cursor || '—'} · 上次=
          {state.lastPullAt || '—'}
          {state.lastError ? ` · 错误=${state.lastError}` : ''}
        </Typography.Paragraph>
      )}
      {latestOutcomeText && <Alert type={latestOutcome?.status === 'failed' ? 'warning' : 'info'} message={latestOutcomeText} showIcon />}
      <Space>
        <Button type="primary" loading={busy} onClick={() => void triggerPull()}>
          触发拉取
        </Button>
        <Button onClick={() => void reload()}>刷新</Button>
      </Space>
      <Table
        rowKey="id"
        dataSource={jobs}
        columns={[
          { title: 'Job', dataIndex: 'id' },
          { title: '条数', dataIndex: 'count', width: 100 },
          {
            title: '来源',
            dataIndex: 'source',
            render: (value?: JobRow['source']) => labelSource(value),
          },
          {
            title: '结果',
            dataIndex: 'status',
            render: (value?: JobRow['status']) => labelStatus(value),
          },
          { title: '时间', dataIndex: 'createdAt' },
        ]}
        pagination={false}
      />
    </Space>
  );
}

function labelSource(source?: JobRow['source']) {
  if (source === 'pull') return 'pull';
  if (source === 'callback') return 'callback';
  if (source === 'admin_ingest') return 'admin_ingest';
  return '—';
}

function labelStatus(status?: JobRow['status']) {
  if (status === 'enqueued') return '新入队';
  if (status === 'reused') return '已复用已有导入任务';
  if (status === 'failed') return '失败';
  return '—';
}

function guidanceForError(errCode?: string) {
  if (errCode === 'ARCHIVE_CALLBACK_SIGNATURE_INVALID') return '检查回调签名';
  if (errCode === 'ARCHIVE_SDK_AUTH_FAILED') return '检查 SDK 凭据';
  if (errCode === 'ARCHIVE_PULL_DISABLED') return '开启存档拉取配置';
  return '重试或联系支持';
}
