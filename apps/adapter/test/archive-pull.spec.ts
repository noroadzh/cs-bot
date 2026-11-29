import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { ArchiveService } from '../src/archive/archive.service.js';
import { ArchiveController } from '../src/archive/archive.controller.js';
import { WecomSessionArchiveClient } from '../src/archive/wecom-session-archive.client.js';
import { setConfig, resetConfig } from './__setup__/test-helpers.js';

function makeArchivePool() {
  const state: {
    latestOutcome: Record<string, unknown> | null;
  } = { latestOutcome: null };
  return {
    state,
    query: jest.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT INTO archive_ingest_state')) {
        state.latestOutcome = {
          tenant_id: params?.[0],
          source: params?.[1],
          status: params?.[2],
          job_id: params?.[3],
          message_count: params?.[4],
          reused: params?.[5],
          err_code: params?.[6],
          source_hash: params?.[7],
          updated_at: new Date('2026-11-29T14:00:00.000Z'),
        };
        return { rows: [] };
      }
      if (sql.includes('SELECT tenant_id, source, status')) {
        return { rows: state.latestOutcome ? [state.latestOutcome] : [] };
      }
      return { rows: [] };
    }),
    end: jest.fn(),
  };
}

describe('archive pull', () => {
  beforeEach(() =>
    setConfig({
      WECOM_ARCHIVE_ENABLED: true,
      WECOM_ARCHIVE_PULL_URL: 'https://archive.example/pull',
      WECOM_ARCHIVE_CALLBACK_SECRET: 'sec',
      DATABASE_URL: 'postgres://x',
    }),
  );
  afterEach(() => resetConfig());

  it('disabled → ARCHIVE_PULL_DISABLED', async () => {
    setConfig({ WECOM_ARCHIVE_ENABLED: false });
    const pool = makeArchivePool();
    const svc = new ArchiveService(
      { createFromFile: jest.fn() } as any,
      pool as any,
      undefined,
      new WecomSessionArchiveClient(),
    );
    expect(await svc.pullOnce()).toEqual({ errCode: 'ARCHIVE_PULL_DISABLED' });
  });

  it('pull 入队并推进 cursor；latestOutcome 可持久读回', async () => {
    const createFromFile = jest.fn(async () => ({
      job: { id: 'job-1' },
      reused: false,
    }));
    const client = {
      enabled: () => true,
      pull: jest.fn(async () => ({
        messages: [
          { msgId: 'm1', chatId: 'c', from: 'u', content: 'hi', msgTime: 1 },
          { msgId: 'm2', chatId: 'c', from: 'u', content: 'yo', msgTime: 2 },
        ],
        nextCursor: 'cur-2',
      })),
      verifyCallbackSignature: () => true,
    };
    const pool = makeArchivePool();
    const svc = new ArchiveService(
      { createFromFile } as any,
      pool as any,
      undefined,
      client as any,
    );
    const first = await svc.pullOnce();
    expect(first.jobId).toBe('job-1');
    expect(first.count).toBe(2);
    expect((await svc.pullState()).cursor).toBe('cur-2');
    expect((await svc.pullState()).latestOutcome).toMatchObject({
      source: 'pull',
      status: 'enqueued',
      jobId: 'job-1',
      count: 2,
      reused: false,
    });

    const reloaded = new ArchiveService(
      { createFromFile } as any,
      pool as any,
      undefined,
      client as any,
    );
    expect((await reloaded.pullState()).latestOutcome).toMatchObject({
      source: 'pull',
      status: 'enqueued',
      jobId: 'job-1',
      count: 2,
      reused: false,
    });
  });

  it('重复 msgId 复用时 latestOutcome 标记 reused', async () => {
    const createFromFile = jest.fn(async () => ({
      job: { id: 'job-1' },
      reused: false,
    }));
    const client = {
      enabled: () => true,
      pull: jest
        .fn(async () => ({
          messages: [{ msgId: 'm1', chatId: 'c', from: 'u', content: 'hi', msgTime: 1 }],
          nextCursor: 'cur-2',
        }))
        .mockResolvedValueOnce({
          messages: [{ msgId: 'm1', chatId: 'c', from: 'u', content: 'hi', msgTime: 1 }],
          nextCursor: 'cur-2',
        })
        .mockResolvedValueOnce({
          messages: [{ msgId: 'm1', chatId: 'c', from: 'u', content: 'hi', msgTime: 1 }],
          nextCursor: 'cur-3',
        }),
      verifyCallbackSignature: () => true,
    };
    const pool = makeArchivePool();
    const svc = new ArchiveService(
      { createFromFile } as any,
      pool as any,
      undefined,
      client as any,
    );
    await svc.pullOnce();
    const second = await svc.pullOnce();
    expect(second.reused).toBe(true);
    expect((await svc.pullState()).latestOutcome).toMatchObject({
      source: 'pull',
      status: 'reused',
      reused: true,
    });
    expect(svc.listJobs()[0]).toMatchObject({
      id: 'job-1',
      source: 'pull',
      status: 'reused',
      reused: true,
      sourceHash: expect.any(String),
    });
  });

  it('callback 验签失败', async () => {
    const client = new WecomSessionArchiveClient();
    const pool = makeArchivePool();
    const svc = new ArchiveService(
      { createFromFile: jest.fn() } as any,
      pool as any,
      undefined,
      client,
    );
    const bad = await svc.ingestCallback([], '{}', 'bad-sig');
    expect(bad).toEqual({ errCode: 'ARCHIVE_CALLBACK_SIGNATURE_INVALID' });
    expect((await svc.pullState()).latestOutcome).toMatchObject({
      source: 'callback',
      status: 'failed',
      errCode: 'ARCHIVE_CALLBACK_SIGNATURE_INVALID',
    });
  });

  it('controller pull-state 暴露统一结果结构', async () => {
    const pool = makeArchivePool();
    const svc = new ArchiveService(
      { createFromFile: jest.fn(async () => ({ job: { id: 'job-9' }, reused: false })) } as any,
      pool as any,
      undefined,
      {
        enabled: () => true,
        pull: async () => ({
          messages: [{ msgId: 'm9', chatId: 'c', from: 'u', content: 'hi', msgTime: 1 }],
          nextCursor: 'cur-9',
        }),
        verifyCallbackSignature: () => true,
      } as any,
    );
    await svc.pullOnce();
    const ctrl = new ArchiveController(svc);
    await expect(ctrl.pullState()).resolves.toMatchObject({
      enabled: true,
      cursor: 'cur-9',
      latestOutcome: {
        source: 'pull',
        jobId: 'job-9',
        status: 'enqueued',
      },
    });
  });

  it('新入队 job 列表暴露 archive traceability 字段', async () => {
    const pool = makeArchivePool();
    const svc = new ArchiveService(
      { createFromFile: jest.fn(async () => ({ job: { id: 'job-3' }, reused: false })) } as any,
      pool as any,
      undefined,
      {
        enabled: () => true,
        pull: async () => ({
          messages: [{ msgId: 'm3', chatId: 'c', from: 'u', content: 'trace', msgTime: 3 }],
          nextCursor: 'cur-3',
        }),
        verifyCallbackSignature: () => true,
      } as any,
    );
    await svc.pullOnce();
    expect(svc.listJobs()[0]).toMatchObject({
      id: 'job-3',
      count: 1,
      source: 'pull',
      status: 'enqueued',
      reused: false,
      sourceHash: expect.any(String),
    });
  });
});
