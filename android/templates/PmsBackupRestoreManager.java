package com.aurelia.pms;

import android.content.Context;
import android.system.Os;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.UUID;
import org.json.JSONObject;

/**
 * Crash-recoverable same-device SQLCipher database replacement.
 *
 * The caller must close the active repository before restore. A durable journal
 * makes PREPARED swaps roll back on process death; VALIDATED swaps keep the new
 * database. All files remain inside the app-private database directory.
 */
final class PmsBackupRestoreManager {
  private static final String DATABASE_NAME = "aurelia-pms.db";
  private static final String JOURNAL_NAME = "aurelia-pms.restore-journal";
  private static final int COPY_BUFFER_BYTES = 64 * 1024;

  private PmsBackupRestoreManager() {}

  static synchronized void recoverInterruptedSwap(Context context) throws Exception {
    File database = context.getDatabasePath(DATABASE_NAME).getCanonicalFile();
    File directory = database.getParentFile();
    if (directory == null) throw new IOException("PMS database directory is unavailable.");
    AtomicFile journal = new AtomicFile(new File(directory, JOURNAL_NAME));
    File journalBase = journal.getBaseFile();
    File journalBackup = new File(journalBase.getPath() + ".bak");
    // AtomicFile.openRead() restores its legacy .bak file to the base path.
    // Do not skip recovery merely because a process died between the backup
    // rename and completion of the replacement journal write.
    if (!journalBase.exists() && !journalBackup.exists()) return;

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
      }
      if (rollback != null) deleteIfPresent(rollback);
      if (stage != null) deleteIfPresent(stage);
    } else {
      throw new SecurityException("Restore journal phase is invalid; refusing to open PMS storage.");
    }
    deleteSidecars(database);
    journal.delete();
  }

  static synchronized void restoreDatabase(Context context, File decryptedStage, byte[] databaseKey)
      throws Exception {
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
    writeJournal(journal, "PREPARED", stage.getName(), hadDatabase ? rollback.getName() : "", hadDatabase);

    boolean originalMoved = false;
    boolean replacementMoved = false;
    try {
      deleteSidecars(database);
      if (hadDatabase) {
        rename(database, rollback);
        originalMoved = true;
      }
      rename(stage, database);
      replacementMoved = true;

      LocalPmsRepository.verifyEncryptedSnapshot(database, databaseKey);
      writeJournal(journal, "VALIDATED", stage.getName(), hadDatabase ? rollback.getName() : "", hadDatabase);

      // Keep the rollback point until the Capacitor repository has reopened and
      // passed its own startup/domain integrity checks. The plugin finalizes it.
    } catch (Exception failure) {
      Exception rollbackFailure = null;
      try {
        if (replacementMoved && database.exists()) deleteIfPresent(database);
        if (originalMoved && rollback.exists()) rename(rollback, database);
        if (!hadDatabase && replacementMoved && database.exists()) deleteIfPresent(database);
        if (stage.exists()) deleteIfPresent(stage);
        journal.delete();
        deleteSidecars(database);
      } catch (Exception error) {
        rollbackFailure = error;
      }
      if (rollbackFailure != null) {
        failure.addSuppressed(rollbackFailure);
        throw new IllegalStateException("Restore failed and the previous database could not be fully restored. Keep the app closed and preserve the database directory.", failure);
      }
      throw failure;
    }
  }

  static synchronized void finalizeRestore(Context context) throws Exception {
    File database = context.getDatabasePath(DATABASE_NAME).getCanonicalFile();
    File directory = database.getParentFile();
    if (directory == null) throw new IOException("PMS database directory is unavailable.");
    AtomicFile journal = new AtomicFile(new File(directory, JOURNAL_NAME));
    if (!journal.getBaseFile().exists()) return;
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
    writeJournal(journal, "COMMITTED", stageName, rollbackName, state.optBoolean("hadDatabase", false));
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
    if (!journal.getBaseFile().exists()) return;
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
    journal.delete();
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
    JSONObject value = new JSONObject();
    value.put("version", 1);
    value.put("phase", phase);
    value.put("stage", stage);
    value.put("rollback", rollback);
    value.put("hadDatabase", hadDatabase);
    FileOutputStream output = null;
    try {
      output = journal.startWrite();
      output.write(value.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
      output.flush();
      output.getFD().sync();
      journal.finishWrite(output);
      output = null;
    } catch (Exception error) {
      if (output != null) journal.failWrite(output);
      throw error;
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
