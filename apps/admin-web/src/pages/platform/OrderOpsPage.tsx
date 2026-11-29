import { Alert, Button, Card, Form, Input, Select, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, ApiError } from '../../api.js';
import {
  getPlatformBillingOrder,
  transitionBillingOrder,
  type OrderTransitionStatus,
} from '../../platformBillingApi.js';
import type { SelfServeOrder } from '../../selfServeApi.js';

const ACTIONS: { value: OrderTransitionStatus; label: string }[] = [
  { value: 'manual_review', label: '转人工审核' },
  { value: 'failed', label: '标记失败' },
  { value: 'paid', label: '人工确认已支付' },
  { value: 'refunded', label: '标记退款' },
];

type Role = 'admin' | 'operator' | 'unknown';

export function OrderOpsPage() {
  const { id: routeId } = useParams<{ id?: string }>();
  const [role, setRole] = useState<Role>('unknown');
  const [orderId, setOrderId] = useState(routeId ?? '');
  const [order, setOrder] = useState<SelfServeOrder>();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void api('/platform/users')
      .then(() => setRole('admin'))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 403) setRole('operator');
        else setRole('unknown');
      });
  }, []);

  async function load(id: string) {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const body = await getPlatformBillingOrder(id);
      setOrder(body);
    } catch (err) {
      setOrder(undefined);
      setError(err instanceof ApiError ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!routeId) return;
    setOrderId(routeId);
    void load(routeId);
  }, [routeId]);

  const isAdmin = role === 'admin';

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="large">
      <Card title="订单运营（人工兜底）" style={{ maxWidth: 720 }}>
        <Typography.Paragraph type="secondary">
          仅平台 admin 可执行人工状态迁移。约定接口：
          <code> POST /platform/billing/orders/:id/transition </code>
          {'{ status, reason }'}
        </Typography.Paragraph>
        {error ? <Alert type="error" message={error} style={{ marginBottom: 16 }} /> : null}
        {notice ? <Alert type="success" message={notice} style={{ marginBottom: 16 }} /> : null}
        <Form
          layout="inline"
          onFinish={(values: { id: string }) => {
            setOrderId(values.id);
            void load(values.id);
          }}
          initialValues={{ id: orderId }}
        >
          <Form.Item name="id" rules={[{ required: true, message: '请填写订单 ID' }]}>
            <Input aria-label="订单 ID" placeholder="订单 ID" style={{ width: 280 }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={loading}>
            查询
          </Button>
        </Form>
        {order ? (
          <Alert
            style={{ marginTop: 16 }}
            type="info"
            data-testid="order-ops-detail"
            message={`订单 ${order.id}`}
            description={
              <Space direction="vertical" size={2}>
                <span>租户：{order.tenantId}</span>
                <span>
                  状态：{order.status}
                  {order.commercialProgress ? ` · progress=${order.commercialProgress}` : ''}
                </span>
                <span>
                  渠道：{order.channel} · {order.amountCents} 分 / {order.days} 天
                </span>
              </Space>
            }
          />
        ) : null}
      </Card>

      {order && isAdmin ? (
        <Card title="人工处置" data-testid="order-ops-actions" style={{ maxWidth: 720 }}>
          <Form
            layout="vertical"
            onFinish={async (values: { status: OrderTransitionStatus; reason: string }) => {
              setError(null);
              setNotice(null);
              try {
                const updated = await transitionBillingOrder(order.id, values.status, values.reason);
                setOrder(updated);
                setNotice(`已更新为 ${updated.status}`);
              } catch (err) {
                setError(err instanceof ApiError ? err.message : '处置失败');
              }
            }}
          >
            <Form.Item
              name="status"
              label="目标状态"
              rules={[{ required: true, message: '请选择目标状态' }]}
              initialValue="manual_review"
            >
              <Select aria-label="目标状态" options={ACTIONS} style={{ maxWidth: 280 }} />
            </Form.Item>
            <Form.Item
              name="reason"
              label="原因"
              rules={[{ required: true, message: '请填写原因' }]}
            >
              <Input.TextArea aria-label="原因" rows={3} placeholder="必填，写入平台审计" />
            </Form.Item>
            <Button type="primary" htmlType="submit" danger>
              提交处置
            </Button>
          </Form>
        </Card>
      ) : null}

      {order && role === 'operator' ? (
        <Alert
          type="warning"
          data-testid="order-ops-operator-denied"
          message="当前为 operator，不可执行人工订单处置"
        />
      ) : null}
    </Space>
  );
}
