# Google-account-authorized recovery — current platform decision

**Status:** The original requirement is not achievable as stated for a lost-original-device scenario. This document supersedes the earlier proposal to implement a generic owner-controlled recovery envelope without specifying how a replacement device obtains its secret.

The product wants the owner to sign in with the same Google account, select an encrypted SAF backup and restore it without an Aurelia PIN, OTP, password, passphrase, manual recovery code or Aurelia-operated key service.

Google Sign-In authenticates the owner; it does not provide an encryption key. Android Keystore keys are non-exportable and device-bound. SAF moves encrypted files, not Keystore keys.

## Restore Credentials evaluation

Android Credential Manager Restore Credentials was evaluated against the requirement. It is a WebAuthn-based app sign-in restoration mechanism, not an application data-encryption-key export mechanism.

- Android/Google may transfer the Restore Credential through end-to-end encrypted Android cloud backup or device-to-device setup.
- Cloud transfer requires Google account sign-in, Android data backup enabled and device E2EE (such as a screen lock). If cloud E2EE is unavailable, the documented isCloudBackupEnabled=false fallback is device-to-device only.
- The feature requires a WebAuthn relying-party server to issue creation/authentication challenges and verify/store the public credential.
- The app receives registration/authentication response JSON. It does not receive the credential's private key, a generic Google-held encryption key or the SQLCipher/backup DEK.

Therefore Restore Credentials may be considered for restoring app sign-in, but **must not** be used or described as the backup DEK recovery solution.

Official references:
- https://developer.android.com/identity/sign-in/restore-credentials
- https://developer.android.com/identity/sign-in/restore-credentials-implementation
- https://developer.android.com/privacy-and-security/keystore

## Selected no-Aurelia-server recovery direction: Google Block Store

Google Block Store is distinct from Credential Manager Restore Credentials. Block Store stores app-supplied byte arrays (up to 1,024 bytes for the key plus payload) and can transfer them during supported Google cloud/device restore flows. Its API exposes `isEndToEndEncryptionAvailable()`; the app must require `true` before relying on cloud recovery and set `shouldBackupToCloud=true`. Block Store data may be cleared and is not guaranteed to be present on every replacement device.

The selected design is:

1. After successful Google owner authentication, generate a cryptographically random 256-bit PRK. Never derive it from Google UID, email or ID/access/refresh tokens.
2. Store the PRK in a versioned Block Store entry, with cloud backup enabled; retrieve it immediately and constant-time verify the exact bytes before declaring recovery configured.
3. Wrap each backup's SQLCipher DEK and Tink Streaming AEAD keyset using the PRK. Bind envelopes with authenticated data containing verified owner subject, Property ID, backup ID, format version and algorithm.
4. On a replacement phone, verify the Google owner identity, retrieve the PRK from Block Store, unwrap the old SQLCipher DEK, require native device-lock authentication and rewrap the DEK under the new phone's Android Keystore key. Restore to a private staging file, verify SQLCipher and domain/financial integrity, then promote atomically.
5. If Block Store E2EE is unavailable or the key is missing, fail closed and state that this archive cannot be recovered on this device. Do not create a new key and imply old backups remain usable. An optional printed recovery code may be offered, but it is not a login factor.

Block Store is a recovery carrier, **not** a live account registry. It cannot enforce one active property across simultaneously active devices or concurrent replacement requests. No Aurelia server, Cloud KMS, plaintext DEK or token-derived key is part of this design.

## Approved safety boundary

- Same-device restore may continue to use the current device-bound keyset until the PRK-wrapped archive format is implemented and migrated.
- Lost-original-device recovery is a target of the Block Store design, but remains unimplemented and unqualified until real Google restore flows pass physical-device testing.
- Never put plaintext DEKs beside ciphertext or fall back to plaintext backups.
- Never silently generate a new key to make an old archive appear recoverable.

The exact trade-off and release gates are recorded in docs/PROPERTY-LIFECYCLE-AND-RECOVERY-DECISIONS.md.

## Owner/property authorization and account-wide uniqueness

Google authentication alone does not authorize a Property ID. A trusted owner/property registry is required to enforce one active property per Google account across multiple devices. Such a registry is a separate online metadata control plane; it must not store PMS records, backup bytes or encryption keys.

If no online registry is approved, the product can enforce one active property per installation only. Local Mode remains fully offline and must not depend on Google or the registry.

## Legacy KMS design

docs/BACKUP-KEY-RECOVERY-CONTRACT.md documents an older Firebase + Cloud Run + Cloud KMS prototype. It conflicts with the no-central-key-service direction and is not approved for release. It remains in the repository only as historical engineering context. The PR must remain draft until the owner selects an acceptable lost-device recovery constraint and account-wide registry policy.
