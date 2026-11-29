# Aurelia PMS — property lifecycle and encrypted recovery decisions

**Status:** Architecture resolution based on the current repository and official Android platform guarantees. This document does not claim the described capabilities are implemented or device-qualified.

## 1. Product constraints

The intended product requirements are:

- Local Mode remains a complete PMS and works without Google Sign-In, internet or cloud access.
- Google Mode uses Google Sign-In; Google identity is not an encryption key.
- The owner uses their own SAF-selected storage provider for backup files. Aurelia does not host PMS backup data.
- No Aurelia PIN, OTP, password, recovery passphrase or manually stored recovery code is introduced.
- No Aurelia-operated central backup-key escrow service is part of the approved design.
- Each property has a permanent Property ID. The previous property is archived, not destroyed, when a replacement property is created.

These constraints are individually understandable, but they do not make every desired cross-device or account-wide guarantee technically possible.

## 2. What the current native backup code actually does

The candidate branch's native backup path:

- Exports a SQLCipher database snapshot and encrypts it using Tink Streaming AEAD.
- Protects the Tink keyset with Android Keystore.
- Writes the encrypted archive through the owner-selected SAF tree and verifies the stored data.
- Uses device-bound key material. The archive file can be copied to another phone, but the other phone does not possess the original Keystore keyset.

Therefore this is an **encrypted same-device backup copy**, not a portable cross-device backup. SAF grants file access; it does not transfer Android Keystore keys. If the app is uninstalled, the phone is replaced, or the Keystore key is invalidated, the copied archive may be impossible to decrypt.

Do not advertise the current path as replacement-phone restore, post-uninstall recovery or portable cloud backup. Do not write a plaintext key beside the archive or silently create a replacement key.

## 3. Google Restore Credentials: evaluated, not a DEK recovery mechanism

Android Credential Manager Restore Credentials is a real platform feature, but its purpose is restoring app authentication:

- It creates a WebAuthn restore credential after the app has authenticated the owner.
- Google Play services can transfer the credential using end-to-end encrypted Android cloud backup or device-to-device setup.
- Cloud restoration requires the owner to be signed in to a Google account, Android data backup to be enabled, and device end-to-end encryption such as a screen lock. If cloud E2EE is unavailable, the documented fallback with cloud backup disabled supports device-to-device transfer only; it does not provide cloud restore.
- The feature requires a WebAuthn relying-party server. The app obtains creation options from that server and sends the registration response back for verification/storage. On a new device it obtains a challenge, retrieves the RestoreCredential and sends the authentication assertion to the server for verification.
- The client receives WebAuthn registration/authentication JSON. It does **not** receive an exportable private key or a general-purpose Google account encryption key.

Consequently Restore Credentials may be evaluated for restoring the user's sign-in session, but it cannot be used as the key-encryption key for an arbitrary SQLCipher or SAF backup DEK. It does not remove the need for a separately approved data-key recovery mechanism.

Official platform references:
- [About Restore Credentials](https://developer.android.com/identity/sign-in/restore-credentials)
- [Implement Restore Credentials](https://developer.android.com/identity/sign-in/restore-credentials-implementation)
- [Android Keystore system](https://developer.android.com/privacy-and-security/keystore)
- [Sign in with Google using Credential Manager](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation)

## 4. Cross-device recovery decision

Google identity authenticates the account; the replacement phone's Keystore is a different device key; SAF moves ciphertext, not the original key. Credential Manager Restore Credentials is for WebAuthn sign-in and does not expose an arbitrary app data key. Google Block Store is a separate app-data carrier and can carry an app-generated PRK without an Aurelia server.

The selected implementation target is a random 256-bit PRK stored in Block Store only when `isEndToEndEncryptionAvailable()` is true. Set cloud backup enabled, keep key+payload within 1,024 bytes, verify the stored bytes, and bind wrapped SQLCipher DEKs and per-backup Tink keysets to owner subject, Property ID, backup ID, format and algorithm with AAD. Missing/cleared Block Store data fails closed. Block Store transfer is dependent on Google's supported restore flow and is not guaranteed on every device. This path is selected but not implemented or physically qualified yet.

The safe supported paths are:

### A. Same-device restore

Allow restore while the original installation and its Keystore key material remain intact. Treat this as same-device recovery only.

### B. Trusted-device transfer

A no-central-key-service transfer can be designed when the original phone is present, unlocked and explicitly approves the new device. The implementation must use authenticated device pairing, ephemeral key agreement, transcript/property/backup binding, replay protection, user confirmation and atomic staging. This path does not cover a lost, destroyed, wiped or unavailable original phone.

### C. Lost-original-device recovery

If the product must recover after loss of the original phone, one constraint must change:

- The owner accepts and securely retains a high-entropy recovery secret; or
- The owner explicitly authorizes a recovery service that can release/unwrap the backup key after strong owner authentication (this is a key-recovery service even if the backup bytes remain in the owner's Drive); or
- Aurelia operates such a service, which is not the current approved product direction.

If Block Store E2EE is unavailable or the recovery entry is missing, lost-device cross-device restore is unavailable for that archive. The app must say so before backup is relied upon and must fail closed. Do not derive keys from Google UID, email, ID tokens, OAuth tokens, phone numbers or device credentials.

## 5. One active property per Google account

“One active property per Google account” is a global account invariant, not a local UI preference.

It requires an authoritative owner/property registry that all Google Mode devices consult. SAF folders and backup manifests are user-controlled storage; they cannot prove ownership or serialize concurrent property creation across disconnected devices.

If the product approves an online metadata-only registry, it should contain only:
- Verified immutable Google subject/UID.
- Current active Property ID.
- Archived Property IDs and lifecycle state.
- Monotonic registry version and idempotent replacement operation ID/state.

It must not contain guest records, bookings, folios, financial records, backup archives, SQLCipher DEKs or backup DEKs. A Firestore/Firebase-backed registry is one possible implementation, but it is still an online control-plane service and must be explicitly approved, secured with server-enforced ownership rules and transaction/CAS semantics, and independently tested.

If no online registry is permitted, the product owner must explicitly revise the guarantee to **one active property per installation/device**. Do not claim that one Google account is globally restricted to one property. Until either the registry is available or that narrower product rule is approved, Google Mode property creation/replacement must fail closed. Local Mode remains usable offline.

## 6. Crash-safe property replacement

Property replacement must be a durable, idempotent state machine, not a sequence of destructive UI actions:

1. Authenticate the Google subject and resolve the current property from the trusted registry (if account-wide enforcement is approved).
2. Require Android native device authentication.
3. Reserve a replacement operation with an idempotency ID and expected registry version.
4. Snapshot/archive the old SQLCipher workspace and verify its identity, integrity and archive metadata.
5. Create a new Property ID and initialize a separate staged SQLCipher database. Do not copy old business records.
6. Verify the new database, schema, property identity and required invariants.
7. Atomically switch the local active-database pointer using a durable journal.
8. Finalize the registry transition using compare-and-set. If the process dies or the registry is unavailable, resume or roll back from the journal; never delete the old archive.
9. Require a new SAF destination for the new Property ID. Inspect authenticated manifest identity and reject the old property's backup namespace.
10. Keep archived property identity and backup generations immutable and independently discoverable.

A remote registry transaction and a local SQLCipher transaction cannot be one ACID transaction. Use a recoverable saga with idempotent operation IDs, explicit pending/committed states and reconciliation. Do not claim cross-system atomicity.

## 7. Identity and key separation

- Google subject/UID authenticates an account; email is display metadata, not proof.
- Firebase Authentication validates the Google identity; it does not by itself authorize a particular Property ID.
- Owner/property authorization must come from the trusted registry or an independently verifiable owner authorization protocol.
- Property ID is immutable and unique; it is not a secret.
- Device/installation identity, Android Keystore key, SQLCipher DEK and per-backup DEK are distinct.
- No Google token, email, UID, device credential or SAF URI is a key-derivation input.
- Local Mode must never depend on Firebase, network connectivity or a cloud registry.

## 8. Release gates

Do not mark the following complete until verified:

- Native same-device backup/restore on supported physical devices, including Keystore invalidation and app reinstall behavior.
- A reviewed and tested trusted-device transfer protocol, if selected.
- A user-approved recovery design for lost-original-device recovery, or an explicit product limitation that lost-device restore is unavailable.
- An authoritative owner registry for global one-active-property enforcement, or a product change to per-installation uniqueness.
- Replacement interruption/process-death recovery at every journal phase.
- Old/new Property ID isolation and rejection of mismatched SAF manifests.
- Unauthorized owner, cross-property, tampered archive, replay, rollback and corrupt-ciphertext negative tests.
- Restore staging, SQLCipher integrity, financial ledger reconciliation and atomic local promotion.
- Physical Android tests; Java compilation and Node contract tests are not substitutes.

## 9. Current branch status

The feature branch contains native backup/key-management templates and documentation for a separate server-wrapped KMS prototype. The native template path is device-bound. Google Credential Manager/Firebase owner authorization, a trusted account-wide property registry, a portable key-transfer/recovery protocol and physical-device qualification are not complete. PR #98 must remain draft until the selected product constraints and release gates are resolved.

The historical KMS prototype is retained only for audit context. See the BACKUP-KEY-RECOVERY-CONTRACT document; it is not approved for release.
