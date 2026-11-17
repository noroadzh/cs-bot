#!/usr/bin/env node
/**
 * 交付侧授权签发 CLI（仅交付方内部使用，不随运行时镜像分发）
 *
 * 用法：
 *   node license-issuer.mjs \
 *     --key issuer-private.pem \
 *     --fingerprint <sha256 64 hex> \
 *     --expires 2027-10-11 \
 *     --max-chats 15 \
 *     [--license-id CSBOT-2026-001] [--out license.lic]
 *
 * 可视化签发：见 ../license-issuer-ui/README.md
 *
 * 输出格式：base64(payload JSON) + "." + base64(Ed25519 signature)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { issueFromInput } from './lib.mjs';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k?.startsWith('--')) continue;
    out[k.slice(2)] = argv[i + 1];
    i += 1;
  }
  return out;
}

function usage(msg) {
  if (msg) console.error(msg);
  console.error(
    'usage: license-issuer.mjs --key <pem> --fingerprint <64-hex> --expires <ISO|ms> --max-chats <n> [--license-id id] [--out file]',
  );
  process.exit(2);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.key || !args.fingerprint || !args.expires || !args['max-chats']) {
    usage('missing required args');
  }
  try {
    const { license } = issueFromInput({
      keyPath: args.key,
      fingerprint: args.fingerprint,
      expires: args.expires,
      maxChats: args['max-chats'],
      licenseId: args['license-id'],
      privateKeyPem: readFileSync(args.key, 'utf8'),
      nodeEnv: process.env.NODE_ENV,
      strictFingerprint: true,
    });
    if (args.out) {
      writeFileSync(args.out, license, { mode: 0o600 });
      console.log(args.out);
    } else {
      console.log(license);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(msg);
    process.exit(msg.includes('test signing key') ? 1 : 2);
  }
}

main();
