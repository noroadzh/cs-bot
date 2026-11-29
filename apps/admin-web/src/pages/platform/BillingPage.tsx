import { Alert, Button, Card, Form, Input, InputNumber, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  createBillingOrder,
  getBillingOrder,
  mockPayOrder,
  resolveOrderProgress,
  SelfServeError,
  shouldPollOrder,
  type CommercialProgress,
  type SelfServeOrder,
} from '../../selfServeApi.js';

function PrepayArtifact({ order }: { order: SelfServeOrder }) {
  const payload = order.prepay?.payload;
  const codeUrl = payload?.code_url;
  const qrCode = payload?.qr_code;

  if (codeUrl) {
    return (
      <div>
        <Typography.Text type="secondary">微信 Native 支付链接</Typography.Text>
        <div>
          <Typography.Text copyable data-testid="billing-code-url">
            {codeUrl}
          </Typography.Text>
        </div>
        <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
          请使用微信扫码或打开链接完成支付；页面将自动轮询订单状态。
        </Typography.Paragraph>
      </div>
    );
  }

  if (qrCode) {
    return (
      <div>
        <Typography.Text type="secondary">支付宝支付码</Typography.Text>
        <div>
          <Typography.Text copyable data-testid="billing-qr-code">
            {qrCode}
          </Typography.Text>
        </div>
        <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
          请使用支付宝扫码完成支付；页面将自动轮询订单状态。
        </Typography.Paragraph>
      </div>
    );
  }

  if (order.prepay) {
    return <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(order.prepay.payload, null, 2)}</pre>;
  }

  return 'mock 通道可点击「模拟支付」；真实通道请完成支付后自动轮询状态。';
}

type AlertType = 'success' | 'info' | 'warning' | 'error';

export function orderProgressView(order: SelfServeOrder): {
  type: AlertType;
  title: string;
  detail: string;
  progress: CommercialProgress;
} {
  const progress = resolveOrderProgress(order);
  switch (progress) {
    case 'awaiting_payment':
      return {
        type: 'info',
        title: '等待支付',
        detail: '订单已创建，请完成支付。页面会自动刷新状态。',
        progress,
      };
    case 'paid_provisioning':
      return {
        type: 'success',
        title: '支付成功，开通中',
        detail: '款项已确认，正在激活/开通实例，请稍候。',
        progress,
      };
    case 'paid_active':
      return {
        type: 'success',
        title: '支付成功，已开通',
        detail: '订单已完成，租户可正常使用。',
        progress,
      };
    case 'expired':
      return {
        type: 'warning',
        title: '订单已过期',
        detail: '支付时限已过。请重新创建订单，或联系支持。',
        progress,
      };
    case 'manual_review':
      return {
        type: 'warning',
        title: '人工审核中',
        detail: '订单进入人工审核，请等待运营处理或联系支持。',
        progress,
      };
    case 'failed':
      return {
        type: 'error',
        title: '订单失败',
        detail: '支付或处理失败。可重试下单，或联系支持。',
        progress,
      };
    case 'refunded':
      return {
        type: 'info',
        title: '已退款',
        detail: '该订单已退款，如需继续使用请重新下单。',
        progress,
      };
    case 'created':
    default:
      return {
        type: 'info',
        title: '订单已创建',
        detail: order.channel === 'mock' ? '可使用模拟支付完成沙箱流程。' : '准备支付中。',
        progress,
      };
  }
}

function canMockPay(order: SelfServeOrder): boolean {
  return (
    order.channel === 'mock' &&
    (order.status === 'created' || order.status === 'awaiting_payment')
  );
}

export function BillingPage() {
  const location = useLocation();
  const initialTenant = (location.state as { tenantId?: string } | null)?.tenantId ?? '';
  const [tenantId, setTenantId] = useState(initialTenant);
  const [order, setOrder] = useState<SelfServeOrder>();
  const [errCode, setErrCode] = useState<string>();
  const [polling, setPolling] = useState(false);
  const [days, setDays] = useState(30);
  const [amountCents, setAmountCents] = useState(9900);

  useEffect(() => {
    if (!order || !polling || !shouldPollOrder(order)) {
      if (order && polling && !shouldPollOrder(order)) setPolling(false);
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const fresh = await getBillingOrder(order.id);
        setOrder(fresh);
        if (!shouldPollOrder(fresh)) setPolling(false);
      } catch {
        /* ignore transient poll errors */
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [order, polling]);

  const view = order ? orderProgressView(order) : null;

  return (
    <Card style={{ maxWidth: 640 }}>
      {errCode ? (
        <Alert type="error" message={`操作失败 (${errCode})`} style={{ marginBottom: 16 }} />
      ) : null}
      <Form layout="vertical">
        <Form.Item label="租户 ID" htmlFor="billing-tenant-id">
          <Input
            id="billing-tenant-id"
            aria-label="租户 ID"
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
          />
        </Form.Item>
        <Form.Item label="续费天数">
          <InputNumber min={1} value={days} onChange={(v) => setDays(Number(v ?? 30))} />
        </Form.Item>
        <Form.Item label="金额（分）">
          <InputNumber min={1} value={amountCents} onChange={(v) => setAmountCents(Number(v ?? 9900))} />
        </Form.Item>
        <Space>
          <Button
            type="primary"
            onClick={async () => {
              setErrCode(undefined);
              try {
                const created = await createBillingOrder({
                  tenantId,
                  days,
                  amountCents,
                });
                setOrder(created);
                setPolling(shouldPollOrder(created));
              } catch (e) {
                setErrCode(e instanceof SelfServeError ? e.errCode : 'UNKNOWN');
              }
            }}
          >
            创建订单
          </Button>
          {order && canMockPay(order) ? (
            <Button
              onClick={async () => {
                setErrCode(undefined);
                try {
                  const paid = await mockPayOrder(order.id);
                  setOrder(paid);
                  setPolling(shouldPollOrder(paid));
                } catch (e) {
                  setErrCode(e instanceof SelfServeError ? e.errCode : 'UNKNOWN');
                }
              }}
            >
              模拟支付
            </Button>
          ) : null}
        </Space>
      </Form>
      {order && view ? (
        <Alert
          style={{ marginTop: 16 }}
          type={view.type}
          showIcon
          data-testid="billing-order-status"
          message={`${view.title} · ${order.id} · ${order.channel} · ${order.status}`}
          description={
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Typography.Text data-testid="billing-progress">{view.detail}</Typography.Text>
              <Typography.Text type="secondary" data-testid="billing-progress-code">
                progress={view.progress}
                {order.tenantStatus ? ` · tenant=${order.tenantStatus}` : ''}
              </Typography.Text>
              {view.progress === 'awaiting_payment' || view.progress === 'created' ? (
                <PrepayArtifact order={order} />
              ) : null}
              {view.progress === 'expired' || view.progress === 'failed' ? (
                <Typography.Text type="secondary">
                  建议：重新创建订单，或联系平台支持处理。
                </Typography.Text>
              ) : null}
              {view.progress === 'manual_review' ? (
                <Typography.Text type="secondary">
                  建议：等待人工审核结果，或联系平台支持。
                </Typography.Text>
              ) : null}
            </Space>
          }
        />
      ) : null}
      <Typography.Paragraph style={{ marginTop: 16, marginBottom: 0 }}>
        <Link to="/register">注册新租户</Link>
      </Typography.Paragraph>
    </Card>
  );
}
