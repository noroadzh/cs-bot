/**
 * 验收套件用 mock license：USE_MOCK_LICENSE 下仍要有合法「两段 + expiresAtMs」文件，
 * 否则 MockLicenseVerifier 返回 mock-no-license，闸门一律挡 QA。
 */
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ACCEPTANCE_LICENSE_PATH = join(tmpdir(), 'csbot-acceptance-valid.lic');

export function writeAcceptanceMockLicense(over: {
  expiresAtMs?: number;
  maxChats?: number;
  fingerprint?: string;
} = {}): string {
  const payload = {
    expiresAtMs: over.expiresAtMs ?? Date.now() + 86_400_000 * 365,
    maxChats: over.maxChats ?? 10_000,
    fingerprint: over.fingerprint ?? '',
  };
  const body = `${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}.c2ln`;
  writeFileSync(ACCEPTANCE_LICENSE_PATH, body, 'utf8');
  return ACCEPTANCE_LICENSE_PATH;
}

/** 写过期证书，供「授权受限」场景；调用方需 LicenseService.revalidate() */
export function writeExpiredAcceptanceMockLicense(): string {
  return writeAcceptanceMockLicense({ expiresAtMs: Date.now() - 86_400_000 });
}

export function removeAcceptanceMockLicense(): void {
  try {
    unlinkSync(ACCEPTANCE_LICENSE_PATH);
  } catch {
    /* ignore */
  }
}
