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

## 4. Cross-device recovery decision — Block Store selected

The user has previously accepted Google Play services Block Store as a candidate carrier, without introducing an Aurelia-operated key server or a user-held recovery secret. The detailed design is in docs/BLOCKSTORE-RECOVERY-ARCHITECTURE.md.

- Generate one random 256-bit Recovery Root Key per verified Firebase UID. Do not derive it from Google identity, email, tokens, phone number or device credentials.
- Keep the local RRK copy inside an Android Keystore AES-GCM envelope. Store only the RRK bytes (plus version) in Block Store; never store PMS data, backup bytes or SQLCipher contents there.
- Check isEndToEndEncryptionAvailable() before requesting cloud backup. Use separate cloud and D2D-only Block Store keys so a temporary E2EE-unavailable state cannot delete an existing cloud copy.
- Cloud backup is periodic; a successful storeBytes call is not proof that cloud sync completed. Recovery UI must report requested/pending, and lost-phone recovery remains conditional on actual Android backup/restore success.
- For each backup, use HKDF-SHA256 with purpose-separated info to wrap a fresh Tink Streaming AEAD keyset and the SQLCipher DEK separately with AES-256-GCM. Bind both envelopes to owner hash, Property ID, Backup ID, format and schema.
- On restore, verify the Firebase UID and Property ID, unwrap both keys, decrypt to staging, verify SQLCipher integrity, authenticate with Android device lock, rewrap the SQLCipher DEK with the new device Keystore, and atomically promote the database.
- If the Block Store RRK is missing, malformed or belongs to another owner, fail closed. Never generate a replacement key during restore.

Block Store does not guarantee cloud availability: E2EE must be available, cloud backup must be requested and synced, Android backup must be enabled, the app must be restored through a supported flow, and Google Play services must retain the record. If those conditions fail and the original phone is unavailable, lost-phone restore is unavailable. A trusted-device transfer remains a secondary option only while the original phone is present and unlocked.

Android Credential Manager Restore Credentials is not used as a data-key carrier. It restores a WebAuthn sign-in credential and does not expose a private key for arbitrary backup decryption.

## 5. One active property per Google account

“One active property per Google account” is a global account invariant, not a local UI preference.

It requires an authoritative owner/property registry that all Google Mode devices consult. SAF folders and backup manifests are user-controlled storage; they cannot prove ownership or serialize concurrent property creation across disconnected devices.

An online metadata-only registry would need to contain only the verified immutable Google UID, active Property ID, archived Property IDs, a monotonic version and idempotent replacement operation state. It must not contain guest records, bookings, folios, financial records, backup archives or encryption keys. Such a registry is still an online control-plane service. The current product constraint rejects an Aurelia-operated server, and no user-owned registry service has been approved.

Block Store can restore a snapshot of the active/archived Property IDs to a replacement phone, but it is not a live transactional registry. It cannot prevent two disconnected devices from concurrently creating properties. Therefore the application may enforce one active property per local installation and restore the last owner snapshot, but it must not claim strict global account-wide uniqueness across concurrent devices. Strict global enforcement remains a release blocker unless the user explicitly changes the no-server constraint and approves a metadata-only registry. Local Mode remains fully offline.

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
- Block Store RRK transport, dual key wrapping (Tink keyset + SQLCipher DEK), and a physically qualified lost-device restore path; otherwise explicitly disclose that lost-device restore is unavailable.
- An authoritative owner registry for global one-active-property enforcement, or a product change to per-installation uniqueness.
- Replacement interruption/process-death recovery at every journal phase.
- Old/new Property ID isolation and rejection of mismatched SAF manifests.
- Unauthorized owner, cross-property, tampered archive, replay, rollback and corrupt-ciphertext negative tests.
- Restore staging, SQLCipher integrity, financial ledger reconciliation and atomic local promotion.
- Physical Android tests; Java compilation and Node contract tests are not substitutes.

## 9. Current branch status

The feature branch contains a device-bound native backup implementation and a selected-but-not-yet-implemented Block Store RRK recovery design. Firebase Google Sign-In, Block Store RRK transport, SQLCipher DEK wrapping, portable restore, a trusted account-wide property registry and physical-device qualification are not complete. PR #98 must remain draft until the implementation and release gates pass.

The historical KMS prototype is retained only for audit context. See the BACKUP-KEY-RECOVERY-CONTRACT document; it is not approved for release.
