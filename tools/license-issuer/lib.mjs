/**
 * 授权签发核心（CLI 与 issuer-ui 共用）
 * 输出：base64(payload JSON) + "." + base64(Ed25519 signature)
 */
import { createPrivateKey, sign } from 'node:crypto';

const FINGERPRINT_RE = /^[0-9a-f]{64}$/i;

export function buildPayload({ fingerprint, expiresAtMs, maxChats, licenseId = 'CSBOT', nowMs = Date.now() }) {
  return {
    payload: licenseId,
    fingerprint,
    expires_at_ms: expiresAtMs,
    max_chats: maxChats,
    ts: nowMs,
  };
}

export function issueLicense(payload, privateKeyPem) {
  const payloadJson = JSON.stringify(payload);
  const key = createPrivateKey(privateKeyPem);
  const signature = sign(null, Buffer.from(payloadJson, 'utf8'), key);
  return `${Buffer.from(payloadJson, 'utf8').toString('base64')}.${signature.toString('base64')}`;
}

export function parseExpires(expiresRaw) {
  if (expiresRaw == null || expiresRaw === '') {
    throw Object.assign(new Error('expires is required'), { errCode: 'INVALID_EXPIRES' });
  }
  const s = String(expiresRaw);
  const expiresAtMs = /^\d+$/.test(s) ? Number(s) : Date.parse(s);
  if (!Number.isFinite(expiresAtMs)) {
    throw Object.assign(new Error(`invalid expires: ${expiresRaw}`), { errCode: 'INVALID_EXPIRES' });
  }
  return expiresAtMs;
}

export function assertFingerprint(fingerprint, { strict = true } = {}) {
  const fp = String(fingerprint ?? '').trim();
  if (!fp) {
    throw Object.assign(new Error('fingerprint is required'), { errCode: 'INVALID_FINGERPRINT' });
  }
  if (strict && !FINGERPRINT_RE.test(fp)) {
    throw Object.assign(new Error('fingerprint must be 64 hex characters'), { errCode: 'INVALID_FINGERPRINT' });
  }
  return fp;
}

export function assertMaxChats(maxChats) {
  const n = Number(maxChats);
  if (!Number.isInteger(n) || n < 1) {
    throw Object.assign(new Error('maxChats must be a positive integer'), { errCode: 'INVALID_MAX_CHATS' });
  }
  return n;
}

export function assertKeyPathAllowed(keyPath, { nodeEnv = process.env.NODE_ENV } = {}) {
  const p = String(keyPath ?? '');
  if (!p) {
    throw Object.assign(new Error('key path is required'), { errCode: 'MISSING_KEY' });
  }
  if (nodeEnv === 'production' && p.includes('/test_keys/')) {
    throw Object.assign(new Error('refusing test signing key in production'), { errCode: 'TEST_KEY_FORBIDDEN' });
  }
  return p;
}

/**
 * @param {{ fingerprint: string, expires: string|number, maxChats: number|string, licenseId?: string, privateKeyPem: string, keyPath?: string, strictFingerprint?: boolean, nowMs?: number, nodeEnv?: string }} opts
 */
export function issueFromInput(opts) {
  if (opts.keyPath != null) {
    assertKeyPathAllowed(opts.keyPath, { nodeEnv: opts.nodeEnv });
  }
  const fingerprint = assertFingerprint(opts.fingerprint, {
    strict: opts.strictFingerprint !== false,
  });
  const expiresAtMs = parseExpires(opts.expires);
  const maxChats = assertMaxChats(opts.maxChats);
  const licenseId =
    opts.licenseId != null && String(opts.licenseId).trim() !== ''
      ? String(opts.licenseId).trim()
      : 'CSBOT';
  const payload = buildPayload({
    fingerprint,
    expiresAtMs,
    maxChats,
    licenseId,
    nowMs: opts.nowMs,
  });
  return { license: issueLicense(payload, opts.privateKeyPem), payload };
}
