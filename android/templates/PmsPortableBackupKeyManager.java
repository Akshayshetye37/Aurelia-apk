package com.aurelia.pms;

import android.content.Context;
import android.content.SharedPreferences;
import com.google.android.gms.auth.blockstore.Blockstore;
import com.google.android.gms.auth.blockstore.BlockstoreClient;
import com.google.android.gms.auth.blockstore.RetrieveBytesRequest;
import com.google.android.gms.auth.blockstore.RetrieveBytesResponse;
import com.google.android.gms.auth.blockstore.StoreBytesData;
import com.google.android.gms.tasks.Tasks;
import com.google.crypto.tink.Aead;
import com.google.crypto.tink.KeysetHandle;
import com.google.crypto.tink.StreamingAead;
import com.google.crypto.tink.TinkJsonProtoKeysetFormat;
import com.google.crypto.tink.streamingaead.StreamingAeadConfig;
import com.google.crypto.tink.streamingaead.StreamingAeadKeyTemplates;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.UserInfo;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Portable v2 backup key wrapping.
 *
 * A random 256-bit PRK is stored only in Google Block Store with cloud backup
 * enabled when device end-to-end encryption is available. Per-archive Tink
 * keysets and the SQLCipher DEK are wrapped with independent HKDF-derived
 * AES-256-GCM keys. All wrapping is bound to Google owner, tenant and property.
 */
final class PmsPortableBackupKeyManager {
  private static final String BLOCKSTORE_KEY_PREFIX = "com.aurelia.pms.backup.prk.v1.";
  private static final String PRK_GUARD_PREFS = "aurelia_portable_backup_prk_guard_v1";
  private static final int PRK_VERSION = 1;
  private static final int PRK_BYTES = 32;
  private static final int NONCE_BYTES = 12;
  private static final int TAG_BITS = 128;
  private static final long TIMEOUT_SECONDS = 20L;
  private static final SecureRandom RANDOM = new SecureRandom();

  private PmsPortableBackupKeyManager() {}

  /** Null means there is no Google owner session or Block Store E2EE is unavailable. */
  static synchronized PortableBackupKeys create(Context context, String propertyId,
      String tenantId, String keyId, String backupId, byte[] databaseKey) throws Exception {
    validateIdentity(propertyId, tenantId, keyId, backupId);
    if (databaseKey == null || databaseKey.length != 32) {
      throw new SecurityException("The unlocked SQLCipher database key is unavailable.");
    }
    String subject = googleSubject();
    if (subject == null) return null;
    Context appContext = requireContext(context);
    BlockstoreClient client;
    try {
      client = Blockstore.getClient(appContext);
      Boolean e2ee = Tasks.await(client.isEndToEndEncryptionAvailable(),
          TIMEOUT_SECONDS, TimeUnit.SECONDS);
      if (!Boolean.TRUE.equals(e2ee)) return null;
    } catch (Exception blockStoreUnavailable) {
      // Keep backup available as device-bound v1 when Block Store/E2EE is unsupported.
      return null;
    }

    byte[] ownerHash = sha256(subject.getBytes(StandardCharsets.UTF_8));
    byte[] prk = null, keysetKek = null, databaseKek = null;
    JceAesGcmAead keysetAead = null, databaseAead = null;
    try {
      prk = getOrCreatePrk(appContext, client, ownerHash, keyId);
      if (prk == null) return null;
      StreamingAeadConfig.register();
      KeysetHandle keyset = KeysetHandle.generateNew(
          StreamingAeadKeyTemplates.AES256_GCM_HKDF_1MB);
      StreamingAead streamingAead = keyset.getPrimitive(StreamingAead.class);
      byte[] keysetAad = aad("tink-keyset", propertyId, tenantId, keyId, backupId, ownerHash);
      byte[] databaseAad = aad("sqlcipher-dek", propertyId, tenantId, keyId, backupId, ownerHash);
      keysetKek = derive(prk, ownerHash, keyId, propertyId, tenantId, backupId, "tink-keyset");
      databaseKek = derive(prk, ownerHash, keyId, propertyId, tenantId, backupId, "sqlcipher-dek");
      keysetAead = new JceAesGcmAead(keysetKek);
      databaseAead = new JceAesGcmAead(databaseKek);
      String wrappedKeyset = TinkJsonProtoKeysetFormat.serializeEncryptedKeyset(
          keyset, keysetAead, keysetAad);
      byte[] wrappedDatabaseKey = databaseAead.encrypt(databaseKey, databaseAad);
      return new PortableBackupKeys(streamingAead, ownerHash, wrappedDatabaseKey,
          wrappedKeyset, null);
    } finally {
      if (keysetAead != null) keysetAead.destroy();
      if (databaseAead != null) databaseAead.destroy();
      wipe(ownerHash); wipe(prk); wipe(keysetKek); wipe(databaseKek);
    }
  }

  /** Requires the original Google owner, tenant and property PRK. */
  static synchronized PortableBackupKeys open(Context context, String propertyId,
      String tenantId, String keyId, String backupId, byte[] expectedOwnerHash,
      byte[] wrappedDatabaseKey, String wrappedKeyset) throws Exception {
    validateIdentity(propertyId, tenantId, keyId, backupId);
    if (expectedOwnerHash == null || expectedOwnerHash.length != 32
        || wrappedDatabaseKey == null || wrappedDatabaseKey.length < 28
        || wrappedKeyset == null || wrappedKeyset.isEmpty() || wrappedKeyset.length() > 8192) {
      throw new SecurityException("Portable backup key metadata is invalid.");
    }
    String subject = googleSubject();
    if (subject == null) {
      throw new SecurityException("Sign in with the original Google account to recover this backup.");
    }
    byte[] ownerHash = sha256(subject.getBytes(StandardCharsets.UTF_8));
    if (!MessageDigest.isEqual(ownerHash, expectedOwnerHash)) {
      wipe(ownerHash);
      throw new SecurityException("This backup belongs to a different Google owner account.");
    }

    Context appContext = requireContext(context);
    BlockstoreClient client = Blockstore.getClient(appContext);
    byte[] prk = null, keysetKek = null, databaseKek = null;
    JceAesGcmAead keysetAead = null, databaseAead = null;
    try {
      prk = getExistingPrk(appContext, client, ownerHash, keyId);
      byte[] keysetAad = aad("tink-keyset", propertyId, tenantId, keyId, backupId, ownerHash);
      byte[] databaseAad = aad("sqlcipher-dek", propertyId, tenantId, keyId, backupId, ownerHash);
      keysetKek = derive(prk, ownerHash, keyId, propertyId, tenantId, backupId, "tink-keyset");
      databaseKek = derive(prk, ownerHash, keyId, propertyId, tenantId, backupId, "sqlcipher-dek");
      keysetAead = new JceAesGcmAead(keysetKek);
      databaseAead = new JceAesGcmAead(databaseKek);
      KeysetHandle keyset = TinkJsonProtoKeysetFormat.parseEncryptedKeyset(
          wrappedKeyset, keysetAead, keysetAad);
      StreamingAeadConfig.register();
      StreamingAead streamingAead = keyset.getPrimitive(StreamingAead.class);
      byte[] databaseKey = databaseAead.decrypt(wrappedDatabaseKey, databaseAad);
      if (databaseKey == null || databaseKey.length != 32) {
        wipe(databaseKey);
        throw new SecurityException("Portable SQLCipher key material is invalid.");
      }
      return new PortableBackupKeys(streamingAead, ownerHash, null, wrappedKeyset, databaseKey);
    } catch (Exception error) {
      wipe(ownerHash);
      throw error;
    } finally {
      if (keysetAead != null) keysetAead.destroy();
      if (databaseAead != null) databaseAead.destroy();
      wipe(prk); wipe(keysetKek); wipe(databaseKek);
    }
  }

  private static Context requireContext(Context context) {
    if (context == null) throw new IllegalArgumentException("Android context is required.");
    return context.getApplicationContext();
  }

  private static String googleSubject() {
    try {
      FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
      if (user == null) return null;
      for (UserInfo provider : user.getProviderData()) {
        if ("google.com".equals(provider.getProviderId())) {
          String uid = provider.getUid();
          if (uid != null && !uid.trim().isEmpty()) return uid;
        }
      }
      return null;
    } catch (IllegalStateException notInitialized) {
      return null;
    }
  }

  private static byte[] getOrCreatePrk(Context context, BlockstoreClient client,
      byte[] ownerHash, String keyId) throws Exception {
    String key = blockStoreKey(ownerHash, keyId);
    String guardKey = prkGuardKey(ownerHash, keyId);
    byte[] existing = retrieveRecord(client, key);
    if (existing != null) {
      byte[] prk = null;
      try {
        prk = decodeRecord(existing);
        rememberOrVerifyPrk(context, guardKey, prk);
        return prk;
      } catch (Exception error) {
        wipe(prk);
        throw error;
      } finally {
        wipe(existing);
      }
    }

    // Once this installation has used a PRK, a missing Block Store record is
    // an unavailable recovery key, not permission to mint a replacement.
    // Returning null lets the caller publish a clearly device-bound v1 backup.
    if (hasPrkGuard(context, guardKey)) return null;

    byte[] prk = new byte[PRK_BYTES];
    RANDOM.nextBytes(prk);
    byte[] record = new byte[1 + PRK_BYTES];
    record[0] = (byte) PRK_VERSION;
    System.arraycopy(prk, 0, record, 1, PRK_BYTES);
    byte[] keyBytes = key.getBytes(StandardCharsets.UTF_8);
    try {
      if (keyBytes.length + record.length > BlockstoreClient.MAX_SIZE) {
        throw new SecurityException("Portable recovery key exceeds the Google Block Store entry limit.");
      }
      StoreBytesData data = new StoreBytesData.Builder()
          .setKey(key).setBytes(record).setShouldBackupToCloud(true).build();
      Tasks.await(client.storeBytes(data), TIMEOUT_SECONDS, TimeUnit.SECONDS);
      byte[] readBack = retrieveRecord(client, key);
      if (readBack == null || !MessageDigest.isEqual(record, readBack)) {
        wipe(readBack);
        throw new SecurityException("Google Block Store did not verify the stored recovery key.");
      }
      wipe(readBack);
      // Persist only a one-way fingerprint locally. It detects accidental or
      // restored-state PRK replacement without storing recoverable key bytes.
      rememberOrVerifyPrk(context, guardKey, prk);
      return prk;
    } catch (Exception error) {
      wipe(prk);
      throw error;
    } finally {
      wipe(record);
      wipe(keyBytes);
    }
  }

  private static byte[] getExistingPrk(Context context, BlockstoreClient client,
      byte[] ownerHash, String keyId) throws Exception {
    String key = blockStoreKey(ownerHash, keyId);
    String guardKey = prkGuardKey(ownerHash, keyId);
    byte[] record = retrieveRecord(client, key);
    if (record == null) {
      throw new SecurityException("Portable recovery key is not available on this device. Restore the original Google account's encrypted Block Store data before restoring this backup.");
    }
    byte[] prk = null;
    try {
      prk = decodeRecord(record);
      rememberOrVerifyPrk(context, guardKey, prk);
      return prk;
    } catch (Exception error) {
      wipe(prk);
      throw error;
    } finally {
      wipe(record);
    }
  }

  private static String prkGuardKey(byte[] ownerHash, String keyId)
      throws GeneralSecurityException {
    if (ownerHash == null || ownerHash.length != 32) {
      throw new GeneralSecurityException("Portable backup owner identity is invalid.");
    }
    validateKeyId(keyId);
    byte[] keyIdHash = sha256(keyId.getBytes(StandardCharsets.UTF_8));
    try {
      return "prk." + hex(ownerHash) + "." + hex(keyIdHash);
    } finally {
      wipe(keyIdHash);
    }
  }

  private static boolean hasPrkGuard(Context context, String guardKey) {
    return requireContext(context).getSharedPreferences(PRK_GUARD_PREFS, Context.MODE_PRIVATE)
        .contains(guardKey);
  }

  private static void rememberOrVerifyPrk(Context context, String guardKey, byte[] prk)
      throws Exception {
    if (prk == null || prk.length != PRK_BYTES) {
      throw new GeneralSecurityException("Portable recovery key material is invalid.");
    }
    byte[] fingerprint = sha256(prk);
    byte[] expected = hex(fingerprint).getBytes(StandardCharsets.US_ASCII);
    try {
      SharedPreferences prefs = requireContext(context)
          .getSharedPreferences(PRK_GUARD_PREFS, Context.MODE_PRIVATE);
      String stored = prefs.getString(guardKey, null);
      if (stored != null) {
        byte[] actual = stored.getBytes(StandardCharsets.US_ASCII);
        try {
          if (!MessageDigest.isEqual(expected, actual)) {
            throw new SecurityException("Portable recovery key changed for an existing installation; refusing key replacement.");
          }
        } finally {
          wipe(actual);
        }
        return;
      }
      String encoded = new String(expected, StandardCharsets.US_ASCII);
      if (!prefs.edit().putString(guardKey, encoded).commit()) {
        throw new GeneralSecurityException("Portable recovery key fingerprint could not be saved locally.");
      }
      String verified = prefs.getString(guardKey, null);
      byte[] actual = verified == null ? new byte[0] : verified.getBytes(StandardCharsets.US_ASCII);
      try {
        if (!MessageDigest.isEqual(expected, actual)) {
          throw new GeneralSecurityException("Portable recovery key fingerprint read-back failed.");
        }
      } finally {
        wipe(actual);
      }
    } finally {
      wipe(fingerprint);
      wipe(expected);
    }
  }

  private static byte[] retrieveRecord(BlockstoreClient client, String key) throws Exception {
    RetrieveBytesRequest request = new RetrieveBytesRequest.Builder()
        .setKeys(Collections.singletonList(key)).build();
    RetrieveBytesResponse response = Tasks.await(client.retrieveBytes(request),
        TIMEOUT_SECONDS, TimeUnit.SECONDS);
    Map<String, RetrieveBytesResponse.BlockstoreData> map = response.getBlockstoreDataMap();
    if (map == null || map.get(key) == null) return null;
    return map.get(key).getBytes();
  }

  private static byte[] decodeRecord(byte[] record) throws GeneralSecurityException {
    if (record == null || record.length != PRK_BYTES + 1
        || (record[0] & 0xff) != PRK_VERSION) {
      throw new GeneralSecurityException("Google Block Store recovery-key record is malformed.");
    }
    return Arrays.copyOfRange(record, 1, record.length);
  }

  /** One Block Store entry per app installation; never overwrite another device's PRK. */
  private static String blockStoreKey(byte[] ownerHash, String keyId)
      throws GeneralSecurityException {
    if (ownerHash == null || ownerHash.length != 32) {
      throw new GeneralSecurityException("Portable backup owner identity is invalid.");
    }
    validateKeyId(keyId);
    byte[] keyIdHash = sha256(keyId.getBytes(StandardCharsets.UTF_8));
    try {
      return BLOCKSTORE_KEY_PREFIX + hex(ownerHash) + "." + hex(keyIdHash);
    } finally { wipe(keyIdHash); }
  }

  private static byte[] derive(byte[] prk, byte[] ownerHash, String keyId,
      String propertyId, String tenantId, String backupId, String purpose)
      throws GeneralSecurityException, java.io.IOException {
    byte[] saltInput = null;
    byte[] salt = null;
    byte[] extracted = null, expanded = null;
    try {
      ByteArrayOutputStream bytes = new ByteArrayOutputStream(256);
      try (DataOutputStream output = new DataOutputStream(bytes)) {
        output.writeUTF("com.aurelia.pms|portable-backup-prk|v2");
        output.write(ownerHash);
        output.writeUTF(keyId);
        output.writeUTF(propertyId);
        output.writeUTF(tenantId);
      }
      saltInput = bytes.toByteArray();
      salt = sha256(saltInput);
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(salt, "HmacSHA256"));
      extracted = mac.doFinal(prk);
      mac.init(new SecretKeySpec(extracted, "HmacSHA256"));
      mac.update(("com.aurelia.pms|portable-backup-wrap|v2|" + keyId + "|" + backupId + "|" + purpose)
          .getBytes(StandardCharsets.UTF_8));
      mac.update((byte) 1);
      expanded = mac.doFinal();
      return Arrays.copyOf(expanded, 32);
    } finally { wipe(saltInput); wipe(salt); wipe(extracted); wipe(expanded); }
  }

  private static byte[] aad(String purpose, String propertyId, String tenantId,
      String keyId, String backupId, byte[] ownerHash) throws Exception {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream(256);
    try (DataOutputStream output = new DataOutputStream(bytes)) {
      output.writeInt(2);
      output.writeUTF("AURELIA_PMS_PORTABLE_BACKUP");
      output.writeUTF(purpose);
      output.write(ownerHash);
      output.writeUTF(propertyId);
      output.writeUTF(tenantId);
      output.writeUTF(keyId);
      output.writeUTF(backupId);
      output.flush();
    }
    return bytes.toByteArray();
  }

  private static byte[] sha256(byte[] value) throws GeneralSecurityException {
    return MessageDigest.getInstance("SHA-256").digest(value);
  }

  private static String hex(byte[] value) {
    StringBuilder out = new StringBuilder(value.length * 2);
    for (byte item : value) out.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
    return out.toString();
  }

  private static void validateIdentity(String propertyId, String tenantId, String keyId,
      String backupId) throws GeneralSecurityException {
    validatePropertyId(propertyId); validateTenantId(tenantId); validateKeyId(keyId);
    if (backupId == null || !backupId.matches(
        "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) {
      throw new GeneralSecurityException("Portable backup identifier is invalid.");
    }
  }

  private static void validatePropertyId(String value) throws GeneralSecurityException {
    if (value == null || !value.matches("[A-Za-z0-9._:-]{1,128}")) {
      throw new GeneralSecurityException("Portable backup property identity is invalid.");
    }
  }

  private static void validateKeyId(String value) throws GeneralSecurityException {
    if (value == null || !value.matches("[A-Za-z0-9._:-]{1,128}")) {
      throw new GeneralSecurityException("Portable backup installation key identity is invalid.");
    }
  }

  private static void validateTenantId(String value) throws GeneralSecurityException {
    if (value == null || !value.matches("[A-Za-z0-9._:-]{1,128}")) {
      throw new GeneralSecurityException("Portable backup tenant identity is invalid.");
    }
  }

  private static void wipe(byte[] value) {
    if (value != null) Arrays.fill(value, (byte) 0);
  }

  static final class PortableBackupKeys implements AutoCloseable {
    final StreamingAead streamingAead;
    final byte[] ownerHash;
    final byte[] wrappedDatabaseKey;
    final String wrappedKeyset;
    final byte[] databaseKey;

    PortableBackupKeys(StreamingAead streamingAead, byte[] ownerHash,
        byte[] wrappedDatabaseKey, String wrappedKeyset, byte[] databaseKey) {
      this.streamingAead = streamingAead;
      this.ownerHash = ownerHash == null ? null : ownerHash.clone();
      this.wrappedDatabaseKey = wrappedDatabaseKey == null ? null : wrappedDatabaseKey.clone();
      this.wrappedKeyset = wrappedKeyset;
      this.databaseKey = databaseKey == null ? null : databaseKey.clone();
      wipe(ownerHash); wipe(wrappedDatabaseKey); wipe(databaseKey);
    }

    @Override public void close() {
      wipe(ownerHash); wipe(wrappedDatabaseKey); wipe(databaseKey);
    }
  }

  /** AES-GCM adapter used only for PRK-derived Tink-keyset/DEK wrapping. */
  private static final class JceAesGcmAead implements Aead {
    private byte[] key;
    JceAesGcmAead(byte[] key) throws GeneralSecurityException {
      if (key == null || key.length != 32) throw new GeneralSecurityException("AES-256 wrapping key is invalid.");
      this.key = key.clone();
    }

    @Override public synchronized byte[] encrypt(byte[] plaintext, byte[] associatedData)
        throws GeneralSecurityException {
      if (key == null || plaintext == null) throw new GeneralSecurityException("Portable key wrapper is unavailable.");
      byte[] nonce = new byte[NONCE_BYTES];
      RANDOM.nextBytes(nonce);
      byte[] body = null;
      try {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"),
            new GCMParameterSpec(TAG_BITS, nonce));
        if (associatedData != null && associatedData.length > 0) cipher.updateAAD(associatedData);
        body = cipher.doFinal(plaintext);
        byte[] result = new byte[nonce.length + body.length];
        System.arraycopy(nonce, 0, result, 0, nonce.length);
        System.arraycopy(body, 0, result, nonce.length, body.length);
        return result;
      } finally { wipe(nonce); wipe(body); }
    }

    @Override public synchronized byte[] decrypt(byte[] ciphertext, byte[] associatedData)
        throws GeneralSecurityException {
      if (key == null || ciphertext == null || ciphertext.length < NONCE_BYTES + 16) {
        throw new GeneralSecurityException("Portable key wrapper ciphertext is invalid.");
      }
      byte[] nonce = Arrays.copyOfRange(ciphertext, 0, NONCE_BYTES);
      byte[] body = Arrays.copyOfRange(ciphertext, NONCE_BYTES, ciphertext.length);
      try {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"),
            new GCMParameterSpec(TAG_BITS, nonce));
        if (associatedData != null && associatedData.length > 0) cipher.updateAAD(associatedData);
        return cipher.doFinal(body);
      } finally { wipe(nonce); wipe(body); }
    }

    synchronized void destroy() { wipe(key); key = null; }
  }
}
