import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCredentials } from '../../auth.js';
import { DashboardPage } from './DashboardPage.js';

describe('dashboard overview binding', () => {
  beforeEach(() => {
    sessionStorage.clear();
    saveCredentials('ops', 'secret');
  });

  it('loads counters from /admin/stats/overview?period=daily', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/stats/overview')) {
        return new Response(
          JSON.stringify({
            messages: 12,
            hits: 9,
            refusals: 2,
            hitRate: 0.75,
            refusalRate: 0.16,
            topMiss: [{ question: '怎么退款', score: 0.2, chatId: 'c1', status: 0 }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/admin/learning/queue')) {
        return new Response(
          JSON.stringify({ items: [{ key: 'k1' }, { key: 'k2' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/admin/archive/quality-inspections')) {
        return new Response(
          JSON.stringify({ items: [], openBreaches: [{ rule: 'latency', detail: 'p95=9000' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('怎么退款')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(await screen.findByText('待审学习')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('质检告警')).toBeTruthy();
  });
});
