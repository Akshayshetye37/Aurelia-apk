package com.aurelia.pms;

import android.content.Context;
import android.os.Build;
import com.google.crypto.tink.StreamingAead;
import com.google.crypto.tink.streamingaead.StreamingAeadConfig;
import com.google.crypto.tink.streamingaead.StreamingAeadKeyTemplates;
import com.google.crypto.tink.integration.android.AndroidKeysetManager;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;

/**
 * Device-local Tink keyset lifecycle for native encrypted PMS archives.
 *
 * The keyset is encrypted at rest by a non-exportable Android Keystore key.
 * It is intentionally device-bound: it does not implement cross-device recovery.
 */
final class PmsBackupKeyManager {
  private static final String KEYSET_NAME = "aurelia_pms_backup_streaming_keyset_v1";
  private static final String PREFS_NAME = "aurelia_pms_backup_keysets_v1";
  private static final String MASTER_KEY_ALIAS = "com.aurelia.pms.backup.master.v1";
  private static final String MASTER_KEY_URI = "android-keystore://" + MASTER_KEY_ALIAS;

  private PmsBackupKeyManager() {}

  static synchronized StreamingAead getOrCreate(Context context)
      throws GeneralSecurityException, IOException {
    return load(context, true);
  }

  static synchronized StreamingAead getExisting(Context context)
      throws GeneralSecurityException, IOException {
    return load(context, false);
  }

  static synchronized boolean hasKeyset(Context context) {
    return context != null && context.getApplicationContext()
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).contains(KEYSET_NAME);
  }

  static synchronized boolean hasAnyKeyMaterial(Context context)
      throws GeneralSecurityException, IOException {
    if (context == null) throw new IllegalArgumentException("Android context is required.");
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    return hasKeyset(context) || store.containsAlias(MASTER_KEY_ALIAS);
  }

  private static StreamingAead load(Context context, boolean allowCreate)
      throws GeneralSecurityException, IOException {
    if (context == null) throw new IllegalArgumentException("Android context is required.");
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      throw new GeneralSecurityException("Encrypted backups require Android Keystore support (API 23+).");
    }

    Context app = context.getApplicationContext();
    boolean keysetExists = app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .contains(KEYSET_NAME);
    if (!allowCreate && !keysetExists) {
      throw new GeneralSecurityException("This device has no backup keyset; cross-device key recovery is not available.");
    }

    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    boolean masterKeyExists;
    try {
      store.load(null);
      masterKeyExists = store.containsAlias(MASTER_KEY_ALIAS);
    } catch (Exception error) {
      throw new GeneralSecurityException("Could not inspect the Android Keystore backup master key.", error);
    }
    if (keysetExists != masterKeyExists) {
      throw new GeneralSecurityException("The Android Keystore backup key and encrypted Tink keyset are incomplete; refusing silent key replacement.");
    }

    StreamingAeadConfig.register();
    AndroidKeysetManager manager = new AndroidKeysetManager.Builder()
        .withSharedPref(app, KEYSET_NAME, PREFS_NAME)
        .withKeyTemplate(StreamingAeadKeyTemplates.AES256_GCM_HKDF_1MB)
        .withMasterKeyUri(MASTER_KEY_URI)
        .build();

    if (!manager.isUsingKeystore()) {
      throw new GeneralSecurityException("Tink could not protect the backup keyset with Android Keystore; plaintext keyset fallback is prohibited.");
    }
    return manager.getKeysetHandle().getPrimitive(StreamingAead.class);
  }
}
