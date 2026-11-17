/**
 * 签发 CLI / lib：产物格式 + Ed25519 验签 + 不进入运行时镜像
 */
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const execFileP = promisify(execFile);
const ROOT = join(process.cwd(), '..', '..');
const CLI = join(ROOT, 'tools', 'license-issuer', 'license-issuer.mjs');
const FP = 'a'.repeat(64);
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'csbot-issuer-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('license-issuer', () => {
  it('签发产物可被 Ed25519 公钥验证，且格式为 base64.base64', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const keyPath = join(dir, 'private.pem');
    await writeFile(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
    const out = join(dir, 'license.lic');

    await execFileP('node', [
      CLI,
      '--key',
      keyPath,
      '--fingerprint',
      FP,
      '--expires',
      '2027-10-11',
      '--max-chats',
      '15',
      '--out',
      out,
    ]);
    const license = (await readFile(out, 'utf8')).trim();
    const [payloadB64, sigB64] = license.split('.');
    expect(payloadB64).toBeTruthy();
    expect(sigB64).toBeTruthy();

    const payloadJson = Buffer.from(payloadB64, 'base64').toString('utf8');
    const payload = JSON.parse(payloadJson);
    expect(payload).toMatchObject({ fingerprint: FP, max_chats: 15 });
    expect(typeof payload.expires_at_ms).toBe('number');
    expect(
      verify(null, Buffer.from(payloadJson, 'utf8'), publicKey, Buffer.from(sigB64, 'base64')),
    ).toBe(true);
  });

  it('拒绝非 64 hex 的 fingerprint', async () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const keyPath = join(dir, 'private-badfp.pem');
    await writeFile(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
    await expect(
      execFileP('node', [
        CLI,
        '--key',
        keyPath,
        '--fingerprint',
        'fp-123',
        '--expires',
        '2027-10-11',
        '--max-chats',
        '1',
      ]),
    ).rejects.toThrow(/fingerprint|64/);
  });

  it('NODE_ENV=production 时拒绝路径中含 /test_keys/ 的私钥', async () => {
    const keyDir = join(dir, 'test_keys');
    await mkdir(keyDir, { recursive: true });
    const keyPath = join(keyDir, 'k.pem');
    await writeFile(keyPath, 'not-a-real-key');
    await expect(
      execFileP(
        'node',
        [CLI, '--key', keyPath, '--fingerprint', FP, '--expires', '1', '--max-chats', '1'],
        { env: { ...process.env, NODE_ENV: 'production' } },
      ),
    ).rejects.toThrow(/test signing key/);
  });

  it('运行时 Dockerfile 不复制 tools/license-issuer', async () => {
    const dockerfile = await readFile(join(ROOT, 'deploy', 'Dockerfile.adapter'), 'utf8');
    expect(dockerfile).not.toContain('tools/license-issuer');
    expect(dockerfile).not.toContain('license-issuer-ui');
  });

  it('lib.mjs issueFromInput 与 CLI 同格式', async () => {
    // Jest CJS 无法动态 import .mjs：用子进程加载 ESM
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const pemPath = join(dir, 'lib-test.pem');
    const outPath = join(dir, 'lib-out.json');
    await writeFile(pemPath, pem);
    const libPath = join(ROOT, 'tools', 'license-issuer', 'lib.mjs');
    const runner = `
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const lib = await import(pathToFileURL(${JSON.stringify(libPath)}).href);
const pem = readFileSync(${JSON.stringify(pemPath)}, 'utf8');
const { license, payload } = lib.issueFromInput({
  fingerprint: ${JSON.stringify(FP)},
  expires: '2028-01-01',
  maxChats: 10,
  privateKeyPem: pem,
  licenseId: 'CSBOT-T',
});
writeFileSync(${JSON.stringify(outPath)}, JSON.stringify({ license, payload }));
`;
    await execFileP('node', ['--input-type=module', '-e', runner]);
    const { license, payload } = JSON.parse(await readFile(outPath, 'utf8')) as {
      license: string;
      payload: { fingerprint: string };
    };
    expect(payload.fingerprint).toBe(FP);
    const [b64, sig] = license.split('.');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    expect(verify(null, Buffer.from(json, 'utf8'), publicKey, Buffer.from(sig, 'base64'))).toBe(
      true,
    );
  });
});
