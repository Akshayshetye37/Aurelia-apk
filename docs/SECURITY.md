# Security and privacy review

This document records a preliminary static review of Aurelia PMS source. It is not a substitute for an independent security audit, penetration test, or release qualification.

## Current application identity and integrity

- The maintained application entry point is `index.html`.
- The HTML document is complete and ends with closing `</body>` and `</html>` tags. The earlier truncation warning is obsolete.
- The maintained payment policy on `main` exposes **Aurelia UPI only**. Other provider integrations from historical branches are not part of the enabled payment collection path.
- Android native implementation is generated from Capacitor and the checked-in `android/templates`; the template directory must be preserved during generation.

## Implemented source-level controls

- The Android native patch strips camera and legacy shared-storage permission declarations and explicitly sets android:allowBackup to false.
- Generated Groovy release builds are configured for R8 minification, resource shrinking, optimized default ProGuard rules and debuggable=false. JavaScript bridge entry points are retained by explicit ProGuard rules.
- WebView debugging is disabled in non-debuggable builds.
- Node contract tests cover permission filtering, backup policy, release hardening, idempotency and fail-closed behaviour.

These are source-level changes only. No APK build or physical-device verification is claimed for the current commit. R8 does not minify or obfuscate index.html JavaScript.

## Security audit — 24 November 2026

This source-level audit was performed against `main`. Findings are ranked by impact and exploitability. The Android source has not been compiled or penetration-tested on a device.

### Findings

1. **HIGH — WebView native bridge exposed to every frame.** The previous `addJavascriptInterface` bridge could read/restore guest photos and backups, write files, launch intents and print content. Android confirms the interface is visible to all frames and the caller frame's origin cannot be reliably identified. Replaced it with a registered Capacitor `AureliaNativeActions` plugin, removed the JavaScript interface, added a 32 MiB message limit and operation allowlist, and blocked iframe/object content through CSP. The main WebView rejects mixed content and file-origin universal access and enables Safe Browsing where supported. The print-only WebView disables JavaScript, file/content access and network loads.
2. **IMPLEMENTED IN SOURCE — Android PMS startup and live persistence use SQLCipher.** On Android, startup checks unlock metadata, invokes native device authentication before opening the repository, verifies SQLCipher integrity, and reads the canonical PMS JSON record. First-run migration copies the current IndexedDB/localStorage state into SQLCipher, verifies exact payload read-back and SHA-256 integrity, and promotes canonical authority atomically; original browser records remain untouched. All Android `saveState()` writes use the native SQLCipher record and read-back verification. Android storage/authentication failures do not fall back to browser persistence. Backgrounding waits for a successful write, closes the repository, clears the in-memory DEK and app state, and locks; foregrounding requires authentication and reloads the encrypted state. Source tests and Android Java compilation pass. Physical-device prompt behavior, interrupted lifecycle behavior, migration from representative real data and restore qualification remain outstanding, so this is not yet production-qualified.
3. **REMEDIATED IN SOURCE — native photo archive was plaintext at rest.** New full-resolution photo archive writes now use AES-256-GCM with an Android Keystore key, per-photo AAD, atomic file writes, bounded PNG/JPEG/WebP validation and lazy migration of legacy plaintext photos on read. The small thumbnail copy is still stored in the active browser state. If encrypted photos exist but the Keystore key is missing, the code fails closed rather than creating a replacement. Backup exports still contain decrypted photo data by design and remain plaintext files in the user-selected backup location; protect exported backups accordingly. Device-level verification remains open.
4. **HIGH — exported backups are plaintext and their digest is not authentication.** Backup JSON contains guest contact/identity fields, bookings, payments and photo archives and is written to a user-selected folder without encryption. The SHA-256 digest detects accidental corruption but is unkeyed and can be recomputed after malicious modification. Add portable authenticated encryption with an owner-approved cross-device key-transfer design that does not use a recovery PIN, passphrase or user-held recovery key; verify authenticity before import and avoid plaintext exports for production.
5. **MEDIUM — QR image service receives payment metadata.** The QR URL sends the UPI intent, including payee and amount, to `api.qrserver.com`. Guest names have been removed from the transaction note, but payee/amount metadata still leaves the device. Prefer local QR generation before production.
6. **MEDIUM — client-configured booking API token is stored in browser state.** `bookingApiKey` is read from settings and sent as a Bearer token. The configured endpoint is now restricted to HTTPS and rejects URL credentials, query strings and fragments. Booking API payloads no longer include government ID numbers, ID types or ID photos; the preview escapes booking values. A browser-delivered app still cannot keep a privileged shared secret confidential. Move privileged access behind an authenticated backend and use short-lived, narrowly scoped tokens.
7. **DEPENDENCY AUDIT — high/critical gate passes on the candidate graph.** Direct dependency floors are `@capacitor/* ^7.6.9` and `sharp ^0.35.5`. The full npm audit initially identified vulnerable `tar` releases resolved through Capacitor CLI 7; the manifest now overrides only `@capacitor/cli`'s `tar` to `8.1.9` (Node.js >=22, matching the project engine floor). The follow-up GitHub dependency-audit workflow passed. There is still no committed `package-lock.json`, so exact transitive versions are not reproducible; continue running the audit on every dependency update. Dependabot weekly npm and GitHub Actions updates are enabled.
8. **MEDIUM — dynamic HTML and inline event handlers remain an XSS attack surface.** Added JSON-string encoding for dynamic inline-handler arguments in guest contact, reservation, room and menu-category flows; escaped room, guest, menu, logo and booking preview values; and escaped confirmation dialog text while constraining callback names/arguments. The codebase still contains many `innerHTML` renderers and permits inline scripts in CSP; this is a partial mitigation, not a complete XSS audit. Continue migrating renderers to DOM APIs and test backup-imported strings.
9. **NOT FOUND IN REVIEWED QUERIES — SQL injection and committed static secrets.** Reviewed SQL queries use bound parameters for dynamic values; schema `execSQL` statements are static. No common hard-coded key/token patterns were found in the inspected app and native source. This is not a complete repository-history secret scan.

## Verification performed

- Executed the source contract test cases through a repository-backed JavaScript harness: **27 passed, 0 failed**.
- Executed manifest/release-helper behavior checks: **7 passed, 0 failed**.
- Parsed the Android patch script and manifest helper JavaScript successfully.
- Parsed all **18** inline JavaScript blocks in `index.html` successfully.
- Exercized the HTTPS booking-URL validator and hostile inline-handler argument round-trip cases.
- Confirmed the current `main` head has no reported combined-status checks. The GitHub connector returned no workflow-run records for this commit.

**Not verified:** the actual `npm test` command, lockfile-based `npm audit`, Java/Gradle compilation, merged Android manifest, APK build, physical-device biometric/Keystore behavior, backup encryption, or a full Git-history secret scan. No APK was built during this audit.

## Address before production

1. **UPI QR generation uses a third-party endpoint.** The QR image URL includes an encoded UPI payment URI. That URI can contain the payee, amount, guest-related text, and transaction reference. Prefer generating QR images locally or in a trusted backend, and avoid sending guest/payment details to third-party URL services.
2. **Booking API credentials are handled in client-side settings.** A browser-delivered HTML app cannot keep a shared API secret confidential. Do not store production bearer tokens in local storage or expose privileged API credentials in frontend code. Use a backend proxy with appropriate authentication and authorization.
3. **Guest information is sensitive.** Guest names, contact details, ID-document data, occupancy details, invoices, and balances need access controls, retention rules, backups, and secure transport/storage appropriate to the deployment.
4. **External dependencies require network access.** The app references CDN-hosted libraries and remote services. Pin and review dependencies, consider self-hosting critical libraries, and establish a dependency-update process.
5. **SQLCipher is the Android canonical live PMS store.** Generated Android projects use SQLCipher 4.20.0. A random 256-bit DEK is wrapped by an authentication-bound Android Keystore AES-GCM key. Android 11/API 30+ supports device credential and strong biometric authentication; Android 10/API 29 and earlier require a supported strong biometric. Aurelia does not collect an Aurelia-specific PIN or recovery code. Unlock status distinguishes first-run, configured, legacy, orphan-key and existing-database states; existing legacy PIN/recovery metadata or database files without the new envelope fail closed and are never silently re-keyed. Startup authenticates before repository initialization and verifies `cipher_status`, `integrity_check` and `cipher_integrity_check`. Main PMS state is a versioned JSON payload in SQLCipher metadata; initial import and authority promotion are one transaction with SHA-256/read-back verification. Browser state remains as a preserved migration/rollback copy and is never an Android write fallback. This is not a normalized relational rewrite of every PMS domain. Existing legacy encrypted SQLCipher databases require a separately reviewed recovery migration.
6. **Android native integration compiles; device qualification remains open.** The generated Android project compiled with `:app:compileDebugJavaWithJavac`; no APK was assembled. Verify the generated merged manifest, SQLCipher AAR, AndroidX SQLite and Biometric dependencies, native plugin registration, R8 output, device-credential and strong-biometric authentication on API 30+, supported strong-biometric behavior on API 23–29, authentication-window expiry, Keystore invalidation, cipher-status/HMAC checks, background/foreground lifecycle, migration interruption and data recovery on supported physical devices.
7. **Defaults and sample data need review.** Confirm property name, phone, UPI ID, currency, room rates, restaurant menu, and all sample records before operational use.
8. **Dependency audit remains open.** The 24 November 2026 main-branch APK workflow install reported one high-severity npm advisory. Resolve it with a reviewed dependency update and a fresh audit; do not use an unreviewed forced upgrade.

## Validation status

- The source HTML structure is complete.
- HTML and inline JavaScript syntax checks do not establish browser runtime behavior, Android WebView integration, payment correctness, authorization, or backend connectivity.
- The Android source patch has not been built or exercised on a physical device at the exact current `main` commit. Do not infer build success from helper tests.
- Six direct checks of the manifest/release helper behaviour passed: forbidden-permission filtering, preservation of INTERNET, backup disabling, R8/resource-shrink configuration, release debuggability and idempotent/fail-closed behaviour. The complete `npm test` suite and SQLCipher source-contract tests were not run in a Node checkout. None of these checks validates Java compilation, Gradle dependency resolution, R8 output, native runtime behaviour or storage security.
- CI evidence applies only to the exact SHA tested. Failed or in-progress runs must not be represented as passing evidence.

## Release gate

Do not process real guest data or payments until client-side secrets have been removed, third-party data flows have been reviewed, dependency advisories have been resolved, Android permission and native bridge boundaries have been verified, and browser plus Android end-to-end tests have passed.


## Final owner-approved authentication and data-protection decision — 28 November 2026

This section supersedes earlier statements in this review that describe PIN/recovery-key unlock as the approved design.

### Authentication

- Google Sign-In through Android Credential Manager is the only account-login method in Google Mode.
- Firebase Authentication validates the Google ID token; Aurelia separately authorizes owner/property membership.
- No email/password, email verification link, email OTP, SMS OTP, verification email/message, separate Aurelia password, recovery PIN, recovery passphrase or user-held recovery key.
- Local Mode remains available without Google authentication.

### Device credential and encryption

- The approved local unlock direction is Android's native device-credential prompt (PIN, pattern or password, with supported biometric authentication) authorizing access to a random 256-bit SQLCipher DEK protected by Android Keystore.
- Aurelia must not collect or store the device credential. It is not the DEK.
- The database remains encrypted while locked. Clear in-memory key material on process termination and explicit lock.
- A missing/invalidated Keystore key or failed/cancelled device authentication must fail closed without deleting the encrypted database or generating a replacement key.
- Google Sign-In alone does not unlock the local database or prove device ownership.

### Current source status

The current candidate branch replaces the custom PIN/recovery-key entry flow with Android system authentication and an authentication-bound Keystore key. Startup, canonical SQLCipher PMS state reads/writes, copy-first migration, SHA-256/read-back verification and background/foreground lock handling are now wired in source. Legacy unlock metadata and existing database files are preserved and block automatic re-keying. The source contract suite and generated Android Java compilation pass; physical-device authentication, lifecycle, representative-data migration and recovery tests remain required before production qualification.

### Backup and restore

- The approved zero-server backup direction is encrypted backup archives written to an owner-selected SAF folder, such as a Google Drive folder exposed by the installed DocumentsProvider. This is distinct from Drive REST API/OAuth.
- After Google Sign-In and owner/property authorization, show one backup-discovery permission explanation. Allow launches the SAF picker; Deny is remembered and must not cause repeat automatic prompts or a persistent dashboard warning. Users can later initiate discovery in Settings → Backup & Storage.
- Search only the folder the owner selected. If a matching backup is found, present Skip (left) and Restore (right). Never restore automatically.
- Android Auto Backup is supplementary only, not a guaranteed PMS backup.
- Encrypt backup archives before writing them. Never put plaintext database files or DEKs in the selected folder.
- SAF permissions do not automatically transfer to a new phone. The owner must select the folder again.

### Unresolved cross-device key recovery gate

A device-bound Android Keystore key from the old phone cannot be used by the new phone. Google Sign-In and the replacement phone's own screen lock do not recover the old DEK. SAF only transports the encrypted archive. Cross-device encrypted restore must not be claimed as working until a secure key-transfer mechanism is approved that does not introduce a recovery PIN, passphrase or user-held recovery key. Do not derive the DEK from a Google ID token, store the DEK beside the backup, weaken encryption or silently generate a replacement DEK.

### Error disclosure and intellectual property

- User-facing errors must be generic and must not disclose stack traces, file paths, SQL statements, tokens, cryptographic material, guest details, payment details or raw provider responses.
- Redact secrets and personal/financial data from logs and crash diagnostics.
- Keep credentials and privileged API secrets out of HTML, JavaScript, APK resources and source control.
- Use R8/resource shrinking, release debuggable=false, WebView debugging disabled, restrictive WebView settings, reviewed CSP and private/restricted repository access. Treat obfuscation as deterrence, not a guarantee against reverse engineering.
- Protect app signing credentials outside source control and use protected release signing.

No production-readiness claim is permitted until Credential Manager/Firebase, native screen-lock-bound DEK access, physical-device SQLCipher startup and lifecycle tests, legacy encrypted-database recovery, encrypted backup, replacement-device key recovery, error redaction and restore verification pass.
