---
id: WP-01
plan: key-management
title: Add the v2 key hierarchy primitives and the password policy (web)
depends_on: []
parallel_group: A
status: done
---

# WP-01 — Add the v2 key hierarchy primitives and the password policy (web)

## Goal
Pure, tested browser crypto helpers implementing plan §4.1 and the wire formats of §4.7, plus the client-side
password policy (G7, D10). Nothing calls them yet (WP-04 / WP-05 wire them).

## Context for the implementer
- Existing helpers: `apps/web/src/utils/crypto/` (`core/binary.ts` `encryptBinary` / `decryptBinary`, `userKey.ts`
  `deriveKey`, `field.ts` base64url helpers `bytesToBase64Url` are private there — reuse `bytesToBase64` /
  `base64ToBytes` from `apps/web/src/utils/compression` and write the url variant locally or export it from `field.ts`
  **without changing its behaviour**), barrel `apps/web/src/utils/crypto/index.ts`.
- Test vectors live in `apps/web/src/test/crypto.ts` and are computed **independently** (Node `crypto`). Never compute a
  vector with the code under test. For Argon2id, compute the vector once with the server's native `argon2` package
  (`apps/server/node_modules/argon2`, `argon2.hash(password, { type: argon2.argon2id, raw: true, salt, memoryCost,
  timeCost, parallelism, hashLength: 32 })`) in a throwaway script outside the repo (scratchpad), and paste the hex.
  For HKDF use Node `crypto.hkdfSync("sha256", master, Buffer.alloc(0), info, 32)`; for the wrap use
  `aes-256-gcm` with the fixed IV and AAD `leonor/dek/v1`.
- Crypto tests run in `// @vitest-environment node`. Use small Argon2 params in round-trip tests for speed
  (e.g. `memoryKiB: 1024, iterations: 2`); only the vector test uses its own params.
- Dependency approved by the owner: `hash-wasm` (latest 4.x), in `apps/web` `dependencies`, exact version pinned
  like the other deps of `apps/web/package.json`. Install with `pnpm --filter web add hash-wasm@<version>`.
- The production CSP already allows `'wasm-unsafe-eval'` (hash-wasm compiles WASM from an embedded base64 string,
  no network fetch).

## Files owned
| File | Change |
|---|---|
| `apps/web/package.json`, `pnpm-lock.yaml` | add `hash-wasm` |
| `apps/web/src/utils/crypto/keys.ts` | create — key hierarchy |
| `apps/web/src/utils/crypto/keys.test.ts` | create |
| `apps/web/src/utils/crypto/recoveryKey.ts` | create — recovery key encoding |
| `apps/web/src/utils/crypto/recoveryKey.test.ts` | create |
| `apps/web/src/utils/crypto/index.ts` | export the new modules |
| `apps/web/src/utils/crypto/field.ts` | only if needed: export the existing base64url helpers (no behaviour change) |
| `apps/web/src/test/crypto.ts` | new independent vectors |
| `apps/web/src/utils/password.ts`, `apps/web/src/utils/password.test.ts` | create — policy |
| `apps/web/src/utils/index.ts` | export `password.ts` (if `utils` has a barrel) |

## Steps
1. `keys.ts` (names are the contract used by WP-04 / WP-05):
   - `type KdfParams = { readonly algo: "argon2id"; readonly memoryKiB: number; readonly iterations: number; readonly parallelism: number }`, `DEFAULT_KDF_PARAMS`.
   - `generateKdfSalt(): string` (16 random bytes, standard base64).
   - `deriveMasterKey(password: string, kdfSalt: string, params: KdfParams): Promise<Uint8Array>` (hash-wasm `argon2id`, `outputType: "binary"`, 32 bytes).
   - `deriveAccountSecrets(master: Uint8Array): Promise<{ authKey: string; kek: CryptoKey }>` (HKDF, §4.7).
   - `generateDataKey(): Promise<CryptoKey>` (AES-GCM 256, **extractable**, usages encrypt/decrypt).
   - `wrapDataKey(dek: CryptoKey, kek: CryptoKey): Promise<string>` → `dek:v1:…`.
   - `unwrapDataKey(wrapped: string, kek: CryptoKey, extractable = false): Promise<CryptoKey>`; throws on a malformed
     envelope or a wrong KEK.
   - `deriveLegacyDataKey(password: string, cryptoSalt: string): Promise<CryptoKey>` (PBKDF2 250 000 `deriveBits` →
     extractable AES-GCM key; must decrypt what `deriveKey` encrypted).
   - `deriveRecoverySecrets(recoveryBytes: Uint8Array): Promise<{ recoveryAuth: string; recoveryKek: CryptoKey }>`.
   - `toNonExtractable(dek: CryptoKey): Promise<CryptoKey>` (export raw → import non-extractable) for the in-memory `userKey`.
2. `recoveryKey.ts`: `generateRecoveryKey(): { bytes: Uint8Array; formatted: string }`,
   `formatRecoveryKey(bytes)`, `parseRecoveryKey(input: string): Uint8Array | null` (case-insensitive, ignores spaces and
   `-`, maps `I`/`L` → `1` and `O` → `0`, exactly 26 symbols, rejects anything else and non-zero trailing padding bits).
3. `password.ts`: `checkPasswordPolicy(password: string, email: string): "password_too_short" | "password_too_long" | "password_is_email" | null`
   (12 ≤ length ≤ 128 in Unicode code points, case-insensitive comparison with the email). Error codes are i18n keys
   added by WP-04 under `auth.errors.*`.
4. Vectors in `src/test/crypto.ts` (export constants with a comment saying how each was produced).

## Tests to write
| Test file | Cases |
|---|---|
| `keys.test.ts` | Argon2id vector; HKDF authKey vector and `authKey` ≠ base64 of KEK material; wrap vector with fixed IV (`useFixedIv`); wrap → unwrap round trip; unwrap with another KEK / truncated / bad prefix throws; unwrapped default is non-extractable (`exportKey` rejects); `deriveLegacyDataKey` decrypts a ciphertext made with `deriveKey` (same password and salt) and the pinned `LEONOR_CIPHERTEXT_HEX` if derivable; `toNonExtractable` keeps decrypting; `generateKdfSalt` length |
| `recoveryKey.test.ts` | format shape (`XXXX-…-XX`, 26 symbols); parse(format(x)) = x; lower case / spaces / no hyphens accepted; I/L/O mapping; 25 or 27 symbols, `U`, non-zero padding bits rejected |
| `password.test.ts` | 11 → too short; 12 → ok; 129 → too long; emoji counted as one; equals email (any case) → `password_is_email` |

## Out of scope
Any caller (AuthProvider, services, UI), server code, the existing encryption formats (`deriveKey` and its vectors must
stay untouched).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
```

## Acceptance criteria
- [ ] All helpers above exist with these exact names and signatures, exported from `@/utils`.
- [ ] Every vector comes from an independent implementation; no existing vector changed.
- [ ] `hash-wasm` is the only new dependency.

## Commit
`Add v2 key hierarchy primitives and password policy [key-management/WP-01]`

## Implementation notes (filled by the orchestrator)
- `hash-wasm` 4.13.0 (no transitive dependency). Default params ≈ 400–550 ms in Node on the dev machine; browser timing to check on staging.
- Extra exports: `AccountSecrets`, `RecoverySecrets`, `RecoveryKey`, `PasswordPolicyError`, `WRAPPED_DATA_KEY_PREFIX`,
  `PASSWORD_MIN_LENGTH` / `PASSWORD_MAX_LENGTH`, `KDF_PARAMS_BOUNDS`, `assertKdfParams`.
- Review round 1: `deriveMasterKey` now refuses `kdfParams` outside the server bounds (KDF downgrade by a compromised
  server) and NFC-normalises the password; the legacy derivation is not normalised. Plan §4.7 updated.
- `field.ts`: only `bytesToBase64Url` / `base64UrlToBytes` exported, no behaviour change.
- Vectors: Argon2id from the server's native `argon2` (raw), HKDF and wrap from Node `crypto`; legacy key equals `TEST_RAW_KEY_HEX`.
