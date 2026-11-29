import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCredentials } from '../../auth.js';
import { OrderOpsPage } from './OrderOpsPage.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

beforeEach(() => {
  saveCredentials('admin', 'secret');
});

function renderOps(path = '/order-ops') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/order-ops" element={<OrderOpsPage />} />
        <Route path="/order-ops/:id" element={<OrderOpsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const sampleOrder = {
  id: 'ord-ops-1',
  tenantId: 't1',
  days: 30,
  amountCents: 9900,
  channel: 'wechat',
  status: 'awaiting_payment',
  commercialProgress: 'awaiting_payment',
};

describe('OrderOpsPage', () => {
  it('shows transition actions for admin and requires reason', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/platform/users')) {
        return new Response(JSON.stringify({ rows: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/platform/billing/orders/ord-ops-1') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(sampleOrder), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderOps();
    fireEvent.change(screen.getByLabelText('订单 ID'), { target: { value: 'ord-ops-1' } });
    fireEvent.click(screen.getByRole('button', { name: /查\s*询/ }));

    expect(await screen.findByTestId('order-ops-detail')).toBeTruthy();
    expect(await screen.findByTestId('order-ops-actions')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /提交处置/ }));
    expect(await screen.findByText('请填写原因')).toBeTruthy();
    expect(
      fetchMock.mock.calls.some(
        ([u, init]) => String(u).includes('/transition') && (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(false);
  });

  it('posts transition with status and reason for admin', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/platform/users')) {
        return new Response(JSON.stringify({ rows: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/transition') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ ...sampleOrder, status: 'manual_review', commercialProgress: 'manual_review' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/platform/billing/orders/ord-ops-1')) {
        return new Response(JSON.stringify(sampleOrder), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderOps('/order-ops/ord-ops-1');
    expect(await screen.findByTestId('order-ops-actions')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('原因'), { target: { value: '客户已线下付款' } });
    fireEvent.click(screen.getByRole('button', { name: /提交处置/ }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u, init]) => {
          if (!String(u).includes('/platform/billing/orders/ord-ops-1/transition')) return false;
          if ((init as RequestInit | undefined)?.method !== 'POST') return false;
          const body = JSON.parse(String((init as RequestInit).body)) as { status: string; reason: string };
          return body.status === 'manual_review' && body.reason === '客户已线下付款';
        }),
      ).toBe(true),
    );
    expect(await screen.findByText(/已更新为 manual_review/)).toBeTruthy();
  });

  it('hides mutation controls for operator', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/platform/users')) {
        return new Response(JSON.stringify({ errCode: 'FORBIDDEN' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/platform/billing/orders/ord-ops-1')) {
        return new Response(JSON.stringify(sampleOrder), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderOps('/order-ops/ord-ops-1');
    expect(await screen.findByTestId('order-ops-detail')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('order-ops-operator-denied')).toBeTruthy());
    expect(screen.queryByTestId('order-ops-actions')).toBeNull();
  });
});
