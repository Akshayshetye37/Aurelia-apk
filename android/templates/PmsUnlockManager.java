package com.aurelia.pms;

import android.content.Context;
import android.content.SharedPreferences;
import android.app.KeyguardManager;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * Protects one random SQLCipher DEK with an authentication-bound Android Keystore key.
 * Android owns the device PIN/pattern/password and biometric UI; Aurelia never collects
 * or stores a user-created database PIN, recovery phrase, or user-held recovery key.
 */
final class PmsUnlockManager {
  private static final String PREFS = "aurelia_keystore_unlock_v2";
  private static final String ENVELOPE = "database_dek_v2";
  private static final String KEY_ALIAS = "com.aurelia.pms.database.dek.device-auth.v2";
  private static final String LEGACY_PREFS = "aurelia_user_unlock_v1";
  private static final String AAD = "com.aurelia.pms|sqlcipher-dek|device-auth|v2";
  private static final int VERSION = 2, DEK_BYTES = 32, IV_BYTES = 12, TAG_BITS = 128;
  private static final int AUTH_WINDOW_SECONDS = 30;
  private static final SecureRandom RANDOM = new SecureRandom();
  private static byte[] unlockedDek;

  private PmsUnlockManager() {}

  static synchronized JSONObject getStatus(Context context) throws Exception {
    boolean envelope = prefs(context).contains(ENVELOPE);
    boolean database = databaseArtifactsExist(context);
    boolean legacy = legacyStateExists(context);
    boolean key = keyExists();
    JSONObject status = new JSONObject();
    status.put("envelopePresent", envelope);
    status.put("databaseArtifactsPresent", database);
    status.put("legacyStatePresent", legacy);
    status.put("orphanKeyPresent", key && !envelope);
    status.put("configured", envelope && key && !legacy);
    status.put("firstRun", !envelope && !database && !legacy && !key);
    return status;
  }

  static synchronized void prepareSetup(Context context) throws Exception {
    if (legacyStateExists(context)) {
      throw new SecurityException("Legacy encrypted database or unlock material detected. Existing data and keys were preserved; automatic replacement is blocked.");
    }
    if (prefs(context).contains(ENVELOPE) || databaseArtifactsExist(context)) {
      throw new SecurityException("An encrypted database or device-auth envelope already exists; refusing to replace its key.");
    }
    if (keyExists()) throw new SecurityException("An incomplete device-auth Keystore setup exists; refusing to replace its key.");
    requireSupportedAuthenticator(context);
    createKey();
  }

  static synchronized void finishSetupAfterAuthentication(Context context) throws Exception {
    if (legacyStateExists(context) || prefs(context).contains(ENVELOPE) || databaseArtifactsExist(context)) {
      throw new SecurityException("Existing database state detected; refusing to replace the database key.");
    }
    byte[] dek = new byte[DEK_BYTES], iv = null, encrypted = null, packed = null;
    RANDOM.nextBytes(dek);
    try {
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.ENCRYPT_MODE, requireKey());
      cipher.updateAAD(AAD.getBytes(StandardCharsets.UTF_8));
      iv = cipher.getIV();
      encrypted = cipher.doFinal(dek);
      if (iv == null || iv.length != IV_BYTES || encrypted.length != DEK_BYTES + 16) {
        throw new SecurityException("Database key envelope dimensions are invalid.");
      }
      packed = new byte[1 + IV_BYTES + encrypted.length];
      packed[0] = VERSION;
      System.arraycopy(iv, 0, packed, 1, IV_BYTES);
      System.arraycopy(encrypted, 0, packed, 1 + IV_BYTES, encrypted.length);
      if (!prefs(context).edit().putString(ENVELOPE, Base64.encodeToString(packed, Base64.NO_WRAP)).commit()) {
        throw new IllegalStateException("Could not persist the authenticated database key envelope.");
      }
      setUnlocked(dek);
    } finally {
      Arrays.fill(dek, (byte) 0);
      if (iv != null) Arrays.fill(iv, (byte) 0);
      if (encrypted != null) Arrays.fill(encrypted, (byte) 0);
      if (packed != null) Arrays.fill(packed, (byte) 0);
    }
  }

  static synchronized void prepareUnlock(Context context) throws Exception {
    if (legacyStateExists(context)) {
      throw new SecurityException("Legacy encrypted database detected. It was not modified; a reviewed data-preserving migration is required.");
    }
    String encoded = prefs(context).getString(ENVELOPE, null);
    if (encoded == null || encoded.length() > 256) throw new SecurityException("Authenticated database key envelope is missing or invalid.");
    requireKey();
    requireSupportedAuthenticator(context);
  }

  static synchronized void finishUnlockAfterAuthentication(Context context) throws Exception {
    byte[] packed = null, iv = null, encrypted = null, dek = null;
    try {
      String encoded = prefs(context).getString(ENVELOPE, null);
      if (encoded == null || encoded.length() > 256) throw new SecurityException("Database key envelope is missing or oversized.");
      packed = Base64.decode(encoded, Base64.NO_WRAP);
      if (packed.length != 1 + IV_BYTES + DEK_BYTES + 16 || packed[0] != VERSION) {
        throw new SecurityException("Database key envelope format is invalid.");
      }
      iv = Arrays.copyOfRange(packed, 1, 1 + IV_BYTES);
      encrypted = Arrays.copyOfRange(packed, 1 + IV_BYTES, packed.length);
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.DECRYPT_MODE, requireKey(), new GCMParameterSpec(TAG_BITS, iv));
      cipher.updateAAD(AAD.getBytes(StandardCharsets.UTF_8));
      dek = cipher.doFinal(encrypted);
      if (dek.length != DEK_BYTES) throw new SecurityException("Database key length is invalid.");
      setUnlocked(dek);
    } finally {
      if (packed != null) Arrays.fill(packed, (byte) 0);
      if (iv != null) Arrays.fill(iv, (byte) 0);
      if (encrypted != null) Arrays.fill(encrypted, (byte) 0);
      if (dek != null) Arrays.fill(dek, (byte) 0);
    }
  }

  static synchronized void cancelUncommittedSetup(Context context) {
    if (prefs(context).contains(ENVELOPE) || databaseArtifactsExist(context) || legacyStateExists(context)) return;
    try {
      KeyStore store = KeyStore.getInstance("AndroidKeyStore");
      store.load(null);
      if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
    } catch (Exception ignored) {
      // An orphan key is safer than replacing an unknown key after a cleanup failure.
    }
  }

  static synchronized byte[] getUnlockedDatabaseKey(Context context) {
    if (unlockedDek == null || unlockedDek.length != DEK_BYTES) {
      throw new SecurityException("PMS database is locked; authenticate with the Android device credential or supported strong biometric.");
    }
    return unlockedDek.clone();
  }

  static synchronized void lock() {
    if (unlockedDek != null) Arrays.fill(unlockedDek, (byte) 0);
    unlockedDek = null;
  }

  static int allowedAuthenticators() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      return androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG |
          androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }
    return androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG;
  }

  static boolean supportsDeviceCredentialFallback() {
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R;
  }

  private static void requireSupportedAuthenticator(Context context) {
    KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
    if (keyguard == null || !keyguard.isDeviceSecure()) {
      throw new SecurityException("Set a secure Android screen lock before protecting Aurelia PMS data.");
    }
    int result = androidx.biometric.BiometricManager.from(context).canAuthenticate(allowedAuthenticators());
    if (result != androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS) {
      throw new SecurityException("No supported Android device credential or strong biometric is available.");
    }
  }

  private static void createKey() throws Exception {
    KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(256)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .setUserAuthenticationRequired(true);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      spec.setUserAuthenticationParameters(AUTH_WINDOW_SECONDS,
          KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
    } else {
      // Android 10 and earlier cannot combine DEVICE_CREDENTIAL with a CryptoObject prompt.
      // These releases may use a supported strong biometric; no Aurelia PIN fallback exists.
      spec.setUserAuthenticationValidityDurationSeconds(AUTH_WINDOW_SECONDS);
    }
    generator.init(spec.build());
    generator.generateKey();
  }

  private static boolean keyExists() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    return store.containsAlias(KEY_ALIAS);
  }

  private static SecretKey requireKey() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (!store.containsAlias(KEY_ALIAS)) {
      throw new SecurityException("Authenticated database Keystore key is missing; refusing to generate a replacement.");
    }
    KeyStore.Entry entry = store.getEntry(KEY_ALIAS, null);
    if (!(entry instanceof KeyStore.SecretKeyEntry)) throw new SecurityException("Authenticated database Keystore key has an invalid type.");
    return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
  }

  private static boolean legacyStateExists(Context context) {
    SharedPreferences legacy = context.getApplicationContext().getSharedPreferences(LEGACY_PREFS, Context.MODE_PRIVATE);
    return legacy.contains("pin_envelope") || legacy.contains("recovery_envelope") ||
        legacy.contains("biometric_envelope");
  }

  private static SharedPreferences prefs(Context context) {
    return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  private static synchronized void setUnlocked(byte[] dek) {
    lock();
    unlockedDek = dek.clone();
  }

  private static boolean databaseArtifactsExist(Context context) {
    File base = context.getDatabasePath("aurelia-pms.db");
    for (String suffix : new String[]{"", "-wal", "-shm", "-journal"}) {
      if (new File(base.getPath() + suffix).exists()) return true;
    }
    return false;
  }
}
