## ADDED Requirements

### Requirement: Privatization license operations guide

The delivery documentation MUST include a privatization license operations guide that covers: collecting the machine fingerprint on the customer host with the adapter image, issuing `license.lic` on the issuer machine (CLI or Issuer UI), placing the file at `license/license.lic` with mode 600, reloading via `POST /admin/license/reload`, renewal and machine-move, and explicit prohibitions on openssl self-signed TLS for WeCom callbacks and on enabling `USE_MOCK_LICENSE` in production.

#### Scenario: Guide covers end-to-end private license flow

- **WHEN** an operator follows the privatization license operations guide
- **THEN** the steps name fingerprint collection, issuer-side signing, file placement path, reload endpoint, and the two production prohibitions above
