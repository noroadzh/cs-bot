import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BillingPage } from './BillingPage.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderBilling() {
  return render(
    <MemoryRouter>
      <BillingPage />
    </MemoryRouter>,
  );
}

async function createOrderAs(tenantId: string) {
  const tenantInput = screen.getByLabelText('租户 ID');
  fireEvent.change(tenantInput, { target: { value: tenantId } });
  fireEvent.click(screen.getByRole('button', { name: '创建订单' }));
}

describe('BillingPage mock pay', () => {
  it('simulate-pay polls until paid', async () => {
    let status = 'created';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/self-serve/orders') && init?.method === 'POST' && !url.includes('/pay')) {
        return new Response(
          JSON.stringify({
            id: 'ord-1',
            tenantId: 't1',
            days: 30,
            amountCents: 9900,
            channel: 'mock',
            status: 'created',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/pay') && init?.method === 'POST') {
        status = 'paid';
        return new Response(
          JSON.stringify({
            id: 'ord-1',
            tenantId: 't1',
            days: 30,
            amountCents: 9900,
            channel: 'mock',
            status: 'paid',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/self-serve/orders/ord-1')) {
        return new Response(
          JSON.stringify({
            id: 'ord-1',
            tenantId: 't1',
            days: 30,
            amountCents: 9900,
            channel: 'mock',
            status,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderBilling();
    await createOrderAs('t1');
    await screen.findByText(/ord-1/);
    expect(screen.getByRole('button', { name: '模拟支付' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '模拟支付' }));
    await waitFor(() => expect(screen.getByText(/paid/)).toBeTruthy());
  });
});

describe('BillingPage native prepay display', () => {
  it('shows WeChat code_url as readable text and keeps polling', async () => {
    const codeUrl = 'weixin://wxpay/bizpayurl?pr=test';
    let pollCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/self-serve/orders') && init?.method === 'POST' && !url.includes('/pay')) {
        return new Response(
          JSON.stringify({
            id: 'ord-wx',
            tenantId: 't-wx',
            days: 30,
            amountCents: 9900,
            channel: 'wechat',
            status: 'created',
            prepay: { provider: 'wechat', payload: { code_url: codeUrl, outTradeNo: 'ord-wx' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/self-serve/orders/ord-wx') && (!init?.method || init.method === 'GET')) {
        pollCount += 1;
        return new Response(
          JSON.stringify({
            id: 'ord-wx',
            tenantId: 't-wx',
            days: 30,
            amountCents: 9900,
            channel: 'wechat',
            status: 'created',
            prepay: { provider: 'wechat', payload: { code_url: codeUrl, outTradeNo: 'ord-wx' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderBilling();
    await createOrderAs('t-wx');
    expect(await screen.findByText(codeUrl)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '模拟支付' })).toBeNull();
    await waitFor(() => expect(pollCount).toBeGreaterThan(0), { timeout: 3000 });
  });

  it('shows Alipay qr_code as readable text', async () => {
    const qrCode = 'https://qr.alipay.com/bax00000test';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/self-serve/orders') && init?.method === 'POST' && !url.includes('/pay')) {
        return new Response(
          JSON.stringify({
            id: 'ord-ali',
            tenantId: 't-ali',
            days: 30,
            amountCents: 9900,
            channel: 'alipay',
            status: 'created',
            prepay: { provider: 'alipay', payload: { qr_code: qrCode, outTradeNo: 'ord-ali' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/self-serve/orders/ord-ali')) {
        return new Response(
          JSON.stringify({
            id: 'ord-ali',
            tenantId: 't-ali',
            days: 30,
            amountCents: 9900,
            channel: 'alipay',
            status: 'created',
            prepay: { provider: 'alipay', payload: { qr_code: qrCode, outTradeNo: 'ord-ali' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderBilling();
    await createOrderAs('t-ali');
    expect(await screen.findByText(qrCode)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '模拟支付' })).toBeNull();
  });
});
