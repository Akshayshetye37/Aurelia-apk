# Aurelia PMS — Block Store recovery architecture

**Decision status:** Selected for implementation; not yet implemented or release-qualified.

**Product boundary:** No Aurelia-hosted backup repository and no Aurelia-operated backup-key/KMS service. Backup files remain in the owner's SAF-selected storage provider. Google Play services Block Store is evaluated only as a small encrypted carrier for recovery key material.

## 1. Why Block Store

Google Play services Block Store stores small app-owned byte records and can transfer them during Android device-to-device or cloud restore. The current documented limits are 16 entries and 1,024 bytes for the combined key and value. It is intended for small credentials/tokens, not PMS records or backup archives.

Before requesting cloud backup, the app must call isEndToEndEncryptionAvailable(). Cloud backup is requested only when this returns true. The documented E2EE prerequisites include Android 9 or later and a secure device screen lock. If E2EE is unavailable, a separate D2D-only entry may be stored; never overwrite the cloud entry with setShouldBackupToCloud(false), because doing so can remove its cloud copy on a later sync.

Block Store cloud writes are periodic and the store API does not prove that a cloud sync completed. The app must report **cloud backup requested/pending**, not claim that a recovery key is safely present in Google's cloud. Restore depends on the user's Android/Google backup and restore settings, Google account transfer, supported device/OEM restore flow and the app being restored. This must be tested on physical devices.

Official references:
- https://developer.android.com/identity/block-store
- https://developers.google.com/android/reference/com/google/android/gms/auth/blockstore/BlockstoreClient

## 2. Key hierarchy and backup envelope

1. After verified Google sign-in, generate one random 256-bit Recovery Root Key (RRK) for that Google owner. Never derive it from the Google UID, Gmail address, ID token, OAuth token, phone number or Android device credential.
2. Store a local copy only as an AES-256-GCM envelope protected by an Android Keystore key. The RRK is available to native backup code only after the SQLCipher workspace has been unlocked with Android's device credential.
3. Store the RRK as a small Block Store byte record under an opaque key derived from SHA-256 of the verified Firebase UID. The payload contains only a version and the 32-byte RRK. Do not store guest data, bookings, folios, backup bytes, email addresses or database contents in Block Store.
4. Use HKDF-SHA256 with distinct, domain-separated info values to derive independent wrapping keys for the per-backup Tink Streaming AEAD keyset and the SQLCipher database DEK. Bind the derivation and AES-256-GCM AAD to the app identifier, format version, verified owner hash, immutable Property ID, Backup ID and database schema version.
5. Generate a fresh Tink Streaming AEAD keyset for each backup. Wrap that keyset and the SQLCipher DEK with their separate derived keys. Put only the wrapped values and authenticated metadata in the backup header; never write either raw key into the SAF archive.
6. The streaming ciphertext authenticates the complete header as associated data. Restore must verify the owner hash and Property ID, unwrap both keys, decrypt into a private staging file, verify SQLCipher integrity and financial-ledger invariants, require native Android device authentication, rewrap the recovered SQLCipher DEK under the replacement device's Keystore, and only then atomically promote the restored database.

This corrects a critical gap in the current native backup implementation: transporting only the Tink keyset is insufficient because the SQLCipher database inside the archive is itself encrypted with a separate device-bound DEK. Both keys must be recoverable.

## 3. Block Store publication policy

- Use separate Block Store keys for cloud-enabled and D2D-only records. This prevents a device that temporarily loses E2EE capability from overwriting a previously cloud-backed record with shouldBackupToCloud=false.
- If E2EE is available, store the RRK under the cloud key with shouldBackupToCloud(true). Report that cloud sync was requested, not confirmed.
- If E2EE is unavailable, store under the D2D-only key with cloud backup disabled. Report that lost-phone cloud recovery is unavailable on this device.
- On restore, try the cloud key first and then the D2D-only key. Validate payload version and exact length. A missing, malformed or owner-mismatched RRK is a hard failure for that archive; never generate a replacement key and never fall back to plaintext.
- Never overwrite an existing different RRK for the same owner. A key mismatch is a security incident and must fail closed.
- Block Store may clear app data after user actions; the RRK is not guaranteed to exist indefinitely. A missing key means the corresponding archive is unrecoverable under this design.

## 4. Lost-phone behavior and limits

If Block Store cloud E2EE was available, the app requested cloud backup, Google completed its periodic backup, and the user restores Aurelia through a supported Android restore flow with the same Google account, the RRK may be restored to the new device. The app then verifies Google/Firebase owner identity and uses the RRK to unwrap the archive's Tink keyset and SQLCipher DEK.

If the user disabled Android backup, cloud E2EE was unavailable, the cloud sync did not complete, the user skipped app restore, Google Play services cleared the record, or the device/OEM does not support the restore path, lost-phone recovery cannot be promised. A trusted-device transfer can be a secondary path while the original device is available and unlocked. If neither carrier is available, restore fails closed.

No cloud key service is introduced. No recovery PIN, OTP, password, passphrase or manually retained recovery code is introduced.

## 5. Single-property enforcement

A Block Store property record can carry a restored snapshot of the active Property ID and archived Property IDs. It is not a live, strongly consistent registry: cloud writes are periodic and two disconnected devices can independently create properties before either receives the other's state.

The user's existing no-Aurelia-server constraint is preserved. Therefore the app may enforce one active property within a local installation and restore the owner's last Block Store property snapshot on a replacement device, but **must not claim a globally enforced one-active-property-per-Google-account invariant across concurrent devices**. Strict account-wide uniqueness requires an authoritative online metadata registry with transactional compare-and-set; that would be a separate online control-plane service and is not approved by the current no-server decision. Do not implement or deploy it without explicit approval.

## 6. Release gates

- Firebase Google Sign-In must be wired through Credential Manager and Firebase Authentication; the UID used for RRK scoping must come from the verified native Firebase user, never JavaScript input.
- The native RRK manager must use Android Keystore locally and Block Store for transport, with separate cloud/D2D keys and strict 1,024-byte/16-entry limits.
- New backup format must wrap both the Tink keyset and SQLCipher DEK with domain-separated HKDF/AES-GCM envelopes and authenticated owner/property/backup metadata.
- Replacement-device restore must stage and verify before device-authenticated DEK import and atomic database promotion. Process death and failure at every phase must preserve the old database.
- Test same-device restore, app reinstall, D2D transfer, cloud restore after device reset, missing Block Store record, E2EE unavailable, Google account mismatch, Property ID mismatch, corrupted RRK, tampered wrapped DEK, tampered keyset, truncated stream, Keystore invalidation and rollback on physical devices.
- Report Block Store cloud state as pending/requested until an actual supported restore test proves it. No source/CI-only check is sufficient for release qualification.
