import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BillingPage } from './BillingPage.js';
import { shouldPollOrder, type SelfServeOrder } from '../../selfServeApi.js';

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

function baseOrder(overrides: Partial<SelfServeOrder>): SelfServeOrder {
  return {
    id: 'ord-1',
    tenantId: 't1',
    days: 30,
    amountCents: 9900,
    channel: 'wechat',
    status: 'created',
    ...overrides,
  };
}

describe('BillingPage commercial progress', () => {
  it('stops polling helpers on terminal states', () => {
    expect(shouldPollOrder(baseOrder({ status: 'expired', commercialProgress: 'expired' }))).toBe(false);
    expect(shouldPollOrder(baseOrder({ status: 'failed', commercialProgress: 'failed' }))).toBe(false);
    expect(
      shouldPollOrder(baseOrder({ status: 'manual_review', commercialProgress: 'manual_review' })),
    ).toBe(false);
    expect(shouldPollOrder(baseOrder({ status: 'refunded', commercialProgress: 'refunded' }))).toBe(false);
    expect(
      shouldPollOrder(baseOrder({ status: 'paid', commercialProgress: 'paid_active', tenantStatus: 'active' })),
    ).toBe(false);
    expect(
      shouldPollOrder(
        baseOrder({ status: 'paid', commercialProgress: 'paid_provisioning', tenantStatus: 'provisioning' }),
      ),
    ).toBe(true);
    expect(
      shouldPollOrder(baseOrder({ status: 'awaiting_payment', commercialProgress: 'awaiting_payment' })),
    ).toBe(true);
  });

  it('shows paid + activation progress and keeps polling until paid_active', async () => {
    let pollCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/self-serve/orders') && init?.method === 'POST' && !url.includes('/pay')) {
        return new Response(
          JSON.stringify({
            id: 'ord-act',
            tenantId: 't-act',
            days: 30,
            amountCents: 9900,
            channel: 'wechat',
            status: 'awaiting_payment',
            commercialProgress: 'awaiting_payment',
            prepay: { provider: 'wechat', payload: { code_url: 'weixin://pay', outTradeNo: 'ord-act' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/self-serve/orders/ord-act') && (!init?.method || init.method === 'GET')) {
        pollCount += 1;
        if (pollCount < 2) {
          return new Response(
            JSON.stringify({
              id: 'ord-act',
              tenantId: 't-act',
              days: 30,
              amountCents: 9900,
              channel: 'wechat',
              status: 'paid',
              commercialProgress: 'paid_provisioning',
              tenantStatus: 'provisioning',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            id: 'ord-act',
            tenantId: 't-act',
            days: 30,
            amountCents: 9900,
            channel: 'wechat',
            status: 'paid',
            commercialProgress: 'paid_active',
            tenantStatus: 'active',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderBilling();
    await createOrderAs('t-act');
    await waitFor(() => expect(screen.getByText(/等待支付|开通中/)).toBeTruthy());
    await waitFor(() => expect(screen.getByText(/支付成功，开通中/)).toBeTruthy(), { timeout: 4000 });
    await waitFor(() => expect(screen.getByText(/支付成功，已开通/)).toBeTruthy(), { timeout: 4000 });
    const pollsAfterActive = pollCount;
    await new Promise((r) => setTimeout(r, 1600));
    expect(pollCount).toBe(pollsAfterActive);
  });

  it('surfaces expired and stops polling', async () => {
    let pollCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/self-serve/orders') && init?.method === 'POST' && !url.includes('/pay')) {
        return new Response(
          JSON.stringify({
            id: 'ord-exp',
            tenantId: 't-exp',
            days: 30,
            amountCents: 9900,
            channel: 'wechat',
            status: 'awaiting_payment',
            commercialProgress: 'awaiting_payment',
            prepay: { provider: 'wechat', payload: { code_url: 'weixin://x', outTradeNo: 'ord-exp' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/self-serve/orders/ord-exp')) {
        pollCount += 1;
        return new Response(
          JSON.stringify({
            id: 'ord-exp',
            tenantId: 't-exp',
            days: 30,
            amountCents: 9900,
            channel: 'wechat',
            status: 'expired',
            commercialProgress: 'expired',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderBilling();
    await createOrderAs('t-exp');
    await waitFor(() => expect(screen.getByText(/订单已过期/)).toBeTruthy(), { timeout: 4000 });
    const after = pollCount;
    await new Promise((r) => setTimeout(r, 1600));
    expect(pollCount).toBe(after);
  });
});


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
    await waitFor(() => expect(screen.getByText(/支付成功，已开通/)).toBeTruthy());
    expect(screen.getByTestId('billing-progress-code').textContent).toContain('paid_active');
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
