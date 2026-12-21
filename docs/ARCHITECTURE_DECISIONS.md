# Aurelia PMS architecture and security decision record

**Status:** Accepted engineering baseline for implementation  
**Decision date:** 24 November 2026  
**Scope:** Offline-first property operations, financial integrity, Android persistence, licensing and anti-cloning.

## 1. Local versus server responsibility

Aurelia PMS is an offline-first application. Hotel operations must remain available when connectivity is unavailable. Anything shipped in the APK or web bundle is extractable and must not be treated as a secret.

| Capability | Authority | Offline behaviour |
|---|---|---|
| Rooms, guests, bookings and availability | Local domain services + canonical local database | Fully available |
| Pricing, booking and folio calculations | Local domain services | Fully available |
| Payment ledger and receipt history | Local canonical ledger | Record verified evidence; never infer settlement from a QR or intent |
| Licensing and subscription entitlements | Server-issued signed entitlement | Validate cached signed token until expiry; restrict protected features after expiry |
| Payment settlement verification | Staff-verified receiving-bank evidence in the local Aurelia UPI review flow | Queue evidence locally; never settle from a QR, intent, notification, provider callback or customer claim |
| Backup file access | Owner-selected Android SAF document tree plus native local authorization | v1 is device-bound; opt-in v2 wraps backup keys with a random Block Store PRK when E2EE is available; platform restore remains unqualified |
| Cloud provider connection | Optional user-selected provider folder through Android SAF; Google sign-in is optional identity linking | PMS operation and local encrypted backup/restore never depend on a cloud registry or provider availability |
| Application integrity | Native checks plus server verification | Do not destroy or lock locally stored operational data |

Local business rules are not confidential. Licensing secrets, signing private keys, API credentials and privileged authorization decisions must never be embedded in JavaScript, HTML, APK resources or source control. Google Sign-In is optional and uses Firebase Authentication only to validate the Google identity. No Firestore owner registry, cloud database or service-account deployment is required for local PMS access. The selected backup provider is independent and optional.

## 2. Canonical storage

**Branch-specific state:** `main` remains on the legacy browser-storage path. On `feature/aurelia-pms-final-qualification`, SQLCipher is the canonical Android PMS store only after the verified native workspace migration succeeds and authority is promoted. Browser preview continues to use browser storage; after Android cutover, browser storage is not a fallback authority. IndexedDB remains a migration source/cache only, not the Android financial-record authority.

The native SQLite implementation must not be promoted to canonical until all of the following are implemented and verified:

- A reviewed SQLCipher-compatible implementation (or equivalent authenticated database encryption) is integrated and its key is protected by Android Keystore.
- A random 256-bit database DEK is generated once and wrapped for same-device use by an Android Keystore key requiring native device authentication. The separate Block Store PRK wraps backup/archive keys for replacement-device recovery only; it is not an app PIN or a user-held recovery secret.
- Schema migrations are versioned, transactional and recoverable.
- Legacy browser data is snapshotted, imported idempotently, reconciled and independently verified before cutover.
- Failed initialization, migration or integrity checks fail closed without silently falling back to weaker storage.
- Backup/restore verifies authentication, integrity, record counts and financial ledger continuity.

### Native SQLCipher cutover on the candidate branch (not release-qualified)

The candidate branch wires the Android UI bootstrap to the Capacitor SQLCipher storage plugin. On native startup, Aurelia authenticates the existing database, verifies SQLCipher integrity, reads the canonical workspace or performs a copy-first migration from the browser record, verifies exact read-back and promotes native authority. After promotion, saves use the native workspace with optimistic version checks and exact read-back; if the canonical workspace later disappears, automatic import from stale browser data is blocked. The versioned SQLCipher workspace row is the canonical record for all current UI reads and writes. Normalized domain/outbox rows are a secondary projection only; projection failures are retryable and do not block an already verified workspace. Direct domain-command cutover is intentionally not exposed until a complete transactional design is adopted. This is source wiring, not proof of physical-device qualification.

The previous source implementation that wrapped the DEK with an Aurelia PIN, a user-held recovery key and an optional biometric envelope is **rejected by the product owner**. Do not expose or extend that design. The approved direction is:
- Optional Google linking: Android Credential Manager Google Sign-In and Firebase Authentication token validation; no Firestore owner/property authorization gate.
- Local database unlock: Android's native device credential prompt (device PIN/pattern/password and supported biometrics) authorizes a hardware-backed Android Keystore key that protects the random 256-bit SQLCipher DEK.
- No Aurelia email/password, email verification, email OTP, SMS OTP, separate Aurelia database PIN, recovery PIN, recovery passphrase or user-held recovery key.
- The Android device credential is handled by Android and is never collected by Aurelia, derived into a database key, or persisted by the app.
- Keep the DEK out of WebView memory and browser storage. Expose only narrow native repository operations through the validated Capacitor bridge.
- If device authentication is unavailable, cancelled or the Keystore key is invalidated, fail closed and preserve the database. Never silently generate a replacement DEK for an existing database.

A device-bound Keystore key cannot be used on a replacement phone. SAF transfers encrypted backup files, not the original Keystore key. Credential Manager Restore Credentials is WebAuthn sign-in restoration and does not expose an arbitrary backup DEK. The selected no-Aurelia-server recovery carrier is Google Play services Block Store: store an app-generated random 256-bit PRK only after `isEndToEndEncryptionAvailable()` returns true, set cloud backup enabled, enforce the 1,024-byte key+payload limit, and verify read-back. Wrap the SQLCipher DEK and per-backup Tink keyset with that PRK using owner/Property ID/backup ID/format-bound AAD. On restore, verify the signed-in Google owner, unwrap the DEK, rewrap it under the replacement phone's authenticated Android Keystore key, and validate a staged database before promotion. Block Store data can be unavailable or cleared and is not a continuously synchronized registry; missing data fails closed. This design is implemented in candidate source with explicit consent, Block Store E2EE checks, read-back verification, owner/property-bound AAD and destination-device DEK rewrap. The source path is not qualified through a live Google cloud/device restore. Do not derive keys from Google tokens or silently generate replacement keys.

On Android, a successful verified migration makes SQLCipher the canonical workspace for that installation; browser storage remains the preserved migration source and is not used as a fallback after cutover. If native authentication, integrity, migration or read-back fails, fail closed and preserve the source records. The candidate branch is not release-qualified until exact-head CI, migration/rollback/process-death tests and physical-device tests pass. Browser preview and the unmodified main branch continue to use browser persistence.

## 3. Financial and booking invariants

- Store INR as integer paise. Never use binary floating-point values as the authoritative monetary representation. Preserve legacy rupee fields during a separately tested migration; do not reinterpret their units.
- Folio and payment ledger entries are append-only. Corrections are represented by linked reversal and replacement entries; historical entries are not edited or deleted.
- The only electronic payment-request rail currently implemented in Aurelia PMS is **direct Aurelia UPI**. Cash and bank-transfer entries, where enabled in PMS folio/dining workflows, are manual receipt records requiring explicit operator confirmation. Card/POS acquiring and gateway-provider implementations are not part of Aurelia PMS. Aurelia retains PayBridge as a separate-app IPC boundary; its current protocol supports only user-consented, signature-verified connection handshake/status, not payment execution. The future Aurelia Gateway app owns provider selection, SDKs, credentials, checkout, webhooks and provider processing. Any future payment IPC must be versioned and independently reviewed/tested in both apps. A generated QR, UPI intent, notification or device callback is not proof of settlement. Record UPI settlement only after staff verifies receipt or a trusted verification source confirms it.
- Room availability validation and reservation insertion must execute in the same database transaction under a uniqueness/locking strategy that prevents double booking.
- Stay dates are date-only values interpreted in the property's configured IANA timezone. Do not convert check-in/check-out dates through device-local midnight timestamps.
- Every outbox event has a globally unique idempotency/event key, tenant/property/device scope, schema version and stable sequence. Store retry scheduling and lease deadlines as integer UTC epoch milliseconds (`retry_at_ms`, `lease_until`); convert to ISO-8601 only at the JavaScript/API boundary. Legacy ISO retry timestamps must be migrated transactionally and rejected if malformed.
- Financial and booking conflicts require explicit review. Do not apply last-write-wins to payments, folios, booking occupancy or room allocation.
- Role checks in an offline client are defense-in-depth only. Enforce authorization in domain/repository boundaries locally and independently on every server endpoint.

## 4. Offline licensing

The licensing service signs entitlement tokens with a server-held private key. The app contains only the corresponding public verification key.

Tokens must bind at least: tenant/property identity, application identity, entitlement/capabilities, issued-at, expiry, token identifier and schema version. Validate signature, issuer, audience, identity, expiry and rollback policy locally. Refresh when online. Use a documented grace period.

When a token expires or cannot be refreshed, restrict new protected/licensed capabilities; do not erase data, block access to existing bookings/folios, or prevent staff from exporting their records. Never accept a client-generated entitlement or a token with an invalid signature.

## 5. Anti-cloning and release controls

- R8 protects Java/Kotlin bytecode, not WebView JavaScript. The production web build minifies inline scripts and shipped ES modules without source maps. Selective obfuscation remains optional and must not break public module APIs; regard minification/obfuscation as a speed bump only.
- Do not ship secrets or critical licensing/payment/backup authorization logic in the web bundle or APK.
- Use protected Android release signing and Play App Signing. Verify the final application ID and signing identity before the first public release; changing package identity after publication is disruptive.
- Use Play Integrity only for supported distribution channels. Bind requests to a fresh server-issued nonce and verify the verdict on the server. Integrity failure must restrict sensitive operations, not destroy local data.
- Disable WebView debugging in release. Configure android:debuggable=false; review Android backup rules explicitly rather than assuming allowBackup=false alone protects all device-transfer paths.
- Apply proportionate root/debugger/hook detection. Do not wipe data or lock staff out of operational records.
- Use TLS. Certificate pinning is only acceptable with backup pins, rotation procedures and a recovery path to avoid bricking connectivity.
- NDK implementation is optional and only justified for a narrowly scoped native component; it is not a substitute for server-side trust boundaries.

## 6. Brand, legal and supply-chain controls

Before public release, conduct trademark clearance for Aurelia and similar marks. Assess relevant classes including 9 and 42; do not assume the descriptive term PMS creates exclusivity. Confirm package ID availability before publishing. Maintain original logo/design evidence, software ownership records, contributor agreements, EULA/Terms of Service and a third-party dependency licence inventory.

Keep source repositories private, restrict collaborators, protect signing credentials outside source control and review all changes to cryptography, authentication, payment, backup and release workflows.

## 7. Threat model and acceptance gates

| Threat | Control | Required evidence |
|---|---|---|
| APK/JS extraction | R8 + production JS minification, no source maps, no shipped secrets; selective obfuscation remains optional | Inspect release bundle with JADX/apktool and source-map scan |
| Fake/modified app | Signing identity, native checks, server-side Play Integrity | Valid/invalid nonce and signature tests |
| Local database theft | SQLCipher/equivalent + Keystore-wrapped DEK | Offline file inspection and wrong-key/tamper tests |
| Data loss or migration corruption | Transactional migrations and verified backups | Upgrade, interruption, rollback and restore tests |
| Double booking | Atomic availability + insert transaction | Concurrent booking race test |
| Duplicate synchronization | Idempotency keys and outbox leases | Retry/replay tests |
| Financial tampering/conflicts | Append-only reversal ledger; manual conflict review | Ledger invariant and conflict tests |
| Offline license bypass | Signed expiring tokens | Valid, expired, wrong-tenant, altered and clock-rollback tests |
| Unauthorized role actions | Local service checks + server authorization | Role matrix and direct API authorization tests |
| Brand impersonation | Trademark, official signing identity and monitoring | Clearance record and takedown evidence |

No migration, native-storage cutover or production-readiness claim is accepted until its corresponding tests pass on supported Android devices. APK build success alone is not security qualification.


## 8. Final authentication, local unlock and backup UX decision — 28 November 2026

This section supersedes any conflicting authentication or key-recovery wording above.

### Google account authentication

- Google Sign-In through Credential Manager is the only account-login method in Google Mode.
- Validate the Google ID token through Firebase Authentication. Do not make Firestore or another online registry a prerequisite for opening the local workspace.
- No email/password login, email verification links, email OTP, SMS OTP, verification messages, separate Aurelia password, recovery PIN, recovery passphrase or user-held recovery key.
- Local Mode remains permanent, offline-capable and uses the same PMS engine/business rules without requiring Google.

### Local database unlock

- Open the encrypted local database using the device's native unlock policy regardless of Google account or cloud-provider connection state.
- Require Android's native device-credential authentication prompt for a new app process when the app's screen-lock protection is enabled. Accept the device's PIN, pattern or password and supported biometric authenticators.
- Protect the random 256-bit SQLCipher DEK using an authentication-bound Android Keystore key. The user's device credential is an Android-managed authorization factor, not the DEK.
- Keep the database unlocked only for the lifetime of the authenticated process/session. Do not prompt on ordinary navigation, temporary backgrounding or activity recreation while the process remains alive. Clear in-memory key material on explicit lock and process termination.
- Handle missing secure lock screen, user cancellation, authentication errors, credential changes and Keystore invalidation without deleting or replacing existing data.
- Google account authentication is not proof of device ownership and cannot independently unlock a device-bound Keystore key. V2 backup restore separately checks the authenticated Google provider subject against the archive owner binding; no Firestore owner registry is used.

### Storage, backup and error disclosure

- HTML/JavaScript are presentation only. The target canonical business store is native SQLCipher; browser storage must not remain the authority for guest, booking, folio or payment records after a verified migration/cutover.
- Store no database keys, credentials, tokens or provider secrets in HTML, JavaScript, localStorage, crash messages or logs.
- Keep local SQLCipher as the canonical source of truth. Google Drive is optional backup storage only, using an owner-selected SAF folder; encrypt archives before writing them.
- Immediately after successful Google Sign-In, explain that Aurelia can save encrypted backups safely in a user-selected Google Drive folder, then launch Android SAF. Cloud backup is optional: selecting and validating a writable folder enables it; cancelling keeps local encrypted backups active and never blocks PMS access. Google identity and backup destination are independent states.
- A matching backup is shown with Skip (left) and Restore (right); never restore automatically. Verify owner/property binding, authentication/integrity, schema and financial continuity before staged restore.
- Android Auto Backup is supplementary only. Do not rely on the 25 MB quota as the PMS backup.
- User-facing errors must not expose stack traces, file paths, SQL, secrets, guest/payment details or raw provider responses. Logs and diagnostics must redact sensitive values.
- R8, minification and obfuscation are defense-in-depth only; they cannot make client-shipped code impossible to reverse engineer.

### Release gates

Credential Manager/Firebase integration, device-credential-bound DEK wrapping, native SQLCipher live-store cutover, browser-data migration/rollback, SAF backup, replacement-device key recovery, error redaction and physical-device tests must all pass before the corresponding capabilities are described as production-ready.
