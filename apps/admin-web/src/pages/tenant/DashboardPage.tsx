import { Alert, Card, Col, Row, Statistic, Table } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../api.js';

interface Overview {
  messages: number;
  hits: number;
  refusals: number;
  hitRate: number;
  refusalRate: number;
  topMiss: Array<{ question: string; score: number; chatId: string; status: number }>;
}

export function DashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [queuedLearning, setQueuedLearning] = useState(0);
  const [openBreaches, setOpenBreaches] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Overview>('/admin/stats/overview?period=daily')
      .then(setData)
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : '加载失败'));
    api<{ items: unknown[] }>('/admin/learning/queue')
      .then((q) => setQueuedLearning(q.items?.length ?? 0))
      .catch(() => setQueuedLearning(0));
    api<{ openBreaches?: unknown[] }>('/admin/archive/quality-inspections?limit=1')
      .then((q) => setOpenBreaches(q.openBreaches?.length ?? 0))
      .catch(() => setOpenBreaches(0));
  }, []);

  return (
    <div>
      {error ? <Alert type="error" message={error} /> : null}
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={24} sm={12} lg={6}><Card><Statistic title="消息量" value={data?.messages ?? 0} /></Card></Col>
        <Col xs={24} sm={12} lg={6}><Card><Statistic title="命中" value={data?.hits ?? 0} /></Card></Col>
        <Col xs={24} sm={12} lg={6}><Card><Statistic title="命中率" value={((data?.hitRate ?? 0) * 100).toFixed(1)} suffix="%" /></Card></Col>
        <Col xs={24} sm={12} lg={6}><Card><Statistic title="拒答率" value={((data?.refusalRate ?? 0) * 100).toFixed(1)} suffix="%" /></Card></Col>
      </Row>
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic title={<Link to="/learning">待审学习</Link>} value={queuedLearning} />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic title={<Link to="/quality">质检告警</Link>} value={openBreaches} />
          </Card>
        </Col>
      </Row>
      <Table
        rowKey={(r) => `${r.chatId}-${r.question}`}
        dataSource={data?.topMiss ?? []}
        columns={[
          { title: '未命中 TOP', dataIndex: 'question' },
          { title: '群', dataIndex: 'chatId' },
          { title: '分', dataIndex: 'score' },
          { title: '状态', dataIndex: 'status' },
        ]}
        pagination={false}
      />
    </div>
  );
}
