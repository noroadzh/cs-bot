import { Alert, Button, Card, Form, Input, Space, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  registerTenant,
  SelfServeError,
  type RegisterNextStep,
  type RegisterResult,
} from '../../selfServeApi.js';

function nextStepCopy(nextStep: RegisterNextStep): { type: 'success' | 'info'; message: string; cta: string } {
  if (nextStep === 'trial_started') {
    return {
      type: 'success',
      message: '试用已开始。你可先体验产品，需要续费时再前往支付。',
      cta: '查看续费页',
    };
  }
  return {
    type: 'info',
    message: '注册成功，请创建订单并完成支付后开通。',
    cta: '前往支付',
  };
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [errCode, setErrCode] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RegisterResult>();

  if (result) {
    const copy = nextStepCopy(result.nextStep);
    return (
      <Card style={{ maxWidth: 520 }}>
        <Alert
          type={copy.type}
          showIcon
          data-testid="register-next-step"
          message={copy.message}
          description={
            <Space direction="vertical" size={4}>
              <Typography.Text>租户 ID：{result.tenantId}</Typography.Text>
              <Typography.Text type="secondary" data-testid="register-next-step-code">
                状态 {result.status} · 下一步 {result.nextStep}
              </Typography.Text>
            </Space>
          }
          style={{ marginBottom: 16 }}
        />
        <Space>
          <Button
            type="primary"
            onClick={() =>
              navigate('/billing', {
                state: { tenantId: result.tenantId, nextStep: result.nextStep },
              })
            }
          >
            {copy.cta}
          </Button>
          <Button onClick={() => setResult(undefined)}>继续注册</Button>
        </Space>
        <Typography.Paragraph style={{ marginTop: 16, marginBottom: 0 }}>
          <Link to="/billing">直接续费</Link>
        </Typography.Paragraph>
      </Card>
    );
  }

  return (
    <Card style={{ maxWidth: 520 }}>
      {errCode ? (
        <Alert type="error" message={`注册失败 (${errCode})`} style={{ marginBottom: 16 }} />
      ) : null}
      <Form
        layout="vertical"
        onFinish={async (values) => {
          setLoading(true);
          setErrCode(undefined);
          try {
            const res = await registerTenant({
              name: values.name,
              email: values.email,
              plan: values.plan || 'standard',
            });
            setResult(res);
          } catch (e) {
            setErrCode(e instanceof SelfServeError ? e.errCode : 'UNKNOWN');
          } finally {
            setLoading(false);
          }
        }}
      >
        <Form.Item label="租户名称" name="name" rules={[{ required: true }]}>
          <Input aria-label="租户名称" />
        </Form.Item>
        <Form.Item label="联系邮箱" name="email" rules={[{ required: true, type: 'email' }]}>
          <Input aria-label="联系邮箱" />
        </Form.Item>
        <Form.Item
          label="套餐"
          name="plan"
          initialValue="standard"
          extra="填 trial 进入免费试用；其他套餐需支付后开通"
        >
          <Input aria-label="套餐" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={loading}>
          注册
        </Button>
      </Form>
      <Typography.Paragraph style={{ marginTop: 16, marginBottom: 0 }}>
        已有租户？<Link to="/billing">直接续费</Link>
      </Typography.Paragraph>
    </Card>
  );
}
