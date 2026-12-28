# Backlog — next security and tooling work

Work deliberately left out of the active plans, to be planned later (each item becomes its own plan with
[plan-feature](../../.claude/skills/plan-feature/SKILL.md)). Context: the owner intends to sell the app to government
institutions, so the target is "as much security as reasonably possible". Remove an item when its plan is created
(link the plan instead) or when it is dropped (say why).

Sources: security review of 2026-12-22, [key-management plan](archives/2026-12-22-key-management/plan.md) §2 non-goals.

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
- Planned and implemented in the [ciphertext-binding plan](2026-12-22-ciphertext-binding/plan.md) (legacy routes and
  PBKDF2 key removed, `passwordHash` / `passwordAlgo` / `cryptoSalt` dropped, staging and production wiped at release).

## Other items from the security review

### 5. Ciphertext binding (AAD)
- Planned and implemented in the [ciphertext-binding plan](2026-12-22-ciphertext-binding/plan.md): row-level AAD,
  client-generated ids, v2 only (no migration: the data is wiped at release). Freshness stays open (item 6).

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
- Covered by the [ci-cd-local-env plan](2026-12-22-ci-cd-local-env/plan.md) (combined with ops-automation): deploy
  only after green CI, `production` environment with owner approval, `pnpm/action-setup` pinned to a commit SHA, no
  third-party rsync action, read-only workflow token, protected `main` / `staging` (planned, not enabled yet). Still
  open: pinned SSH host key (the deploy and the DB tunnel still use `ssh-keyscan`; a `ALWAYSDATA_KNOWN_HOSTS` secret
  would replace it), signed commits, reproducible builds with published hashes, desktop / self-hosted distribution.

### 11. Metadata minimisation
- What: lengths of encrypted values, structure (counts, ids, relations), timestamps, languages stay visible.
- Sketch: padding of field envelopes to buckets, coarse timestamps. Low priority; to be weighed against cost.

### 12. Compliance and assurance
- What: independent penetration test / crypto review, security documentation for customers (threat model, data flows,
  sub-processors: Scaleway, alwaysdata, Netlify, DeepL, Google), DPAs with every sub-processor, hosting qualified for the
  public sector (e.g. SecNumCloud in France), audit log of security events, incident response and backup policy.

## From the ci-cd-local-env plan (non-goals)

### 13. Node 24
- What: move CI, `.nvmrc`, the Docker image and both alwaysdata sites to Node 24.
- Why: Node 22 reaches end of life in April 2027 (plan decision D2).
- Sketch: bump `.nvmrc` and `engines`, run `pnpm verify` and the bundle smoke test, switch staging then production on alwaysdata.

### 14. Atomic releases on alwaysdata
- What: deploy to `releases/<sha>` and switch a `current` symlink, keep the last few releases.
- Why: today `rsync --delete` rewrites the live folder; a failed deploy leaves new files in place and rollback means
  re-running the deploy of an earlier commit (~3 min, plan decision D12).
- Sketch: site working dir on the symlink, switch after the upload, restart, `/health` check, switch back on failure.

### 15. Docker image validation in CI
- What: build `apps/server/Dockerfile` in CI and smoke-test the container's `/health`.
- Why: the image is documented but never built in CI, so it can break silently (it is used by no deployment).

### 16. Seed data for local accounts
- What: a command that creates a local account with sample workspaces, preparations and PDFs.
- Why: agents and developers create accounts by hand through the UI or the API.
- Sketch: data is encrypted in the browser, so the seed must reuse the web crypto code (e.g. a Node script importing
  it, or a Playwright setup driving the UI).

### 17. Browser-level check of the local stack
- What: sign up and upload a PDF in a real browser against the shared local stack (local Postgres / Redis / S3) of a
  worktree.
- Why: the local stack was only checked at API level (sign-up, refresh cookie, presigned PUT / GET with CORS); the
  full flow has not yet been driven in a browser.
