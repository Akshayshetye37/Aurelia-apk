# Google-account-authorized backup recovery

**Status:** Source implementation is present in PR #118. Automated contract tests and Android Java compilation verify the code path; actual Google cloud/device transfer is not claimed as qualified.

## 1. Google identity and owner binding

- Android Credential Manager presents the Google account picker.
- The native identity plugin exchanges the Google credential with Firebase Authentication and returns the verified Google provider subject plus display metadata.
- ID, access and refresh tokens are not returned to WebView state or used as key material. Google Restore Credentials restores WebAuthn sign-in credentials; it does not expose a private key or arbitrary backup database-encryption key.
- The portable backup manager hashes the authenticated Google provider subject and binds that owner hash into the authenticated v2 archive header and key derivation.
- Restore requires the same authenticated Google owner. A different Google account, wrong tenant/property, altered header or missing PRK fails closed.
- Google Sign-In does not unlock the local SQLCipher database. Android device authentication remains the local database gate.
- No Firestore owner registry or online owner-membership lookup is part of the approved product. One-active-property-per-Google-account enforcement is not claimed.

## 2. Explicit consent boundary

Google Sign-In alone must not create a Block Store record.

The native backup API defaults allowPortableRecovery to false. The UI passes true only when the owner has selected Google Mode and a persisted SAF backup folder exists. Local Mode, sign-in without folder selection, or declined cloud backup uses the device-bound v1 backup path and does not create/retrieve a Block Store PRK.

## 3. Block Store PRK implementation

- Generate a random 256-bit PRK per installation; never derive it from Google UID, email or OAuth tokens.
- Require isEndToEndEncryptionAvailable() before relying on cloud recovery.
- Store the PRK with cloud backup enabled and enforce the Block Store key-plus-payload size limit.
- Retrieve the entry immediately and compare the exact stored bytes in constant time before declaring portable recovery configured.
- Bind the Block Store record to the verified owner hash and installation/key ID.
- Derive separate wrapping keys for the SQLCipher DEK and Tink Streaming AEAD keyset. Authenticated data binds owner, tenant, Property ID, installation/key ID, backup ID, format and purpose.

## 4. Replacement-device restore

1. The owner signs into the same Google account through Credential Manager/Firebase Authentication.
2. Android/Google must restore the original Block Store entry through a supported cloud or device-to-device restore flow.
3. The app retrieves the PRK by the archive's authenticated installation/key ID and verifies owner binding.
4. It unwraps the source SQLCipher DEK and Tink keyset.
5. It re-encrypts the source database with the destination phone's Android Keystore-protected DEK, validates SQLCipher integrity and financial/domain consistency, and commits the database plus local identity through the durable restore journal.
6. If the PRK is absent, E2EE is unavailable, owner/property binding fails or integrity validation fails, the restore is rejected and the existing database is retained.

A portableRecovery result means Block Store accepted and returned the PRK during backup creation. It does not prove that cloud synchronization has finished or that another device has received the PRK. Do not promise recovery until the platform restore flow has actually delivered the entry.

## 5. Explicit non-goals and limitations

- Block Store is not a global owner/property registry.
- No one-active-property-per-Google-account, cross-device lockout or concurrent replacement guarantee is implemented.
- No Firestore, Cloud Run, Cloud KMS, central key escrow, plaintext key export, user-held recovery code or token-derived key is used.
- Local Mode remains fully operational without Google or network connectivity.
- Format v1 archives remain device-bound; only v2 archives created with explicit portable-recovery consent can use Block Store.
- Google cloud/device restore is platform-dependent and can fail if backup settings, E2EE, account state or Block Store data are unavailable.

See PORTABLE-BACKUP-RECOVERY.md for the native format and restore journal contract.
