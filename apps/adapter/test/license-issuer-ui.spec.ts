/**
 * 签发机 Issuer UI：Basic Auth、校验、产物可验签；不进交付包
 * Jest 为 CJS，不能动态 import .mjs — 通过 child_process 拉起 server.mjs
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer } from 'node:http';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = join(process.cwd(), '..', '..');
const SERVER = join(ROOT, 'tools', 'license-issuer-ui', 'server.mjs');
const FP = 'b'.repeat(64);
const USER = 'issuer';
const PASS = 'secret-pass-word';

let dir: string;
let keyPath: string;
let publicKey: ReturnType<typeof generateKeyPairSync>['publicKey'];
let child: ChildProcessWithoutNullStreams | null = null;
let baseUrl: string;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      if (!addr || typeof addr === 'string') {
        s.close(() => reject(new Error('no port')));
        return;
      }
      const { port } = addr;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on('error', reject);
  });
}

async function waitHealthz(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/healthz`);
      if (res.status === 200 && (await res.text()) === 'ok') return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`server not ready: ${lastErr}`);
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'csbot-issuer-ui-'));
  const kp = generateKeyPairSync('ed25519');
  publicKey = kp.publicKey;
  keyPath = join(dir, 'issuer.pem');
  await writeFile(keyPath, kp.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);

  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn('node', [SERVER], {
    env: {
      ...process.env,
      ISSUER_KEY_PATH: keyPath,
      ISSUER_BASIC_USER: USER,
      ISSUER_BASIC_PASS: PASS,
      BIND: '127.0.0.1',
      PORT: String(port),
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  child.on('exit', (code, signal) => {
    if (code && code !== 0) {
      // eslint-disable-next-line no-console
      console.error(`issuer-ui exited code=${code} signal=${signal} stderr=${stderr}`);
    }
  });
  await waitHealthz(baseUrl);
});

afterAll(async () => {
  if (child && !child.killed) {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        child?.kill('SIGKILL');
        resolve();
      }, 2000);
      child?.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
  child = null;
  await rm(dir, { recursive: true, force: true });
});

function authHeader(user = USER, pass = PASS) {
  return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
}

describe('license-issuer-ui', () => {
  it('GET /healthz 无需 Auth', async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  it('POST /api/issue 无 Auth → 401', async () => {
    const res = await fetch(`${baseUrl}/api/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprint: FP, expires: '2027-12-01', maxChats: 5 }),
    });
    expect(res.status).toBe(401);
  });

  it('POST /api/issue 坏 fingerprint → 400', async () => {
    const res = await fetch(`${baseUrl}/api/issue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader(),
      },
      body: JSON.stringify({ fingerprint: 'short', expires: '2027-12-01', maxChats: 5 }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { errCode: string };
    expect(body.errCode).toBe('INVALID_FINGERPRINT');
  });

  it('POST /api/issue 成功下载可验签 license', async () => {
    const res = await fetch(`${baseUrl}/api/issue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader(),
      },
      body: JSON.stringify({
        fingerprint: FP,
        expires: '2027-12-01',
        maxChats: 7,
        licenseId: 'CSBOT-UI',
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/license\.lic/);
    const license = (await res.text()).trim();
    const [payloadB64, sigB64] = license.split('.');
    const payloadJson = Buffer.from(payloadB64, 'base64').toString('utf8');
    const payload = JSON.parse(payloadJson);
    expect(payload).toMatchObject({ fingerprint: FP, max_chats: 7, payload: 'CSBOT-UI' });
    expect(
      verify(null, Buffer.from(payloadJson, 'utf8'), publicKey, Buffer.from(sigB64, 'base64')),
    ).toBe(true);
  });

  it('交付包清单不含 license-issuer-ui', async () => {
    const script = await readFile(join(ROOT, 'scripts', 'package-delivery.sh'), 'utf8');
    expect(script).not.toContain('license-issuer-ui');
    expect(script).toMatch(/tools\//); // 禁入扫描含 tools
  });
});
