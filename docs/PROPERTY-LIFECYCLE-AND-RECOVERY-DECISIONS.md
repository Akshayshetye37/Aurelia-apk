# Aurelia PMS — property lifecycle and encrypted recovery decisions

**Status:** The candidate branch implements the version-2 portable backup envelope and Google Block Store PRK path. Automated source contracts and Android compilation verify the implementation wiring; live Google cloud/device restore is not claimed as qualified.

## 1. Product constraints

- Local Mode remains a complete PMS and works without Google Sign-In, internet or cloud access.
- Google Mode is optional. Google identity authenticates the owner for backup recovery; it is not an encryption key and does not unlock the local SQLCipher database.
- The owner selects the SAF backup destination. Aurelia does not host PMS backup bytes.
- No Aurelia PIN, OTP, password, recovery passphrase or manually stored recovery code is introduced.
- No Aurelia-operated central backup-key escrow service or Firestore owner registry is part of the approved design.
- Property ID, tenant ID and installation ID are distinct. Property replacement remains disabled until its own crash-safe workflow is qualified.

## 2. Local property identity and authentication

- Android local PMS access is governed by the device-authenticated Android Keystore key protecting the SQLCipher DEK.
- Google Sign-In uses Android Credential Manager and Firebase Authentication. The native plugin returns the verified Google provider subject as identity metadata; ID/access/refresh tokens are not exposed to WebView state.
- Local Mode does not require Firebase, Google, internet, a SAF folder or a cloud registry.
- Google authentication does not unlock another device's live database. It authorizes access to a v2 backup only when the verified Google provider subject matches the archive's authenticated owner binding. Google Restore Credentials restores WebAuthn sign-in credentials; it does not expose a private key or arbitrary backup database-encryption key.
- No Firestore owner registry is implemented or required. The product does not claim one active property per Google account across multiple installations.

## 3. Backup formats

### Format v1 — device-bound compatibility

- Uses Tink Streaming AEAD with a keyset protected by the current device's Android Keystore.
- Remains recoverable only while the original installation's Keystore material is available.
- Local Mode defaults to v1 because no Google owner session or portable-recovery consent is required.

### Format v2 — optional portable recovery

- Portable recovery is enabled only when the owner explicitly chooses the Google backup destination and a persisted SAF folder URI is present. Google Sign-In by itself is insufficient.
- The native backup API defaults allowPortableRecovery to false. The UI's explicit Google destination choice is passed through the native bridge before Block Store can be used.
- The app generates a random 256-bit installation-scoped PRK. It is never derived from Google UID, email or OAuth tokens.
- The PRK is stored in Google Play services Block Store only when isEndToEndEncryptionAvailable() returns true. The entry requests cloud backup, is bounded by the Block Store size limit and is retrieved immediately for constant-time read-back verification.
- The PRK wraps the SQLCipher DEK and per-backup Tink keyset using derived encryption keys. Authenticated data binds owner hash, tenant ID, Property ID, installation/key ID, backup ID, format and purpose.
- Both local and SAF backup writers use the same format selection. Local Mode writes v1; Google Mode can write v2 only after explicit backup consent and successful Block Store setup.
- If Block Store E2EE is unavailable, the backup falls back to the device-bound v1 format. If Block Store reports an operational error after v2 was requested, the backup fails rather than silently downgrading.

## 4. Restore and recovery behavior

- A v1 archive is device-bound and cannot be decrypted on a replacement phone.
- A v2 archive requires the same authenticated Google owner and the original PRK record to be present through a supported Android restore flow.
- Restore unwraps the source SQLCipher DEK and Tink keyset, re-encrypts the database snapshot under the destination phone's Android Keystore-protected DEK, validates SQLCipher integrity and domain/financial consistency, and promotes the staged database through the durable restore journal.
- Property/tenant identity changes are committed with the database swap. Failure before the durable COMMITTED marker rolls back and reopens the previous repository.
- Missing or mismatched owner/PRK/property material fails closed. The app never generates a replacement key and implies that an old archive remains recoverable.
- “Portable recovery requested” means Block Store accepted and returned the key entry. It does not prove that Google cloud synchronization has completed or that a replacement device has received the entry.

## 5. Platform and account-wide limits

- Block Store is a recovery carrier, not a live account registry. It cannot enforce one active property across devices or prevent concurrent account-level replacement.
- Cross-device restore depends on the owner's Google account, Android backup/device-transfer settings, platform E2EE availability and Google-supported restore behavior. The key may be absent or cleared; absence is a hard restore failure.
- No Firestore owner registry, server-side membership lookup, Cloud KMS, central key escrow, plaintext DEK or token-derived key is part of the approved design.
- Email address is display metadata, not an ownership key. The authenticated Google provider subject is used for archive owner binding.
- Guest-photo archives are separately encrypted and are not yet part of one atomic database-plus-photo restore transaction.

## 6. Property replacement

Property replacement is not part of the current operational flow. Do not expose a destructive create-new/replace-active-property action until a local crash-safe archive/swap workflow is implemented and qualified. A new Property ID must never overwrite or silently inherit the previous property's records.

## 7. Current implementation and qualification status

Implemented in the candidate source:
- Credential Manager + Firebase Google identity.
- Device-authenticated SQLCipher access.
- Versioned v1/v2 backup envelope.
- Explicit-consent gate for portable recovery.
- Block Store E2EE check, PRK storage and read-back verification.
- Owner/property/tenant/installation/backup binding.
- Replacement-device DEK rewrap and transactional database/identity restore.
- Fail-closed handling for missing keys, wrong owner, mismatched property and corrupt archives.

Automated verification covers the source contracts and Android Java compilation. Live Google authentication, actual Block Store cloud/device transfer and replacement-device restore are not claimed as verified. Physical-device testing is intentionally outside the current work scope.

Legacy SQLCipher databases with old PIN/recovery-only envelopes or old database keys remain protected and blocked pending a separately reviewed data-preserving migration. They are never deleted or silently re-keyed.
