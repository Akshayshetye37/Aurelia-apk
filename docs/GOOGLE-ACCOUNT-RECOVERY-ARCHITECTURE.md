# Google-account-authorized recovery — Block Store decision

**Status:** Block Store is selected as the no-Aurelia-server recovery-key carrier for implementation. This is not yet implemented or device-qualified.

Google Sign-In authenticates the owner; it is not an encryption key. Android Keystore keys are device-bound. SAF transfers encrypted backup files, not Keystore keys. Android Credential Manager Restore Credentials is a WebAuthn app sign-in credential, not a general-purpose exportable key for arbitrary backup ciphertext.

## Selected recovery carrier

Use Google Play services Block Store to carry one random 256-bit Recovery Root Key (RRK) for the verified Firebase UID. Block Store supports small byte entries (documented maximum 1,024 bytes per key/value and 16 entries), device-to-device transfer and cloud backup when end-to-end encryption is available.

- Call isEndToEndEncryptionAvailable() before cloud publication. Request cloud backup only when it returns true.
- Use a separate D2D-only key when cloud E2EE is unavailable; never update the cloud key with shouldBackupToCloud=false, because this can remove the prior cloud copy on a later sync.
- Block Store cloud sync is periodic and the API does not confirm cloud completion. The UI must say requested/pending, not guaranteed/recovered.
- The RRK is generated randomly, protected locally by Android Keystore, and never derived from Google identity or device credentials.
- Per-backup Tink keysets and the SQLCipher DEK are separately wrapped using HKDF-SHA256 domain separation and AES-256-GCM. The archive binds owner hash, Property ID, Backup ID, schema and format version as authenticated data.
- The replacement device verifies the native Firebase owner, unwraps both keys, verifies the staged SQLCipher database, asks for Android device authentication, wraps the recovered DEK in the new device Keystore, then atomically promotes the database.

Block Store carries only the RRK, not PMS data or backup bytes. Backup files remain in the owner's SAF-selected storage. The implementation details and release gates are in docs/BLOCKSTORE-RECOVERY-ARCHITECTURE.md.

## Restore limitations

Lost-phone restore is conditional on Block Store cloud E2EE being available, cloud backup being requested and actually synced, Android/Google backup being enabled, the user restoring Aurelia through a supported Android restore flow, and Google Play services retaining the record. If any condition fails, the archive cannot be decrypted on the replacement phone; fail closed. A trusted-device transfer is a secondary route only while the original device is available and unlocked.

Restore Credentials may be evaluated for restoring sign-in only. It requires a WebAuthn relying-party server and returns an authentication assertion; it does not expose the private key needed to decrypt PMS backup data.

Official references:
- https://developer.android.com/identity/block-store
- https://developer.android.com/identity/sign-in/restore-credentials
- https://developer.android.com/privacy-and-security/keystore

## Account-wide one-property constraint

The current no-Aurelia-server requirement is preserved. Block Store can restore a property metadata snapshot on a replacement phone, but it is not a live transactional owner registry and cannot serialize simultaneous creation on disconnected devices. Until an online metadata-only registry is explicitly approved, Aurelia must not claim globally enforced one-active-property-per-Google-account across concurrent devices. Local Mode remains fully offline.

## Legacy KMS design

BACKUP-KEY-RECOVERY-CONTRACT.md remains rejected historical Firebase + Cloud Run + Cloud KMS work. Do not deploy or enable it.
