package com.aurelia.pms;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.system.Os;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * Crash-recoverable SQLCipher replacement with property identity adoption.
 * PREPARED and VALIDATED swaps roll back on process death; only COMMITTED swaps
 * retain the new database and its matching tenant/property identity.
 */
final class PmsBackupRestoreManager {
  private static final String DATABASE_NAME = "aurelia-pms.db";
  private static final String JOURNAL_NAME = "aurelia-pms.restore-journal";
  private static final int COPY_BUFFER_BYTES = 64 * 1024;
  private static final String IDENTITY_PREFS = "aurelia_local_identity_v1";
  private static final String IDENTITY_PREF_KEY = "identity";
  private static final String IDENTITY_ALIAS = "aurelia.pms.local.identity.v1";

  private PmsBackupRestoreManager() {}

  /** Encrypted local identity transition coupled to the database restore journal. */
  static final class IdentityChange {
    final String previousEnvelope;
    final String targetIdentityJson;
    final String targetEnvelope;
    final boolean identityKeyCreated;
    IdentityChange(String previousEnvelope, String targetIdentityJson,
        String targetEnvelope, boolean identityKeyCreated) {
      this.previousEnvelope = previousEnvelope;
      this.targetIdentityJson = targetIdentityJson;
      this.targetEnvelope = targetEnvelope;
      this.identityKeyCreated = identityKeyCreated;
    }
  }

  static synchronized void recoverInterruptedSwap(Context context) throws Exception {
    File database = context.getDatabasePath(DATABASE_NAME).getCanonicalFile();
    File directory = database.getParentFile();
    if (directory == null) throw new IOException("PMS database directory is unavailable.");
    AtomicFile journal = new AtomicFile(new File(directory, JOURNAL_NAME));
    // AtomicFile.openRead() restores its legacy .bak file to the base path.
    // Do not skip recovery if a process died during journal replacement.
    if (!hasJournalFile(journal)) return;

    JSONObject state;
    try (FileInputStream input = journal.openRead();
         java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream()) {
      byte[] buffer = new byte[4096];
      int read;
      while ((read = input.read(buffer)) != -1) {
        if (bytes.size() + read > 8192) throw new SecurityException("Restore journal exceeds its size limit.");
        bytes.write(buffer, 0, read);
      }
      state = new JSONObject(bytes.toString("UTF-8"));
    }

    if (state.optInt("version", -1) != 1) throw new SecurityException("Restore journal version is invalid.");
    String phase = state.optString("phase", "");
    String stageName = state.optString("stage", "");
    String rollbackName = state.optString("rollback", "");
    boolean hadDatabase = state.optBoolean("hadDatabase", false);
    File stage = safeChild(directory, stageName, "aurelia-pms.restore-");
    File rollback = rollbackName.isEmpty() ? null : safeChild(directory, rollbackName, "aurelia-pms.rollback-");

    boolean committedDatabaseIsNew = "COMMITTED".equals(phase);
    if ("PREPARED".equals(phase)) {
      if (rollback != null && rollback.exists()) {
        deleteIfPresent(database);
        rename(rollback, database);
      } else if (hadDatabase && !database.exists()) {
        throw new SecurityException("Prepared restore lost both the live and rollback databases.");
      } else if (!hadDatabase && database.exists() && (stage == null || !stage.exists())) {
        // A first-time restore crashed after installing the staged database.
        deleteIfPresent(database);
      }
      if (stage != null) deleteIfPresent(stage);
    } else if ("VALIDATED".equals(phase)) {
      // SQLCipher validation alone is not the commit point. The app must reopen
      // the repository and pass domain integrity before finalizeRestore writes COMMITTED.
      if (hadDatabase) {
        if (rollback == null || !rollback.exists()) {
          throw new SecurityException("Validated restore is missing its required rollback database.");
        }
        deleteIfPresent(database);
        rename(rollback, database);
      } else {
        deleteIfPresent(database);
      }
      if (stage != null) deleteIfPresent(stage);
    } else if ("COMMITTED".equals(phase)) {
      if (!database.exists()) {
        if (rollback == null || !rollback.exists()) {
          throw new SecurityException("Committed restore has neither a live nor rollback database.");
        }
        rename(rollback, database);
        committedDatabaseIsNew = false;
      }
      if (rollback != null) deleteIfPresent(rollback);
      if (stage != null) deleteIfPresent(stage);
    } else {
      throw new SecurityException("Restore journal phase is invalid; refusing to open PMS storage.");
    }
    applyIdentityChange(context, state, committedDatabaseIsNew && database.exists());
    deleteSidecars(database);
    journal.delete();
  }

  static synchronized void restoreDatabase(Context context, File decryptedStage, byte[] databaseKey)
      throws Exception {
    restoreDatabase(context, decryptedStage, databaseKey, null);
  }

  static synchronized void restoreDatabase(Context context, File decryptedStage, byte[] databaseKey,
      IdentityChange identityChange) throws Exception {
    if (context == null || decryptedStage == null || !decryptedStage.isFile()
        || databaseKey == null || databaseKey.length != 32) {
      throw new IllegalArgumentException("A verified staged SQLCipher database is required.");
    }
    recoverInterruptedSwap(context);
    File database = context.getDatabasePath(DATABASE_NAME).getCanonicalFile();
    File directory = database.getParentFile();
    if (directory == null || !directory.isDirectory()) {
      throw new IOException("PMS database directory is unavailable.");
    }

    String id = UUID.randomUUID().toString();
    File stage = new File(directory, "aurelia-pms.restore-" + id + ".db");
    File rollback = new File(directory, "aurelia-pms.rollback-" + id + ".db");
    copyAndSync(decryptedStage, stage);
    boolean hadDatabase = database.exists();
    AtomicFile journal = new AtomicFile(new File(directory, JOURNAL_NAME));
    writeJournal(journal, "PREPARED", stage.getName(),
        hadDatabase ? rollback.getName() : "", hadDatabase, identityChange);

    boolean originalMoved = false;
    boolean replacementMoved = false;
    try {
      if (identityChange != null) {
        identityChange = prepareIdentityEnvelope(context, journal, "PREPARED",
            stage.getName(), hadDatabase ? rollback.getName() : "", hadDatabase, identityChange);
      }
      deleteSidecars(database);
      if (hadDatabase) {
        rename(database, rollback);
        originalMoved = true;
      }
      rename(stage, database);
      replacementMoved = true;

      LocalPmsRepository.verifyEncryptedSnapshot(database, databaseKey);
      writeJournal(journal, "VALIDATED", stage.getName(),
          hadDatabase ? rollback.getName() : "", hadDatabase, identityChange);
      applyIdentityChange(context, identityChange, true);
      // The rollback point remains until repository reopen and domain integrity
      // succeed. finalizeRestore writes the durable COMMITTED marker.
    } catch (Exception failure) {
      Exception rollbackFailure = null;
      try {
        if (replacementMoved && database.exists()) deleteIfPresent(database);
        if (originalMoved && rollback.exists()) rename(rollback, database);
        if (!hadDatabase && replacementMoved && database.exists()) deleteIfPresent(database);
        if (stage.exists()) deleteIfPresent(stage);
        applyIdentityChange(context, identityChange, false);
        journal.delete();
        deleteSidecars(database);
      } catch (Exception error) {
        rollbackFailure = error;
      }
      if (rollbackFailure != null) {
        failure.addSuppressed(rollbackFailure);
        throw new IllegalStateException("Restore failed and the previous database/identity could not be fully restored. Keep the app closed and preserve the database directory.", failure);
      }
      throw failure;
    }
  }

  static synchronized void finalizeRestore(Context context) throws Exception {
    File database = context.getDatabasePath(DATABASE_NAME).getCanonicalFile();
    File directory = database.getParentFile();
    if (directory == null) throw new IOException("PMS database directory is unavailable.");
    AtomicFile journal = new AtomicFile(new File(directory, JOURNAL_NAME));
    if (!hasJournalFile(journal)) return;
    JSONObject state = readJournal(journal);
    if (!"VALIDATED".equals(state.optString("phase", ""))) {
      throw new SecurityException("Cannot finalize a restore that has not passed repository integrity validation.");
    }
    String rollbackName = state.optString("rollback", "");
    File rollback = rollbackName.isEmpty() ? null : safeChild(directory, rollbackName, "aurelia-pms.rollback-");
    String stageName = state.optString("stage", "");
    File stage = stageName.isEmpty() ? null : safeChild(directory, stageName, "aurelia-pms.restore-");

    // This durable marker is the restore commit point. Failures before it
    // propagate so the caller rolls back; cleanup after it is best-effort.
    IdentityChange identityChange = identityChangeFrom(state);
    applyIdentityChange(context, identityChange, true);
    writeJournal(journal, "COMMITTED", stageName, rollbackName,
        state.optBoolean("hadDatabase", false), identityChange);
    try {
      if (rollback != null) deleteIfPresent(rollback);
      if (stage != null) deleteIfPresent(stage);
      journal.delete();
    } catch (IOException cleanupError) {
      // The COMMITTED journal makes the new database authoritative. Startup
      // recovery retries cleanup without rolling back the committed restore.
      android.util.Log.w("AureliaBackup", "Restore commit marker is durable; deferred cleanup will be retried at startup.", cleanupError);
    }
  }

  static synchronized void rollbackValidatedRestore(Context context) throws Exception {
    File database = context.getDatabasePath(DATABASE_NAME).getCanonicalFile();
    File directory = database.getParentFile();
    AtomicFile journal = new AtomicFile(new File(directory, JOURNAL_NAME));
    if (!hasJournalFile(journal)) return;
    JSONObject state = readJournal(journal);
    String phase = state.optString("phase", "");
    if (!"VALIDATED".equals(phase)) {
      recoverInterruptedSwap(context);
      return;
    }
    String rollbackName = state.optString("rollback", "");
    File rollback = rollbackName.isEmpty() ? null : safeChild(directory, rollbackName, "aurelia-pms.rollback-");
    if (rollback != null && rollback.exists()) {
      deleteIfPresent(database);
      rename(rollback, database);
    } else if (!state.optBoolean("hadDatabase", false)) {
      deleteIfPresent(database);
    } else {
      throw new SecurityException("The pre-restore rollback database is unavailable.");
    }
    deleteSidecars(database);
    applyIdentityChange(context, state, false);
    journal.delete();
  }

  private static boolean hasJournalFile(AtomicFile journal) {
    File base = journal.getBaseFile();
    return base.exists() || new File(base.getPath() + ".bak").exists();
  }

  private static JSONObject readJournal(AtomicFile journal) throws Exception {
    try (FileInputStream input = journal.openRead();
         java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream()) {
      byte[] buffer = new byte[4096];
      int read;
      while ((read = input.read(buffer)) != -1) {
        if (bytes.size() + read > 8192) throw new SecurityException("Restore journal exceeds its size limit.");
        bytes.write(buffer, 0, read);
      }
      return new JSONObject(bytes.toString("UTF-8"));
    }
  }

  private static void writeJournal(AtomicFile journal, String phase, String stage,
      String rollback, boolean hadDatabase) throws Exception {
    writeJournal(journal, phase, stage, rollback, hadDatabase, null);
  }

  private static void writeJournal(AtomicFile journal, String phase, String stage,
      String rollback, boolean hadDatabase, IdentityChange identityChange) throws Exception {
    JSONObject value = new JSONObject();
    value.put("version", 1);
    value.put("phase", phase);
    value.put("stage", stage);
    value.put("rollback", rollback);
    value.put("hadDatabase", hadDatabase);
    if (identityChange != null) {
      value.put("identityChange", true);
      value.put("previousIdentityEnvelope", identityChange.previousEnvelope == null
          ? JSONObject.NULL : identityChange.previousEnvelope);
      value.put("targetIdentityJson", identityChange.targetIdentityJson);
      value.put("targetIdentityEnvelope", identityChange.targetEnvelope == null
          ? JSONObject.NULL : identityChange.targetEnvelope);
      value.put("identityKeyCreated", identityChange.identityKeyCreated);
    } else {
      value.put("identityChange", false);
    }
    if (value.toString().length() > 8192) throw new SecurityException("Restore journal exceeds its size limit.");
    FileOutputStream output = null;
    try {
      output = journal.startWrite();
      output.write(value.toString().getBytes(StandardCharsets.UTF_8));
      output.flush();
      output.getFD().sync();
      journal.finishWrite(output);
      output = null;
    } catch (Exception error) {
      if (output != null) journal.failWrite(output);
      throw error;
    }
  }

  private static IdentityChange identityChangeFrom(JSONObject state) throws Exception {
    if (state == null || !state.optBoolean("identityChange", false)) return null;
    Object previousValue = state.opt("previousIdentityEnvelope");
    String previous = previousValue == null || previousValue == JSONObject.NULL
        ? null : String.valueOf(previousValue);
    Object targetValue = state.opt("targetIdentityEnvelope");
    String target = targetValue == null || targetValue == JSONObject.NULL
        ? null : String.valueOf(targetValue);
    String targetJson = state.optString("targetIdentityJson", "");
    if (targetJson.isEmpty()) throw new SecurityException("Restore journal target identity is missing.");
    return new IdentityChange(previous, targetJson, target,
        state.optBoolean("identityKeyCreated", false));
  }

  private static IdentityChange prepareIdentityEnvelope(Context context, AtomicFile journal,
      String phase, String stage, String rollback, boolean hadDatabase,
      IdentityChange change) throws Exception {
    if (change.targetEnvelope != null) return change;
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    SecretKey key;
    if (change.identityKeyCreated) {
      if (store.containsAlias(IDENTITY_ALIAS)) {
        throw new SecurityException("A local PMS identity key already exists without its identity envelope.");
      }
      KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
      generator.init(new KeyGenParameterSpec.Builder(IDENTITY_ALIAS,
          KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
          .setKeySize(256)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .setRandomizedEncryptionRequired(true)
          .build());
      key = generator.generateKey();
    } else {
      KeyStore.Entry entry = store.getEntry(IDENTITY_ALIAS, null);
      if (!(entry instanceof KeyStore.SecretKeyEntry)) {
        throw new SecurityException("The existing local PMS identity Keystore key is missing.");
      }
      key = ((KeyStore.SecretKeyEntry) entry).getSecretKey();
    }
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, key);
    byte[] iv = cipher.getIV();
    byte[] plaintext = change.targetIdentityJson.getBytes(StandardCharsets.UTF_8);
    byte[] encrypted = null;
    try {
      encrypted = cipher.doFinal(plaintext);
      String envelope = Base64.encodeToString(iv, Base64.NO_WRAP) + ":"
          + Base64.encodeToString(encrypted, Base64.NO_WRAP);
      IdentityChange prepared = new IdentityChange(change.previousEnvelope,
          change.targetIdentityJson, envelope, change.identityKeyCreated);
      writeJournal(journal, phase, stage, rollback, hadDatabase, prepared);
      return prepared;
    } finally {
      java.util.Arrays.fill(iv, (byte) 0);
      java.util.Arrays.fill(plaintext, (byte) 0);
      if (encrypted != null) java.util.Arrays.fill(encrypted, (byte) 0);
    }
  }

  private static void applyIdentityChange(Context context, JSONObject state,
      boolean committed) throws Exception {
    applyIdentityChange(context, identityChangeFrom(state), committed);
  }

  private static void applyIdentityChange(Context context, IdentityChange change,
      boolean committed) throws Exception {
    if (change == null) return;
    String envelope = committed ? change.targetEnvelope : change.previousEnvelope;
    if (committed && (envelope == null || envelope.isEmpty())) {
      throw new SecurityException("Committed restore is missing its target identity envelope.");
    }
    SharedPreferences prefs = context.getSharedPreferences(IDENTITY_PREFS, Context.MODE_PRIVATE);
    SharedPreferences.Editor editor = prefs.edit();
    if (envelope == null) editor.remove(IDENTITY_PREF_KEY);
    else editor.putString(IDENTITY_PREF_KEY, envelope);
    if (!editor.commit()) throw new IOException("Could not persist the restored PMS property identity.");
    if (!committed && change.identityKeyCreated && change.previousEnvelope == null) {
      KeyStore store = KeyStore.getInstance("AndroidKeyStore");
      store.load(null);
      if (store.containsAlias(IDENTITY_ALIAS)) store.deleteEntry(IDENTITY_ALIAS);
    }
  }

  private static File safeChild(File directory, String name, String requiredPrefix) throws IOException {
    if (name == null || name.isEmpty()) return null;
    if (!name.startsWith(requiredPrefix) || !name.matches("[A-Za-z0-9._-]{1,180}")) {
      throw new SecurityException("Restore journal contains an unsafe file name.");
    }
    File child = new File(directory, name).getCanonicalFile();
    if (!directory.getCanonicalPath().equals(child.getParent())) {
      throw new SecurityException("Restore journal path escapes the private database directory.");
    }
    return child;
  }

  private static void copyAndSync(File source, File destination) throws IOException {
    if (destination.exists()) throw new IOException("Restore staging destination already exists.");
    byte[] buffer = new byte[COPY_BUFFER_BYTES];
    try (FileInputStream input = new FileInputStream(source);
         FileOutputStream output = new FileOutputStream(destination)) {
      int read;
      while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
      output.flush();
      output.getFD().sync();
    } catch (IOException error) {
      deleteIfPresent(destination);
      throw error;
    } finally {
      java.util.Arrays.fill(buffer, (byte) 0);
    }
  }

  private static void rename(File source, File destination) throws Exception {
    if (!source.exists() || destination.exists()) {
      throw new IOException("Atomic PMS restore rename precondition failed.");
    }
    Os.rename(source.getAbsolutePath(), destination.getAbsolutePath());
  }

  private static void deleteSidecars(File database) throws IOException {
    deleteIfPresent(new File(database.getAbsolutePath() + "-wal"));
    deleteIfPresent(new File(database.getAbsolutePath() + "-shm"));
    deleteIfPresent(new File(database.getAbsolutePath() + "-journal"));
  }

  private static void deleteIfPresent(File file) throws IOException {
    if (file != null && file.exists() && !file.delete()) {
      throw new IOException("Could not remove a temporary PMS restore file.");
    }
  }
}
