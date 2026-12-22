# Backlog — next security work

Work deliberately left out of the active plans, to be planned later (each item becomes its own plan with
[plan-feature](../../.claude/skills/plan-feature/SKILL.md)). Context: the owner intends to sell the app to government
institutions, so the target is "as much security as reasonably possible". Remove an item when its plan is created
(link the plan instead) or when it is dropped (say why).

Sources: security review of 2026-12-22, [key-management plan](2026-12-22-key-management/plan.md) §2 non-goals.

## From the key-management plan (non-goals)

### 1. Data key rotation (full re-encryption)
- What: give upgraded legacy accounts a fresh random DEK and re-encrypt all their data (PDFs, annotations, fields).
- Why: after the upgrade their DEK is still `PBKDF2(password, cryptoSalt)`. Anyone who captured a legacy password
  (compromised API, logs, host) before the upgrade can still compute it. Also needed after a suspected key compromise.
- Sketch: background job like the A11 migration (download → decrypt → re-encrypt → compare-and-swap upload), the
  old DEK kept wrapped until the job is complete, then dropped. Heavy for large accounts (every PDF goes through the browser).
- Prerequisite: key-management shipped.

### 2. Account reset without recovery key
- What: a user who lost both password and recovery key can get their account back **empty** (all data deleted).
- Why: today they can only create a new account with another email.
- Sketch: needs e-mail verification (transactional e-mail provider, signed one-time links), which the app doesn't have.
  The same infrastructure would allow e-mail verification at signup and security notifications (new sign in, password changed).

### 3. Rate limiting and lockout on `/auth/*`
- What: per-IP and per-account limits on `signin`, `prelogin`, `unlock`, `recovery/*` (Redis is already there), progressive delays.
- Why: the only protection against online guessing is a 2 s delay per failed attempt; parallel requests bypass it.

### 4. Removal of the legacy (v1) auth path
- What: delete password-based `signin` / `unlock` / `upgrade`, clear `passwordHash`, drop the column.
- When: once a DB query shows no active v1 account (inactive ones: forced to recovery or reset, to be decided).

## Other items from the security review

### 5. Ciphertext binding (AAD)
- Decided 2026-12-22: **row-level binding**, in its own plan, right after key-management and before
  translation-privacy. Scope: client-generated ids on every create route, `enc:v2` envelopes with AAD
  `<table>:<id>:<column>[:<locale>]`, PDF and actions bound to the file id (version column on `PdfFile`), background
  migration of every value (PDFs included), then per-account switch-off of v1 reading to prevent downgrades.

### 6. Freshness / rollback protection
- What: detect that the server returned an **older** but valid ciphertext (e.g. annotations of last week).
- Why: neither GCM nor AAD prevents replaying an earlier version of the same value.
- Sketch: per-preparation version counter included in the AAD and remembered by the client, or a signed manifest of the
  preparation. Hard across devices; to be assessed after item 5.

### 7. Multi-factor authentication
- What: TOTP and/or WebAuthn (passkeys) for sign in.
- Why: expected by government customers. With E2E encryption it protects account access (deletion, session) rather
  than confidentiality; WebAuthn PRF could additionally wrap the DEK (passwordless unlock).

### 8. Security headers on the API
- What: `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` on authenticated responses, `Referrer-Policy`,
  HSTS, without adding a dependency (a small Nest middleware).
- Why: the web app has them (CSP shipped 2026-12-22), the API doesn't.

### 8b. Access token revocation
- What: after a password change or a recovery, access tokens issued before stay valid until they expire (15 min).
- Sketch: a `tokenVersion` (or `credentialsChangedAt`) on `User`, put in the JWT and checked by `JwtAuthGuard`
  (one indexed read per request, or a Redis cache).

### 9. E-mail enumeration
- What: `POST /auth/signup` answers `already_exists`, `prelogin` distinguishes legacy accounts.
- Sketch: generic signup answer + e-mail sent to the address (needs item 2's e-mail infrastructure).

### 10. Integrity of the served web app
- What: the browser trusts whatever JavaScript Netlify serves; whoever controls the build or the hosting can ship code
  that reads the key. This is the fundamental limit of end-to-end encryption in a web app.
- Options: protected `main` / `staging` branches and signed commits, locked CI secrets and deploy keys, reproducible
  builds with published hashes, and for the most demanding customers a packaged desktop app or a self-hosted instance.

### 11. Metadata minimisation
- What: lengths of encrypted values, structure (counts, ids, relations), timestamps, languages stay visible.
- Sketch: padding of field envelopes to buckets, coarse timestamps. Low priority; to be weighed against cost.

### 12. Compliance and assurance
- What: independent penetration test / crypto review, security documentation for customers (threat model, data flows,
  sub-processors: Scaleway, alwaysdata, Netlify, DeepL, Google), DPAs with every sub-processor, hosting qualified for the
  public sector (e.g. SecNumCloud in France), audit log of security events, incident response and backup policy.
