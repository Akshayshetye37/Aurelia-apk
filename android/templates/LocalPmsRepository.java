package com.aurelia.pms;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import net.zetetic.database.sqlcipher.SQLiteDatabase;
import net.zetetic.database.sqlcipher.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONTokener;
import org.json.JSONObject;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.io.File;
import java.io.FileOutputStream;

/** Durable local entity, migration-snapshot and transactional outbox store. */
final class LocalPmsRepository extends SQLiteOpenHelper {
  private static final String NAME = "aurelia-pms.db";
  private static final int VERSION = 9;
  static final int LEGACY_BACKUP_SCHEMA_VERSION = 8;
  private static final String MIGRATION_KEY = "legacy-localstorage";
  private static final long MAX_DATABASE_BYTES = 512L * 1024L * 1024L;
  private static final long MAX_DATABASE_WAL_BYTES = 64L * 1024L * 1024L;
  private static final int MAX_OUTBOX_ACTIVE_ROWS = 20000;
  private static final int MAX_ACKNOWLEDGED_OUTBOX_ROWS = 5000;
  private static final long ACKNOWLEDGED_OUTBOX_RETENTION_MS = 90L * 24L * 60L * 60L * 1000L;
  private static final int MAX_OUTBOX_PAYLOAD_BYTES = 1024 * 1024;
  private static final int MAX_ENTITY_JSON_BYTES = 16 * 1024 * 1024;
  private static final long MAX_BATCH_ENTITY_JSON_BYTES = 32L * 1024L * 1024L;
  private static final int MAX_STORAGE_VALUE_BYTES = 1024 * 1024;
  private static final long MAX_STORAGE_TRANSACTION_BYTES = 4L * 1024L * 1024L;
  private static final int MAX_STORAGE_LIST_ROWS = 5000;

  static int schemaVersion() { return VERSION; }
  private static final String[] LEGACY_ARRAYS = {"rooms","b","g","t","exp","inv","led","aud"};
  private final byte[] databaseKey;
  private final Context appContext;

  LocalPmsRepository(Context context) {
    this(context, loadDatabaseKey(context));
  }

  private LocalPmsRepository(Context context, byte[] key) {
    super(context.getApplicationContext(), NAME, key, null, VERSION, 0, null, null, true);
    this.databaseKey = key;
    this.appContext = context.getApplicationContext();
  }

  private static byte[] loadDatabaseKey(Context context) {
    System.loadLibrary("sqlcipher");
    return PmsDatabaseKeyManager.requireUnlockedDatabaseKey(context);
  }

  @Override public synchronized void close() {
    try { super.close(); } finally { java.util.Arrays.fill(databaseKey, (byte) 0); }
  }

  synchronized void checkpointAndCloseForRestore() throws Exception {
    SQLiteDatabase db = getWritableDatabase();
    try (Cursor checkpoint = db.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
      if (!checkpoint.moveToFirst() || checkpoint.getInt(0) != 0) {
        throw new IllegalStateException("SQLCipher WAL checkpoint was busy; restore was not started.");
      }
    }
    close();
  }


  /**
   * Exports a transactionally consistent, still-SQLCipher-encrypted copy of the
   * entire PMS database. The destination must remain inside the app-private cache.
   * The caller must wrap this file in the Tink archive before writing to SAF.
   */
  synchronized void exportEncryptedSnapshot(File destination) throws Exception {
    if (destination == null) throw new IllegalArgumentException("Backup snapshot destination is required.");
    File cache = appContext.getCacheDir().getCanonicalFile();
    File target = destination.getCanonicalFile();
    if (!target.getPath().startsWith(cache.getPath() + File.separator)) {
      throw new SecurityException("SQLCipher snapshot destination must be app-private.");
    }
    File parent = target.getParentFile();
    if (parent == null || (!parent.isDirectory() && !parent.mkdirs())) {
      throw new IllegalStateException("Could not create private SQLCipher snapshot directory.");
    }
    if (target.exists() && !target.delete()) {
      throw new IllegalStateException("Could not replace stale private SQLCipher snapshot.");
    }

    SQLiteDatabase db = getWritableDatabase();
    int sourceSchemaVersion = db.getVersion();
    if (sourceSchemaVersion != VERSION) {
      throw new SecurityException("The live SQLCipher database schema does not match the repository version.");
    }
    try (Cursor checkpoint = db.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
      if (!checkpoint.moveToFirst() || checkpoint.getInt(0) != 0) {
        throw new IllegalStateException("SQLCipher WAL checkpoint was busy; backup was not created.");
      }
    }

    boolean attached = false;
    try {
      db.execSQL("ATTACH DATABASE ? AS aurelia_backup KEY ?",
          new Object[]{target.getAbsolutePath(), sqlCipherHexKey(databaseKey)});
      attached = true;
      // rawExecSQL is required because sqlcipher_export is a row-returning SELECT.
      db.rawExecSQL("SELECT sqlcipher_export('aurelia_backup')");
      // SQLCipher export copies schema and data, but not PRAGMA user_version.
      db.execSQL(String.format(java.util.Locale.ROOT,
          "PRAGMA aurelia_backup.user_version = %d", sourceSchemaVersion));
    } finally {
      if (attached) db.execSQL("DETACH DATABASE aurelia_backup");
    }

    if (!target.isFile() || target.length() < 4096L) {
      throw new SecurityException("SQLCipher did not produce a complete database snapshot.");
    }
    try (FileOutputStream sync = new FileOutputStream(target, true)) {
      sync.getFD().sync();
    }
    verifyEncryptedSnapshot(target, databaseKey);
  }

  /**
   * Re-encrypts an authenticated portable SQLCipher snapshot with this device's
   * DEK. The source DEK is used only in memory; the installed database remains
   * protected by the destination device's Android Keystore envelope.
   */
  static void rekeyEncryptedSnapshot(Context context, File source, byte[] sourceKey,
      byte[] destinationKey, File target) throws Exception {
    if (context == null || source == null || target == null || !source.isFile()
        || source.length() < 4096L || source.length() > MAX_DATABASE_BYTES
        || sourceKey == null || sourceKey.length != 32
        || destinationKey == null || destinationKey.length != 32) {
      throw new SecurityException("Portable SQLCipher snapshot re-key inputs are invalid.");
    }
    File cache = context.getCacheDir().getCanonicalFile();
    File sourceFile = source.getCanonicalFile();
    File targetFile = target.getCanonicalFile();
    if (!sourceFile.getPath().startsWith(cache.getPath() + File.separator)
        || !targetFile.getPath().startsWith(cache.getPath() + File.separator)
        || sourceFile.equals(targetFile)) {
      throw new SecurityException("Portable SQLCipher re-key files must remain separate and app-private.");
    }
    File parent = targetFile.getParentFile();
    if (parent == null || (!parent.isDirectory() && !parent.mkdirs())) {
      throw new IllegalStateException("Could not create the private SQLCipher re-key directory.");
    }
    if (targetFile.exists() && !targetFile.delete()) {
      throw new IllegalStateException("Could not replace stale private SQLCipher re-key output.");
    }

    boolean verified = false;
    SQLiteDatabase sourceDb = null;
    boolean attached = false;
    try {
      System.loadLibrary("sqlcipher");
      sourceDb = SQLiteDatabase.openDatabase(sourceFile.getAbsolutePath(), sourceKey,
          null, SQLiteDatabase.OPEN_READWRITE, null);
      int schemaVersion = sourceDb.getVersion();
      if (schemaVersion != VERSION && schemaVersion != LEGACY_BACKUP_SCHEMA_VERSION) {
        throw new SecurityException("Portable source SQLCipher schema version is unsupported.");
      }
      sourceDb.execSQL("ATTACH DATABASE ? AS aurelia_rekey KEY ?",
          new Object[]{targetFile.getAbsolutePath(), sqlCipherHexKey(destinationKey)});
      attached = true;
      sourceDb.rawExecSQL("SELECT sqlcipher_export('aurelia_rekey')");
      sourceDb.execSQL(String.format(java.util.Locale.ROOT,
          "PRAGMA aurelia_rekey.user_version = %d", schemaVersion));
      sourceDb.execSQL("DETACH DATABASE aurelia_rekey");
      attached = false;
      sourceDb.close();
      sourceDb = null;

      if (!targetFile.isFile() || targetFile.length() < 4096L
          || targetFile.length() > MAX_DATABASE_BYTES) {
        throw new SecurityException("SQLCipher did not produce a complete portable restore snapshot.");
      }
      try (FileOutputStream sync = new FileOutputStream(targetFile, true)) {
        sync.getFD().sync();
      }
      verifyEncryptedSnapshot(targetFile, destinationKey);
      verified = true;
    } finally {
      if (sourceDb != null) {
        if (attached) {
          try { sourceDb.execSQL("DETACH DATABASE aurelia_rekey"); }
          catch (Exception detachError) {
            android.util.Log.w("AureliaPms", "Could not detach the portable re-key database cleanly.", detachError);
          }
        }
        sourceDb.close();
      }
      if (!verified && targetFile.exists() && !targetFile.delete()) {
        android.util.Log.w("AureliaPms", "Could not remove an incomplete portable re-key snapshot.");
      }
    }
  }

  /**
   * Restores the schema marker omitted by older sqlcipher_export snapshots.
   * Header version 8 was emitted by builds whose live repository was already
   * version 9, so the authenticated evidence-table columns disambiguate it.
   */
  static void normalizeSnapshotSchemaVersion(File snapshot, byte[] databaseKey, int archiveSchemaVersion)
      throws Exception {
    if (snapshot == null || !snapshot.isFile() || databaseKey == null || databaseKey.length != 32) {
      throw new SecurityException("SQLCipher snapshot schema metadata is unavailable.");
    }
    if (archiveSchemaVersion != VERSION && archiveSchemaVersion != LEGACY_BACKUP_SCHEMA_VERSION) {
      throw new SecurityException("Backup archive schema version is unsupported.");
    }
    System.loadLibrary("sqlcipher");
    SQLiteDatabase database = SQLiteDatabase.openDatabase(snapshot.getAbsolutePath(),
        sqlCipherHexKey(databaseKey), null, SQLiteDatabase.OPEN_READWRITE, null);
    try {
      int schemaVersion = database.getVersion();
      boolean hasSenderVpa = hasEvidenceColumn(database, "sender_vpa");
      boolean hasSenderName = hasEvidenceColumn(database, "sender_name");
      if (!hasSenderVpa) {
        throw new SecurityException("SQLCipher snapshot is missing the required UPI evidence schema.");
      }
      if (schemaVersion == 0) {
        schemaVersion = hasSenderName ? VERSION : LEGACY_BACKUP_SCHEMA_VERSION;
        database.setVersion(schemaVersion);
      } else if (schemaVersion == LEGACY_BACKUP_SCHEMA_VERSION && hasSenderName) {
        // Older backups carried header v8 even when the source DB had v9 tables.
        schemaVersion = VERSION;
        database.setVersion(schemaVersion);
      } else if (schemaVersion != LEGACY_BACKUP_SCHEMA_VERSION && schemaVersion != VERSION) {
        throw new SecurityException("SQLCipher snapshot database version is unsupported.");
      }
      if (schemaVersion == VERSION && !hasSenderName) {
        throw new SecurityException("SQLCipher schema v9 is missing its sender-name column.");
      }
      if (archiveSchemaVersion == VERSION && schemaVersion != VERSION) {
        throw new SecurityException("Backup header and SQLCipher database schema do not match.");
      }
    } finally {
      database.close();
    }
  }

  private static boolean hasEvidenceColumn(SQLiteDatabase database, String expectedColumn) {
    try (Cursor columns = database.rawQuery("PRAGMA table_info(aurelia_upi_evidence)", null)) {
      int nameIndex = columns.getColumnIndex("name");
      if (nameIndex < 0) throw new SecurityException("UPI evidence schema metadata is invalid.");
      while (columns.moveToNext()) {
        if (expectedColumn.equalsIgnoreCase(columns.getString(nameIndex))) return true;
      }
      return false;
    }
  }

  /** Validates SQLCipher authentication, SQLite integrity and required PMS tables. */
  static void verifyEncryptedSnapshot(File snapshot, byte[] databaseKey) throws Exception {
    if (snapshot == null || !snapshot.isFile() || snapshot.length() < 4096L
        || databaseKey == null || databaseKey.length != 32) {
      throw new SecurityException("SQLCipher snapshot is missing or invalid.");
    }
    System.loadLibrary("sqlcipher");
    SQLiteDatabase check = SQLiteDatabase.openDatabase(snapshot.getAbsolutePath(),
        sqlCipherHexKey(databaseKey), null, SQLiteDatabase.OPEN_READONLY, null);
    try {
      int schemaVersion = check.getVersion();
      boolean hasSenderVpa = hasEvidenceColumn(check, "sender_vpa");
      boolean hasSenderName = hasEvidenceColumn(check, "sender_name");
      if ((schemaVersion != VERSION && schemaVersion != LEGACY_BACKUP_SCHEMA_VERSION)
          || !hasSenderVpa || (schemaVersion == VERSION && !hasSenderName)
          || (schemaVersion == LEGACY_BACKUP_SCHEMA_VERSION && hasSenderName)) {
        throw new SecurityException("SQLCipher snapshot schema version or evidence columns are inconsistent.");
      }
      try (Cursor integrity = check.rawQuery("PRAGMA integrity_check", null)) {
        if (!integrity.moveToFirst() || !"ok".equalsIgnoreCase(integrity.getString(0))) {
          throw new SecurityException("Restored SQLCipher database failed SQLite integrity_check.");
        }
      }
      try (Cursor cipher = check.rawQuery("PRAGMA cipher_integrity_check", null)) {
        if (cipher.moveToFirst()) {
          throw new SecurityException("Restored SQLCipher database failed cipher_integrity_check.");
        }
      }
      String[] requiredTables = {
        "pms_entities", "pms_outbox", "pms_migrations", "pms_migration_snapshots",
        "pms_meta", "pms_legacy_backup", "pms_authority", "aurelia_upi_evidence"
      };
      for (String table : requiredTables) {
        try (Cursor exists = check.rawQuery(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
            new String[]{table})) {
          if (!exists.moveToFirst()) throw new SecurityException("Required PMS table is missing from SQLCipher snapshot.");
        }
      }
      try (Cursor workspace = check.rawQuery(
          "SELECT data_json FROM pms_entities WHERE entity_type='workspace' AND entity_id='current'", null)) {
        if (workspace.moveToFirst()) {
          JSONObject data = new JSONObject(workspace.getString(0));
          if (!(data.opt("settings") instanceof JSONObject)) {
            throw new SecurityException("SQLCipher snapshot workspace schema is invalid.");
          }
        }
      }
    } finally {
      check.close();
    }
  }

  private static String sqlCipherHexKey(byte[] key) {
    if (key == null || key.length != 32) throw new IllegalArgumentException("SQLCipher DEK must be 256 bits.");
    StringBuilder value = new StringBuilder(2 + key.length * 2);
    value.append("x'");
    for (byte item : key) value.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
    return value.append("'").toString();
  }

  @Override public void onConfigure(SQLiteDatabase db) { super.onConfigure(db); db.setForeignKeyConstraintsEnabled(true); try(Cursor mode=db.rawQuery("PRAGMA journal_mode=WAL",null)){if(!mode.moveToFirst()||!"wal".equalsIgnoreCase(mode.getString(0)))throw new IllegalStateException("SQLite WAL mode could not be enabled");} db.execSQL("PRAGMA synchronous=FULL"); db.execSQL("PRAGMA cipher_memory_security=ON"); }

  @Override public void onCreate(SQLiteDatabase db) {
    db.execSQL("PRAGMA foreign_keys=ON");
    db.execSQL("CREATE TABLE pms_entities(entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,version INTEGER NOT NULL CHECK(version>=1),data_json TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(entity_type,entity_id))");
    db.execSQL("CREATE TABLE pms_outbox(event_id TEXT PRIMARY KEY NOT NULL,tenant_id TEXT NOT NULL,property_id TEXT NOT NULL,device_id TEXT NOT NULL,entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,sequence INTEGER NOT NULL CHECK(sequence>=1),event_type TEXT NOT NULL,schema_version INTEGER NOT NULL,occurred_at TEXT NOT NULL,payload_json TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('PENDING','IN_FLIGHT','ACKNOWLEDGED','RETRY','CONFLICT')),attempts INTEGER NOT NULL DEFAULT 0,retry_at_ms INTEGER,lease_owner TEXT,lease_until INTEGER,last_error_code TEXT,created_at INTEGER NOT NULL,acknowledged_at INTEGER,UNIQUE(entity_type,entity_id,sequence))");
    db.execSQL("CREATE INDEX pms_outbox_delivery_idx ON pms_outbox(status,retry_at_ms,created_at)");
    db.execSQL("CREATE TABLE pms_migrations(migration_key TEXT PRIMARY KEY NOT NULL,migration_id TEXT NOT NULL,source_key TEXT NOT NULL,completed_at INTEGER NOT NULL,entity_count INTEGER NOT NULL)");
    db.execSQL("CREATE TABLE pms_migration_snapshots(snapshot_id TEXT PRIMARY KEY NOT NULL,source_key TEXT NOT NULL,raw_json TEXT NOT NULL,source_timestamp TEXT NOT NULL,created_at INTEGER NOT NULL,format_version INTEGER NOT NULL)");
    db.execSQL("CREATE TABLE pms_meta(meta_key TEXT PRIMARY KEY NOT NULL,value_json TEXT NOT NULL,updated_at INTEGER NOT NULL)");
    db.execSQL("CREATE TABLE pms_legacy_backup(backup_id TEXT PRIMARY KEY NOT NULL,raw_json TEXT NOT NULL,sha256 TEXT,created_at INTEGER NOT NULL)");
    db.execSQL("CREATE TABLE pms_migration_checkpoints(migration_id TEXT NOT NULL,table_name TEXT NOT NULL,last_id TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(migration_id,table_name))");
    db.execSQL("CREATE TABLE pms_authority(singleton INTEGER PRIMARY KEY CHECK(singleton=1),state TEXT NOT NULL CHECK(state IN ('legacy','migrating','canonical')),migration_id TEXT,updated_at INTEGER NOT NULL)");
    db.execSQL("INSERT OR IGNORE INTO pms_authority(singleton,state,migration_id,updated_at) VALUES(1,'legacy',NULL,0)");
    db.execSQL("CREATE TABLE aurelia_upi_evidence(evidence_id TEXT PRIMARY KEY NOT NULL,source_package TEXT NOT NULL,amount_paise INTEGER NOT NULL CHECK(amount_paise>0),utr TEXT,sender_vpa TEXT,sender_name TEXT,raw_text TEXT NOT NULL,received_at INTEGER NOT NULL,fingerprint TEXT NOT NULL UNIQUE,status TEXT NOT NULL CHECK(status IN ('OBSERVED','CONFIRMED','REJECTED','DUPLICATE','CONFLICT')),review_note TEXT,reviewed_by TEXT,reviewed_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)");
    db.execSQL("CREATE INDEX aurelia_upi_evidence_time_idx ON aurelia_upi_evidence(received_at DESC)");
    db.execSQL("CREATE INDEX aurelia_upi_evidence_utr_idx ON aurelia_upi_evidence(utr,amount_paise)");
  }
  @Override public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion) {
    if(oldVersion<2) db.execSQL("ALTER TABLE pms_outbox ADD COLUMN acknowledged_at INTEGER");
    if(oldVersion<3) {
      db.execSQL("ALTER TABLE pms_migration_snapshots ADD COLUMN source_timestamp TEXT NOT NULL DEFAULT ''");
      db.execSQL("ALTER TABLE pms_migration_snapshots ADD COLUMN format_version INTEGER NOT NULL DEFAULT 1");
    }
    if(oldVersion<4) {
      db.execSQL("CREATE TABLE IF NOT EXISTS pms_meta(meta_key TEXT PRIMARY KEY NOT NULL,value_json TEXT NOT NULL,updated_at INTEGER NOT NULL)");
      db.execSQL("CREATE TABLE IF NOT EXISTS pms_legacy_backup(backup_id TEXT PRIMARY KEY NOT NULL,raw_json TEXT NOT NULL,sha256 TEXT,created_at INTEGER NOT NULL)");
      db.execSQL("CREATE TABLE IF NOT EXISTS pms_authority(singleton INTEGER PRIMARY KEY CHECK(singleton=1),state TEXT NOT NULL CHECK(state IN ('legacy','migrating','canonical')),migration_id TEXT,updated_at INTEGER NOT NULL)");
      db.execSQL("INSERT OR IGNORE INTO pms_authority(singleton,state,migration_id,updated_at) VALUES(1,'legacy',NULL,0)");
    }
    if(oldVersion<5) db.execSQL("CREATE TABLE IF NOT EXISTS pms_migration_checkpoints(migration_id TEXT NOT NULL,table_name TEXT NOT NULL,last_id TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(migration_id,table_name))");
    if(oldVersion<6) {
      db.execSQL("ALTER TABLE pms_outbox ADD COLUMN retry_at_ms INTEGER");
      java.util.ArrayList<String[]> legacyRetries=new java.util.ArrayList<>();
      try(Cursor legacy=db.rawQuery("SELECT event_id,retry_at FROM pms_outbox WHERE retry_at IS NOT NULL",null)) {
        while(legacy.moveToNext())legacyRetries.add(new String[]{legacy.getString(0),legacy.getString(1)});
      }
      for(String[] legacyRow:legacyRetries) {
        double parsed=parseDate(legacyRow[1]);
        if(!Double.isFinite(parsed)||parsed<0d||parsed>9007199254740991d)
          throw new IllegalStateException("legacy_outbox_retry_timestamp_invalid");
        ContentValues migrated=new ContentValues();migrated.put("retry_at_ms",(long)parsed);
        if(db.update("pms_outbox",migrated,"event_id=?",new String[]{legacyRow[0]})!=1)
          throw new IllegalStateException("legacy_outbox_retry_migration_mismatch");
      }
      db.execSQL("DROP INDEX IF EXISTS pms_outbox_delivery_idx");
      db.execSQL("CREATE INDEX pms_outbox_delivery_idx ON pms_outbox(status,retry_at_ms,created_at)");
    }
    if(oldVersion<7) {
      db.execSQL("CREATE TABLE IF NOT EXISTS aurelia_upi_evidence(evidence_id TEXT PRIMARY KEY NOT NULL,source_package TEXT NOT NULL,amount_paise INTEGER NOT NULL CHECK(amount_paise>0),utr TEXT,raw_text TEXT NOT NULL,received_at INTEGER NOT NULL,fingerprint TEXT NOT NULL UNIQUE,status TEXT NOT NULL CHECK(status IN ('OBSERVED','CONFIRMED','REJECTED','DUPLICATE','CONFLICT')),review_note TEXT,reviewed_by TEXT,reviewed_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)");
      db.execSQL("CREATE INDEX IF NOT EXISTS aurelia_upi_evidence_time_idx ON aurelia_upi_evidence(received_at DESC)");
      db.execSQL("CREATE INDEX IF NOT EXISTS aurelia_upi_evidence_utr_idx ON aurelia_upi_evidence(utr,amount_paise)");
    }
    if(oldVersion<8) db.execSQL("ALTER TABLE aurelia_upi_evidence ADD COLUMN sender_vpa TEXT");
    if(oldVersion<9) db.execSQL("ALTER TABLE aurelia_upi_evidence ADD COLUMN sender_name TEXT");
    if(newVersion>VERSION) throw new IllegalStateException("Explicit versioned PMS repository migration required");
  }

  private static long jsonBytes(String value) {
    return value == null ? 0L : value.getBytes(StandardCharsets.UTF_8).length;
  }

  private static void requireJsonBytes(String value, long maximum, String code) {
    if (jsonBytes(value) > maximum) throw new IllegalArgumentException(code);
  }

  /** Checks allocated database pages before a write transaction is committed. */
  private static void ensureDatabaseCapacity(SQLiteDatabase db) {
    long pages, pageSize;
    try (Cursor count = db.rawQuery("PRAGMA page_count", null);
         Cursor size = db.rawQuery("PRAGMA page_size", null)) {
      if (!count.moveToFirst() || !size.moveToFirst()) throw new IllegalStateException("database_capacity_unavailable");
      pages = count.getLong(0);
      pageSize = size.getLong(0);
    }
    final long allocated;
    try { allocated = Math.multiplyExact(pages, pageSize); }
    catch (ArithmeticException overflow) { throw new IllegalStateException("database_capacity_overflow", overflow); }
    File databaseFile = new File(db.getPath());
    File walFile = new File(db.getPath() + "-wal");
    long databaseBytes = databaseFile.isFile() ? databaseFile.length() : 0L;
    long walBytes = walFile.isFile() ? walFile.length() : 0L;
    // Keep the main database within the backup ceiling while allowing a bounded
    // WAL sidecar. A full database file may contain reusable free pages; do not
    // reject writes solely because the WAL makes the combined footprint exceed
    // the archive ceiling by a small amount.
    if (allocated > MAX_DATABASE_BYTES || databaseBytes > MAX_DATABASE_BYTES
        || walBytes > MAX_DATABASE_WAL_BYTES) {
      throw new IllegalStateException("PMS_DATABASE_CAPACITY_REACHED");
    }
  }

  private static final long MAX_STORAGE_LIST_BYTES = 16L * 1024L * 1024L;

  private static void requireBoundedResultCount(SQLiteDatabase db, String table) {
    final String query;
    switch (table) {
      case "pms_meta": query = "SELECT COUNT(*),COALESCE(SUM(LENGTH(CAST(value_json AS BLOB))),0) FROM pms_meta"; break;
      case "pms_legacy_backup": query = "SELECT COUNT(*),COALESCE(SUM(LENGTH(CAST(raw_json AS BLOB))),0) FROM pms_legacy_backup"; break;
      case "pms_entities": query = "SELECT COUNT(*),COALESCE(SUM(LENGTH(CAST(data_json AS BLOB))),0) FROM pms_entities"; break;
      case "pms_migration_snapshots": query = "SELECT COUNT(*),COALESCE(SUM(LENGTH(CAST(raw_json AS BLOB))),0) FROM pms_migration_snapshots"; break;
      case "pms_outbox": query = "SELECT COUNT(*),COALESCE(SUM(LENGTH(CAST(payload_json AS BLOB))),0) FROM pms_outbox"; break;
      default: throw new IllegalArgumentException("unsupported_storage_count_table");
    }
    try (Cursor count = db.rawQuery(query, null)) {
      if (!count.moveToFirst() || count.getLong(0) > MAX_STORAGE_LIST_ROWS
          || count.getLong(1) > MAX_STORAGE_LIST_BYTES) {
        throw new IllegalStateException("PMS_STORAGE_LIST_LIMIT_REACHED");
      }
    }
  }

  /** Keep acknowledged delivery history bounded; never prune pending, retry or conflict events. */
  private static void pruneAcknowledgedOutbox(SQLiteDatabase db) {
    long cutoff = System.currentTimeMillis() - ACKNOWLEDGED_OUTBOX_RETENTION_MS;
    db.delete("pms_outbox",
        "status='ACKNOWLEDGED' AND (acknowledged_at<? OR event_id NOT IN " +
        "(SELECT event_id FROM pms_outbox WHERE status='ACKNOWLEDGED' ORDER BY acknowledged_at DESC,event_id DESC LIMIT ?))",
        new String[]{String.valueOf(cutoff), String.valueOf(MAX_ACKNOWLEDGED_OUTBOX_ROWS)});
  }

  private static void requireOutboxCapacity(SQLiteDatabase db, int incoming) {
    pruneAcknowledgedOutbox(db);
    try (Cursor count = db.rawQuery("SELECT COUNT(*) FROM pms_outbox WHERE status<>'ACKNOWLEDGED'", null)) {
      if (!count.moveToFirst() || count.getLong(0) + incoming > MAX_OUTBOX_ACTIVE_ROWS) {
        throw new IllegalStateException("PMS_OUTBOX_CAPACITY_REACHED");
      }
    }
  }

  synchronized JSONObject getEntity(String type,String id) {
    long queryStartedAt = android.os.SystemClock.elapsedRealtime();
    validateIdentity(type,"entity type"); validateIdentity(id,"entity ID");
    try(Cursor c=getReadableDatabase().rawQuery("SELECT version,data_json,updated_at FROM pms_entities WHERE entity_type=? AND entity_id=?",new String[]{type,id})) {
      if(!c.moveToFirst())return null;
      JSONObject out=new JSONObject(); out.put("key",type+":"+id);out.put("type",type);out.put("id",id);out.put("version",c.getLong(0));out.put("data",new JSONTokener(c.getString(1)).nextValue());out.put("updatedAt",isoTimestamp(c.getLong(2)));return out;
    } catch(Exception e){throw failure("pms_entity_read_failed",e);}
    finally { PmsPerformanceMonitor.recordSlowQuery(appContext, android.os.SystemClock.elapsedRealtime() - queryStartedAt); }
  }


  /** Reads the complete PMS workspace snapshot from the encrypted canonical store. */
  synchronized JSONObject getWorkspaceState() {
    try (Cursor c = getReadableDatabase().rawQuery(
        "SELECT version,data_json,updated_at FROM pms_entities WHERE entity_type='workspace' AND entity_id='current'", null)) {
      if (!c.moveToFirst()) return null;
      String raw = c.getString(1);
      JSONObject parsed = new JSONObject(raw);
      String digest = sha256Hex(raw);
      try (Cursor integrity = getReadableDatabase().rawQuery("SELECT value_json FROM pms_meta WHERE meta_key='workspace_integrity'", null)) {
        if (!integrity.moveToFirst()) throw new SecurityException("workspace_integrity_metadata_missing");
        JSONObject marker = new JSONObject(integrity.getString(0));
        if (!digest.equals(marker.optString("sha256", "")) || marker.optLong("version", -1) != c.getLong(0)) {
          throw new SecurityException("workspace_integrity_metadata_mismatch");
        }
      }
      JSONObject result = new JSONObject();
      result.put("raw", raw);
      result.put("state", parsed);
      result.put("version", c.getLong(0));
      result.put("sha256", digest);
      result.put("updatedAt", c.getLong(2));
      return result;
    } catch (Exception e) {
      throw e instanceof RuntimeException ? (RuntimeException) e : failure("pms_workspace_read_failed", e);
    }
  }

  /**
   * Copy-first migration. The exact browser snapshot, digest, canonical workspace and
   * authority promotion are committed in one SQLite transaction. Browser data is never deleted.
   */

  /**
   * Copy-first migration. The exact browser source bytes, source digest, normalized
   * canonical workspace and authority promotion commit in one SQLCipher transaction.
   */
  synchronized JSONObject migrateWorkspace(String migrationId, String sourceKey, String sourceTimestamp,
      String sourceRawJson, String canonicalRawJson) {
    validateIdentity(migrationId, "migration ID");
    validateIdentity(sourceKey, "source key");
    if (sourceRawJson == null || sourceRawJson.isEmpty() || sourceRawJson.length() > 64 * 1024 * 1024
        || canonicalRawJson == null || canonicalRawJson.isEmpty() || canonicalRawJson.length() > 64 * 1024 * 1024
        || sourceTimestamp == null || !Double.isFinite(parseDate(sourceTimestamp))) {
      throw new IllegalArgumentException("invalid_workspace_migration");
    }
    final JSONObject state;
    try {
      new JSONObject(sourceRawJson);
      state = new JSONObject(canonicalRawJson);
      if (!(state.opt("rooms") instanceof JSONArray) || !(state.opt("bookings") instanceof JSONArray)
          || !(state.opt("guests") instanceof JSONArray) || !(state.opt("tables") instanceof JSONArray)
          || !(state.opt("settings") instanceof JSONObject)) {
        throw new IllegalArgumentException("workspace_snapshot_schema_invalid");
      }
    } catch (RuntimeException e) { throw e; }
    catch (Exception e) { throw failure("workspace_snapshot_invalid", e); }

    String sourceDigest = sha256Hex(sourceRawJson);
    String digest = sha256Hex(canonicalRawJson);
    SQLiteDatabase db = getWritableDatabase();
    db.beginTransactionNonExclusive();
    try {
      JSONObject authority = storageAuthority();
      String authorityState = authority.optString("state", "legacy");
      if ("canonical".equals(authorityState)) {
        JSONObject existing = getWorkspaceState();
        String committedMigrationId = authority.isNull("migrationId") ? "" : authority.optString("migrationId", "");
        if (existing != null && migrationId.equals(committedMigrationId)
            && digest.equals(existing.optString("sha256", ""))) {
          verifyMigrationSource(db, migrationId, sourceKey, sourceRawJson, sourceDigest);
          ensureDatabaseCapacity(db); db.setTransactionSuccessful();
          return workspaceMigrationResult(true, migrationId, digest, sourceDigest, existing.optLong("version", 1));
        }
        throw new IllegalStateException("native_workspace_already_canonical");
      }
      if ("migrating".equals(authorityState) && !migrationId.equals(authority.optString("migrationId", ""))) {
        throw new IllegalStateException("different_workspace_migration_in_progress");
      }
      verifyOptionalMigrationSource(db, migrationId, sourceKey, sourceRawJson, sourceDigest);
      // UPI sessions, evidence, payments, refunds and audit rows may already exist
      // in this SQLCipher repository from versions that predate the main workspace.
      // Preserve them: only a pre-existing workspace entity conflicts with this cutover.
      try (Cursor c = db.rawQuery(
          "SELECT COUNT(*) FROM pms_entities WHERE entity_type='workspace'", null)) {
        if (!c.moveToFirst() || c.getLong(0) != 0L) {
          throw new IllegalStateException("native_workspace_entity_already_exists");
        }
      }
      long now = System.currentTimeMillis();
      ContentValues backup = new ContentValues();
      backup.put("backup_id", migrationId); backup.put("raw_json", sourceRawJson);
      backup.put("sha256", sourceDigest); backup.put("created_at", now);
      db.insertWithOnConflict("pms_legacy_backup", null, backup, SQLiteDatabase.CONFLICT_IGNORE);
      ContentValues snapshot = new ContentValues();
      snapshot.put("snapshot_id", migrationId); snapshot.put("source_key", sourceKey);
      snapshot.put("raw_json", sourceRawJson); snapshot.put("source_timestamp", sourceTimestamp);
      snapshot.put("created_at", now); snapshot.put("format_version", 2);
      db.insertWithOnConflict("pms_migration_snapshots", null, snapshot, SQLiteDatabase.CONFLICT_IGNORE);

      ContentValues workspace = new ContentValues();
      workspace.put("entity_type", "workspace"); workspace.put("entity_id", "current");
      workspace.put("version", 1); workspace.put("data_json", canonicalRawJson); workspace.put("updated_at", now);
      db.insertOrThrow("pms_entities", null, workspace);

      ContentValues migration = new ContentValues();
      migration.put("migration_key", "native-workspace-v1"); migration.put("migration_id", migrationId);
      migration.put("source_key", sourceKey); migration.put("completed_at", now); migration.put("entity_count", 1);
      db.insertOrThrow("pms_migrations", null, migration);

      ContentValues verified = new ContentValues();
      verified.put("meta_key", "migration_verified");
      verified.put("value_json", new JSONObject().put("value", true).put("migrationId", migrationId)
          .put("sourceSha256", sourceDigest).put("workspaceSha256", digest).toString());
      verified.put("updated_at", now);
      db.insertWithOnConflict("pms_meta", null, verified, SQLiteDatabase.CONFLICT_REPLACE);

      ContentValues workspaceIntegrity = new ContentValues();
      workspaceIntegrity.put("meta_key", "workspace_integrity");
      workspaceIntegrity.put("value_json", new JSONObject().put("sha256", digest).put("version", 1).toString());
      workspaceIntegrity.put("updated_at", now);
      db.insertWithOnConflict("pms_meta", null, workspaceIntegrity, SQLiteDatabase.CONFLICT_REPLACE);

      ContentValues canonical = new ContentValues();
      canonical.put("singleton", 1); canonical.put("state", "canonical");
      canonical.put("migration_id", migrationId); canonical.put("updated_at", now);
      db.insertWithOnConflict("pms_authority", null, canonical, SQLiteDatabase.CONFLICT_REPLACE);

      verifyIntegrityInsideTransaction(db);
      try (Cursor check = db.rawQuery("SELECT data_json FROM pms_entities WHERE entity_type='workspace' AND entity_id='current'", null)) {
        if (!check.moveToFirst() || !canonicalRawJson.equals(check.getString(0))
            || !digest.equals(sha256Hex(check.getString(0)))) {
          throw new SecurityException("workspace_migration_readback_mismatch");
        }
      }
      verifyMigrationSource(db, migrationId, sourceKey, sourceRawJson, sourceDigest);
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();
      return workspaceMigrationResult(false, migrationId, digest, sourceDigest, 1);
    } catch (Exception e) {
      throw e instanceof RuntimeException ? (RuntimeException) e : failure("workspace_migration_failed", e);
    } finally { db.endTransaction(); }
  }

  private static void verifyOptionalMigrationSource(SQLiteDatabase db, String migrationId, String sourceKey,
      String sourceRawJson, String sourceDigest) {
    try (Cursor c = db.rawQuery("SELECT raw_json,sha256 FROM pms_legacy_backup WHERE backup_id=?", new String[]{migrationId})) {
      if (c.moveToFirst() && (!sourceRawJson.equals(c.getString(0)) || !sourceDigest.equals(c.getString(1)))) {
        throw new SecurityException("workspace_migration_backup_mismatch");
      }
    }
    try (Cursor c = db.rawQuery("SELECT raw_json,source_key,format_version FROM pms_migration_snapshots WHERE snapshot_id=?", new String[]{migrationId})) {
      if (c.moveToFirst() && (!sourceRawJson.equals(c.getString(0)) || !sourceKey.equals(c.getString(1)) || c.getInt(2) != 2)) {
        throw new SecurityException("workspace_migration_snapshot_mismatch");
      }
    }
  }

  private static void verifyMigrationSource(SQLiteDatabase db, String migrationId, String sourceKey,
      String sourceRawJson, String sourceDigest) {
    try (Cursor c = db.rawQuery("SELECT raw_json,sha256 FROM pms_legacy_backup WHERE backup_id=?", new String[]{migrationId})) {
      if (!c.moveToFirst() || !sourceRawJson.equals(c.getString(0)) || !sourceDigest.equals(c.getString(1))) {
        throw new SecurityException("workspace_migration_backup_readback_mismatch");
      }
    }
    try (Cursor c = db.rawQuery("SELECT raw_json,source_key,format_version FROM pms_migration_snapshots WHERE snapshot_id=?", new String[]{migrationId})) {
      if (!c.moveToFirst() || !sourceRawJson.equals(c.getString(0)) || !sourceKey.equals(c.getString(1)) || c.getInt(2) != 2) {
        throw new SecurityException("workspace_migration_snapshot_readback_mismatch");
      }
    }
  }

  /** Optimistic, read-back verified snapshot write; no browser fallback is permitted. */
  synchronized JSONObject saveWorkspace(String rawJson, long expectedVersion) {
    if (rawJson == null || rawJson.isEmpty() || rawJson.length() > 64 * 1024 * 1024 || expectedVersion < 1) {
      throw new IllegalArgumentException("invalid_workspace_write");
    }
    try {
      JSONObject state = new JSONObject(rawJson);
      if (!(state.opt("rooms") instanceof JSONArray) || !(state.opt("bookings") instanceof JSONArray)
          || !(state.opt("guests") instanceof JSONArray) || !(state.opt("tables") instanceof JSONArray)
          || !(state.opt("settings") instanceof JSONObject)) throw new IllegalArgumentException("workspace_snapshot_schema_invalid");
    } catch (RuntimeException e) { throw e; }
    catch (Exception e) { throw failure("workspace_snapshot_invalid", e); }

    SQLiteDatabase db = getWritableDatabase();
    db.beginTransactionNonExclusive();
    try {
      JSONObject authority = storageAuthority();
      if (!"canonical".equals(authority.optString("state"))) throw new SecurityException("native_workspace_not_canonical");
      long actual = 0;
      try (Cursor c = db.rawQuery("SELECT version FROM pms_entities WHERE entity_type='workspace' AND entity_id='current'", null)) {
        if (c.moveToFirst()) actual = c.getLong(0);
      }
      if (actual != expectedVersion) throw new IllegalStateException("ENTITY_VERSION_CONFLICT");
      long next = actual + 1, now = System.currentTimeMillis();
      ContentValues update = new ContentValues();
      update.put("version", next); update.put("data_json", rawJson); update.put("updated_at", now);
      if (db.update("pms_entities", update, "entity_type='workspace' AND entity_id='current' AND version=?",
          new String[]{String.valueOf(expectedVersion)}) != 1) throw new IllegalStateException("ENTITY_VERSION_CONFLICT");
      String digest = sha256Hex(rawJson);
      try (Cursor check = db.rawQuery("SELECT version,data_json FROM pms_entities WHERE entity_type='workspace' AND entity_id='current'", null)) {
        if (!check.moveToFirst() || check.getLong(0) != next || !rawJson.equals(check.getString(1))
            || !digest.equals(sha256Hex(check.getString(1)))) throw new SecurityException("workspace_write_readback_mismatch");
      }
      ContentValues workspaceIntegrity = new ContentValues();
      workspaceIntegrity.put("meta_key", "workspace_integrity");
      workspaceIntegrity.put("value_json", new JSONObject().put("sha256", digest).put("version", next).toString());
      workspaceIntegrity.put("updated_at", now);
      db.insertWithOnConflict("pms_meta", null, workspaceIntegrity, SQLiteDatabase.CONFLICT_REPLACE);
      // Full database integrity scans run during authenticated startup and restore.
      // This hot path already verifies the exact workspace row and SHA-256 digest;
      // rescanning every database page on each business write makes saves scale with
      // total database size instead of the changed workspace record.
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();
      String committedMigrationId = authority.isNull("migrationId") ? "" : authority.optString("migrationId", "");
      return workspaceMigrationResult(false, committedMigrationId, digest, "", next);
    } catch (Exception e) {
      throw e instanceof RuntimeException ? (RuntimeException) e : failure("workspace_write_failed", e);
    } finally { db.endTransaction(); }
  }

  private static JSONObject workspaceMigrationResult(boolean replay, String migrationId, String digest, String sourceDigest, long version) {
    JSONObject result = new JSONObject();
    try {
      result.put("alreadyMigrated", replay); result.put("migrationId", migrationId);
      result.put("sha256", digest); result.put("sourceSha256", sourceDigest); result.put("version", version);
    } catch (Exception error) { throw new IllegalStateException("workspace_migration_result_failed", error); }
    return result;
  }

  private static void verifyIntegrityInsideTransaction(SQLiteDatabase db) throws Exception {
    try (Cursor integrity = db.rawQuery("PRAGMA integrity_check", null)) {
      if (!integrity.moveToFirst() || !"ok".equalsIgnoreCase(integrity.getString(0))) {
        throw new SecurityException("SQLite integrity_check failed during workspace commit.");
      }
    }
    try (Cursor cipher = db.rawQuery("PRAGMA cipher_integrity_check", null)) {
      if (cipher.moveToFirst()) throw new SecurityException("SQLCipher page authentication failed during workspace commit.");
    }
  }

  synchronized JSONArray listEntities(String type) {
    long queryStartedAt = android.os.SystemClock.elapsedRealtime();
    validateIdentity(type,"entity type"); JSONArray rows=new JSONArray();
    SQLiteDatabase readable = getReadableDatabase();
    try (Cursor count = readable.rawQuery("SELECT COUNT(*),COALESCE(SUM(LENGTH(CAST(data_json AS BLOB))),0) FROM pms_entities WHERE entity_type=?", new String[]{type})) {
      if (!count.moveToFirst() || count.getLong(0) > MAX_STORAGE_LIST_ROWS
          || count.getLong(1) > MAX_STORAGE_LIST_BYTES) throw new IllegalStateException("PMS_STORAGE_LIST_LIMIT_REACHED");
    }
    try(Cursor c=readable.rawQuery("SELECT entity_id,version,data_json,updated_at FROM pms_entities WHERE entity_type=? ORDER BY entity_id",new String[]{type})) {
      while(c.moveToNext()) { JSONObject row=new JSONObject(); row.put("key",type+":"+c.getString(0)); row.put("type",type); row.put("id",c.getString(0)); row.put("version",c.getLong(1)); row.put("data",new JSONTokener(c.getString(2)).nextValue()); row.put("updatedAt",isoTimestamp(c.getLong(3)));rows.put(row); }
      return rows;
    } catch(Exception e){throw failure("pms_entity_list_failed",e);}
    finally { PmsPerformanceMonitor.recordSlowQuery(appContext, android.os.SystemClock.elapsedRealtime() - queryStartedAt); }
  }

  /** Entity JSON and immutable outbox event are one indivisible SQLite transaction. */
  synchronized JSONObject transactBusinessChange(String type,String id,long expectedVersion,JSONObject nextData,JSONObject event) {
    long transactionStartedAt = android.os.SystemClock.elapsedRealtime();
    validateIdentity(type,"entity type"); validateIdentity(id,"entity ID");
    if(expectedVersion<0||nextData==null||event==null)throw new IllegalArgumentException("invalid_pms_transaction");
    validateEvent(event,type,id,expectedVersion+1);
    SQLiteDatabase db=getWritableDatabase(); db.beginTransactionNonExclusive();
    try {
      requireCanonicalAuthority(db);
      requireJsonBytes(nextData.toString(), MAX_ENTITY_JSON_BYTES, "PMS_ENTITY_TOO_LARGE");
      String payloadJson = event.has("payload") ? safeSerialize(event.get("payload")) : "null";
      requireJsonBytes(payloadJson, MAX_OUTBOX_PAYLOAD_BYTES, "PMS_OUTBOX_PAYLOAD_TOO_LARGE");
      requireOutboxCapacity(db, 1);
      long actual=entityVersion(db,type,id);
      if(actual!=expectedVersion)throw conflict("ENTITY_VERSION_CONFLICT");
      long now=System.currentTimeMillis(); ContentValues entity=new ContentValues();
      entity.put("entity_type",type);entity.put("entity_id",id);entity.put("version",actual+1);entity.put("data_json",nextData.toString());entity.put("updated_at",now);
      db.insertWithOnConflict("pms_entities",null,entity,SQLiteDatabase.CONFLICT_REPLACE);
      ContentValues out=new ContentValues();out.put("event_id",event.getString("eventId"));out.put("tenant_id",event.getString("tenantId"));out.put("property_id",event.getString("propertyId"));out.put("device_id",event.getString("deviceId"));out.put("entity_type",type);out.put("entity_id",id);out.put("sequence",expectedVersion+1);out.put("event_type",event.getString("eventType"));out.put("schema_version",event.getInt("schemaVersion"));out.put("occurred_at",event.getString("occurredAt"));out.put("payload_json",event.opt("payload")==null?"null":safeSerialize(event.opt("payload")));out.put("status","PENDING");out.put("attempts",0);out.put("created_at",now);
      db.insertOrThrow("pms_outbox",null,out); ensureDatabaseCapacity(db); db.setTransactionSuccessful();
      JSONObject result=new JSONObject();result.put("key",type+":"+id);result.put("type",type);result.put("id",id);result.put("version",actual+1);result.put("data",nextData);result.put("updatedAt",isoTimestamp(now));return result;
    } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("pms_transaction_failed",e);}
    finally {
      try { db.endTransaction(); }
      finally { PmsPerformanceMonitor.recordSlowQuery(appContext, android.os.SystemClock.elapsedRealtime() - transactionStartedAt); }
    }
  }

  /** Commits multiple entity versions and all corresponding outbox events atomically. */
  synchronized JSONArray transactBusinessBatch(JSONArray changes) {
    if(changes==null||changes.length()<2||changes.length()>20)throw new IllegalArgumentException("invalid_business_batch_size");
    java.util.HashSet<String> keys=new java.util.HashSet<>(),eventIds=new java.util.HashSet<>();
    try {
      long batchEntityBytes=0L;
      for(int i=0;i<changes.length();i++){JSONObject c=changes.getJSONObject(i),event=c.getJSONObject("event");String type=c.getString("entityType"),id=c.getString("entityId"),key=type+":"+id;validateIdentity(type,"entity type");validateIdentity(id,"entity ID");safeJsonInteger(c,"expectedVersion",0);if(!(c.opt("data") instanceof JSONObject))throw new IllegalArgumentException("invalid_batch_entity_data");long entityBytes=jsonBytes(c.getJSONObject("data").toString());if(entityBytes>MAX_ENTITY_JSON_BYTES)throw new IllegalArgumentException("PMS_ENTITY_TOO_LARGE");batchEntityBytes=Math.addExact(batchEntityBytes,entityBytes);if(batchEntityBytes>MAX_BATCH_ENTITY_JSON_BYTES)throw new IllegalArgumentException("PMS_BUSINESS_BATCH_TOO_LARGE");validateEvent(event,type,id,c.getLong("expectedVersion")+1);if(!keys.add(key))throw new IllegalArgumentException("duplicate_business_batch_entity");if(!eventIds.add(event.getString("eventId")))throw new IllegalArgumentException("duplicate_business_batch_event");}
    } catch(RuntimeException e){throw e;}catch(Exception e){throw failure("invalid_business_batch",e);}
    SQLiteDatabase db=getWritableDatabase();db.beginTransactionNonExclusive();
    try {
      requireCanonicalAuthority(db);
      for (int i=0;i<changes.length();i++) {
        JSONObject event = changes.getJSONObject(i).getJSONObject("event");
        String payloadJson = event.has("payload") ? safeSerialize(event.get("payload")) : "null";
        requireJsonBytes(payloadJson, MAX_OUTBOX_PAYLOAD_BYTES, "PMS_OUTBOX_PAYLOAD_TOO_LARGE");
      }
      requireOutboxCapacity(db, changes.length());
      JSONArray results=new JSONArray();long now=System.currentTimeMillis();
      for(int i=0;i<changes.length();i++){JSONObject c=changes.getJSONObject(i),event=c.getJSONObject("event");String type=c.getString("entityType"),id=c.getString("entityId");long expected=c.getLong("expectedVersion"),actual=entityVersion(db,type,id);if(actual!=expected)throw conflict("ENTITY_VERSION_CONFLICT");}
      for(int i=0;i<changes.length();i++){JSONObject c=changes.getJSONObject(i),event=c.getJSONObject("event");String type=c.getString("entityType"),id=c.getString("entityId");long version=c.getLong("expectedVersion")+1;JSONObject data=c.getJSONObject("data");ContentValues entity=new ContentValues();entity.put("entity_type",type);entity.put("entity_id",id);entity.put("version",version);entity.put("data_json",data.toString());entity.put("updated_at",now);db.insertWithOnConflict("pms_entities",null,entity,SQLiteDatabase.CONFLICT_REPLACE);
        ContentValues out=new ContentValues();out.put("event_id",event.getString("eventId"));out.put("tenant_id",event.getString("tenantId"));out.put("property_id",event.getString("propertyId"));out.put("device_id",event.getString("deviceId"));out.put("entity_type",type);out.put("entity_id",id);out.put("sequence",version);out.put("event_type",event.getString("eventType"));out.put("schema_version",event.getInt("schemaVersion"));out.put("occurred_at",event.getString("occurredAt"));out.put("payload_json",event.opt("payload")==null?"null":safeSerialize(event.opt("payload")));out.put("status","PENDING");out.put("attempts",0);out.put("created_at",now);db.insertOrThrow("pms_outbox",null,out);
        JSONObject row=new JSONObject();row.put("key",type+":"+id);row.put("type",type);row.put("id",id);row.put("version",version);row.put("data",data);row.put("updatedAt",isoTimestamp(now));results.put(row);}
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();return results;
    } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("pms_business_batch_failed",e);}
    finally{db.endTransaction();}
  }

  /** Imports the exact original localStorage payload and every top-level key atomically. */
  synchronized JSONObject migrateLegacySnapshot(String migrationId,String sourceKey,String sourceTimestamp,String rawJson) {
    validateIdentity(migrationId,"migration ID");validateIdentity(sourceKey,"source key");
    if(rawJson==null||rawJson.isEmpty()||jsonBytes(rawJson)>64L*1024L*1024L||sourceTimestamp==null||!Double.isFinite(parseDate(sourceTimestamp)))throw new IllegalArgumentException("invalid_legacy_snapshot");
    final JSONObject parsed;
    try { parsed=new JSONObject(rawJson); for(String key:LEGACY_ARRAYS)if(!(parsed.opt(key) instanceof JSONArray))throw new IllegalArgumentException("legacy_snapshot_missing_"+key); if(!(parsed.opt("set") instanceof JSONObject)||!(parsed.opt("menu") instanceof JSONObject))throw new IllegalArgumentException("legacy_snapshot_missing_object"); }
    catch(RuntimeException e){throw e;} catch(Exception e){throw failure("invalid_legacy_snapshot",e);}
    SQLiteDatabase db=getWritableDatabase();
    // Copy-first: persist the exact raw bytes and their digest before importing a single entity.
    db.beginTransactionNonExclusive();
    try {
      try(Cursor c=db.rawQuery("SELECT migration_id,source_key,entity_count FROM pms_migrations WHERE migration_key=?",new String[]{MIGRATION_KEY})) {
        if(c.moveToFirst()) {
          if(!migrationId.equals(c.getString(0))||!sourceKey.equals(c.getString(1))||c.getInt(2)!=parsed.length())throw new IllegalStateException("legacy_migration_already_completed");
          try(Cursor s=db.rawQuery("SELECT raw_json FROM pms_migration_snapshots WHERE snapshot_id=?",new String[]{migrationId});Cursor b=db.rawQuery("SELECT raw_json,sha256 FROM pms_legacy_backup WHERE backup_id=?",new String[]{migrationId})) {
            if(!s.moveToFirst()||!rawJson.equals(s.getString(0))||!b.moveToFirst()||!rawJson.equals(b.getString(0))||!sha256Hex(rawJson).equals(b.getString(1)))throw new IllegalStateException("legacy_migration_replay_payload_mismatch");
          }
          ensureDatabaseCapacity(db); db.setTransactionSuccessful();return migrationResult(true,migrationId,parsed.length());
        }
      }
      try(Cursor authorityRow=db.rawQuery("SELECT state,migration_id FROM pms_authority WHERE singleton=1",null)){if(authorityRow.moveToFirst()){String state=authorityRow.getString(0),activeMigration=authorityRow.isNull(1)?null:authorityRow.getString(1);if("canonical".equals(state))throw new IllegalStateException("canonical_authority_cannot_be_downgraded");if("migrating".equals(state)&&!migrationId.equals(activeMigration))throw new IllegalStateException("different_migration_already_in_progress");}}
      try(Cursor existing=db.rawQuery("SELECT raw_json FROM pms_migration_snapshots WHERE snapshot_id=?",new String[]{migrationId});Cursor backup=db.rawQuery("SELECT raw_json,sha256 FROM pms_legacy_backup WHERE backup_id=?",new String[]{migrationId})) {
        boolean hasSnapshot=existing.moveToFirst(),hasBackup=backup.moveToFirst();
        if(hasSnapshot||hasBackup) {
          if(!hasSnapshot||!hasBackup||!rawJson.equals(existing.getString(0))||!rawJson.equals(backup.getString(0))||!sha256Hex(rawJson).equals(backup.getString(1)))throw new IllegalStateException("legacy_migration_backup_mismatch");
        } else {
          try(Cursor count=db.rawQuery("SELECT COUNT(*) FROM pms_entities",null)) {
            if(!count.moveToFirst()||count.getLong(0)!=0L)throw new IllegalStateException("canonical_repository_not_empty");
          }
          long now=System.currentTimeMillis();
          ContentValues backupRow=new ContentValues();backupRow.put("backup_id",migrationId);backupRow.put("raw_json",rawJson);backupRow.put("sha256",sha256Hex(rawJson));backupRow.put("created_at",now);db.insertOrThrow("pms_legacy_backup",null,backupRow);
          ContentValues snapshotRow=new ContentValues();snapshotRow.put("snapshot_id",migrationId);snapshotRow.put("source_key",sourceKey);snapshotRow.put("raw_json",rawJson);snapshotRow.put("source_timestamp",sourceTimestamp);snapshotRow.put("created_at",now);snapshotRow.put("format_version",1);db.insertOrThrow("pms_migration_snapshots",null,snapshotRow);
        }
      }
      ContentValues authority=new ContentValues();authority.put("singleton",1);authority.put("state","migrating");authority.put("migration_id",migrationId);authority.put("updated_at",System.currentTimeMillis());db.insertWithOnConflict("pms_authority",null,authority,SQLiteDatabase.CONFLICT_REPLACE);
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();
    } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("legacy_migration_backup_failed",e);}
    finally{db.endTransaction();}
    // One independently committed batch per legacy table. The table row and its
    // checkpoint are committed together; restart skips only verified checkpoints.
    java.util.TreeSet<String> keys=new java.util.TreeSet<>();java.util.Iterator<String> iterator=parsed.keys();while(iterator.hasNext())keys.add(iterator.next());
    for(String key:keys) {
      validateIdentity(key,"legacy entity key");Object value=parsed.opt(key);String encoded=safeSerialize(value);
      db.beginTransactionNonExclusive();
      try {
        boolean checkpointed=false;
        try(Cursor cp=db.rawQuery("SELECT last_id FROM pms_migration_checkpoints WHERE migration_id=? AND table_name=?",new String[]{migrationId,key})) {checkpointed=cp.moveToFirst()&&key.equals(cp.getString(0));}
        if(checkpointed) {
          try(Cursor entity=db.rawQuery("SELECT data_json,version FROM pms_entities WHERE entity_type='legacy' AND entity_id=?",new String[]{key})) {
            if(!entity.moveToFirst()||entity.getLong(1)!=1||!encoded.equals(entity.getString(0)))throw new IllegalStateException("legacy_migration_checkpoint_divergence_"+key);
          }
        } else {
          ContentValues row=new ContentValues();row.put("entity_type","legacy");row.put("entity_id",key);row.put("version",1);row.put("data_json",encoded);row.put("updated_at",System.currentTimeMillis());db.insertOrThrow("pms_entities",null,row);
          ContentValues checkpoint=new ContentValues();checkpoint.put("migration_id",migrationId);checkpoint.put("table_name",key);checkpoint.put("last_id",key);checkpoint.put("updated_at",System.currentTimeMillis());db.insertWithOnConflict("pms_migration_checkpoints",null,checkpoint,SQLiteDatabase.CONFLICT_REPLACE);
        }
        ensureDatabaseCapacity(db); db.setTransactionSuccessful();
      } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("legacy_migration_batch_failed_"+key,e);}
      finally{db.endTransaction();}
    }
    db.beginTransactionNonExclusive();
    try {
      ContentValues marker=new ContentValues();marker.put("migration_key",MIGRATION_KEY);marker.put("migration_id",migrationId);marker.put("source_key",sourceKey);marker.put("completed_at",System.currentTimeMillis());marker.put("entity_count",parsed.length());db.insertOrThrow("pms_migrations",null,marker);
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();return migrationResult(false,migrationId,parsed.length());
    } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("legacy_migration_commit_failed",e);}
    finally{db.endTransaction();}
  }

  synchronized JSONObject readMigrationSnapshot(String migrationId) {
    validateIdentity(migrationId,"migration ID");
    try(Cursor c=getReadableDatabase().rawQuery("SELECT source_key,raw_json,source_timestamp,created_at,format_version FROM pms_migration_snapshots WHERE snapshot_id=?",new String[]{migrationId})) {
      if(!c.moveToFirst())return null;JSONObject out=new JSONObject();out.put("id",migrationId);out.put("sourceKey",c.getString(0));out.put("raw",c.getString(1));out.put("sourceTimestamp",c.getString(2));out.put("importedAt",isoTimestamp(c.getLong(3)));out.put("formatVersion",c.getLong(4));return out;
    } catch(Exception e){throw failure("migration_snapshot_read_failed",e);}
  }

  /** Claims due events and reclaims expired leases atomically. */
  synchronized JSONArray claimOutboxBatch(String deviceId,int limit,long leaseMs) {
    validateIdentity(deviceId,"device ID");if(limit<1||limit>100||leaseMs<1000||leaseMs>3600000)throw new IllegalArgumentException("invalid_outbox_lease");
    SQLiteDatabase db=getWritableDatabase();db.beginTransactionNonExclusive();
    try {
      requireCanonicalAuthority(db);
      long now=System.currentTimeMillis(),until=now+leaseMs;
      JSONArray rows=new JSONArray();
      try(Cursor c=db.rawQuery("SELECT event_id,tenant_id,property_id,device_id,entity_type,entity_id,sequence,event_type,schema_version,occurred_at,payload_json,status,attempts,retry_at_ms,lease_owner,lease_until,last_error_code,created_at,acknowledged_at FROM pms_outbox WHERE status='PENDING' OR (status='RETRY' AND (retry_at_ms IS NULL OR retry_at_ms<=?)) OR (status='IN_FLIGHT' AND lease_until<=?) ORDER BY created_at ASC,sequence ASC LIMIT ?",new String[]{String.valueOf(now),String.valueOf(now),String.valueOf(limit)})) {
        while(c.moveToNext()) {
          String eventId=c.getString(0);ContentValues update=new ContentValues();update.put("status","IN_FLIGHT");update.put("lease_owner",deviceId);update.put("lease_until",until);update.put("attempts",c.getInt(12)+1);db.update("pms_outbox",update,"event_id=?",new String[]{eventId});
          rows.put(outboxRow(c,deviceId,until,c.getInt(12)+1));
        }
      }
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();return rows;
    } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("outbox_claim_failed",e);}
    finally{db.endTransaction();}
  }

  synchronized JSONObject acknowledgeOutbox(String deviceId,JSONArray acknowledgements) {
    validateIdentity(deviceId,"device ID");if(acknowledgements==null||acknowledgements.length()<1||acknowledgements.length()>100)throw new IllegalArgumentException("invalid_acknowledgements");
    SQLiteDatabase db=getWritableDatabase();db.beginTransactionNonExclusive();
    try {
      requireCanonicalAuthority(db);
      for(int i=0;i<acknowledgements.length();i++){JSONObject a=acknowledgements.getJSONObject(i);String id=a.getString("eventId");long seq=a.getLong("sequence");ContentValues v=new ContentValues();v.put("status","ACKNOWLEDGED");v.put("acknowledged_at",System.currentTimeMillis());v.put("lease_owner",(String)null);v.put("lease_until",(Long)null);v.putNull("retry_at_ms");v.put("last_error_code",(String)null);int changed=db.update("pms_outbox",v,"event_id=? AND sequence=? AND status='IN_FLIGHT' AND lease_owner=? AND lease_until>?",new String[]{id,String.valueOf(seq),deviceId,String.valueOf(System.currentTimeMillis())});if(changed!=1)throw new IllegalStateException("OUTBOX_LEASE_MISMATCH");}
      pruneAcknowledgedOutbox(db);
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();JSONObject result=new JSONObject();result.put("acknowledged",acknowledgements.length());return result;
    } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("outbox_ack_failed",e);}
    finally{db.endTransaction();}
  }

  synchronized boolean retryOutbox(String deviceId,String eventId,String retryAt,String errorCode) {
    return updateLeasedEvent(deviceId,eventId,"RETRY",retryAt,errorCode);
  }
  synchronized boolean markOutboxConflict(String deviceId,String eventId,String conflictCode) {
    return updateLeasedEvent(deviceId,eventId,"CONFLICT",null,conflictCode);
  }
  private boolean updateLeasedEvent(String deviceId,String eventId,String status,String retryAt,String errorCode) {
    validateIdentity(deviceId,"device ID");validateIdentity(eventId,"event ID");validateIdentity(errorCode,"error code");
    if("RETRY".equals(status)&& (retryAt==null||!Double.isFinite(parseDate(retryAt))))throw new IllegalArgumentException("invalid_retry_timestamp");
    SQLiteDatabase db=getWritableDatabase();db.beginTransactionNonExclusive();
    try {requireCanonicalAuthority(db);ContentValues v=new ContentValues();v.put("status",status);if(retryAt==null){v.putNull("retry_at_ms");}else{double retryAtMs=parseDate(retryAt);if(!Double.isFinite(retryAtMs)||retryAtMs<0d||retryAtMs>9007199254740991d)throw new IllegalArgumentException("invalid_retry_at");v.put("retry_at_ms",(long)retryAtMs);}v.put("last_error_code",errorCode);v.put("lease_owner",(String)null);v.put("lease_until",(Long)null);int changed=db.update("pms_outbox",v,"event_id=? AND status='IN_FLIGHT' AND lease_owner=? AND lease_until>?",new String[]{eventId,deviceId,String.valueOf(System.currentTimeMillis())});if(changed!=1)throw new IllegalStateException("OUTBOX_LEASE_MISMATCH");ensureDatabaseCapacity(db); db.setTransactionSuccessful();return true;}
    finally{db.endTransaction();}
  }

  private static JSONObject outboxRow(Cursor c,String owner,long leaseUntil,int attempts) throws Exception {
    JSONObject x=new JSONObject();x.put("eventId",c.getString(0));x.put("tenantId",c.getString(1));x.put("propertyId",c.getString(2));x.put("deviceId",c.getString(3));x.put("entityType",c.getString(4));x.put("entityId",c.getString(5));x.put("sequence",c.getLong(6));x.put("eventType",c.getString(7));x.put("schemaVersion",c.getLong(8));x.put("occurredAt",c.getString(9));x.put("payload",new JSONTokener(c.getString(10)).nextValue());x.put("status","IN_FLIGHT");x.put("attempts",attempts);x.put("retryAt",c.isNull(13)?JSONObject.NULL:isoTimestamp(c.getLong(13)));x.put("leaseOwner",owner);x.put("leaseUntil",isoTimestamp(leaseUntil));x.put("acknowledgedAt",c.isNull(18)?JSONObject.NULL:isoTimestamp(c.getLong(18)));x.put("lastErrorCode",c.isNull(16)?JSONObject.NULL:c.getString(16));x.put("createdAt",isoTimestamp(c.getLong(17)));return x;
  }
  private static JSONObject storageOutboxRow(Cursor c) throws Exception {
    JSONObject row=new JSONObject();row.put("eventId",c.getString(0));row.put("tenantId",c.getString(1));row.put("propertyId",c.getString(2));row.put("deviceId",c.getString(3));row.put("entityType",c.getString(4));row.put("entityId",c.getString(5));row.put("sequence",c.getLong(6));row.put("eventType",c.getString(7));row.put("schemaVersion",c.getLong(8));row.put("occurredAt",c.getString(9));row.put("payload",new JSONTokener(c.getString(10)).nextValue());row.put("status",c.getString(11));row.put("attempts",c.getLong(12));row.put("retryAt",c.isNull(13)?JSONObject.NULL:c.getString(13));row.put("leaseOwner",c.isNull(14)?JSONObject.NULL:c.getString(14));row.put("leaseUntil",c.isNull(15)?JSONObject.NULL:isoTimestamp(c.getLong(15)));row.put("lastErrorCode",c.isNull(16)?JSONObject.NULL:c.getString(16));row.put("createdAt",isoTimestamp(c.getLong(17)));row.put("acknowledgedAt",c.isNull(18)?JSONObject.NULL:isoTimestamp(c.getLong(18)));return row;
  }

  synchronized JSONObject storageIntegrityCheck() {
    SQLiteDatabase db=getReadableDatabase();
    JSONObject result=new JSONObject();
    try {
      int cipherStatus=0;
      try(Cursor status=db.rawQuery("PRAGMA cipher_status",null)) {
        if(!status.moveToFirst())throw new SecurityException("SQLCipher status pragma returned no result.");
        cipherStatus=status.getInt(0);
      }
      if(cipherStatus!=1)throw new SecurityException("Database connection is not confirmed as SQLCipher encrypted.");
      try(Cursor integrity=db.rawQuery("PRAGMA integrity_check",null)) {
        if(!integrity.moveToFirst())throw new IllegalStateException("SQLite integrity_check returned no result.");
        do {
          String value=integrity.getString(0);
          if(!"ok".equalsIgnoreCase(value))throw new SecurityException("SQLite integrity_check detected database corruption.");
        } while(integrity.moveToNext());
      }
      int cipherErrors=0;
      try(Cursor cipher=db.rawQuery("PRAGMA cipher_integrity_check",null)) {
        while(cipher.moveToNext())cipherErrors++;
      }
      if(cipherErrors!=0)throw new SecurityException("SQLCipher page authentication check detected invalid pages.");
      result.put("ok",true);
      result.put("engine","sqlcipher-android");
      result.put("cipherStatus",cipherStatus);
      result.put("cipherIntegrityErrors",cipherErrors);
      result.put("databaseVersion",db.getVersion());
      return result;
    } catch(Exception error) {
      throw error instanceof RuntimeException?(RuntimeException)error:failure("PMS_SQLCIPHER_INTEGRITY_FAILED",error);
    }
  }

  synchronized JSONObject storageAuthority() {
    SQLiteDatabase db=getReadableDatabase();
    try(Cursor cursor=db.rawQuery("SELECT state,migration_id,updated_at FROM pms_authority WHERE singleton=1",null)) {
      if(!cursor.moveToFirst())throw new IllegalStateException("PMS storage authority record is missing.");
      JSONObject result=new JSONObject();
      result.put("state",cursor.getString(0));
      result.put("migrationId",cursor.isNull(1)?JSONObject.NULL:cursor.getString(1));
      result.put("updatedAt",cursor.getLong(2));
      return result;
    } catch(Exception error) {
      throw error instanceof RuntimeException?(RuntimeException)error:failure("PMS_STORAGE_AUTHORITY_READ_FAILED",error);
    }
  }



  synchronized JSONObject storageGet(String store,String key) {
    validateIdentity(key,"storage key");
    try {
      if("meta".equals(store)) { try(Cursor c=getReadableDatabase().rawQuery("SELECT value_json FROM pms_meta WHERE meta_key=?",new String[]{key})){return c.moveToFirst()?new JSONObject(c.getString(0)):null;} }
      if("legacy_backup".equals(store)) { try(Cursor c=getReadableDatabase().rawQuery("SELECT raw_json FROM pms_legacy_backup WHERE backup_id=?",new String[]{key})){return c.moveToFirst()?new JSONObject(c.getString(0)):null;} }
      if("entities".equals(store)) { int split=key.indexOf(':');if(split<1)throw new IllegalArgumentException("invalid_entity_storage_key");return getEntity(key.substring(0,split),key.substring(split+1)); }
      if("migration_snapshots".equals(store))return readMigrationSnapshot(key);
      if("outbox".equals(store)){requireBoundedResultCount(getReadableDatabase(),"pms_outbox");try(Cursor c=getReadableDatabase().rawQuery("SELECT event_id,tenant_id,property_id,device_id,entity_type,entity_id,sequence,event_type,schema_version,occurred_at,payload_json,status,attempts,retry_at_ms,lease_owner,lease_until,last_error_code,created_at,acknowledged_at FROM pms_outbox WHERE event_id=?",new String[]{key})){return c.moveToFirst()?storageOutboxRow(c):null;}}
      throw new IllegalArgumentException("unsupported_storage_store");
    } catch(RuntimeException e){throw e;} catch(Exception e){throw failure("storage_get_failed",e);}
  }

  synchronized JSONArray storageList(String store) {
    JSONArray rows=new JSONArray();
    try {
      if("meta".equals(store)){requireBoundedResultCount(getReadableDatabase(),"pms_meta");try(Cursor c=getReadableDatabase().rawQuery("SELECT meta_key,value_json FROM pms_meta ORDER BY meta_key",null)){while(c.moveToNext()){JSONObject row=new JSONObject(c.getString(1));row.put("key",c.getString(0));rows.put(row);}return rows;}}
      if("legacy_backup".equals(store)){requireBoundedResultCount(getReadableDatabase(),"pms_legacy_backup");try(Cursor c=getReadableDatabase().rawQuery("SELECT backup_id,raw_json FROM pms_legacy_backup ORDER BY backup_id",null)){while(c.moveToNext()){JSONObject row=new JSONObject(c.getString(1));row.put("id",c.getString(0));rows.put(row);}return rows;}}
      if("entities".equals(store)){requireBoundedResultCount(getReadableDatabase(),"pms_entities");try(Cursor c=getReadableDatabase().rawQuery("SELECT entity_type,entity_id,version,data_json,updated_at FROM pms_entities ORDER BY entity_type,entity_id",null)){while(c.moveToNext()){JSONObject row=new JSONObject();row.put("key",c.getString(0)+":"+c.getString(1));row.put("type",c.getString(0));row.put("id",c.getString(1));row.put("version",c.getLong(2));row.put("data",new JSONTokener(c.getString(3)).nextValue());row.put("updatedAt",isoTimestamp(c.getLong(4)));rows.put(row);}return rows;}}
      if("migration_snapshots".equals(store)){requireBoundedResultCount(getReadableDatabase(),"pms_migration_snapshots");try(Cursor c=getReadableDatabase().rawQuery("SELECT snapshot_id,source_key,raw_json,source_timestamp,created_at,format_version FROM pms_migration_snapshots ORDER BY snapshot_id",null)){while(c.moveToNext()){JSONObject row=new JSONObject();row.put("id",c.getString(0));row.put("sourceKey",c.getString(1));row.put("raw",c.getString(2));row.put("sourceTimestamp",c.getString(3));row.put("importedAt",isoTimestamp(c.getLong(4)));row.put("formatVersion",c.getLong(5));rows.put(row);}return rows;}}
      if("outbox".equals(store)){try(Cursor c=getReadableDatabase().rawQuery("SELECT event_id,tenant_id,property_id,device_id,entity_type,entity_id,sequence,event_type,schema_version,occurred_at,payload_json,status,attempts,retry_at_ms,lease_owner,lease_until,last_error_code,created_at,acknowledged_at FROM pms_outbox ORDER BY created_at,event_id",null)){while(c.moveToNext())rows.put(storageOutboxRow(c));return rows;}}
      throw new IllegalArgumentException("unsupported_storage_store");
    } catch(RuntimeException e){throw e;} catch(Exception e){throw failure("storage_list_failed",e);}
  }

  synchronized void storageTransaction(JSONArray operations) {
    if(operations==null||operations.length()<1||operations.length()>100)throw new IllegalArgumentException("invalid_storage_operations");
    long transactionBytes = 0L;
    for (int i=0;i<operations.length();i++) {
      JSONObject operation = operations.optJSONObject(i);
      JSONObject value = operation == null ? null : operation.optJSONObject("value");
      if (value == null) throw new IllegalArgumentException("invalid_storage_operation_value");
      long bytes = jsonBytes(value.toString());
      if (bytes > MAX_STORAGE_VALUE_BYTES) throw new IllegalArgumentException("PMS_STORAGE_VALUE_TOO_LARGE");
      try { transactionBytes = Math.addExact(transactionBytes, bytes); }
      catch (ArithmeticException overflow) { throw new IllegalArgumentException("PMS_STORAGE_TRANSACTION_TOO_LARGE", overflow); }
    }
    if (transactionBytes > MAX_STORAGE_TRANSACTION_BYTES) throw new IllegalArgumentException("PMS_STORAGE_TRANSACTION_TOO_LARGE");
    SQLiteDatabase db=getWritableDatabase();db.beginTransactionNonExclusive();
    try {
      for(int i=0;i<operations.length();i++){
        JSONObject op=operations.getJSONObject(i);
        if(!"put".equals(op.getString("type")))throw new SecurityException("generic_storage_compare_put_disabled");
        String store=op.getString("store"),key=op.getString("key");
        validateIdentity(key,"storage key");
        JSONObject value=op.getJSONObject("value");
        long now=System.currentTimeMillis();
        if("meta".equals(store)){
          if("migration_verified".equals(key)||"workspace_integrity".equals(key)||"storage_authority".equals(key)||"canonical_authority".equals(key))
            throw new SecurityException("reserved_storage_metadata_key");
          ContentValues row=new ContentValues();row.put("meta_key",key);row.put("value_json",value.toString());row.put("updated_at",now);
          db.insertWithOnConflict("pms_meta",null,row,SQLiteDatabase.CONFLICT_REPLACE);
        } else if("legacy_backup".equals(store)){
          try(Cursor reserved=db.rawQuery("SELECT 1 FROM pms_migration_snapshots WHERE snapshot_id=?",new String[]{key})) {
            if(reserved.moveToFirst())throw new SecurityException("reserved_migration_backup");
          }
          ContentValues row=new ContentValues();row.put("backup_id",key);row.put("raw_json",value.toString());row.put("sha256",value.optString("sha256",null));row.put("created_at",now);
          db.insertOrThrow("pms_legacy_backup",null,row);
        } else {
          throw new SecurityException("generic_write_to_domain_store_forbidden");
        }
      }
      ensureDatabaseCapacity(db); db.setTransactionSuccessful();
    } catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("storage_transaction_failed",e);}
    finally{db.endTransaction();}
  }

  synchronized JSONObject setStorageAuthority(String state,String migrationId) {
    if(!"legacy".equals(state)&&!"migrating".equals(state)&&!"canonical".equals(state))throw new IllegalArgumentException("invalid_storage_authority");
    SQLiteDatabase db=getWritableDatabase();db.beginTransactionNonExclusive();
    try {JSONObject current=storageAuthority();String prior=current.optString("state","legacy");if("canonical".equals(prior)&&!"canonical".equals(state))throw new IllegalStateException("canonical_authority_cannot_be_downgraded");if("canonical".equals(state)){try(Cursor c=db.rawQuery("SELECT value_json FROM pms_meta WHERE meta_key='migration_verified'",null)){if(!c.moveToFirst()||!new JSONObject(c.getString(0)).optBoolean("value",false))throw new IllegalStateException("migration_verification_required_before_canonical_authority");}}ContentValues row=new ContentValues();row.put("singleton",1);row.put("state",state);if(migrationId==null)row.putNull("migration_id");else row.put("migration_id",migrationId);row.put("updated_at",System.currentTimeMillis());db.insertWithOnConflict("pms_authority",null,row,SQLiteDatabase.CONFLICT_REPLACE);ensureDatabaseCapacity(db); db.setTransactionSuccessful();return storageAuthority();}catch(Exception e){throw e instanceof RuntimeException?(RuntimeException)e:failure("storage_authority_update_failed",e);}finally{db.endTransaction();}
  }

  private static String sha256Hex(String value) { try { byte[] digest=MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));StringBuilder out=new StringBuilder(digest.length*2);for(byte b:digest)out.append(String.format(java.util.Locale.ROOT,"%02x",b&0xff));return out.toString(); } catch(Exception e){throw new IllegalStateException("sha256_unavailable",e);} }

  private static String isoTimestamp(long value){java.text.SimpleDateFormat f=new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",java.util.Locale.US);f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));return f.format(new java.util.Date(value));}
  private static void requireCanonicalAuthority(SQLiteDatabase db) {
    try (Cursor authority = db.rawQuery("SELECT state FROM pms_authority WHERE singleton=1", null)) {
      if (!authority.moveToFirst() || !"canonical".equals(authority.getString(0))) {
        throw new SecurityException("native_workspace_not_canonical");
      }
    }
  }

  private static long entityVersion(SQLiteDatabase db,String type,String id){try(Cursor c=db.rawQuery("SELECT version FROM pms_entities WHERE entity_type=? AND entity_id=?",new String[]{type,id})){return c.moveToFirst()?c.getLong(0):0;}}
  private static void validateEvent(JSONObject e,String type,String id,long sequence){try{for(String k:new String[]{"eventId","tenantId","propertyId","deviceId","eventType"})validateIdentity(e.getString(k),k);if(!type.equals(e.getString("entityType"))||!id.equals(e.getString("entityId"))||safeJsonInteger(e,"sequence",1)!=sequence||safeJsonInteger(e,"schemaVersion",1)<1||!Double.isFinite(parseDate(e.getString("occurredAt"))))throw new IllegalArgumentException("invalid_pms_outbox_event");if(e.has("payload")&&safeSerialize(e.get("payload"))==null)throw new IllegalArgumentException("invalid_payload");}catch(RuntimeException x){throw x;}catch(Exception x){throw new IllegalArgumentException("invalid_pms_outbox_event",x);}}
  private static long safeJsonInteger(JSONObject object,String key,long minimum)throws Exception{Object raw=object.get(key);if(!(raw instanceof Number))throw new IllegalArgumentException("invalid_integer_"+key);double number=((Number)raw).doubleValue();if(!Double.isFinite(number)||number!=Math.rint(number)||number<minimum||number>9007199254740991d)throw new IllegalArgumentException("invalid_integer_"+key);return ((Number)raw).longValue();}
  private static double parseDate(String value){try{java.text.SimpleDateFormat f=new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX",java.util.Locale.US);f.setLenient(false);return f.parse(value).getTime();}catch(Exception e){return Double.NaN;}}
  private static void validateIdentity(String value,String label){if(value==null||value.trim().isEmpty()||value.length()>180||value.matches(".*[\\x00-\\x1f].*"))throw new IllegalArgumentException("invalid_"+label.replace(' ','_'));}
  private static RuntimeException conflict(String code){return new IllegalStateException(code);}
  private static RuntimeException failure(String code,Exception cause){return new IllegalStateException(code,cause);}
  private static JSONObject migrationResult(boolean replay,String id,int count){JSONObject r=new JSONObject();try{r.put("alreadyMigrated",replay);r.put("migrationId",id);r.put("entityCount",count);}catch(Exception error){throw new IllegalStateException("migration_result_failed",error);}return r;}
  private static String safeSerialize(Object value) {
    try { return serializeJsonValue(value); }
    catch (Exception e) { throw new StorageSerializationException("serialize failed", e); }
  }
  private static String serializeJsonValue(Object value) throws Exception {org.json.JSONArray wrapper=new org.json.JSONArray();wrapper.put(value);String encoded=wrapper.toString();return encoded.substring(1,encoded.length()-1);}
}
