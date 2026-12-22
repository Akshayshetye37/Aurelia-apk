package com.aurelia.pms;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.biometric.BiometricPrompt;
import androidx.biometric.BiometricManager;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import java.util.concurrent.Executor;
import android.database.sqlite.SQLiteFullException;
import android.provider.Settings;
import android.content.ComponentName;
import android.content.pm.PackageManager;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.UUID;
import java.nio.charset.StandardCharsets;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Promise boundary for the complete local SQLite repository contract. */
@CapacitorPlugin(name = "CapacitorPmsStorage")
public final class CapacitorPmsStoragePlugin extends Plugin {
  private static volatile CapacitorPmsStoragePlugin activeInstance;
  interface NativeBackupCallback { void onResult(boolean success, String fileName, String message); }

  private final ExecutorService io = Executors.newSingleThreadExecutor();
  private volatile LocalPmsRepository repository;
  private boolean databaseAuthInFlight = false;

  @Override public void load() { super.load(); activeInstance = this; }

  private synchronized LocalPmsRepository repository() {
    if (repository == null) {
      try { PmsBackupRestoreManager.recoverInterruptedSwap(getContext()); }
      catch (Exception recoveryError) { throw new IllegalStateException("PMS restore journal recovery failed; database access is blocked.", recoveryError); }
      repository = new LocalPmsRepository(getContext());
    }
    return repository;
  }
  @Override protected void handleOnDestroy() {
    synchronized (this) { if (repository != null) { repository.close(); repository = null; } }
    if (activeInstance == this) activeInstance = null;
    // Activity/bridge recreation must not relock a process-scoped authenticated DEK.
    // Process death clears the static key material; explicit lockDatabase() clears it earlier.
    io.shutdown();
    super.handleOnDestroy();
  }

  static void createNativeBackup(String treeUri, NativeBackupCallback callback) {
    createNativeBackup(treeUri, false, callback);
  }

  static void createNativeBackup(String treeUri, boolean allowPortableRecovery,
      NativeBackupCallback callback) {
    CapacitorPmsStoragePlugin instance = activeInstance;
    if (instance == null) { callback.onResult(false, "", "Native PMS storage is not ready."); return; }
    instance.io.execute(() -> {
      try {
        if (!PmsUnlockManager.isUnlocked()) throw new SecurityException("Unlock Aurelia PMS with the Android screen lock before creating a backup.");
        JSONObject result = treeUri == null || treeUri.isEmpty()
            ? PmsBackupService.createLocalBackup(instance.getContext(), instance.repository(), allowPortableRecovery)
            : PmsBackupService.createBackup(instance.getContext(), instance.repository(), Uri.parse(treeUri), allowPortableRecovery);
        String restoredBackupLabel = result.optString("fileName", "");
        restoredBackupLabel += result.optBoolean("portableRecovery", false)
            ? " · Portable recovery requested (Android restore required)" : " · Device-bound recovery";
        boolean localDestination = treeUri == null || treeUri.isEmpty();
        boolean indexed = !localDestination || result.optBoolean("indexed", false);
        if (localDestination && !indexed) restoredBackupLabel = "NOT_INDEXED:" + restoredBackupLabel;
        if (!result.optBoolean("retentionCleanupComplete", false)) restoredBackupLabel = "RETENTION_PENDING:" + restoredBackupLabel;
        callback.onResult(true, restoredBackupLabel, "");
      } catch (Exception error) {
        callback.onResult(false, "", safeBackupError(error, false));
      }
    });
  }

  static void restoreNativeBackup(String documentUri, NativeBackupCallback callback) {
    restoreNativeBackup(documentUri, false, callback);
  }

  static void restoreNativeBackupFromTree(String treeUri, NativeBackupCallback callback) {
    restoreNativeBackup(treeUri, true, callback);
  }

  private static void restoreNativeBackup(String documentUri, boolean folderTree, NativeBackupCallback callback) {
    CapacitorPmsStoragePlugin instance = activeInstance;
    if (instance == null) { callback.onResult(false, "", "Native PMS storage is not ready."); return; }
    instance.io.execute(() -> {
      byte[] databaseKey = null;
      LocalPmsRepository restoredRepository = null;
      boolean liveRepositoryClosed = false;
      try {
        if (!PmsUnlockManager.isUnlocked()) throw new SecurityException("Unlock Aurelia PMS with the Android screen lock before restoring a backup.");
        android.content.Context context = instance.getContext();
        LocalPmsRepository current = instance.repository();
        databaseKey = PmsDatabaseKeyManager.requireUnlockedDatabaseKey(context);
        current.checkpointAndCloseForRestore();
        synchronized (instance) { instance.repository = null; liveRepositoryClosed = true; }

        JSONObject result = folderTree
            ? PmsBackupService.restoreLatestCloudBackup(context, Uri.parse(documentUri), databaseKey)
            : (documentUri == null || documentUri.isEmpty()
                ? PmsBackupService.restoreLatestLocalBackup(context, databaseKey)
                : PmsBackupService.restoreSelectedBackup(context, Uri.parse(documentUri), databaseKey));
        restoredRepository = new LocalPmsRepository(context);
        JSONObject integrity = restoredRepository.storageIntegrityCheck();
        if (!integrity.optBoolean("ok", false)) {
          restoredRepository.close();
          restoredRepository = null;
          PmsBackupRestoreManager.rollbackValidatedRestore(context);
          throw new SecurityException("Restored PMS database failed native storage integrity validation.");
        }
        synchronized (instance) { instance.repository = restoredRepository; }
        // Do not report success unless the durable COMMITTED journal marker is written.
        // finalizeRestore propagates pre-commit failures so the outer catch rolls back.
        PmsBackupRestoreManager.finalizeRestore(context);
        PmsBackupService.clearLegacyBackupMigrationWarning(context);
        String restoredBackupLabel = result.optString("fileName", "");
        restoredBackupLabel += result.optBoolean("portableRecovery", false)
            ? " · Portable recovery" : " · Device-bound recovery";
        if (result.optBoolean("usedFallbackBackup")) restoredBackupLabel = "Previous verified backup: " + restoredBackupLabel;
        callback.onResult(true, restoredBackupLabel, "");
      } catch (Exception error) {
        if (restoredRepository != null) {
          // Do not leave the plugin pointing at a repository that is about to be closed.
          synchronized (instance) {
            if (instance.repository == restoredRepository) instance.repository = null;
          }
          try { restoredRepository.close(); } catch (Exception closeError) { android.util.Log.w("AureliaBackup", "Could not close the failed restore repository cleanly.", closeError); }
          restoredRepository = null;
        }
        try {
          android.content.Context context = instance.getContext();
          PmsBackupRestoreManager.rollbackValidatedRestore(context);
          PmsBackupRestoreManager.recoverInterruptedSwap(context);
          if (liveRepositoryClosed) {
            synchronized (instance) {
              if (instance.repository == null) instance.repository = new LocalPmsRepository(context);
            }
          }
        } catch (Exception rollbackError) {
          error.addSuppressed(rollbackError);
          callback.onResult(false, "", "Restore failed and rollback recovery needs attention. Keep Aurelia PMS closed and preserve its app data.");
          if (databaseKey != null) java.util.Arrays.fill(databaseKey, (byte) 0);
          return;
        }
        callback.onResult(false, "", safeBackupError(error, true));
      } finally {
        if (databaseKey != null) java.util.Arrays.fill(databaseKey, (byte) 0);
      }
    });
  }

  private static String safeBackupError(Exception error, boolean restore) {
    if (error != null && error.getMessage() != null
        && error.getMessage().startsWith("NO_BACKUP_FOUND:")) return error.getMessage();
    if (!restore && PmsBackupService.isDriveStorageFull(error)) {
      return "DRIVE_STORAGE_FULL:Google Drive storage is full. Aurelia is continuing to save PMS text records on this device; guest photo uploads are paused.";
    }
    if (error instanceof SecurityException) {
      return restore ? "Restore verification or device-key validation failed. The existing PMS database was retained."
          : "Backup security verification failed. No backup was published.";
    }
    if (error instanceof IllegalArgumentException) {
      String message = error.getMessage();
      return message == null ? "Backup request is invalid." : message;
    }
    return restore ? "Native encrypted restore failed. The previous PMS database was retained."
        : "Native encrypted backup failed. Check the selected folder permission and available storage.";
  }

  @PluginMethod public void getOrCreateLocalIdentity(PluginCall call) {
    io.execute(() -> { try {
      SharedPreferences prefs=getContext().getSharedPreferences("aurelia_local_identity_v1",android.content.Context.MODE_PRIVATE);
      String sealed=prefs.getString("identity",null),json;
      if(sealed!=null) json=decryptIdentity(sealed);
      else {
        String installation="ins_"+UUID.randomUUID().toString();
        JSONObject identity=new JSONObject(); identity.put("schemaVersion",1); identity.put("installationId",installation);
        identity.put("tenantId","local_"+installation); identity.put("propertyId","property_"+UUID.randomUUID().toString());
        identity.put("deviceId","device_"+UUID.randomUUID().toString()); identity.put("createdAt",new java.util.Date().toInstant().toString());
        identity.put("scope","LOCAL_ONLY"); json=identity.toString();
        String encrypted=encryptIdentity(json);
        if(!prefs.edit().putString("identity",encrypted).commit() || !json.equals(decryptIdentity(prefs.getString("identity",null)))) throw new IllegalStateException("Keystore identity read-back failed");
      }
      JSObject result=new JSObject(); result.put("identity",new JSObject(json)); call.resolve(result);
    } catch(Exception e){call.reject("Keystore-backed local identity initialization failed",storageErrorCode(e,"PMS_LOCAL_IDENTITY_FAILED"),e);} });
  }
  private static final String IDENTITY_ALIAS="aurelia.pms.local.identity.v1";
  private SecretKey identityKey() throws Exception {
    KeyStore ks=KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
    if(ks.containsAlias(IDENTITY_ALIAS)) return ((KeyStore.SecretKeyEntry)ks.getEntry(IDENTITY_ALIAS,null)).getSecretKey();
    KeyGenerator kg=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
    kg.init(new KeyGenParameterSpec.Builder(IDENTITY_ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setRandomizedEncryptionRequired(true).build()); return kg.generateKey();
  }
  private String encryptIdentity(String plain) throws Exception {
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE,identityKey());
    return Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+":"+Base64.encodeToString(c.doFinal(plain.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
  }
  private String decryptIdentity(String sealed) throws Exception {
    if(sealed==null)throw new IllegalStateException("Encrypted identity is missing"); String[] p=sealed.split(":",2);
    if(p.length!=2)throw new IllegalStateException("Encrypted identity format is invalid");
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE,identityKey(),new GCMParameterSpec(128,Base64.decode(p[0],Base64.NO_WRAP)));
    return new String(c.doFinal(Base64.decode(p[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
  }

  private void saveStorageDiagnostic(String stage, Throwable failure) {
    try {
      StringBuilder report = new StringBuilder();
      report.append("stage=").append(stage).append((char)10);
      Throwable current = failure;
      int depth = 0;
      while (current != null && depth < 8) {
        // Exception messages may contain SQL, identifiers, or serialized business values.
        // Persist exception types only; never copy raw exception text into diagnostics.
        report.append("cause[").append(depth).append("]=").append(current.getClass().getName()).append((char)10);
        current = current.getCause();
        depth++;
      }
      getContext().getSharedPreferences("aurelia_storage_diagnostics_v1", android.content.Context.MODE_PRIVATE)
          .edit().putString("last_report", report.toString()).commit();
    } catch (Exception ignored) {
      android.util.Log.w("AureliaPmsStorage", "Could not persist secure storage diagnostic summary.");
    }
  }

  private void saveStorageDiagnostic(String stage, String safeDetail) {
    if (safeDetail == null || !safeDetail.matches("[A-Za-z0-9_.=; -]{1,240}")) return;
    try {
      getContext().getSharedPreferences("aurelia_storage_diagnostics_v1", android.content.Context.MODE_PRIVATE)
          .edit().putString("last_report", "stage=" + stage + (char)10 + safeDetail + (char)10).commit();
    } catch (Exception ignored) {
      android.util.Log.w("AureliaPmsStorage", "Could not persist secure storage diagnostic summary.");
    }
  }

  private static String[] authenticationFailure(int code) {
    switch (code) {
      case 10:
      case 13: return new String[] {"user-cancelled", "PMS_DEVICE_AUTH_USER_CANCELLED"};
      case 5: return new String[] {"system-cancelled", "PMS_DEVICE_AUTH_SYSTEM_CANCELLED"};
      case 7: return new String[] {"temporary-lockout", "PMS_DEVICE_AUTH_LOCKOUT"};
      case 9: return new String[] {"permanent-lockout", "PMS_DEVICE_AUTH_LOCKOUT_PERMANENT"};
      case 1:
      case 11:
      case 12:
      case 14: return new String[] {"unavailable", "PMS_DEVICE_AUTH_UNAVAILABLE"};
      case 3: return new String[] {"timeout", "PMS_DEVICE_AUTH_TIMEOUT"};
      default: return new String[] {"system-error", "PMS_DEVICE_AUTH_SYSTEM_ERROR"};
    }
  }

  private static String transactionPacketSummary(PluginCall call, Long expectedVersion, JSObject data, JSObject event) {
    JSONObject packet = call.getData();
    Object rawVersion = packet == null ? null : packet.opt("expectedVersion");
    Object rawEvent = packet == null ? null : packet.opt("event");
    String versionType = rawVersion == null ? "missing" : rawVersion.getClass().getSimpleName();
    boolean eventIdPresent = rawEvent instanceof JSONObject && !((JSONObject) rawEvent).optString("eventId", "").isEmpty();
    return "entityTypePresent=" + !empty(call.getString("entityType")) +
        ";entityIdPresent=" + !empty(call.getString("entityId")) +
        ";expectedVersionPresent=" + (expectedVersion != null) +
        ";expectedVersionType=" + versionType +
        ";expectedVersionValid=" + (expectedVersion != null && expectedVersion >= 0L && expectedVersion < 9007199254740991L) +
        ";dataPresent=" + (data != null) +
        ";eventPresent=" + (event != null) +
        ";eventIdPresent=" + eventIdPresent;
  }

  @PluginMethod public void getLastStorageDiagnostic(PluginCall call) {
    String report = getContext().getSharedPreferences("aurelia_storage_diagnostics_v1", android.content.Context.MODE_PRIVATE)
        .getString("last_report", "No secure storage diagnostic has been captured.");
    JSObject result = new JSObject();
    result.put("report", report);
    call.resolve(result);
  }

  @PluginMethod public void ensureDatabaseUnlocked(PluginCall call) {
    synchronized (this) {
      if (databaseAuthInFlight) { call.reject("Android device authentication is already in progress.", "PMS_DEVICE_AUTH_IN_PROGRESS"); return; }
      if (PmsUnlockManager.isUnlocked()) {
        JSObject ready = new JSObject(); ready.put("unlocked", true); ready.put("factor", "android-device-credential");
        call.resolve(ready); return;
      }
      databaseAuthInFlight = true;
    }
    io.execute(() -> {
      try {
        boolean configured = PmsUnlockManager.isConfigured(getContext());
        if (!configured && PmsUnlockManager.hasLegacyState(getContext())) {
          if (!PmsUnlockManager.hasLegacyBiometricEnvelope(getContext())) {
            throw new SecurityException("Legacy SQLCipher data has no usable biometric envelope. The original legacy PIN is required for a one-time migration; no replacement key will be generated.");
          }
          javax.crypto.Cipher legacyCipher = PmsUnlockManager.prepareLegacyBiometricUnlockCipher(getContext());
          if (getActivity() == null) throw new IllegalStateException("Android authentication host is unavailable.");
          getActivity().runOnUiThread(() -> authenticateLegacyBiometric(call, legacyCipher));
          return;
        }
        javax.crypto.Cipher cipher = configured
            ? PmsUnlockManager.prepareDeviceUnlockCipher(getContext())
            : PmsUnlockManager.prepareSetupCipher(getContext());
        boolean enrolling = !configured;
        if (getActivity() == null) throw new IllegalStateException("Android authentication host is unavailable.");
        getActivity().runOnUiThread(() -> authenticateDeviceCredential(call, cipher, enrolling));
      } catch (Exception e) {
        saveStorageDiagnostic("device-auth-preparation", e);
        synchronized (this) { databaseAuthInFlight = false; }
        call.reject("Aurelia PMS could not securely unlock its encrypted database.", "PMS_DEVICE_AUTH_PREPARATION_FAILED", e);
      }
    });
  }

  private void authenticateLegacyBiometric(PluginCall call, javax.crypto.Cipher cipher) {
    if (!(getActivity() instanceof FragmentActivity)) {
      PmsUnlockManager.lock();
      synchronized (this) { databaseAuthInFlight = false; }
      saveStorageDiagnostic("device-auth-host", "category=fragment-activity-unavailable;flow=legacy");
      call.reject("Android authentication host is unavailable for legacy migration.", "PMS_DEVICE_AUTH_HOST_UNAVAILABLE"); return;
    }
    Executor executor = ContextCompat.getMainExecutor(getContext());
    BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) getActivity(), executor,
        new BiometricPrompt.AuthenticationCallback() {
          @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
            super.onAuthenticationSucceeded(result);
            io.execute(() -> {
              try {
                javax.crypto.Cipher authenticated = result.getCryptoObject() == null ? null : result.getCryptoObject().getCipher();
                if (authenticated == null) throw new SecurityException("Legacy authenticated Keystore cipher was not returned.");
                PmsUnlockManager.finishLegacyBiometricUnlock(authenticated);
                javax.crypto.Cipher rewrap = PmsUnlockManager.prepareDeviceRewrapCipher(getContext());
                if (getActivity() == null) throw new IllegalStateException("Android authentication host was lost during legacy migration.");
                getActivity().runOnUiThread(() -> authenticateDeviceCredential(call, rewrap, true, true));
              } catch (Exception error) {
                PmsUnlockManager.lock();
                synchronized (CapacitorPmsStoragePlugin.this) { databaseAuthInFlight = false; }
                call.reject("Legacy SQLCipher data could not be rewrapped with the Android device credential.", "PMS_LEGACY_REWRAP_FAILED", error);
              }
            });
          }
          @Override public void onAuthenticationError(int code, CharSequence message) {
            super.onAuthenticationError(code, message);
            PmsUnlockManager.lock();
            synchronized (CapacitorPmsStoragePlugin.this) { databaseAuthInFlight = false; }
            String[] failure = authenticationFailure(code);
            saveStorageDiagnostic("legacy-biometric-prompt", "authErrorCode=" + code + ";category=" + failure[0]);
            call.reject("Android device authentication did not complete.", failure[1]);
          }
          @Override public void onAuthenticationFailed() { super.onAuthenticationFailed(); }
        });
    BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
        .setTitle("Migrate Aurelia PMS database")
        .setSubtitle("Verify the previously enrolled biometric once, then protect this database with your Android screen lock.")
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        .build();
    prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
  }

  private void authenticateDeviceCredential(PluginCall call, javax.crypto.Cipher cipher, boolean enrolling) {
    authenticateDeviceCredential(call, cipher, enrolling, false);
  }

  private void authenticateDeviceCredential(PluginCall call, javax.crypto.Cipher cipher, boolean enrolling, boolean legacyMigration) {
    if (!(getActivity() instanceof FragmentActivity)) {
      PmsUnlockManager.cancelPendingSetup();
      if (legacyMigration) PmsUnlockManager.lock();
      synchronized (this) { databaseAuthInFlight = false; }
      saveStorageDiagnostic("device-auth-host", "category=fragment-activity-unavailable;flow=" + (legacyMigration ? "legacy" : "device"));
      call.reject("Android authentication host is unavailable.", "PMS_DEVICE_AUTH_HOST_UNAVAILABLE"); return;
    }
    Executor executor = ContextCompat.getMainExecutor(getContext());
    BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) getActivity(), executor,
        new BiometricPrompt.AuthenticationCallback() {
          @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
            super.onAuthenticationSucceeded(result);
            io.execute(() -> {
              try {
                javax.crypto.Cipher authenticated = result.getCryptoObject() == null ? null : result.getCryptoObject().getCipher();
                if (authenticated == null) throw new SecurityException("Authenticated Keystore cipher was not returned.");
                if (enrolling) PmsUnlockManager.saveDeviceEnvelope(authenticated);
                else PmsUnlockManager.finishDeviceUnlock(authenticated);
                JSObject out = new JSObject(); out.put("unlocked", true); out.put("factor", "android-device-credential");
                call.resolve(out);
              } catch (Exception e) {
                PmsUnlockManager.cancelPendingSetup();
                if (legacyMigration) PmsUnlockManager.lock();
                Throwable root = e;
                while (root.getCause() != null && root.getCause() != root) root = root.getCause();
                String rootType = root.getClass().getSimpleName();
                saveStorageDiagnostic("device-auth-dek-unlock", e);
                android.util.Log.e("AureliaPmsStorage", "Device credential succeeded but SQLCipher DEK envelope unwrap failed (" + rootType + ").", e);
                call.reject("Android device authentication did not unlock the PMS database (" + rootType + ").", "PMS_DEVICE_AUTH_CRYPTO_FAILED", e);
              } finally { synchronized (CapacitorPmsStoragePlugin.this) { databaseAuthInFlight = false; } }
            });
          }
          @Override public void onAuthenticationError(int code, CharSequence message) {
            super.onAuthenticationError(code, message);
            if (enrolling) PmsUnlockManager.cancelPendingSetup();
            if (legacyMigration) PmsUnlockManager.lock();
            synchronized (CapacitorPmsStoragePlugin.this) { databaseAuthInFlight = false; }
            String[] failure = authenticationFailure(code);
            String stage = legacyMigration ? "legacy-biometric-prompt" : "device-auth-prompt";
            saveStorageDiagnostic(stage, "authErrorCode=" + code + ";category=" + failure[0]);
            call.reject("Android device authentication did not complete.", failure[1]);
          }
          @Override public void onAuthenticationFailed() { super.onAuthenticationFailed(); }
        });
    BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
        .setTitle("Unlock Aurelia PMS")
        .setSubtitle("Authenticate with your device screen lock or an enrolled strong biometric.")
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG
            | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
        .build();
    prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
  }

  @PluginMethod public void lockDatabase(PluginCall call) {
    io.execute(() -> {
      try {
        synchronized (this) {
          LocalPmsRepository current = repository;
          repository = null;
          if (current != null) current.close();
        }
        JSObject result = new JSObject();
        result.put("locked", true);
        call.resolve(result);
      } catch (Exception error) {
        call.reject("PMS database lock failed", "PMS_LOCK_FAILED", error);
      } finally {
        // Never retain the in-memory DEK when an explicit lock was requested,
        // including when closing/checkpointing the repository reports an error.
        PmsUnlockManager.lock();
      }
    });
  }

  @PluginMethod public void initializeStorage(PluginCall call) {
    io.execute(() -> { try {
      repository().getWritableDatabase();
      JSONObject integrity=repository().storageIntegrityCheck();
      if(!integrity.optBoolean("ok",false))throw new IllegalStateException("SQLite integrity_check failed at startup");
      JSONObject authority=repository().storageAuthority();
      if(!"legacy".equals(authority.optString("state"))&&!"migrating".equals(authority.optString("state"))&&!"canonical".equals(authority.optString("state")))throw new IllegalStateException("Invalid SQLite authority state");
      // Retire old unlock envelopes only after the existing SQLCipher database opened
      // with the rewrapped DEK and both SQLCipher integrity checks succeeded.
      PmsUnlockManager.commitLegacyMigration(getContext());
      JSObject r=new JSObject();r.put("success",true);r.put("engine","android-sqlcipher");r.put("contractVersion",2);r.put("keyProtection","android-keystore-auth-per-use-device-credential");r.put("integrity",integrity);r.put("authority",authority);r.put("workspaceEverCanonical",getContext().getSharedPreferences("aurelia_native_storage_v1",android.content.Context.MODE_PRIVATE).getBoolean("workspace_ever_canonical",false));call.resolve(r);
    } catch(Exception e){saveStorageDiagnostic("native-sqlite-initialize",e);call.reject("Native SQLite initialization failed",storageErrorCode(e,"PMS_SQLITE_INIT_FAILED"),e);} });
  }

  @PluginMethod public void getWorkspaceState(PluginCall call) {
    io.execute(() -> {
      try {
        JSONObject workspace = repository().getWorkspaceState();
        JSObject result = new JSObject();
        result.put("workspace", workspace == null ? JSONObject.NULL : workspace);
        call.resolve(result);
      } catch (Exception e) { call.reject("Canonical PMS workspace read failed.", storageErrorCode(e, "PMS_WORKSPACE_READ_FAILED"), e); }
    });
  }

  @PluginMethod public void migrateWorkspace(PluginCall call) {
    String id = call.getString("migrationId"), source = call.getString("sourceKey");
    String timestamp = call.getString("sourceTimestamp"), sourceRaw = call.getString("sourceRaw"), raw = call.getString("raw");
    if (empty(id) || empty(source) || timestamp == null || sourceRaw == null || sourceRaw.isEmpty() || raw == null || raw.isEmpty()) {
      call.reject("A complete source snapshot is required for migration.", "PMS_WORKSPACE_MIGRATION_INVALID"); return;
    }
    io.execute(() -> {
      try {
        JSONObject result = repository().migrateWorkspace(id, source, timestamp, sourceRaw, raw);
        boolean marked = getContext().getSharedPreferences("aurelia_native_storage_v1", android.content.Context.MODE_PRIVATE)
            .edit().putBoolean("workspace_ever_canonical", true).putString("workspace_migration_id", id).commit();
        if (!marked) throw new IllegalStateException("native_workspace_marker_write_failed");
        call.resolve(new JSObject(result.toString()));
      } catch (Exception e) { call.reject("PMS migration was not committed; the browser source remains intact.",
          storageErrorCode(e, "PMS_WORKSPACE_MIGRATION_FAILED"), e); }
    });
  }


  private static String workspaceWriteFailureCode(Throwable error) {
    String storageCode = storageErrorCode(error, "PMS_WORKSPACE_WRITE_FAILED");
    if (!"PMS_WORKSPACE_WRITE_FAILED".equals(storageCode)) return storageCode;
    for (Throwable current = error; current != null; current = current.getCause()) {
      String message = current.getMessage();
      if ("ENTITY_VERSION_CONFLICT".equals(message) ||
          "native_workspace_not_canonical".equals(message) ||
          "workspace_write_readback_mismatch".equals(message) ||
          "workspace_snapshot_schema_invalid".equals(message) ||
          "workspace_integrity_metadata_missing".equals(message) ||
          "workspace_integrity_metadata_mismatch".equals(message) ||
          "workspace_migration_verification_required".equals(message)) {
        return message;
      }
    }
    return "PMS_WORKSPACE_WRITE_FAILED";
  }

  private static Long readSafeWorkspaceVersion(PluginCall call) {
    Object raw = call.getData() == null ? null : call.getData().opt("expectedVersion");
    if (!(raw instanceof Number)) return null;
    Number number = (Number) raw;
    double asDouble = number.doubleValue();
    if (!Double.isFinite(asDouble) || asDouble < 1d ||
        asDouble >= 9007199254740991d || asDouble != Math.rint(asDouble)) return null;
    long value = number.longValue();
    return (double) value == asDouble ? Long.valueOf(value) : null;
  }

  private static String workspaceWritePacketSummary(PluginCall call, Long expectedVersion) {
    JSONObject packet = call.getData();
    Object rawSnapshot = packet == null ? null : packet.opt("raw");
    Object rawVersion = packet == null ? null : packet.opt("expectedVersion");
    return "snapshotPresent=" + (rawSnapshot instanceof String && !((String) rawSnapshot).isEmpty()) +
        ";snapshotType=" + (rawSnapshot == null ? "missing" : rawSnapshot.getClass().getSimpleName()) +
        ";expectedVersionPresent=" + (expectedVersion != null) +
        ";expectedVersionType=" + (rawVersion == null ? "missing" : rawVersion.getClass().getSimpleName()) +
        ";expectedVersionValid=" + (expectedVersion != null && expectedVersion >= 1L && expectedVersion < 9007199254740991L);
  }

  @PluginMethod public void saveWorkspace(PluginCall call) {
    String raw = call.getString("raw");
    Long expected = readSafeWorkspaceVersion(call);
    if (raw == null || raw.isEmpty() || expected == null) {
      saveStorageDiagnostic("workspace-write-validation", workspaceWritePacketSummary(call, expected));
      call.reject("A workspace snapshot and a valid positive expected version are required.", "PMS_WORKSPACE_WRITE_INVALID"); return;
    }
    io.execute(() -> {
      try {
        JSONObject result = repository().saveWorkspace(raw, expected.longValue());
        call.resolve(new JSObject(result.toString()));
      } catch (Exception e) {
        String code = workspaceWriteFailureCode(e);
        // Persist only an allowlisted reason; never raw SQLite text, SQL, IDs or PMS data.
        saveStorageDiagnostic("workspace-write", "code=" + code);
        call.reject("PMS workspace was not saved to SQLCipher (" + code + ").", code, e);
      }
    });
  }

  @PluginMethod public void getEntity(PluginCall call) {
    String type=call.getString("entityType"),id=call.getString("entityId");
    if(empty(type)||empty(id)){call.reject("entityType and entityId are required","PMS_INVALID_IDENTITY");return;}
    io.execute(() -> {try{JSObject r=new JSObject();r.put("entity",repository().getEntity(type,id));call.resolve(r);}catch(Exception e){call.reject("Native SQLite read failed",storageErrorCode(e,"PMS_SQLITE_READ_FAILED"),e);}});
  }
  @PluginMethod public void listEntities(PluginCall call) {
    String type=call.getString("entityType");if(empty(type)){call.reject("entityType is required","PMS_INVALID_IDENTITY");return;}
    io.execute(() -> {try{JSObject r=new JSObject();r.put("entities",repository().listEntities(type));call.resolve(r);}catch(Exception e){call.reject("Native SQLite list failed",storageErrorCode(e,"PMS_SQLITE_LIST_FAILED"),e);}});
  }
  private static Long readSafeTransactionVersion(PluginCall call) {
    Object raw = call.getData() == null ? null : call.getData().opt("expectedVersion");
    if (!(raw instanceof Number)) return null;
    Number number = (Number) raw;
    double asDouble = number.doubleValue();
    if (!Double.isFinite(asDouble) || asDouble < 0d || asDouble >= 9007199254740991d || asDouble != Math.rint(asDouble)) return null;
    long value = number.longValue();
    return (double) value == asDouble ? Long.valueOf(value) : null;
  }

  @PluginMethod public void transactBusinessChange(PluginCall call) {
    String type=call.getString("entityType"),id=call.getString("entityId");Long version=readSafeTransactionVersion(call);JSObject data=call.getObject("data"),event=call.getObject("event");
    if(empty(type)||empty(id)||version==null||data==null||event==null){
      saveStorageDiagnostic("business-transaction-validation", transactionPacketSummary(call, version, data, event));
      call.reject("Invalid native PMS transaction packet","PMS_INVALID_TRANSACTION");return;
    }
    io.execute(() -> {try{JSONObject committed=repository().transactBusinessChange(type,id,version.longValue(),new JSONObject(data.toString()),new JSONObject(event.toString()));call.resolve(new JSObject(committed.toString()));}
      catch(Exception e){saveStorageDiagnostic("business-transaction", e);String code=e.getMessage()!=null&&e.getMessage().contains("ENTITY_VERSION_CONFLICT")?"ENTITY_VERSION_CONFLICT":storageErrorCode(e,"PMS_SQLITE_TRANSACTION_FAILED");call.reject("Native PMS transaction rejected",code,e);}});
  }
  @PluginMethod public void transactBusinessBatch(PluginCall call) {
    JSONArray changes=call.getArray("changes");
    if(changes==null||changes.length()<2||changes.length()>20){saveStorageDiagnostic("business-batch-validation", "changesPresent="+(changes!=null)+";changeCount="+(changes==null?0:changes.length()));call.reject("Invalid multi-entity PMS transaction packet","PMS_INVALID_BUSINESS_BATCH");return;}
    io.execute(() -> {try{JSObject r=new JSObject();r.put("entities",repository().transactBusinessBatch(changes));call.resolve(r);}
      catch(Exception e){saveStorageDiagnostic("business-batch", e);String code=e.getMessage()!=null&&e.getMessage().contains("ENTITY_VERSION_CONFLICT")?"ENTITY_VERSION_CONFLICT":storageErrorCode(e,"PMS_SQLITE_BATCH_FAILED");call.reject("Native multi-entity PMS transaction rejected",code,e);}});
  }
  @PluginMethod public void migrateLegacySnapshot(PluginCall call) {
    String id=call.getString("migrationId"),source=call.getString("sourceKey"),sourceTimestamp=call.getString("sourceTimestamp"),raw=call.getString("raw");
    if(empty(id)||empty(source)||sourceTimestamp==null||raw==null||raw.isEmpty()){call.reject("Exact migration ID, source key and raw snapshot are required","PMS_INVALID_MIGRATION");return;}
    io.execute(() -> {try{JSONObject result=repository().migrateLegacySnapshot(id,source,sourceTimestamp,raw);call.resolve(new JSObject(result.toString()));}
      catch(Exception e){call.reject("Legacy snapshot migration failed",storageErrorCode(e,"PMS_MIGRATION_FAILED"),e);}});
  }
  @PluginMethod public void readMigrationSnapshot(PluginCall call) {
    String id=call.getString("migrationId");if(empty(id)){call.reject("migrationId is required","PMS_INVALID_MIGRATION");return;}
    io.execute(() -> {try{JSObject r=new JSObject();r.put("snapshot",repository().readMigrationSnapshot(id));call.resolve(r);}catch(Exception e){call.reject("Migration snapshot read failed",storageErrorCode(e,"PMS_MIGRATION_READ_FAILED"),e);}});
  }
  @PluginMethod public void claimOutboxBatch(PluginCall call) {
    String device=call.getString("deviceId");Integer requestedLimit=call.getInt("limit");Long requestedLease=call.getLong("leaseMs");
    final int limit=requestedLimit==null?50:requestedLimit.intValue();
    final long lease=requestedLease==null?60000L:requestedLease.longValue();
    if(empty(device)||limit<1||limit>100||lease<1000L||lease>3600000L){call.reject("Invalid outbox lease request","PMS_INVALID_OUTBOX_REQUEST");return;}
    final String owner=device;
    io.execute(() -> {try{JSObject r=new JSObject();r.put("events",repository().claimOutboxBatch(owner,limit,lease));call.resolve(r);}catch(Exception e){call.reject("Outbox claim failed",storageErrorCode(e,"PMS_OUTBOX_CLAIM_FAILED"),e);}});
  }
  @PluginMethod public void acknowledgeOutbox(PluginCall call) {
    String device=call.getString("deviceId");JSONArray a=call.getArray("acknowledgements");
    if(empty(device)||a==null){call.reject("Invalid outbox acknowledgement","PMS_INVALID_OUTBOX_ACK");return;}
    io.execute(() -> {try{JSONObject r=repository().acknowledgeOutbox(device,a);call.resolve(new JSObject(r.toString()));}catch(Exception e){call.reject("Outbox acknowledgement failed",storageErrorCode(e,"PMS_OUTBOX_ACK_FAILED"),e);}});
  }
  @PluginMethod public void retryOutbox(PluginCall call) {
    String device=call.getString("deviceId"),event=call.getString("eventId"),retryAt=call.getString("retryAt"),code=call.getString("errorCode");
    if(empty(device)||empty(event)||empty(retryAt)||empty(code)){call.reject("Invalid outbox retry request","PMS_INVALID_OUTBOX_RETRY");return;}
    io.execute(() -> {try{repository().retryOutbox(device,event,retryAt,code);JSObject r=new JSObject();r.put("success",true);call.resolve(r);}catch(Exception e){call.reject("Outbox retry failed",storageErrorCode(e,"PMS_OUTBOX_RETRY_FAILED"),e);}});
  }
  @PluginMethod public void markOutboxConflict(PluginCall call) {
    String device=call.getString("deviceId"),event=call.getString("eventId"),code=call.getString("conflictCode");
    if(empty(device)||empty(event)||empty(code)){call.reject("Invalid outbox conflict request","PMS_INVALID_OUTBOX_CONFLICT");return;}
    io.execute(() -> {try{repository().markOutboxConflict(device,event,code);JSObject r=new JSObject();r.put("success",true);call.resolve(r);}catch(Exception e){call.reject("Outbox conflict update failed",storageErrorCode(e,"PMS_OUTBOX_CONFLICT_FAILED"),e);}});
  }


  @PluginMethod public void storageGet(PluginCall call) { String store=call.getString("store"),key=call.getString("key");if(empty(store)||empty(key)){call.reject("Storage store and key are required","PMS_STORAGE_INVALID_KEY");return;}io.execute(()->{try{JSONObject value=repository().storageGet(store,key);JSObject out=new JSObject();out.put("value",value==null?JSONObject.NULL:value);call.resolve(out);}catch(Exception e){call.reject("Storage read failed",storageErrorCode(e,"PMS_STORAGE_READ_FAILED"),e);}}); }
  @PluginMethod public void storagePut(PluginCall call) { String store=call.getString("store"),key=call.getString("key");JSObject value=call.getObject("value");if(empty(store)||empty(key)||value==null){call.reject("Storage put requires store, key and object value","PMS_STORAGE_INVALID_PUT");return;}io.execute(()->{try{JSONArray ops=new JSONArray();JSONObject op=new JSONObject();op.put("type","put");op.put("store",store);op.put("key",key);op.put("value",new JSONObject(value.toString()));ops.put(op);repository().storageTransaction(ops);JSObject out=new JSObject();out.put("success",true);call.resolve(out);}catch(Exception e){call.reject("Storage put failed",storageErrorCode(e,"PMS_STORAGE_PUT_FAILED"),e);}}); }
  @PluginMethod public void storageList(PluginCall call) { String store=call.getString("store");if(empty(store)){call.reject("Storage store is required","PMS_STORAGE_INVALID_STORE");return;}io.execute(()->{try{JSObject out=new JSObject();out.put("rows",repository().storageList(store));call.resolve(out);}catch(Exception e){call.reject("Storage list failed",storageErrorCode(e,"PMS_STORAGE_LIST_FAILED"),e);}}); }
  @PluginMethod public void storageTransaction(PluginCall call) { JSONArray operations=call.getArray("operations");if(operations==null||operations.length()<1||operations.length()>100){call.reject("Storage transaction operations must contain 1..100 entries","PMS_STORAGE_INVALID_TRANSACTION");return;}io.execute(()->{try{repository().storageTransaction(operations);JSObject out=new JSObject();out.put("success",true);call.resolve(out);}catch(Exception e){call.reject("Storage transaction failed",storageErrorCode(e,"PMS_STORAGE_TRANSACTION_FAILED"),e);}}); }
  @PluginMethod public void storageIntegrityCheck(PluginCall call) { io.execute(()->{try{call.resolve(new JSObject(repository().storageIntegrityCheck().toString()));}catch(Exception e){call.reject("SQLite integrity check failed",storageErrorCode(e,"PMS_SQLITE_INTEGRITY_FAILED"),e);}}); }
  @PluginMethod public void storageGetAuthority(PluginCall call) { io.execute(()->{try{call.resolve(new JSObject(repository().storageAuthority().toString()));}catch(Exception e){call.reject("Storage authority read failed",storageErrorCode(e,"PMS_AUTHORITY_READ_FAILED"),e);}}); }
  private static String storageErrorCode(Throwable error,String fallback) {
    for(Throwable current=error;current!=null;current=current.getCause()) {
      if(current instanceof SQLiteFullException || "SQLiteFullException".equals(current.getClass().getSimpleName())) return "STORAGE_FULL";
      String storageMessage = current.getMessage();
      if (storageMessage != null) {
        String normalized = storageMessage.toLowerCase(java.util.Locale.ROOT);
        if (normalized.contains("sqlite_full") || normalized.contains("database or disk is full")) return "STORAGE_FULL";
      }
      if(current instanceof StorageSerializationException) return "PMS_STORAGE_SERIALIZATION_FAILED";
      String message=current.getMessage();
      if(message!=null && message.matches("[A-Za-z][A-Za-z0-9_]{2,100}")) {
        String code=message.toUpperCase(java.util.Locale.US);
        return code.startsWith("PMS_") ? code : "PMS_"+code;
      }
    }
    return fallback;
  }
  private static boolean empty(String value){return value==null||value.trim().isEmpty()||value.length()>180;}
}
