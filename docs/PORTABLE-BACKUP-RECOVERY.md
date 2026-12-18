# Aurelia PMS portable encrypted backup recovery

## Format and key hierarchy

New portable backups use archive format **v2**. Legacy format v1 remains readable, but is still device-bound to its original Android Keystore keyset and SQLCipher DEK.

For v2:

1. The app requires an authenticated Firebase user with a linked `google.com` provider.
2. It generates a random 256-bit recovery key (PRK) per app installation. The installation ID is carried in the authenticated archive header.
3. The PRK is stored as a small record in Google Play services **Block Store** with cloud backup enabled, only when `isEndToEndEncryptionAvailable()` reports true.
4. A fresh Tink Streaming AEAD keyset is generated for each archive. The keyset and the source SQLCipher database DEK are wrapped independently with HKDF-SHA-256-derived AES-256-GCM keys.
5. The archive header contains the Google-owner hash, installation key ID, tenant ID, property ID, wrapped Tink keyset and wrapped SQLCipher DEK. It never contains the PRK, Google UID, email, OAuth token or plaintext database key.
6. Header and wrapping AAD bind the material to archive ID, owner, tenant, property and purpose.

The Block Store lookup key is derived from the full Firebase Google-owner hash plus a hash of the installation ID. Per-archive HKDF salt and authenticated data additionally bind the owner hash, installation ID, tenant ID, property ID, archive ID and wrapping purpose. The record is versioned and read back after storage. Key/value size is checked against the Block Store entry limit. Block Store has a finite per-app entry allowance (currently 16), so this design supports up to 16 installation recovery keys per Google account. Capacity errors fail the portable-key operation and never evict older recovery keys. This avoids concurrent devices overwriting a shared owner-level PRK.

## PRK loss and replacement protection

The app stores only a SHA-256 fingerprint of each provisioned installation PRK in private local preferences. If the matching Block Store record later disappears while that fingerprint remains, Aurelia does not mint a new PRK under the same installation ID. A new backup can continue as device-bound format v1; existing portable archives remain marked unrecoverable until the original PRK is returned by the supported Android restore flow. A mismatched PRK is rejected before it can be used to wrap another archive.

## Replacement-device restore

1. The user must sign in with the same Firebase-linked Google account used when the backup was created, and the Google account used by Android's device/cloud backup must also be transferred so the matching Block Store data arrives on the replacement device. The app binds the Firebase Google provider UID into the archive and fails closed if either owner binding or Block Store retrieval does not match.
2. The app validates the owner hash and retrieves the PRK for the exact tenant/property pair.
3. It retrieves the PRK for the archive's installation key ID, then unwraps the Tink keyset and source SQLCipher DEK and authenticates/decrypts the archive into an app-private staging file.
4. SQLCipher exports that snapshot into a second app-private file encrypted with the replacement device's existing DEK. The source DEK is never installed on the replacement device.
5. The restore journal couples the database swap with the encrypted local identity envelope. It preserves tenant/property IDs while retaining or creating device-local installation/device IDs. PREPARED and VALIDATED states roll both database and identity back; only COMMITTED keeps both new values.
6. The normal SQLCipher integrity verification and restore-journal finalization still run.

A wrong Google owner, tenant, property, missing PRK, invalid key envelope, corrupt archive or failed SQLCipher re-key is rejected before the database commit. Pending/retry/in-flight/conflicted outbox rows are not pruned to make restore fit.

## Fallback and operational constraints

- If the user is not signed in with Google, Google Play services/Block Store is unavailable, or Block Store cloud end-to-end encryption is unavailable, the app can still create a **v1 device-bound** backup. The native UI labels it as device-bound.
- A v2 backup result means Block Store accepted and verified the installation-scoped PRK record and cloud backup was requested. It does **not** prove Google cloud sync has completed. The UI therefore says **“Portable recovery requested (Android restore required)”**. Do not wipe or retire the source device until the Google backup/restore cycle has completed.
- A v2 restore requires the original Firebase Google owner and the matching Block Store record. If Google cloud sync has not delivered that record, restore fails closed; it does not generate a replacement PRK.
- Existing v1 backups are not migrated automatically and remain device-bound.
- The installed database always uses the replacement device's local SQLCipher DEK. No schema-version bump is introduced.

## Android restore-flow requirements

Block Store is not an immediately available cloud vault. Setting `shouldBackupToCloud=true` requests periodic cloud backup; it does not prove that the record has reached Google's cloud. On the source device, keep the device screen lock enabled, ensure Android Backup is enabled, and wait for the backup to complete. The user can manually request a backup from **Settings → Google → Backup → Back up now** and verify the Block Store cloud-sync success in device logs.

On the replacement device, the user must include Aurelia in a supported Android cloud-restore or device-to-device restore flow. Merely installing Aurelia and signing into Google on an already-configured device may not transfer the Block Store record. Samsung devices may support starting the transfer later through Smart Switch; other devices generally require the supported setup restore flow.

Google Play services checks both the app package name and signing certificate. Both devices must run the same package and signing identity. Google's documented cloud-restore test flow requires the app to be available through Google Play; a sideloaded debug APK alone does not qualify as proof of cloud restore. The debug APK can be used for same-build installation checks, but production qualification must use the intended Play-distributed signing identity.

End-to-end encryption requires Android 9 or later and a device screen lock. For cloud restore, Pixel targets support Android 9 or later; other manufacturers' targets require Android 12 or later. A restore key is transferred only when the user participates in a supported restore flow.

## Required qualification

Automated contract tests and Android Java compilation can verify wiring and compile-time API use, but cannot prove Google Block Store cloud transfer or Android Keystore behavior across physical devices. Before calling this feature production-qualified, run a two-device test with the same app signing identity and Google account:

- Create a v2 backup on Device A and wait for Google Block Store cloud sync.
- Install the same signed build on Device B, sign in to the same Google account and restore.
- Verify tenant/property identity preservation, new device identity, SQLCipher integrity and restored business data.
- Verify wrong-account, wrong-property, missing-PRK and corrupted-archive rejection.
- Verify interrupted restore rolls back both database and identity.
- Verify pending, retry, in-flight and conflicted outbox events survive unchanged.

No physical-device qualification is claimed until this test is performed.


## Recovery dependency

No independent recovery passphrase or manual key export is provided. If the original Firebase Google account or its Block Store backup data is lost, v2 recovery fails closed; existing v1 backups remain device-bound.
