import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegisterPage } from './RegisterPage.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderRegister() {
  return render(
    <MemoryRouter>
      <RegisterPage />
    </MemoryRouter>,
  );
}

describe('RegisterPage nextStep', () => {
  it('shows trial_started after registering with plan=trial', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            tenantId: 't-trial',
            status: 'trialing',
            email: 'a@b.com',
            nextStep: 'trial_started',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    renderRegister();
    fireEvent.change(screen.getByLabelText('租户名称'), { target: { value: '试用租户' } });
    fireEvent.change(screen.getByLabelText('联系邮箱'), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByLabelText('套餐'), { target: { value: 'trial' } });
    fireEvent.click(screen.getByRole('button', { name: /注\s*册/ }));

    expect(await screen.findByTestId('register-next-step')).toBeTruthy();
    expect(screen.getByText(/试用已开始/)).toBeTruthy();
    expect(screen.getByTestId('register-next-step-code').textContent).toContain('trial_started');
    expect(screen.getByRole('button', { name: /查看续费页/ })).toBeTruthy();
  });

  it('shows needs_payment after registering a paid plan', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            tenantId: 't-pay',
            status: 'created',
            email: 'pay@b.com',
            nextStep: 'needs_payment',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    renderRegister();
    fireEvent.change(screen.getByLabelText('租户名称'), { target: { value: '付费租户' } });
    fireEvent.change(screen.getByLabelText('联系邮箱'), { target: { value: 'pay@b.com' } });
    fireEvent.click(screen.getByRole('button', { name: /注\s*册/ }));

    await waitFor(() => expect(screen.getByTestId('register-next-step')).toBeTruthy());
    expect(screen.getByText(/完成支付后开通/)).toBeTruthy();
    expect(screen.getByTestId('register-next-step-code').textContent).toContain('needs_payment');
    expect(screen.getByRole('button', { name: /前往支付/ })).toBeTruthy();
  });
});
