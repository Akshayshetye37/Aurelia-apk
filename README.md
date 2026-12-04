# Aurelia PMS

Aurelia PMS is the property-management application maintained in this repository.

## Project location

- **Repository:** https://github.com/Akshayshetye37/Aurelia-apk
- **Maintained branch:** `main`
- **Application entry point:** `index.html`
- **Android packaging:** Capacitor configuration and the maintained Android templates/build scripts in this repository.

## Payment scope and settlement controls

**Gateway-provider implementations remain outside Aurelia PMS.** Aurelia retains PayBridge: a narrowly scoped, user-consented and signature-verified IPC client for a separate future Aurelia Gateway app. That companion app will own provider discovery/selection, onboarding, provider SDKs and credentials, routing, checkout, webhooks and gateway processing.

Aurelia UPI is the only electronic payment-request rail: locally generated exact-amount UPI QR codes and payment links. A QR scan, UPI app return or customer claim is not proof of settlement. A payment is posted only after the operator verifies the credit in the receiving bank/UPI account through the Aurelia UPI review flow.

Cash and bank-transfer receipts, where exposed by the PMS folio/dining workflow, are operator-entered records and require explicit manual confirmation. They are not electronic gateway rails. Card/POS acquiring, third-party mobile-money rails and online gateway checkout are not part of Aurelia.

## Payment accounting

Booking folios, payment history, guest balances, cancellation records and accounting journals are PMS business records and must be retained. Excluding gateway integrations must not erase or rewrite historical payment records. Payment posting remains idempotent and evidence-based; no external provider callback or client-side success response can settle a payment.

## Aurelia UPI workspace

The Aurelia UPI collection, bank-statement evidence review, FIFO request queue, manual reconciliation, refund register and local QR implementation are documented in [docs/AURELIA_UPI.md](docs/AURELIA_UPI.md). The Aurelia PMS shell uses Overview, Chambers, Stays, Dining, Vault and Aurelia UPI as primary navigation. The supplied HTML is used as the visual reference; its static demo data and simulated payment confirmation are not used as production settlement logic.

## Stable Android debug signing

The Android debug-APK workflow can use the established Aurelia debug keystore through the GitHub Actions repository secret `AURELIA_DEBUG_KEYSTORE_BASE64`. From the Termux environment that holds `~/.android/debug.keystore`, configure it without committing or printing the private key:

```bash
base64 "$HOME/.android/debug.keystore" | tr -d '\n' | gh secret set AURELIA_DEBUG_KEYSTORE_BASE64
```

The workflow validates the keystore's SHA-256 certificate fingerprint before building. A mismatch fails the build instead of silently changing the app signing identity. If the secret is absent, GitHub Actions uses its runner-generated debug key and emits a warning; that APK cannot update an installation signed by the established key. This is debug signing only, not the production Play Store signing identity.

## Room-wise operational report export

Settings includes a local **Export Room-wise Report** workflow. Operators select an inclusive report date range and either all rooms or one room, preview the result, and use Android/browser Print → Save as PDF. The report centers the configured property name, logo, address and contact details, then lists room-by-room stay records, guest contact, occupancy dates, booked nightly-rate snapshots, additional folio charges, discounts, payment methods/references, paid amounts and balances. A booking is included when any occupied night overlaps the selected range, and its full folio is shown rather than prorated to the selected dates. Historical-rate-unverified folios are visibly flagged and excluded from calculated folio totals; the current room tariff is never substituted. Government ID numbers and guest photos are excluded from this operational export. This report is separate from the encrypted full-database backup and is not a tax invoice.

## Frontend, interface system and runtime contract

The maintained frontend is the complete, data-driven [index.html](index.html) application. Its existing renderers, application state, persistence adapters, booking lifecycle, folios, dining/POS and Aurelia UPI workflows are the source of truth. Do not replace this application with a static mockup or add hard-coded sample properties, guests, reservations, occupancy, revenue, balances or payment outcomes.

The visual system is maintained in [assets/aurelia-sovereign-theme.css](assets/aurelia-sovereign-theme.css) and [assets/aurelia-upi.css](assets/aurelia-upi.css). The current design direction is deep forest emerald, muted champagne gold, warm ivory and restrained translucent surfaces, with responsive cards, editorial headings, mobile-safe spacing, keyboard focus states and reduced-motion support. Typography uses local/system font stacks; no Google Fonts, remote icon font, Tailwind CDN or external stylesheet is required. The theme is presentation-only and must not change domain calculations, storage, authorization or payment state.

### Frontend security and data integrity

- Keep the Content Security Policy in the document head synchronized with actual runtime dependencies. It blocks frames, child frames and objects, restricts base/form targets, and limits script execution to the application plus the explicitly pinned invoice-rendering dependency.
- Invoice capture loads `html2canvas@1.4.1` only when that feature is invoked, from its exact jsDelivr URL with a fixed SHA-256 Subresource Integrity hash and anonymous CORS. If the dependency is upgraded, update the URL, integrity hash, CSP allowlist and relevant tests together. Do not load arbitrary script URLs.
- Inline scripts and inline event handlers remain in the legacy application, so the current CSP still requires `'unsafe-inline'`. This is a known hardening boundary, not a claim of strict nonce/hash-based CSP. Migrate inline code in a separately tested security change before removing that directive.
- Keep all business values sourced from the existing application state and durable storage. A failed or unavailable storage write must remain visible and fail closed; never fall back silently to volatile in-memory data or report an unsaved mutation as successful.
- A UPI QR/intent, customer claim or client-side response is not proof of settlement. Keep payment posting behind the existing Aurelia UPI evidence-review and manual-confirmation flow.
- The HTML shell exposes a skip link, a named main landmark and a labelled primary navigation landmark. Preserve keyboard access, semantic controls, focus visibility and reduced-motion behavior when changing the interface.

### Build and verification

Use Node.js 22 or later:

```sh
npm install
npm test
npm run build
```

The build prepares the deployable web application under `www/`, copies the local CSS and application modules, bundles the QR engine locally, and performs an SVG QR smoke test. To inspect the prepared web app in a browser, serve that directory over HTTP rather than opening the source HTML through a `file://` URL:

```sh
python3 -m http.server 8080 --directory www
```

Then open `http://localhost:8080`. Android-specific capabilities still require the Capacitor/native wrapper; browser preview does not qualify native storage, permissions, payment collection or device security.


## Branch audit and adoption policy — 24 November 2026

A branch inventory identified 73 branches. Many feature, integration, backup and release branches are deeply diverged from `main`; branch commit counts and compare totals are not evidence that all changes are complete. GitHub compare responses for several large branches were capped at 300 changed files.

### Reviewed candidate work

- **PMS canonical persistence:** `feature/phase-7-pms-persistence` and `fix/p0-storage-authority` contain IndexedDB/native repository, migration, identity, outbox, and bootstrap work with dedicated tests. The code is a candidate architecture, not an adopted or production-qualified UI cutover. Its own documentation keeps synchronous UI cutover separate.
- **Folio and booking lifecycle:** `work/folio-booking-lifecycle` contains cancellation policy and folio/accounting tests. It needs domain integration and regression verification against the current UI before adoption.
- **Local payment receipt and proof:** `work/local-ledger-receipt` and `work/payment-ack-proof-hardening` contain local receipt/outbox and acknowledgement-vs-posting work. Any future adoption must be constrained to Aurelia UPI and must never interpret a QR/intent or device acknowledgement as settlement proof.
- **Encrypted backup and recovery:** `fix/backup-consolidated-integration`, `feature/owner-google-drive-backup-v2`, and related branches contain backup/restore and recovery work. They remain unqualified for production until native build, encryption negative cases, owner authorization, restore, and physical-device tests pass.
- **Authentication, Gate 3/5 and SaaS work:** these branches have open/draft reviews and staging/emulator/physical-device gates. They are not considered fully implemented merely because source code exists.

### PayBridge boundary and gateway-provider separation

Aurelia PMS retains the native PayBridge client, protocol and Capacitor plugin. Its current protocol is limited to an explicit-consent, package/signature-verified IPC handshake and connection status with the separate `com.aurelia.paybridge` companion app. It must fail closed when the companion app is absent, untrusted, incompatible or disconnected. No payment operation is enabled by the handshake.

The future Aurelia Gateway app is a separate product and owns the multi-provider catalogue, provider selection, onboarding, SDKs, credentials, routing, checkout, webhooks, refunds and provider-specific processing. Do not embed those provider implementations or secrets in Aurelia PMS. Extend IPC payment operations only through a separately reviewed, versioned contract implemented and tested by both apps; do not treat reserved protocol message IDs as implemented functionality. Existing PMS folio posting remains governed by the manual/direct-UPI verification rules.

### APK workflow and verification boundary

Both `.github/workflows/android-apk.yml` and `.github/workflows/build-apk.yml` are manual-dispatch only on this feature branch. They do not run on push or pull-request events. Do not dispatch either APK workflow until the owner explicitly approves an APK build.

The separate `.github/workflows/android-native-compile.yml` workflow compiles generated Android Java sources with `:app:compileDebugJavaWithJavac`; it has no APK assembly or artifact-upload step and asserts that no APK file was produced. The Node contract workflow runs the source tests and local web bundle build. Treat each result as evidence only for the exact commit SHA reported by GitHub Actions.
### Branding

The maintained application name, package name, app title, and Capacitor app name are `Aurelia PMS` / `aurelia-pms`. Third-party platform names in security and integration notes refer to dependencies or disabled historical integrations, not alternate application branding or enabled payment methods.

## Run locally

Follow the [build and verification instructions](#build-and-verification) above. Android-specific features require a compatible Capacitor/native wrapper and its implemented bridge.

## Architecture and security baseline

The accepted offline-first, local-versus-server, storage, financial-integrity, offline-licensing and anti-cloning decisions are documented in [docs/ARCHITECTURE_DECISIONS.md](docs/ARCHITECTURE_DECISIONS.md). Android release patching now enables R8 minification/resource shrinking, disables release debuggability and WebView debugging, disables Android automatic app-data backup, and removes broad camera/legacy shared-storage permissions. Contract tests cover the manifest and release-hardening helpers (`npm test`).

On the Android feature branch, native SQLCipher becomes the canonical PMS store only after the verified transactional migration completes; subsequent native reads/writes use the SQLCipher workspace and fail closed if it is missing or fails integrity checks. Browser preview remains on its browser persistence adapter and is not evidence of Android storage security. The previous PIN/recovery-key unlock design is not approved: Aurelia must not ask users to create or enter a separate database PIN, recovery PIN, recovery passphrase or user-held recovery code. The approved local unlock uses Android's native device-credential authentication (PIN, pattern or password, with supported biometric authentication) to authorize an Android Keystore-protected database key. Google Sign-In does not itself unlock a device-bound key. Legacy encrypted databases must never be deleted or silently re-keyed as a shortcut. Native migration, rollback, process-death and physical-device tests remain release gates. R8 does not protect WebView JavaScript. The production web-asset preparation step now minifies inline scripts and shipped ES modules without generating source maps. Selective obfuscation and signed offline licensing remain outstanding; licensing requires a server-held signing key and an entitlement policy.

This repository is a source project, not a declaration of production readiness. Review [docs/SECURITY.md](docs/SECURITY.md), verify the exact release build and test on supported physical devices before distribution. Do not place provider secrets in browser storage, source files, APK resources or client-side configuration.

## Android distribution payment boundary

Aurelia does not capture Android bank/UPI notifications or parse bank/UPI notification messages. Notification-driven folio matching/posting and spoken payment announcements are not implemented. Bank-statement CSV evidence can be imported for review; the operator must independently verify the receiving-bank credit and manually confirm every folio/dining posting. Direct UPI QR/payment links are request tools only.

## Payment policy verification

The application must satisfy these checks before release:

1. Aurelia UPI is the only electronic payment-request rail and uses local QR/UPI-intent generation.
2. Cash and bank-transfer receipts, where exposed in folio/dining workflows, are manual records and require explicit operator confirmation.
3. PayBridge IPC to the separate Gateway companion app is retained; gateway-provider implementations, provider selection, SDKs, credentials, onboarding, checkout, webhooks and provider-specific settlement remain outside Aurelia PMS.
4. QR scans, UPI app returns and customer claims cannot settle a payment.
5. Existing folio and accounting records remain intact.


## Uploaded PMS workspace alignment

The active `index.html` now uses the uploaded emerald-and-champagne Aurelia PMS workspace as its application shell. It retains the workspace's room, reservation, folio, dining, guest, housekeeping, inventory, expense, reporting, audit and settings flows.

The Folios destination mounts the repository-backed Aurelia UPI payment desk from `src/aurelia-upi` and the local QR bundle. UPI requests are created with exact INR amounts, guest/folio references and saved guest phone numbers; WhatsApp uses the universal `wa.me` link so Android can route to WhatsApp Personal or Business. Staff must still send the prefilled message, import bank-statement evidence where available, verify receiving-bank credit and manually enter the UTR/RRN before PMS posting. Android notification capture, notification-message parsing, automatic folio matching/posting and spoken payment announcements are not part of Aurelia.

Cash and bank transfer remain available for room folios and dining tickets. Cash/bank receipts require operator confirmation. Card/POS and external payment gateways are not enabled.

On first launch after this workspace change, `loadState()` checks the previous `aurelia_lodge_v2` browser record and maps its rooms, bookings, guest profiles, payments, dining orders, sales, settings and audit data into the uploaded workspace schema. The old key is retained; it is not deleted. If the previous data cannot be validated or migrated, writes are blocked and the recovery message is shown rather than silently starting with empty sample data.

The web build packages `assets/aurelia-upi.css`, the local QR engine and the Aurelia UPI module. No CDN chart, font or QR runtime is required.

## Identity, local operation, screen lock and cloud backup decisions

The following product decisions define the intended authentication, local-operation, screen-lock and cloud-backup experience. They are architectural requirements; their presence in this README does not claim that the native integrations are implemented or production-qualified.

### Operating modes and Google Sign-In

- Aurelia supports permanent **Local Mode** and optional **Google Sign-In**.
- The first-run welcome screen offers **Continue with Google** and **Use without login**.
- Google Sign-In is the only account-login method. Do not add email/password login, email verification, SMS OTP or recovery-key prompts to the Google login flow.
- Use Android Credential Manager for Google account selection. Present eligible accounts through Google's supported account picker; allow the user to choose or add another Google account through that flow.
- Validate the Google ID token with Firebase Authentication, then independently verify the authenticated UID's owner/property membership before granting cloud-linked owner access.
- An authenticated but unauthorized Google account must not silently create a new property or gain access to an existing property.
- Local Mode is not a trial or restricted demo. Core PMS operations use the same PMS engine and business rules in both modes and remain available offline.
- Keep Google account identity, Aurelia owner identity, tenant/property identity and device/installation identity separate.
- A Local Mode property may later be linked to an authorized Google owner from Settings. Linking must preserve the existing property ID, device identity and all local business records; it must not create a duplicate property or overwrite local data.
- Signing out of Google or losing cloud authorization must not delete or disable the local property and its locally available PMS operations.

### App screen lock

- The optional app-entry **Use Screen Lock** control is a separate UI requirement and is not wired by this native database-key change. The SQLCipher database itself requires Android device authentication at each new app process.
- When enabled, Aurelia uses Android's native device-credential authentication prompt (PIN, pattern or password, with supported biometric options where configured). Aurelia does not create, store or compare a separate copy of the device passcode.
- Authenticate when a new Aurelia app process starts after the previous process was killed while in the background.
- After one successful authentication, keep the app unlocked for the lifetime of that process. Do not prompt again for ordinary navigation, temporary backgrounding, notification-shade use, app switching or activity recreation while the process remains alive.
- A process restart requires authentication again when the feature is enabled.
- Use the device's currently configured screen-lock credential. Do not cache an old PIN, pattern or password.
- Device credential removal, Keystore key invalidation, biometric enrollment changes and authentication failures must be handled explicitly and fail safely without silently destroying or resetting property data.
- App screen lock is an app-entry/session control. Database encryption and database-key protection remain independent storage-security requirements; a screen-lock prompt alone does not make browser storage encrypted.

### Native SQLCipher key and workspace authority

- The Android native PMS path uses a random 256-bit SQLCipher DEK. The DEK is wrapped by an AES-256-GCM key held in Android Keystore and configured for per-use authentication with `BIOMETRIC_STRONG | DEVICE_CREDENTIAL`.
- The native unlock prompt uses AndroidX `BiometricPrompt`; it accepts the current Android device PIN, pattern or password and supported strong biometrics. Aurelia does not create or store an application PIN, passphrase, OTP or user-held recovery key.
- This auth-per-use CryptoObject combination requires Android 11 (API 30) or later. Unsupported Android versions and devices without a secure screen lock fail closed rather than falling back to an app-managed secret.
- The DEK is held only in native process memory after authentication. The SQLCipher repository closes on bridge/activity destruction, but the process-scoped DEK remains available across ordinary activity recreation; process death clears it and requires a new Android authentication. Explicit `lockDatabase()` clears it sooner.
- Existing legacy PIN/recovery envelopes or an existing SQLCipher database without the v2 device-auth envelope are detected and are not overwritten. They remain a migration/recovery gate; the new key is never silently substituted for an existing database key.
- The live native workspace is stored as a versioned `workspace/current` entity in SQLCipher. First migration stores the exact source snapshot and SHA-256 in the native legacy-backup and migration-snapshot tables, writes the canonical workspace, verifies read-back and SQLite/SQLCipher integrity, and promotes authority in one transaction. The browser source is retained; it is not deleted after migration. If the SQLCipher repository already contains UPI session, evidence, payment, refund or audit entities from an earlier app version, workspace migration preserves those rows and only rejects a pre-existing workspace entity; it does not require the entire entity table to be empty.
- After canonical cutover, all PMS saves go to SQLCipher with optimistic version checks and exact read-back verification. Browser storage fallback is disabled. If the native workspace disappears after a previous cutover, the app blocks automatic re-import from a potentially stale browser copy.

### User-selected backup storage (Android SAF)

- Local PMS operation and local encrypted backup/restore must remain available without Google Sign-In, internet access or a cloud account.
- Google Sign-In authenticates the owner; it does not grant access to a cloud account or to a backup folder.
- Immediately after successful Google Sign-In and owner/property authorization, launch the Android SAF folder picker so the user can choose a cloud-backup destination. Cloud backup is optional: selecting and validating a writable folder enables it; cancelling or declining keeps encrypted local backups active and must never block PMS access. Google identity and backup destination are independent states. A Local Mode user who links Google later in Settings follows the same flow.
- Allow launches Android's Storage Access Framework (SAF) folder picker. Search only the selected folder, retain its URI permission where Android/provider support allows, and verify read/write access before reporting setup success.
- Google Drive is supported through its installed DocumentsProvider exposed by Android SAF. Other document providers may also be selected if they support persistent read/write tree access and the required create/read/replace operations. This is not Drive REST API access or permission to enumerate the user's Drive.
- Do not add provider-specific OAuth adapters, Drive REST backup or proprietary OneDrive/Dropbox connectors. Provider choice remains through the Android SAF picker only; Aurelia must not enumerate or access accounts outside the user-selected tree.
- Encrypt archives before writing them. Never place plaintext PMS data, SQLCipher DEKs, backup keys or authentication tokens in the selected folder.
- Restore must authenticate archive integrity and ownership, match the exact Property ID, validate schema and financial consistency, stage the restored database, and preserve the existing workspace if any check fails.
- Background/scheduled backup is not guaranteed while the app is stopped unless a native scheduling design and supported-device tests prove that behavior.

### Required product flows

1. **First launch:** choose Local Mode or Google Sign-In.
2. **Google path:** select Google account → Firebase authentication → owner/property authorization → immediately open SAF folder picker → select and validate a provider folder to enable cloud backup, or cancel to continue with local backups → property registration → guided tour → Get Started.
3. **Local path:** select Local Mode → initialize device Backups folder automatically → property registration → guided tour → Get Started.
4. **Later account linking:** Settings → Account → Google Sign-In → immediately open the same SAF folder picker; preserve the existing local property and records.
5. **Later backup changes:** Settings → Backup & Storage → change the selected Drive folder or create/restore a verified backup. Local Mode continues to use the device Backups folder.

### Implementation and release gates

These decisions are not evidence that the features are already implemented. Before release, verify on supported physical Android devices:
- Offline Local Mode creation, restart and continued operation.
- Canonical SQLCipher-backed live reads/writes and safe legacy-data migration/rollback.
- Native screen-lock prompt, process-kill/relaunch behavior, temporary background behavior and device-credential-change failure cases.
- Google Credential Manager, Firebase token validation and owner/property authorization, including unauthorized-account denial.
- SAF folder selection, persisted URI permission, folder read/write verification, backup integrity and restore rollback.
- Explicit denial, permission revocation and provider-unavailable behavior without blocking local PMS operation.
- Encrypted backup upload, negative integrity cases, restore staging, financial reconciliation and rollback.

Until these gates pass, describe the relevant capability as planned or in progress, not production-ready.

### Google Drive API boundary

Aurelia uses the Android SAF document-provider interface for an owner-selected folder. Do not add Drive REST API calls, broad Drive OAuth scopes or a Drive-specific cloud-storage adapter. SAF folder access is scoped to the URI the owner grants; do not describe it as a workaround for a provider's API terms or as access to the whole account.

### First-launch onboarding and backup destination — current product decision

This section supersedes the earlier optional backup-discovery popup wording.

#### Access and storage selection

- First launch begins with **Local Mode** or **Google Sign-In**.
- Local Mode requires no Google account, internet connection, storage permission, SAF picker or special Android app access. Its automatic encrypted backup destination is the app-specific device directory returned by `Context.getExternalFilesDir(null)`, under `Backups/`; use private `filesDir/Backups` only if app-specific external storage is unavailable.
- After Google Sign-In succeeds, Aurelia immediately launches Android's Storage Access Framework folder picker. Selecting a folder from an available provider such as Google Drive enables optional cloud backup after URI permission persistence and read/write validation. Cancelling keeps local encrypted backups active; Google identity does not require a cloud destination.
- A Local Mode user who later signs in with Google from **Settings → Account** follows the same immediate SAF folder-selection flow. Existing property data and Property ID remain unchanged whether cloud backup is enabled or declined.
- Google authentication and SAF folder access are separate grants. SAF is not Drive OAuth and does not grant access to the whole Drive account. Do not request broad Drive OAuth scopes or use Drive REST API as a substitute.
- Cancelling or denying folder selection does not block the PMS. During initial access setup, offer retry or Local Mode. When linking Google from an existing Local Mode workspace, keep Local Mode active until the folder has been validated.
- Revalidate the persisted URI grant on startup. If it has been revoked or is unavailable, fall back safely to Local Mode and let the user reconnect Google.

#### Unified backup folder

All persistent backup artifacts belong under a single `Backups/` root in the selected destination:

```text
Backups/
├── Database/
├── GuestPhotos/
├── Documents/
├── Invoices/
└── Metadata/
```

- Device destination: `Android/data/com.aurelia.pms/files/Backups/` (resolved through Android APIs, never hardcoded).
- Google/SAF destination: create or use `Backups/` beneath the folder selected by the user.
- Database archives belong in `Backups/Database`; encrypted guest-photo files belong in `Backups/GuestPhotos`. Documents, invoices and metadata must remain within the same backup root when persisted as backup artifacts.
- The live SQLCipher database remains in private internal app storage. A SAF/cloud document provider is not a transactional database filesystem. The selected folder is the persistent backup destination, not the live database location.
- Encrypt backup data before writing, verify read-back/integrity, publish only verified archives, and retain the previous verified backup if a new one fails. Backup errors must not block bookings, checkout or other PMS operations.
- Local app-specific files are deleted on uninstall or clear app data. They are not independent disaster recovery. A user-selected external folder provides a separate copy.
- Guest-photo files are encrypted separately and synchronized into `Backups/GuestPhotos`; they are not yet part of one atomic database-plus-photo restore transaction. This remains a release qualification gate.
- Invoice/folio records are included in the SQLCipher database backup. PDF print/share outputs are generated by the UI and are not automatically archived into `Backups/Invoices` unless an explicit export workflow is added.
- Backup scheduling and restore must be qualified on physical devices, including process death, provider disconnection, revoked URI grants, low storage and rollback. Do not claim guaranteed background backup until native scheduling has been tested.
- Current backup-key protection is device-bound. Google Sign-In and a Drive folder grant do not recover that key on a replacement device. Cross-device restore remains blocked until an approved recovery design is implemented and tested; never claim that selecting Drive alone makes encrypted backups recoverable on a new phone.

#### Property setup, branding and currency

- After access/storage setup, collect and validate the required property details before the guided tour: property name, property type, owner/business name, primary contact number, street address, city/town, state/province, postal code and country.
- Email address is optional. Property logo is optional. If no property logo is supplied, use the official Aurelia PMS logo on the dashboard and invoices.
- Dining setup is optional. If the user does not configure a dining identity, its default name is **Aurelia Dinning**.
- Country selection automatically determines the property's ISO 4217 currency. India defaults to INR (₹). There is no separate manual currency picker. All monetary views use the configured property currency. Aurelia UPI remains INR-only; do not issue UPI intents for non-INR properties.
- Standard application brands are **Aurelia PMS**, **Aurelia Dinning** and **Aurelia UPI**.

#### Guided tour and empty workspace

- After property details are saved, show a guided tour explaining dashboard, rooms/rates, bookings/guests, folio/invoices, dining, payments, backup and settings.
- The user enters the operational dashboard only after tapping **Get Started**.
- A genuinely new property must start with no sample rooms, guests, bookings, dining orders, invoices, expenses, payments, audit transactions or revenue. All counters and revenue begin at zero. Do not insert demo business data.
- Preserve existing records and legacy migrations. The clean workspace rule applies only when no prior property workspace exists.
- No runtime or special permission prompts are shown during onboarding. Do not request location, broad storage access or `MANAGE_EXTERNAL_STORAGE`. Use app-specific storage and SAF only when the user explicitly selects an external backup folder.
- The Android manifest policy adds `tools:node="remove"` merge directives for location, camera, broad media/storage, contacts and unnecessary special app-access permissions so library manifests cannot silently reintroduce them. The final merged manifest must still be inspected during Android qualification.

## Final authentication, device unlock and data-protection decisions — 28 November 2026

This section is the authoritative product decision and supersedes earlier README wording that conflicts with it.

### Authentication policy

- Google Sign-In through Android Credential Manager is the only account-login method in Google Mode.
- Firebase Authentication validates the Google ID token; Aurelia then independently verifies owner/property membership. An authenticated but unauthorized Google account receives no property access and must not silently create a property.
- No Aurelia email/password login, email verification link, email OTP, SMS OTP, verification email/message, separate Aurelia password, recovery PIN, recovery passphrase or user-held recovery key.
- Local Mode remains permanent and available without Google Sign-In. It uses the same PMS business rules and must not be a restricted demo.
- Google identity, Aurelia owner identity, tenant/property identity and device/installation identity remain separate.

### Device screen-lock authorization

- After Google authentication and owner/property authorization, a device with an existing local encrypted property must request Android's genuine native device credential prompt before opening the database.
- Accept the device's configured PIN, pattern or password and supported biometric authenticators through AndroidX BiometricPrompt / Android Keystore. Do not create or store an Aurelia-specific passcode.
- Use an authentication-bound Android Keystore key to protect access to the random 256-bit SQLCipher DEK. The screen-lock credential is an authorization factor handled by Android; it is not the DEK and must never be copied into Aurelia storage.
- After successful authentication, make the database available only for the lifetime of the authenticated app process/session. Lock and clear in-memory key material on process termination and explicit lock. Do not re-prompt for ordinary navigation or temporary app switching while the same authorized process remains alive.
- If device authentication is unavailable, cancelled, fails, or the Keystore key is invalidated, keep the database locked and preserve the encrypted database. Never generate a replacement DEK for an existing database.
- Google Sign-In proves account control; it does not prove that a device belongs exclusively to that owner and does not, by itself, unlock a device-bound key.

### Storage and secret boundaries

- HTML and JavaScript are presentation/client code only. They must not be the canonical store for guest, booking, folio, payment, identity-document or other property business data.
- The target canonical store is native SQLCipher SQLite, accessed through a narrow validated Capacitor bridge. Browser storage may be used only for non-sensitive UI preferences or a deliberately temporary migration/cache layer; it must not remain the authority for business records after cutover.
- Keep the random 256-bit DEK protected by Android Keystore. Never expose it to WebView JavaScript, localStorage, HTML, logs, crash messages, analytics or exported files.
- A user-selected SAF provider folder is required when Google Mode is configured and optional for Local Mode. It is an encrypted backup destination, not live storage, and must never receive plaintext PMS data.
- Keep provider/API secrets out of HTML, JavaScript, APK resources and source control. Use server-side secret management for future backend credentials.
- Production errors shown to users must be generic, actionable and non-sensitive. Never expose stack traces, filesystem paths, SQL statements, tokens, keys, guest details, payment details or raw provider responses in popups. Redact sensitive values from logs and crash diagnostics.
- Keep R8/resource shrinking, release debuggable=false, WebView debugging disabled, restrictive WebView settings, reviewed CSP, dependency pinning and private/restricted repository access. Minification/obfuscation raises reverse-engineering cost but cannot make shipped app logic impossible to inspect.

### Backup and restore UX

The current first-launch and destination rules are defined in **First-launch onboarding and backup destination — current product decision** below. There is no optional Deny/Allow backup-discovery popup after Google Sign-In: successful Google authentication immediately leads to the SAF folder picker. If the picker is cancelled, retry or return to Local Mode.

### Replacement-device key recovery — selected design, not qualified

The selected no-Aurelia-server design uses a random 256-bit PRK carried by Google Block Store only when its end-to-end-encryption availability check succeeds. The PRK is not derived from Google identity. It wraps the SQLCipher DEK and per-backup Tink keyset with owner, Property ID and backup identity bound as authenticated data. Block Store data may be absent or cleared; if it cannot be retrieved and verified, restore fails closed. This design is not yet implemented end-to-end or qualified on replacement physical devices. Do not advertise cross-device restore as working, offer a user-held recovery PIN/passphrase/code, store plaintext keys beside ciphertext, derive keys from Google tokens, or silently generate a replacement key.

### Implementation status and release gates

The `fix/native-device-auth-sqlcipher-cutover` implementation branch contains the Android device-authenticated DEK path and the SQLCipher canonical workspace read/write and copy-first browser migration path. It is not yet merged into `main` or production-qualified. Existing legacy PIN/recovery envelopes and pre-existing SQLCipher databases are deliberately blocked from automatic key replacement pending a verified migration path. Google Credential Manager/Firebase owner authorization, encrypted SAF backup, cross-device key recovery and physical-device qualification remain separate release gates. Android Java source compilation is verified by the GitHub Actions native compile workflow; physical-device authentication, Keystore invalidation and lifecycle behavior have not been verified. No production-ready claim is permitted before those gates pass.


## Native storage, identity and backup qualification

The current isolated implementation is under review in draft PR #98. Do not treat the following candidate-branch work as merged into main until the PR is approved and merged.

### Implemented on the candidate branch

- Android SQLCipher is the canonical native PMS database after a verified, transactional migration from the existing browser workspace.
- A random 256-bit database DEK is protected by an Android Keystore auth-per-use key and the Android device credential/strong-biometric prompt. The DEK is not exposed to the WebView.
- A one-time migration path exists for legacy databases that still have a usable v1 biometric envelope: it rewraps the same DEK, opens the existing database and verifies integrity before retiring old envelopes.
- PMS domain entities and outbox records are projected from the SQLCipher workspace and synchronized after workspace saves. Financial ledger and audit history are append-only.
- The versioned workspace row in native SQLCipher is the canonical PMS record used by the live UI for reads and writes. Normalized domain entities and outbox rows are a secondary projection for migration/diagnostics; they do not override or independently authorize the workspace. A projection failure is surfaced as pending and retried, but never blocks a verified SQLCipher workspace save. Unwired experimental domain command/read helpers were removed rather than leaving a parallel, untested write path.
- The native SAF backup implementation uses Tink Streaming AEAD with an Android-Keystore-protected keyset to encrypt SQLCipher snapshots. The backup keyset and database key are device-bound: copying the archive to Drive or another SAF provider does **not** make it decryptable on a replacement phone. This is a same-device encrypted backup path, not portable cross-device recovery.
- The separate BACKUP-KEY-RECOVERY-CONTRACT document records an older Firebase + Cloud Run + Cloud KMS envelope prototype. It is not the native SAF implementation, is not deployed, conflicts with the no-central-key-service decision, and is not approved for release.

### Explicitly not yet operational

- Google Credential Manager and Firebase Authentication are wired in the Android native plugin. Google Mode resolves the verified Google provider subject and binds the installation's Property ID through the metadata-only Firestore owner registry.
- The account-wide one-active-property check is implemented with an atomic Firestore transaction and restrictive rules. Google Mode remains fail-closed until Cloud Firestore is enabled and the checked-in rules are deployed; Local Mode remains independent and offline-capable.
- Cross-device backup-key recovery is not yet implemented. The approved no-Aurelia-server direction is a random 256-bit recovery secret carried by Google Play services Block Store, only when its E2E-encryption availability check succeeds. Block Store is a byte carrier, not a global registry; see the recovery decision document for limits and release gates.
- Existing legacy databases that have only the old PIN/recovery envelope still require the original legacy unlock factor. No replacement key is generated and the old database is not overwritten.
- Physical-device qualification (biometric/device credential, process death, device credential change, restore and Keystore invalidation) is outstanding.
- Full PMS workflow and financial-ledger end-to-end qualification remains outstanding.

See [docs/SECURITY.md](docs/SECURITY.md) and [docs/BACKUP-KEY-RECOVERY-CONTRACT.md](docs/BACKUP-KEY-RECOVERY-CONTRACT.md) for the exact security boundaries and infrastructure contract.

### Candidate-branch verification

The latest candidate commit was verified with Node contract tests, web packaging, dependency audit and Android native Java compilation. These checks do not constitute a signed APK build, physical-device test, deployed Google/Firebase configuration or production backup service.


## Drive storage-full behavior

When the selected SAF provider reports a storage-quota exhaustion or write error, Aurelia keeps the PMS operational and retains the encrypted guest photo in private app storage; it marks photo synchronization as pending and reports the failure. A guest photo is encrypted with the device's Android Keystore key, copied to the selected Drive folder as ciphertext, and accepted only after a SHA-256 read-back check. It is never deleted merely because the provider upload failed.

The Drive-full warning remains until a subsequent verified backup or photo upload succeeds. SAF providers do not expose a universal quota API, so Aurelia detects explicit quota/full errors returned during provider writes; it cannot reliably predict remaining Drive quota before an upload. If the provider returns only a generic write failure, Aurelia reports a backup/upload failure without claiming that Drive is full.

The local fallback is the existing encrypted SQLCipher PMS database on the same device, not a second portable cloud backup. Android Keystore-protected database/photo keys remain device-bound. This behavior does not claim cross-device or post-uninstall recovery; that remains gated on a standards-based recovery mechanism that does not export or co-store a plaintext key.

## Google passwordless sign-in and single-property lifecycle — 30 November 2026

This section records the current product decision for Google Mode. It supersedes any earlier README wording that implies that one Google account can manage multiple active properties or that creating a new property permanently deletes the previous property's identity or backups.

### Account and property identity

- In Google Mode, the owner must complete Google Sign-In through the approved passwordless account-login flow before creating a new Google-owned property. Aurelia does not collect or create an Aurelia password.
- The authenticated Google account is the owner's account identity for the property. Bind the property to the verified Google identity (the stable Google account subject); show the associated Gmail address to the owner. Do not trust a manually typed email address as proof of identity.
- Aurelia's product target is one active property per Google account. The native Firestore owner registry uses an atomic transaction to create or resolve the active Property ID. This initial registry implementation does not yet implement property replacement; that remains blocked until the native per-property archive/swap workflow is complete.
- Each property has its own permanent, unique Property ID. Replacing the active property creates a new Property ID; it never reuses or mutates the previous Property ID.
- The previous property is archived and remains independently recoverable. "Delete old property" in the replacement confirmation means remove it from the active device workspace, not erase its property identity, cloud backup folder, backup generations or recovery metadata.
- Local Mode remains a separate offline mode and does not claim or create a Google-account-owned property.

### Sign-in and existing-property flow

1. The owner completes Google Sign-In.
2. Aurelia resolves the property already associated with that verified Google account.
3. If the existing property's local workspace is present and valid, open it after the required Android native device-credential authorization. Do not ask the owner to restore a backup when valid local property data is already available.
4. If local property data is missing on a replacement phone, do not promise restore merely because the SAF folder is available. The current backup key is device-bound; cross-device restore remains unavailable until the selected Block Store recovery design is implemented and physically qualified.
5. Do not show a generic restore prompt before Aurelia has identified the signed-in account and its associated property.

### Create New Property / replace active property

- Show **Create New Property** only after successful Google passwordless sign-in in Google Mode.
- The Firestore owner registry identifies the account's active Property ID. The current application does not expose property replacement; do not create or replace a Google-owned property until the native per-property archive/swap workflow is implemented.
- The confirmation action should clearly say that the old property will be removed from the active device workspace. Do not claim that its cloud identity or backups will be deleted.
- Require Android's native device-credential authentication (device PIN, pattern or password, with supported biometric authentication) before authorizing the replacement. This is the Android system credential prompt, not an Aurelia-created PIN or password.
- If authentication is cancelled or fails, cancel the replacement and leave the existing property active and unchanged.
- Preserve the old Property ID, authenticated property metadata, recovery metadata and all existing backup generations in the owner's previously selected storage location. Never delete the old Drive/SAF folder as part of property replacement.
- Archive the old local workspace safely. Do not destroy or overwrite it until the new workspace has been initialized and validated. If new-property initialization fails, the previous property must remain recoverable.
- Generate a new Property ID and initialize an independent SQLCipher workspace for the new property. Do not copy old bookings, guests, folios, payment history, settings or other business records into the new property.
- After the new property is initialized, ask the owner to select a **new SAF backup destination** for it. Explain: "Do not select the previous property's Aurelia backup folder."
- Create a new property-specific Aurelia folder beneath the selected parent folder where supported. Authenticate and inspect its manifest before accepting it. If the selected folder or its manifest belongs to the previous Property ID, reject it and ask the owner to select a different destination. A warning alone is not sufficient.
- Keep the old property and new property backup namespaces isolated. A restore must match the authenticated owner and the exact Property ID selected for recovery; it must never overwrite another property's workspace.

### Required user-facing warning

When an owner with an existing property chooses **Create New Property**, show a destructive-action confirmation similar to:

> **Replace the active property on this device?**
>
> The approved owner registry has identified your current active property. It will be archived on this device and a new, separate property will be created only after the replacement operation is authorized. Your old property's identity and existing backups in its selected storage folder will remain intact and recoverable.
>
> You will need to authenticate with your Android device lock before continuing. You must choose a different backup folder for the new property.

The final action should be explicit (for example, **Archive Old Property & Create New**). A cancel action must leave the current property untouched.

### Qualification requirements

Before this lifecycle is considered implemented or release-qualified, verify:

- Google Sign-In is required before Google Mode property creation; no Aurelia password is introduced.
- The metadata-only Firestore owner registry resolves one active Property ID per Google account. Archived-property replacement and recovery remain separate, unimplemented lifecycle work.
- Native device authentication is required for replacing an existing active property.
- Authentication cancellation, process death and initialization failure preserve the previous property.
- The new property receives a fresh Property ID and isolated SQLCipher workspace.
- The previous property's SAF backup folder and generations remain unchanged.
- Selecting the previous property's backup folder for the new property is detected and rejected by authenticated Property ID, not just by folder name.
- Restore discovers only backups matching the authenticated owner and explicitly selected Property ID.
- Cross-device restoration is not claimed until the approved PRK recovery mechanism is verified on a replacement device.

These are product and security requirements, not evidence that the complete lifecycle is already implemented or physically tested.


## Account-wide property uniqueness and cross-device recovery — engineering resolution

### Google owner/property registry

Google Mode uses a metadata-only Cloud Firestore document at
`aurelia_owner_registry/{Firebase UID}`. It binds the authenticated Firebase
account and verified Google provider subject to one active Property ID. The
registry stores no guest, booking, folio, payment, database-key or backup data.
Firestore rules permit an owner to read only their own document, deny collection
enumeration, and deny client-side update/deletion. Local Mode does not depend on
Firestore and remains available offline.

Before enabling Google Mode in a Firebase project, enable Cloud Firestore and
deploy the checked-in rules:

Before deployment, enable the default Cloud Firestore database in the Firebase project and add a GitHub Actions repository secret named `FIREBASE_SERVICE_ACCOUNT_AURELIA_PRODUCTION_763B7` containing a service-account JSON authorized to deploy Firestore rules. Then run **Actions → Deploy Firestore owner registry rules**, entering the exact confirmation value requested by the workflow. The workflow is manual-only and deploys rules, never an APK. Alternatively, an authorized local Firebase CLI session can run:

```sh
npx --yes firebase-tools@15.38.1 deploy --only firestore:rules --project aurelia-production-763b7 --non-interactive
```

The native app fails closed into Local Mode if the registry cannot be verified.
A cached matching registry record may be used offline after the account has
already been registered. A different Property ID on a replacement installation
is not silently adopted; cross-device database recovery remains a separate gate.
Property replacement is intentionally unavailable until the native per-property
archive/swap workflow can preserve the existing SQLCipher database.


The single-property lifecycle is a product requirement, but two platform constraints must be respected:

- **Account-wide uniqueness needs an authority.** Offline clients and SAF folders cannot coordinate a globally unique active-property pointer across concurrent devices. This branch implements a metadata-only Cloud Firestore owner registry for Google Mode. It stores only the verified Firebase UID, Google provider subject and active Property ID; it must not store PMS records, backup bytes, database keys or backup DEKs. The checked-in Firestore rules must be deployed before Google Mode can be used. Property replacement remains blocked until the native archive/swap operation is implemented.
- **Google Restore Credentials is not backup-key recovery.** It restores WebAuthn sign-in credentials and requires a relying-party server; it does not expose a private key for arbitrary backup ciphertext.

- **Google Block Store is a distinct candidate carrier for app-generated key material.** It can store a small byte array (key plus payload up to 1,024 bytes) and transfer it during supported Google cloud/device restore flows. The app must check `isEndToEndEncryptionAvailable()` and require `true` before relying on cloud recovery, store with cloud backup enabled, and verify retrieval. The API does not promise availability forever and data can be cleared. It is not a live registry and cannot serialize concurrent property creation across devices.

The selected recovery design uses a random 256-bit PRK in Block Store, never derived from Google identity. Per-backup SQLCipher DEKs and Tink Streaming AEAD keysets are wrapped by this PRK with AAD binding owner subject, Property ID, backup ID, format and algorithm. On a replacement phone, the app must verify the Google owner identity, recover the PRK, unwrap the archive keys, require native device-lock authentication to protect the restored DEK under the new phone's Keystore, and validate the staged SQLCipher database before promotion. If Block Store E2EE is unavailable or the secret is absent, fail closed; do not silently generate a new PRK or claim recovery. No Aurelia server, Cloud KMS, user-held recovery code or plaintext fallback is introduced.

See [the property lifecycle and recovery decision record](docs/PROPERTY-LIFECYCLE-AND-RECOVERY-DECISIONS.md) for the exact boundaries and release gates.


## Direct Bluetooth thermal receipts

Aurelia supports paired **Classic Bluetooth SPP ESC/POS** thermal printers using 58mm and 80mm receipt profiles. Pair the printer in Android Bluetooth settings, then open Settings → Printer & receipts → Configure Bluetooth printer. Direct thermal receipt printing uses the encrypted SQLCipher print queue; Android Print Service remains available for PDF/A4 output and other printer types.

The app requests **BLUETOOTH_CONNECT** (Nearby devices on Android 12+) and the legacy BLUETOOTH permission on Android 11 and below. It does not request Bluetooth scanning, advertising or location permission. See [docs/BLUETOOTH_PRINTING.md](docs/BLUETOOTH_PRINTING.md) for queue states, safe retry behavior and hardware qualification steps.

A successful transport result means receipt bytes were sent to the printer. It is not proof that paper physically emerged. Ambiguous/partial sends are marked UNKNOWN and are never automatically retried; an operator must inspect the printer and confirm no receipt was produced before retrying.
