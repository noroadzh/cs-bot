## ADDED Requirements

### Requirement: Delivery-side license issuer UI

The delivery side MUST provide a local-only Issuer UI (HTTP service under `tools/license-issuer-ui`) that signs licenses with the same payload and `base64(payload).base64(signature)` format as the CLI issuer. The UI MUST load the private key from a configured filesystem path and MUST NOT embed the private key in application assets. Default listen address MUST be loopback. The service MUST require HTTP Basic Auth for page and issue endpoints. When `NODE_ENV=production`, a key path containing `test_keys` MUST be rejected. The Issuer UI, CLI, and private key MUST NOT be included in the adapter runtime image or the customer delivery package.

#### Scenario: UI issues a verifiable license

- **WHEN** an authenticated operator submits a valid fingerprint, future expiry, and max chats to the Issuer UI
- **THEN** the response body is a license file in CLI-compatible format that Ed25519 verification accepts with the matching public key

#### Scenario: Missing Basic Auth is rejected

- **WHEN** a client calls the issue endpoint without valid Basic Auth credentials
- **THEN** the service responds with HTTP 401 and does not write a license

#### Scenario: Invalid fingerprint is rejected

- **WHEN** fingerprint is not exactly 64 hexadecimal characters
- **THEN** the service responds with HTTP 400 and does not sign

#### Scenario: Production rejects test_keys path

- **WHEN** `NODE_ENV=production` and the configured key path contains `test_keys`
- **THEN** the service refuses to issue (fail-fast at startup or 403 on issue) and does not embed or return PEM material

#### Scenario: Not shipped to customers or runtime

- **WHEN** inspecting the adapter runtime image or the customer delivery package tree
- **THEN** neither `tools/license-issuer-ui` nor issuer private keys are present
