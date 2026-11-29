import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCredentials } from '../../auth.js';
import { ArchivePage } from './ArchivePage.js';

function mockArchiveFetch(payloads: {
  jobs?: unknown;
  pullState?: unknown;
}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/archive/jobs')) {
        return new Response(JSON.stringify(payloads.jobs ?? { items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/admin/archive/pull-state')) {
        return new Response(
          JSON.stringify(
            payloads.pullState ?? {
              enabled: false,
              cursor: '',
              inFlight: false,
            },
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }),
  );
}

describe('archive page', () => {
  beforeEach(() => {
    sessionStorage.clear();
    saveCredentials('ops', 'secret');
  });

  it('loads jobs and pull state', async () => {
    mockArchiveFetch({
      jobs: { items: [{ id: 'j1', count: 3, createdAt: '2026-11-04T00:00:00Z' }] },
      pullState: { enabled: false, cursor: '', inFlight: false },
    });
    render(<ArchivePage />);
    expect(await screen.findByText('j1')).toBeTruthy();
    expect(screen.getByText('触发拉取')).toBeTruthy();
  });

  it('shows latest success outcome and job linkage', async () => {
    mockArchiveFetch({
      jobs: {
        items: [
          {
            id: 'j2',
            count: 5,
            createdAt: '2026-11-04T00:00:00Z',
            source: 'pull',
            status: 'enqueued',
            reused: false,
          },
        ],
      },
      pullState: {
        enabled: true,
        cursor: 'cur-2',
        inFlight: false,
        latestOutcome: {
          source: 'pull',
          status: 'enqueued',
          jobId: 'j2',
          count: 5,
          reused: false,
          updatedAt: '2026-11-04T00:00:00Z',
        },
      },
    });
    render(<ArchivePage />);
    expect(await screen.findByText(/最新结果/)).toBeTruthy();
    expect(screen.getByText(/job=j2/)).toBeTruthy();
    expect(screen.getByText(/最新结果：新入队/)).toBeTruthy();
  });

  it('shows reused outcome and actionable failure guidance', async () => {
    mockArchiveFetch({
      jobs: {
        items: [
          {
            id: 'j9',
            count: 1,
            createdAt: '2026-11-04T00:00:00Z',
            source: 'pull',
            status: 'reused',
            reused: true,
          },
        ],
      },
      pullState: {
        enabled: true,
        cursor: 'cur-9',
        inFlight: false,
        lastError: 'ARCHIVE_SDK_AUTH_FAILED',
        latestOutcome: {
          source: 'callback',
          status: 'failed',
          count: 0,
          reused: false,
          errCode: 'ARCHIVE_CALLBACK_SIGNATURE_INVALID',
          updatedAt: '2026-11-04T00:00:00Z',
        },
      },
    });
    render(<ArchivePage />);
    expect(await screen.findByText(/已复用已有导入任务/)).toBeTruthy();
    expect(screen.getByText(/检查回调签名/)).toBeTruthy();
    expect(screen.getByText(/ARCHIVE_CALLBACK_SIGNATURE_INVALID/)).toBeTruthy();
  });
});
