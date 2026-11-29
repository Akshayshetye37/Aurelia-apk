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

## Approved safety boundary

- Same-device encrypted restore may use the original installation's Android Keystore-protected Tink keyset while that key material remains valid.
- A trusted-device transfer may be implemented only when the original device is present, unlocked and explicitly approves a cryptographic transfer to the replacement device.
- If the original device is lost, destroyed, wiped or unavailable, recovery requires either an owner-held recovery factor or a trusted key-recovery service. If both are prohibited, lost-device restore is unavailable.
- Never derive keys from Google UID, email, ID/access/refresh tokens, phone number or device credential.
- Never put plaintext DEKs beside ciphertext or fall back to plaintext backups.
- Never silently generate a new key to make an old archive appear recoverable.

The exact trade-off and release gates are recorded in docs/PROPERTY-LIFECYCLE-AND-RECOVERY-DECISIONS.md.

## Owner/property authorization and account-wide uniqueness

Google authentication alone does not authorize a Property ID. A trusted owner/property registry is required to enforce one active property per Google account across multiple devices. Such a registry is a separate online metadata control plane; it must not store PMS records, backup bytes or encryption keys.

If no online registry is approved, the product can enforce one active property per installation only. Local Mode remains fully offline and must not depend on Google or the registry.

## Legacy KMS design

docs/BACKUP-KEY-RECOVERY-CONTRACT.md documents an older Firebase + Cloud Run + Cloud KMS prototype. It conflicts with the no-central-key-service direction and is not approved for release. It remains in the repository only as historical engineering context. The PR must remain draft until the owner selects an acceptable lost-device recovery constraint and account-wide registry policy.
