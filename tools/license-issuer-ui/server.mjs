#!/usr/bin/env node
/**
 * 签发机本机可视化授权签发（仅交付方，不进客户包）
 *
 *   ISSUER_KEY_PATH=... ISSUER_BASIC_USER=... ISSUER_BASIC_PASS=... \
 *     node tools/license-issuer-ui/server.mjs
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { issueFromInput, assertKeyPathAllowed } from '../license-issuer/lib.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(__dirname, 'public');

export function loadConfig(env = process.env) {
  const keyPath = env.ISSUER_KEY_PATH || '';
  const user = env.ISSUER_BASIC_USER || '';
  const pass = env.ISSUER_BASIC_PASS || '';
  const bind = env.BIND || '127.0.0.1';
  const port = Number(env.PORT || 8787);
  const nodeEnv = env.NODE_ENV || 'development';
  if (!keyPath) throw new Error('ISSUER_KEY_PATH is required');
  if (!user || !pass) throw new Error('ISSUER_BASIC_USER and ISSUER_BASIC_PASS are required');
  assertKeyPathAllowed(keyPath, { nodeEnv });
  if (!existsSync(keyPath)) throw new Error(`ISSUER_KEY_PATH not found: ${keyPath}`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid PORT: ${env.PORT}`);
  }
  return { keyPath, user, pass, bind, port, nodeEnv };
}

function unauthorized(res) {
  res.writeHead(401, {
    'WWW-Authenticate': 'Basic realm="license-issuer"',
    'Content-Type': 'text/plain; charset=utf-8',
  });
  res.end('Unauthorized');
}

function checkBasicAuth(req, user, pass) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Basic ')) return false;
  let decoded;
  try {
    decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
  } catch {
    return false;
  }
  const i = decoded.indexOf(':');
  if (i < 0) return false;
  const u = decoded.slice(0, i);
  const p = decoded.slice(i + 1);
  return u === user && p === pass;
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('body too large'), { errCode: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(data);
}

function logIssue(payload, ok, errCode) {
  const fp = String(payload?.fingerprint || '');
  const trunc = fp.length >= 8 ? `${fp.slice(0, 8)}…` : fp;
  console.info(
    JSON.stringify({
      msg: 'issue',
      ok,
      errCode: errCode || undefined,
      licenseId: payload?.payload,
      fingerprintPrefix: trunc,
      expires_at_ms: payload?.expires_at_ms,
      max_chats: payload?.max_chats,
    }),
  );
}

/**
 * @param {{ keyPath: string, user: string, pass: string, nodeEnv?: string, privateKeyPem?: string }} cfg
 */
export function createHandler(cfg) {
  const privateKeyPem = cfg.privateKeyPem ?? readFileSync(cfg.keyPath, 'utf8');
  const indexHtml = readFileSync(join(PUBLIC, 'index.html'), 'utf8');

  return async function handler(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }

    if (!checkBasicAuth(req, cfg.user, cfg.pass)) {
      unauthorized(res);
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(indexHtml);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/issue') {
      let body;
      try {
        body = JSON.parse(await readBody(req) || '{}');
      } catch {
        json(res, 400, { errCode: 'INVALID_JSON', message: 'invalid JSON body' });
        return;
      }
      try {
        if (cfg.nodeEnv === 'production') {
          assertKeyPathAllowed(cfg.keyPath, { nodeEnv: cfg.nodeEnv });
        }
        const { license, payload } = issueFromInput({
          keyPath: cfg.keyPath,
          fingerprint: body.fingerprint,
          expires: body.expires,
          maxChats: body.maxChats,
          licenseId: body.licenseId,
          privateKeyPem,
          nodeEnv: cfg.nodeEnv,
          strictFingerprint: true,
        });
        logIssue(payload, true);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="license.lic"',
        });
        res.end(license);
      } catch (err) {
        const errCode = err?.errCode || 'ISSUE_FAILED';
        const message = err instanceof Error ? err.message : String(err);
        logIssue(
          { fingerprint: body?.fingerprint, payload: body?.licenseId },
          false,
          errCode,
        );
        const status =
          errCode === 'TEST_KEY_FORBIDDEN'
            ? 403
            : errCode === 'MISSING_KEY'
              ? 500
              : 400;
        json(res, status, { errCode, message });
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  };
}

export function createIssuerServer(cfg) {
  return createServer(createHandler(cfg));
}

function main() {
  let cfg;
  try {
    cfg = loadConfig(process.env);
  } catch (err) {
    console.error(`[license-issuer-ui] ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
  if (cfg.bind === '0.0.0.0' || cfg.bind === '::') {
    console.warn(
      '[license-issuer-ui] WARN: BIND is not loopback; Issuer UI should stay on a trusted network only',
    );
  }
  const server = createIssuerServer(cfg);
  server.listen(cfg.port, cfg.bind, () => {
    console.info(`[license-issuer-ui] http://${cfg.bind}:${cfg.port} (key=${cfg.keyPath})`);
  });
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) main();
