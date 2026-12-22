package com.aurelia.pms;

import android.content.Context;
import android.net.Uri;
import android.os.storage.StorageManager;
import android.provider.DocumentsContract;
import android.database.Cursor;
import android.util.Base64;
import android.util.AtomicFile;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import com.google.crypto.tink.StreamingAead;
import org.json.JSONObject;

/**
 * Encrypted SQLCipher backup over the owner-selected SAF tree.
 *
 * New v2 archives are portable through Google Block Store when encrypted cloud
 * recovery is available. Legacy v1 archives remain readable on their source device.
 */
final class PmsBackupService {
  static final class DriveStorageFullException extends IOException {
    DriveStorageFullException(Throwable cause) {
      super("DRIVE_STORAGE_FULL:Google Drive storage quota is full.", cause);
    }
  }

  private static boolean hasProviderQuotaError(Throwable error) {
    for (Throwable current = error; current != null; current = current.getCause()) {
      String message = current.getMessage();
      if (message == null) continue;
      String value = message.toLowerCase(Locale.ROOT);
      if (value.contains("quota exceeded") || value.contains("storage quota") ||
          value.contains("user storage limit") || value.contains("insufficient storage") ||
          value.contains("storage is full") || value.contains("drive is full") ||
          value.contains("no space left") || value.contains("enospc") ||
          value.contains("not enough space") || value.contains("out of storage")) return true;
    }
    return false;
  }

  static boolean isDriveStorageFull(Throwable error) {
    for (Throwable current = error; current != null; current = current.getCause()) {
      if (current instanceof DriveStorageFullException) return true;
    }
    return false;
  }

  private static Uri createDriveDocument(Context context, Uri root, String mimeType, String name)
      throws Exception {
    try {
      return DocumentsContract.createDocument(context.getContentResolver(), root, mimeType, name);
    } catch (Exception error) {
      if (hasProviderQuotaError(error)) throw new DriveStorageFullException(error);
      throw error;
    }
  }

  private static final byte[] MAGIC = "AURELIA1".getBytes(StandardCharsets.US_ASCII);
  private static final int LEGACY_FORMAT_VERSION = 1;
  private static final int PORTABLE_FORMAT_VERSION = 2;
  private static final int DATABASE_SCHEMA_VERSION = LocalPmsRepository.schemaVersion();
  private static final int LEGACY_DATABASE_SCHEMA_VERSION = LocalPmsRepository.LEGACY_BACKUP_SCHEMA_VERSION;
  private static final long MAX_DATABASE_BYTES = 512L * 1024L * 1024L;
  private static final long MAX_ARCHIVE_BYTES = MAX_DATABASE_BYTES + 64L * 1024L * 1024L;
  private static final int MAX_LOCAL_BACKUPS = 5;
  private static final int MIN_LOCAL_BACKUPS_TO_RETAIN = 2;
  private static final long MAX_LOCAL_BACKUP_BYTES = 2L * 1024L * 1024L * 1024L;
  private static final int COPY_BUFFER_BYTES = 64 * 1024;
  private static final String BACKUP_PREFIX = "aurelia-pms-backup-";
  private static final String BACKUP_SUFFIX = ".aurelia-backup";
  private static final String IDENTITY_PREFS = "aurelia_local_identity_v1";
  private static final String IDENTITY_ALIAS = "aurelia.pms.local.identity.v1";

  private static final String LOCAL_INDEX_KEY_ALIAS="aurelia.pms.local.backup-index.v1";
  private static final String LOCAL_INDEX_MAGIC="AURELIA-LOCAL-INDEX-1";
  private static final String LOCAL_INDEX_AAD="com.aurelia.pms|local-backup-index|v1";
  private static final int LOCAL_INDEX_VERSION=1;
  private static final class LocalBackupIndexEntry {
    final String backupId,sha256,fileName; final long createdAt;
    LocalBackupIndexEntry(String id,long time,String hash,String name){backupId=id;createdAt=time;sha256=hash;fileName=name;}
    JSONObject json() throws Exception {JSONObject o=new JSONObject();o.put("backupId",backupId);o.put("createdAt",createdAt);o.put("sha256",sha256);o.put("fileName",fileName);return o;}
  }
  private static File localIndexFile(Context c) throws IOException {
    File d=new File(new File(c.getFilesDir(),"Backups"),"Metadata");
    if(!d.isDirectory()&&!d.mkdirs())throw new IOException("Private backup metadata directory unavailable.");
    return new File(d,"local-backup-index.bin");
  }
  private static SecretKey localIndexKey(Context c,boolean create) throws Exception {
    KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
    if(ks.containsAlias(LOCAL_INDEX_KEY_ALIAS)){
      KeyStore.Entry e=ks.getEntry(LOCAL_INDEX_KEY_ALIAS,null);
      if(!(e instanceof KeyStore.SecretKeyEntry))throw new SecurityException("Local backup index Keystore key type invalid.");
      return ((KeyStore.SecretKeyEntry)e).getSecretKey();
    }
    if(!create)throw new SecurityException("Local backup index Keystore key missing; refusing replacement.");
    KeyGenerator g=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
    g.init(new KeyGenParameterSpec.Builder(LOCAL_INDEX_KEY_ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true).build());
    return g.generateKey();
  }
  private static JSONObject readLocalIndex(Context c,File f) throws Exception {
    AtomicFile atomic=new AtomicFile(f);
    if(!f.exists()&&!new File(f.getPath()+".bak").exists())throw new IOException("Local backup index missing.");
    SecretKey key=localIndexKey(c,false);byte[] all;
    try(InputStream in=atomic.openRead();ByteArrayOutputStream out=new ByteArrayOutputStream()){copyBounded(in,out,4L*1024L*1024L);all=out.toByteArray();}
    if(all.length<LOCAL_INDEX_MAGIC.length()+28L||all.length>4L*1024L*1024L)throw new SecurityException("Local backup index size invalid.");
    byte[] magic=LOCAL_INDEX_MAGIC.getBytes(StandardCharsets.US_ASCII);
    if(all.length<=magic.length+28||!MessageDigest.isEqual(magic,java.util.Arrays.copyOfRange(all,0,magic.length)))throw new SecurityException("Local backup index envelope invalid.");
    byte[] iv=java.util.Arrays.copyOfRange(all,magic.length,magic.length+12),enc=java.util.Arrays.copyOfRange(all,magic.length+12,all.length),plain=null;
    try{Cipher ciph=Cipher.getInstance("AES/GCM/NoPadding");ciph.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,iv));ciph.updateAAD(LOCAL_INDEX_AAD.getBytes(StandardCharsets.UTF_8));plain=ciph.doFinal(enc);return new JSONObject(new String(plain,StandardCharsets.UTF_8));}
    finally{java.util.Arrays.fill(all,(byte)0);java.util.Arrays.fill(iv,(byte)0);java.util.Arrays.fill(enc,(byte)0);if(plain!=null)java.util.Arrays.fill(plain,(byte)0);}
  }
  private static java.util.List<LocalBackupIndexEntry> parseLocalIndex(JSONObject o) throws Exception {
    if(o.optInt("version",-1)!=LOCAL_INDEX_VERSION)throw new SecurityException("Local backup index version unsupported.");
    org.json.JSONArray a=o.optJSONArray("entries");if(a==null)throw new SecurityException("Local backup index entries invalid.");
    java.util.List<LocalBackupIndexEntry> out=new java.util.ArrayList<>();java.util.Set<String> ids=new java.util.HashSet<>(),names=new java.util.HashSet<>();
    for(int i=0;i<a.length();i++){JSONObject v=a.optJSONObject(i);if(v==null)throw new SecurityException("Invalid local backup index entry.");
      String id=v.optString("backupId",""),hash=v.optString("sha256",""),name=v.optString("fileName","");long time=v.optLong("createdAt",-1);
      if(!id.matches("[0-9a-fA-F-]{36}")||time<=0||!hash.matches("[0-9a-f]{64}")||!name.matches("^aurelia-pms-backup-[A-Za-z0-9._-]+\\.aurelia-backup$"))throw new SecurityException("Invalid local backup index record.");
      if(!ids.add(id)||!names.add(name))throw new SecurityException("Duplicate backup IDs or filenames in local backup index.");
      out.add(new LocalBackupIndexEntry(id,time,hash,name));
    }return out;
  }
  private static void writeLocalIndex(Context c,File f,java.util.List<LocalBackupIndexEntry> entries) throws Exception {
    org.json.JSONArray a=new org.json.JSONArray();java.util.Set<String> ids=new java.util.HashSet<>(),names=new java.util.HashSet<>();
    for(LocalBackupIndexEntry e:entries){if(!ids.add(e.backupId)||!names.add(e.fileName))throw new SecurityException("Duplicate backup identity prevents index write.");a.put(e.json());}
    JSONObject root=new JSONObject();root.put("version",LOCAL_INDEX_VERSION);root.put("entries",a);
    byte[] plain=root.toString().getBytes(StandardCharsets.UTF_8),iv=new byte[12],enc=null;new java.security.SecureRandom().nextBytes(iv);
    try{Cipher cp=Cipher.getInstance("AES/GCM/NoPadding");cp.init(Cipher.ENCRYPT_MODE,localIndexKey(c,false),new GCMParameterSpec(128,iv));cp.updateAAD(LOCAL_INDEX_AAD.getBytes(StandardCharsets.UTF_8));enc=cp.doFinal(plain);
      AtomicFile atomic=new AtomicFile(f);FileOutputStream out=null;try{out=atomic.startWrite();out.write(LOCAL_INDEX_MAGIC.getBytes(StandardCharsets.US_ASCII));out.write(iv);out.write(enc);out.getFD().sync();atomic.finishWrite(out);}catch(Exception e){if(out!=null)atomic.failWrite(out);throw e;}
    }finally{java.util.Arrays.fill(plain,(byte)0);java.util.Arrays.fill(iv,(byte)0);if(enc!=null)java.util.Arrays.fill(enc,(byte)0);}
  }
  private static LocalBackupIndexEntry authenticatedIndexEntry(Context c,File f) throws Exception {
    long time=verifyLegacyDatabaseBackup(c,f);Header h;try(DataInputStream in=new DataInputStream(new BufferedInputStream(new FileInputStream(f)))){h=readHeader(in);}
    try{if(h.createdAt!=time||!f.getName().endsWith("-"+h.backupId.substring(0,8)+BACKUP_SUFFIX))throw new SecurityException("Authenticated backup identity does not match filename.");return new LocalBackupIndexEntry(h.backupId,time,sha256(f),f.getName());}
    finally{java.util.Arrays.fill(h.associatedData,(byte)0);}
  }
  private static void ensureLocalIndex(Context c,File dir) throws Exception {
    File f=localIndexFile(c);synchronized(PmsBackupService.class){
      if(f.exists()||new File(f.getPath()+".bak").exists()){if(f.exists()&&!f.isFile())throw new SecurityException("Local backup index path is not a file.");parseLocalIndex(readLocalIndex(c,f));return;}
      localIndexKey(c,true);
      java.util.List<LocalBackupIndexEntry> entries=new java.util.ArrayList<>();
      java.util.Map<String,LocalBackupIndexEntry> identities=new java.util.HashMap<>();
      // One-time authenticated enrollment is the only private archive directory scan.
      File[] archives=dir.listFiles((d,n)->n.startsWith(BACKUP_PREFIX)&&n.endsWith(BACKUP_SUFFIX));
      if(archives==null)throw new IOException("Private backup directory could not be enumerated during index enrollment.");
      for(File archive:archives){
        if(!archive.isFile()||!archive.getCanonicalFile().getParentFile().equals(dir.getCanonicalFile()))continue;
        LocalBackupIndexEntry candidate;
        try{candidate=authenticatedIndexEntry(c,archive);}
        catch(Exception invalid){android.util.Log.w("AureliaBackup","Skipping unauthenticated archive during one-time index enrollment.");continue;}
        LocalBackupIndexEntry previous=identities.get(candidate.backupId);
        if(previous!=null){
          if(!previous.sha256.equals(candidate.sha256)||previous.createdAt!=candidate.createdAt)
            throw new SecurityException("Conflicting authenticated archives share one backup identity; index enrollment stopped.");
          if(!archive.delete())throw new IOException("Duplicate authenticated private backup could not be removed during index enrollment.");
          continue;
        }
        identities.put(candidate.backupId,candidate);
        entries.add(candidate);
      }
      entries.sort((a,b)->{int t=Long.compare(b.createdAt,a.createdAt);return t!=0?t:b.fileName.compareTo(a.fileName);});
      long totalBytes=0L;
      for(LocalBackupIndexEntry entry:entries)totalBytes=Math.addExact(totalBytes,new File(dir,entry.fileName).length());
      while(entries.size()>MIN_LOCAL_BACKUPS_TO_RETAIN
          &&(entries.size()>MAX_LOCAL_BACKUPS||totalBytes>MAX_LOCAL_BACKUP_BYTES)){
        LocalBackupIndexEntry oldest=entries.remove(entries.size()-1);
        File obsolete=new File(dir,oldest.fileName);
        long obsoleteBytes=obsolete.length();
        if(!obsolete.delete())throw new IOException("Oldest authenticated private backup could not be pruned during index enrollment.");
        totalBytes-=obsoleteBytes;
      }
      if(entries.size()>MAX_LOCAL_BACKUPS||totalBytes>MAX_LOCAL_BACKUP_BYTES)
        throw new IOException("Authenticated private backups exceed the configured retention limits; index enrollment stopped.");
      writeLocalIndex(c,f,entries);
    }
  }
  private static java.util.List<LocalBackupIndexEntry> loadLocalIndex(Context c) throws Exception{return parseLocalIndex(readLocalIndex(c,localIndexFile(c)));}
  private static boolean appendLocalIndex(Context c,File archive) {
    try{synchronized(PmsBackupService.class){
      File f=localIndexFile(c);
      // Read and authenticate the current index before any directory enumeration.
      java.util.List<LocalBackupIndexEntry> entries=parseLocalIndex(readLocalIndex(c,f));
      entries.sort((a,b)->{int t=Long.compare(b.createdAt,a.createdAt);return t!=0?t:b.fileName.compareTo(a.fileName);});
      File directory=archive.getCanonicalFile().getParentFile();
      File expectedDirectory=new File(new File(c.getFilesDir(),"Backups"),"Database").getCanonicalFile();
      if(directory==null||!directory.equals(expectedDirectory))
        throw new SecurityException("New local backup is outside the private database backup directory.");
      if(!entries.isEmpty()){
        File newestFile=new File(directory,entries.get(0).fileName);
        if(!newestFile.isFile())throw new SecurityException("Newest indexed backup is missing; refusing to advance index.");
        if(!entries.get(0).sha256.equals(sha256(newestFile)))throw new SecurityException("Newest indexed backup hash mismatch; refusing to advance index.");
        LocalBackupIndexEntry newestVerified=authenticatedIndexEntry(c,newestFile);
        if(!entries.get(0).backupId.equals(newestVerified.backupId)||entries.get(0).createdAt!=newestVerified.createdAt)
          throw new SecurityException("Newest indexed backup authentication failed; refusing to advance index.");
      }

      LocalBackupIndexEntry add=authenticatedIndexEntry(c,archive);
      java.util.List<LocalBackupIndexEntry> clean=new java.util.ArrayList<>();
      java.util.Set<String> names=new java.util.HashSet<>(),ids=new java.util.HashSet<>();
      for(int i=0;i<entries.size();i++){
        LocalBackupIndexEntry e=entries.get(i);
        if(i==0||new File(directory,e.fileName).isFile()){
          clean.add(e);names.add(e.fileName);ids.add(e.backupId);
        }
      }
      if(names.contains(add.fileName)||ids.contains(add.backupId))throw new SecurityException("Duplicate backup identity.");

      // The newly published archive is mandatory; conflicting older candidates are skipped.
      clean.add(add);names.add(add.fileName);ids.add(add.backupId);
      // Retry prior published-but-unindexed archives only after the current newest
      // indexed entry has passed existence, digest and authenticated-header checks.
      File[] archives=directory.listFiles((d,n)->n.startsWith(BACKUP_PREFIX)&&n.endsWith(BACKUP_SUFFIX));
      if(archives==null)throw new IOException("Private backup directory could not be enumerated for index retry.");
      long indexedBytes=0L;
      for(LocalBackupIndexEntry existing:clean){
        File existingFile=new File(directory,existing.fileName);
        if(existingFile.isFile())indexedBytes=Math.addExact(indexedBytes,existingFile.length());
      }
      for(File candidate:archives){
        try{
          if(!candidate.isFile()||!candidate.getCanonicalFile().getParentFile().equals(directory)||names.contains(candidate.getName()))continue;
          if(clean.size()>=MAX_LOCAL_BACKUPS+1)continue;
          long candidateBytes=candidate.length();
          if(candidateBytes<=0L||candidateBytes>MAX_ARCHIVE_BYTES
              ||Math.addExact(indexedBytes,candidateBytes)>MAX_LOCAL_BACKUP_BYTES)continue;
          LocalBackupIndexEntry entry=authenticatedIndexEntry(c,candidate);
          if(ids.contains(entry.backupId))continue;
          clean.add(entry);names.add(entry.fileName);ids.add(entry.backupId);
          indexedBytes=Math.addExact(indexedBytes,candidateBytes);
        }catch(Exception invalidCandidate){
          android.util.Log.w("AureliaBackup","Skipping an unauthenticated private archive or over-quota candidate during index-append retry.");
        }
      }
      clean.sort((a,b)->{int t=Long.compare(b.createdAt,a.createdAt);return t!=0?t:b.fileName.compareTo(a.fileName);});
      if(clean.size()>MAX_LOCAL_BACKUPS+1||indexedBytes>MAX_LOCAL_BACKUP_BYTES)
        throw new IOException("Local backup index update would exceed authenticated retention limits.");
      writeLocalIndex(c,f,clean);
    }return true;
    }catch(Exception error){android.util.Log.w("AureliaBackup","Published archive could not be indexed; it is not an automatic restore point.",error);return false;}
  }



  private PmsBackupService() {}

  static File localBackupCategoryDirectory(Context context, String category) throws IOException {
    if (context == null || category == null || !category.matches("[A-Za-z0-9_-]{1,64}")) {
      throw new IllegalArgumentException("Local backup category is invalid.");
    }
    File internalRoot = new File(context.getFilesDir(), "Backups");
    if (!internalRoot.isDirectory() && !internalRoot.mkdirs()) {
      throw new IOException("Private internal Backups storage is unavailable.");
    }
    File internalDirectory = new File(internalRoot, category);
    if (!internalDirectory.isDirectory() && !internalDirectory.mkdirs()) {
      throw new IOException("Private internal Backups category directory could not be created.");
    }
    if ("Database".equals(category)) {
      try { ensureLocalIndex(context, internalDirectory); }
      catch (Exception error) { throw new IOException("Local backup index authentication or initialization failed; restore stopped.", error); }
      migrateLegacyExternalBackups(context, category, internalDirectory);
    }
    return internalDirectory;
  }

  private static long verifyLegacyDatabaseBackup(Context context, File archive) throws Exception {
    if (context == null || archive == null || !archive.isFile()
        || archive.length() <= MAGIC.length + 20L || archive.length() > MAX_ARCHIVE_BYTES) {
      throw new SecurityException("Legacy database backup size is invalid.");
    }
    String expectedPropertyId = localPropertyId(context);
    File decrypted = new File(context.getCacheDir(),
        "aurelia-legacy-backup-verify-" + UUID.randomUUID() + ".db");
    Header header = null;
    try (DataInputStream input = new DataInputStream(
        new BufferedInputStream(new FileInputStream(archive)))) {
      header = readHeader(input);
      if (!expectedPropertyId.equals(header.propertyId)) {
        throw new SecurityException("Legacy database backup belongs to another property.");
      }
      if (header.schemaVersion != DATABASE_SCHEMA_VERSION && header.schemaVersion != LEGACY_DATABASE_SCHEMA_VERSION) {
        throw new SecurityException("Legacy database backup schema is unsupported.");
      }
      String expectedSuffix = "-" + header.backupId.substring(0, 8) + BACKUP_SUFFIX;
      if (!archive.getName().endsWith(expectedSuffix)) {
        throw new SecurityException("Legacy database backup filename does not match its authenticated identity.");
      }
      StreamingAead primitive = PmsBackupKeyManager.getExisting(context);
      PmsBackupArchive.Verification verification;
      try (FileOutputStream output = new FileOutputStream(decrypted)) {
        verification = PmsBackupArchive.decryptAndVerify(input, output, primitive,
            header.associatedData, MAX_DATABASE_BYTES);
        output.flush();
        output.getFD().sync();
      }
      if (verification.plaintextBytes < 4096L || !decrypted.isFile()
          || decrypted.length() != verification.plaintextBytes) {
        throw new SecurityException("Legacy database backup payload is incomplete.");
      }
      return header.createdAt;
    } finally {
      if (header != null) java.util.Arrays.fill(header.associatedData, (byte) 0);
      deletePrivate(decrypted);
    }
  }

  private static final String BACKUP_MIGRATION_PREFS = "aurelia_backup_migration_v1";
  private static final String BACKUP_MIGRATION_WARNING = "unverified_legacy_database_backup";

  private static void markLegacyBackupMigrationSkipped(Context context) {
    if (context == null) return;
    context.getSharedPreferences(BACKUP_MIGRATION_PREFS, Context.MODE_PRIVATE)
        .edit().putBoolean(BACKUP_MIGRATION_WARNING, true).apply();
  }

  static void clearLegacyBackupMigrationWarning(Context context) {
    if (context == null) return;
    context.getSharedPreferences(BACKUP_MIGRATION_PREFS, Context.MODE_PRIVATE)
        .edit().remove(BACKUP_MIGRATION_WARNING).apply();
  }

  private static boolean hasLocalBackupMigrationCapacity(File directory, long incomingBytes) throws IOException {
    if (incomingBytes <= 0L || incomingBytes > MAX_ARCHIVE_BYTES) return false;
    File[] existing = directory.listFiles((d,n)->n.startsWith(BACKUP_PREFIX)&&n.endsWith(BACKUP_SUFFIX));
    if (existing == null) throw new IOException("Private backup directory could not be enumerated before legacy migration.");
    int count = 0;
    long bytes = 0L;
    for (File archive : existing) {
      if (!archive.isFile() || !archive.getCanonicalFile().getParentFile().equals(directory.getCanonicalFile())) continue;
      count++;
      bytes = Math.addExact(bytes, archive.length());
    }
    return count < MAX_LOCAL_BACKUPS && Math.addExact(bytes, incomingBytes) <= MAX_LOCAL_BACKUP_BYTES;
  }

  private static void reconcileUnindexedLocalArchives(Context context, File directory) throws IOException {
    synchronized (PmsBackupService.class) {
      try {
        java.util.List<LocalBackupIndexEntry> entries = loadLocalIndex(context);
        // Recover the process-death window after index append but before retention pruning.
        // All entries may already be indexed, so unindexed-archive reconciliation alone
        // cannot repair an over-limit index.
        entries.sort((a,b)->{int t=Long.compare(b.createdAt,a.createdAt);return t!=0?t:b.fileName.compareTo(a.fileName);});
        long indexedBytesBeforeRecovery = 0L;
        for (LocalBackupIndexEntry entry : entries) {
          File indexedArchive = new File(directory, entry.fileName);
          if (indexedArchive.isFile()) indexedBytesBeforeRecovery = Math.addExact(indexedBytesBeforeRecovery, indexedArchive.length());
        }
        if (entries.size() > MAX_LOCAL_BACKUPS || indexedBytesBeforeRecovery > MAX_LOCAL_BACKUP_BYTES) {
          if (entries.isEmpty()) throw new IOException("Over-limit local backup index has no recoverable newest entry.");
          File newestIndexedArchive = new File(directory, entries.get(0).fileName);
          JSONObject recoveredRetention = pruneLocalBackupsAfterVerifiedPublish(context, directory, newestIndexedArchive);
          if (!recoveredRetention.optBoolean("retentionCleanupComplete", false)) {
            throw new IOException("Interrupted local backup retention could not be reconciled safely; existing archives were preserved where possible.");
          }
          entries = loadLocalIndex(context);
        }
        java.util.Set<String> indexedNames = new java.util.HashSet<>();
        java.util.Set<String> indexedIds = new java.util.HashSet<>();
        for (LocalBackupIndexEntry entry : entries) {
          indexedNames.add(entry.fileName);
          indexedIds.add(entry.backupId);
        }
        File[] archives = directory.listFiles((d,n)->n.startsWith(BACKUP_PREFIX)&&n.endsWith(BACKUP_SUFFIX));
        if (archives == null) throw new IOException("Private backup directory could not be enumerated for reconciliation.");
        for (File archive : archives) {
          if (!archive.exists()) continue;
          if (!archive.isFile() || !archive.getCanonicalFile().getParentFile().equals(directory.getCanonicalFile())) {
            throw new SecurityException("Private backup archive escaped its expected directory.");
          }
          if (indexedNames.contains(archive.getName())) continue;
          LocalBackupIndexEntry candidate;
          try {
            candidate = authenticatedIndexEntry(context, archive);
          } catch (Exception invalid) {
            if (!archive.delete()) throw new IOException("Unauthenticated unindexed private backup could not be removed.", invalid);
            continue;
          }
          if (indexedIds.contains(candidate.backupId)) {
            if (!archive.delete()) throw new IOException("Duplicate unindexed private backup could not be removed.");
            continue;
          }
          if (!appendLocalIndex(context, archive)) {
            throw new IOException("A verified unindexed private backup could not be enrolled; legacy migration stopped.");
          }
          JSONObject retention = pruneLocalBackupsAfterVerifiedPublish(context, directory, archive);
          if (!retention.optBoolean("retentionCleanupComplete", false)) {
            throw new IOException("Private backup retention could not reconcile an unindexed archive; legacy migration stopped.");
          }
          entries = loadLocalIndex(context);
          indexedNames.clear();
          indexedIds.clear();
          for (LocalBackupIndexEntry entry : entries) {
            indexedNames.add(entry.fileName);
            indexedIds.add(entry.backupId);
          }
        }
        File[] remaining = directory.listFiles((d,n)->n.startsWith(BACKUP_PREFIX)&&n.endsWith(BACKUP_SUFFIX));
        if (remaining == null) throw new IOException("Private backup directory could not be enumerated after reconciliation.");
        int count = 0;
        long bytes = 0L;
        for (File archive : remaining) {
          if (!archive.isFile() || !archive.getCanonicalFile().getParentFile().equals(directory.getCanonicalFile())
              || !indexedNames.contains(archive.getName())) {
            throw new SecurityException("Unindexed private backup remains after reconciliation.");
          }
          count++;
          bytes = Math.addExact(bytes, archive.length());
        }
        if (count > MAX_LOCAL_BACKUPS || bytes > MAX_LOCAL_BACKUP_BYTES) {
          throw new IOException("Private backup storage exceeds its authenticated retention limits; migration stopped.");
        }
      } catch (IOException error) {
        throw error;
      } catch (Exception error) {
        throw new IOException("Private backup reconciliation failed closed; legacy migration stopped.", error);
      }
    }
  }

  private static void migrateLegacyExternalBackups(Context context, String category, File internalDirectory)
      throws IOException {
    reconcileUnindexedLocalArchives(context, internalDirectory);
    File externalBase = context.getExternalFilesDir(null);
    if (externalBase == null) return;
    File legacyDirectory = new File(new File(externalBase, "Backups"), category);
    if (!legacyDirectory.isDirectory()) return;
    File[] legacyFiles = legacyDirectory.listFiles();
    if (legacyFiles == null) return;
    for (File source : legacyFiles) {
      String name = source.getName();
      boolean managed = "Database".equals(category)
          && name.matches("^aurelia-pms-backup-[A-Za-z0-9._-]+\\.aurelia-backup$");
      if (!managed || !source.isFile()) continue;
      try {
        String sourceParent = source.getCanonicalFile().getParent();
        if (!legacyDirectory.getCanonicalPath().equals(sourceParent)) {
          throw new SecurityException("Legacy backup escaped its expected directory.");
        }
        LocalBackupIndexEntry sourceEntry;
        try {
          sourceEntry = authenticatedIndexEntry(context, source);
        } catch (Exception invalidArchive) {
          markLegacyBackupMigrationSkipped(context);
          android.util.Log.w("AureliaBackup", "Skipping an unauthenticated legacy database backup; the original file was retained.");
          continue;
        }
        java.util.List<LocalBackupIndexEntry> indexedEntries = loadLocalIndex(context);
        LocalBackupIndexEntry sameIdentity = null;
        for (LocalBackupIndexEntry entry : indexedEntries) {
          if (entry.backupId.equals(sourceEntry.backupId)) { sameIdentity = entry; break; }
        }
        if (sameIdentity != null) {
          File indexedFile = new File(internalDirectory, sameIdentity.fileName);
          if (sameIdentity.fileName.equals(name) && indexedFile.isFile()
              && sameIdentity.sha256.equals(sha256(indexedFile))
              && sameIdentity.sha256.equals(sourceEntry.sha256)) {
            if (!source.delete()) android.util.Log.w("AureliaBackup", "Already-indexed legacy backup remains in the previous external folder.");
          } else {
            android.util.Log.w("AureliaBackup", "Skipping a legacy archive whose authenticated backup identity is already indexed.");
          }
          continue;
        }
        File destination = new File(internalDirectory, name);
        if (destination.exists()) {
          if (!sha256(source).equals(sha256(destination))) {
            throw new SecurityException("A legacy backup conflicts with a different private backup; neither copy was overwritten.");
          }
          if (!appendLocalIndex(context,destination)) throw new IOException("Verified private legacy backup could not be indexed; external original retained.");
          if (!source.delete()) android.util.Log.w("AureliaBackup", "Verified duplicate legacy backup could not be removed from external storage.");
          continue;
        }
        if (!hasLocalBackupMigrationCapacity(internalDirectory, source.length())) {
          markLegacyBackupMigrationSkipped(context);
          android.util.Log.w("AureliaBackup", "Legacy backup migration stopped at the private backup retention limit; the external original was retained.");
          break;
        }
        File staging = new File(internalDirectory, ".migration-" + UUID.randomUUID() + "-" + name);
        try {
          try (FileInputStream input = new FileInputStream(source);
               FileOutputStream output = new FileOutputStream(staging)) {
            copyBounded(input, output, MAX_ARCHIVE_BYTES);
            output.flush();
            output.getFD().sync();
          }
          if (!sha256(source).equals(sha256(staging))) {
            throw new SecurityException("Legacy backup migration failed SHA-256 verification.");
          }
          if ("Database".equals(category)) {
            try {
              verifyLegacyDatabaseBackup(context, staging);
            } catch (Exception invalidArchive) {
              markLegacyBackupMigrationSkipped(context);
              android.util.Log.w("AureliaBackup", "Skipping an unauthenticated legacy database backup copy; the original file was retained.");
              continue;
            }
          }
          if (!hasLocalBackupMigrationCapacity(internalDirectory, staging.length())) {
            markLegacyBackupMigrationSkipped(context);
            throw new IOException("Staged legacy backup exceeds the private backup retention limit; external original retained.");
          }
          if (!staging.renameTo(destination)) throw new IOException("Verified legacy backup could not be promoted into private storage.");
          try {
            authenticatedIndexEntry(context,destination);
            if (!appendLocalIndex(context,destination)) {
              throw new IOException("Verified legacy backup could not be indexed; external original retained.");
            }
          } catch (Exception indexError) {
            if (!destination.delete() && !destination.renameTo(staging)) {
              android.util.Log.e("AureliaBackup", "Unindexed migrated backup could not be rolled back; the external original was retained.", indexError);
            }
            throw indexError;
          }
          if (!source.delete()) {
            android.util.Log.w("AureliaBackup", "Verified legacy backup remains in the previous external folder because deletion failed.");
          }
        } finally {
          if (staging.exists() && !staging.delete()) {
            android.util.Log.w("AureliaBackup", "Incomplete legacy backup migration staging file could not be removed.");
          }
        }
      } catch (Exception error) {
        if ("Database".equals(category)) markLegacyBackupMigrationSkipped(context);
        android.util.Log.w("AureliaBackup", "A legacy backup entry could not be migrated; its original external copy was retained.");
      }
    }
  }


  /**
   * Conservative preflight for the private scratch files needed to snapshot,
   * encrypt, stage and authenticate a backup. This is a capacity estimate,
   * not a reservation; every write remains bounded and failures still roll back.
   */
  private static long availableBytesForBackupPath(Context context, File path) throws IOException {
    if (path == null || !path.isDirectory()) {
      throw new IOException("Private backup storage directory is unavailable.");
    }
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
      StorageManager storage = context.getSystemService(StorageManager.class);
      if (storage != null) {
        try {
          java.util.UUID volume = storage.getUuidForPath(path);
          return storage.getAllocatableBytes(volume);
        } catch (IOException | RuntimeException unavailable) {
          android.util.Log.w("AureliaBackup", "Android allocatable-space query failed; using the filesystem usable-space estimate.", unavailable);
        }
      }
    }
    return path.getUsableSpace();
  }

  private static long localIndexRewriteRequiredBytes(Context context) throws IOException {
    File index = localIndexFile(context);
    long indexBytes = index.isFile() ? index.length() : 4096L;
    try {
      return Math.max(64L * 1024L, Math.addExact(Math.multiplyExact(indexBytes, 2L), 64L * 1024L));
    } catch (ArithmeticException overflow) {
      throw new IOException("Local backup index rewrite capacity cannot be safely estimated.", overflow);
    }
  }

  private static void ensureLocalIndexWriteCapacity(Context context) throws IOException {
    File index = localIndexFile(context);
    long required = localIndexRewriteRequiredBytes(context);
    long available = availableBytesForBackupPath(context, index.getParentFile());
    if (available < required) {
      throw new IOException("Insufficient private storage for the atomic local backup index retention update; existing backups were not pruned.");
    }
  }

  private static final long STALE_BACKUP_SCRATCH_AGE_MS = 24L * 60L * 60L * 1000L;
  private static final java.util.regex.Pattern BACKUP_SCRATCH_NAME = java.util.regex.Pattern.compile(
      "^aurelia-(?:legacy-backup-verify-|pms-(?:local-)?(?:snapshot|archive|verify|readback|published(?:-db)?|restore)-)[A-Za-z0-9._-]+(?:\\.db|\\.tmp)?$");

  private static void deleteStalePrivateTree(File file) throws IOException {
    if (file.isDirectory()) {
      File[] children = file.listFiles();
      if (children == null) throw new IOException("Stale private backup scratch directory could not be enumerated.");
      for (File child : children) deleteStalePrivateTree(child);
    }
    if (!file.delete() && file.exists()) throw new IOException("Stale private backup scratch data could not be removed.");
  }

  private static void cleanupStaleBackupScratch(Context context) throws IOException {
    File cache = context.getCacheDir();
    File[] entries = cache.listFiles();
    if (entries == null) throw new IOException("Private backup cache could not be enumerated.");
    long cutoff = System.currentTimeMillis() - STALE_BACKUP_SCRATCH_AGE_MS;
    for (File entry : entries) {
      boolean knownScratch = BACKUP_SCRATCH_NAME.matcher(entry.getName()).matches()
          || (entry.isDirectory() && entry.getName().matches("aurelia-cloud-retention-[A-Za-z0-9-]{1,64}"));
      if (knownScratch && entry.lastModified() <= cutoff) deleteStalePrivateTree(entry);
    }
  }

  private static long ensureBackupScratchCapacity(Context context, boolean localDestination) throws IOException {
    if (context == null) throw new IllegalArgumentException("Backup context is unavailable.");
    cleanupStaleBackupScratch(context);
    File database = context.getDatabasePath("aurelia-pms.db");
    File wal = new File(database.getPath() + "-wal");
    long sourceBytes = database.isFile() ? database.length() : 0L;
    if (wal.isFile()) {
      try {
        sourceBytes = Math.addExact(sourceBytes, wal.length());
      } catch (ArithmeticException overflow) {
        throw new IOException("PMS database size cannot be safely estimated.", overflow);
      }
    }
    long estimatedSnapshotBytes = Math.max(4096L, sourceBytes);
    if (estimatedSnapshotBytes > MAX_DATABASE_BYTES) {
      throw new IOException("PMS database exceeds the configured 512 MiB backup limit; no backup files were changed.");
    }

    final long cacheRequired;
    final long filesRequired;
    try {
      // Local backups peak at three snapshot-sized cache files; cloud verification can peak at four.
      cacheRequired = Math.addExact(Math.multiplyExact(estimatedSnapshotBytes, localDestination ? 3L : 4L), 16L * 1024L * 1024L);
      // Local backup publication also needs one snapshot-sized staging file in filesDir.
      long indexRewriteRequired = localDestination ? localIndexRewriteRequiredBytes(context) : 0L;
      filesRequired = localDestination
          ? Math.addExact(Math.addExact(estimatedSnapshotBytes, 4L * 1024L * 1024L), indexRewriteRequired)
          : 0L;
    } catch (ArithmeticException overflow) {
      throw new IOException("Required backup storage cannot be safely estimated.", overflow);
    }

    long cacheAvailable = availableBytesForBackupPath(context, context.getCacheDir());
    long filesAvailable = localDestination
        ? availableBytesForBackupPath(context, context.getFilesDir()) : Long.MAX_VALUE;
    if (cacheAvailable < cacheRequired || (localDestination && filesAvailable < filesRequired)) {
      throw new IOException("Insufficient private storage for a safe backup. Estimated requirement: "
          + cacheRequired + " bytes in private cache and " + filesRequired
          + " bytes in app storage; available: " + cacheAvailable + " and " + filesAvailable
          + " bytes. Free device storage and retry. Existing verified backups were not changed.");
    }

    // SAF providers do not expose a portable quota API. Remote quota is checked
    // by the provider during write; quota failures preserve existing backups.
    return localDestination ? Math.min(cacheAvailable, filesAvailable) : cacheAvailable;
  }

  private static JSONObject retentionResult(int count, long bytes, boolean complete) throws Exception {
    JSONObject result = new JSONObject();
    result.put("retainedBackupCount", count);
    result.put("retainedBackupBytes", bytes);
    result.put("retentionCleanupComplete", complete);
    return result;
  }

  private static JSONObject pruneLocalBackupsAfterVerifiedPublish(Context context,File directory,File newlyPublished) {
    java.util.List<LocalBackupIndexEntry> entries=new java.util.ArrayList<>();long total=0L;boolean complete=true;
    try {
      entries=loadLocalIndex(context);entries.sort((a,b)->{int t=Long.compare(b.createdAt,a.createdAt);return t!=0?t:b.fileName.compareTo(a.fileName);});
      if(entries.isEmpty()||!new File(directory,entries.get(0).fileName).isFile())return retentionResult(entries.size(),0L,false);
      boolean published=false;
      for(LocalBackupIndexEntry e:entries){File f=new File(directory,e.fileName);if(f.equals(newlyPublished))published=true;
        if(!f.isFile()){complete=false;continue;}
        if(!e.sha256.equals(sha256(f)))return retentionResult(entries.size(),total,false);
        LocalBackupIndexEntry v=authenticatedIndexEntry(context,f);
        if(!e.backupId.equals(v.backupId)||e.createdAt!=v.createdAt||!e.sha256.equals(v.sha256))return retentionResult(entries.size(),total,false);
        total=Math.addExact(total,f.length());
      }
      if(!published)return retentionResult(entries.size(),total,false);
       ensureLocalIndexWriteCapacity(context);
      java.util.Set<String> removed=new java.util.HashSet<>();
      for(int i=entries.size()-1;i>=0&&entries.size()-removed.size()>MIN_LOCAL_BACKUPS_TO_RETAIN
          &&(entries.size()-removed.size()>MAX_LOCAL_BACKUPS||total>MAX_LOCAL_BACKUP_BYTES);i--){
        LocalBackupIndexEntry v=entries.get(i);File f=new File(directory,v.fileName);
        if(f.equals(newlyPublished)||!f.isFile())continue;
        LocalBackupIndexEntry auth=authenticatedIndexEntry(context,f);
        if(!v.backupId.equals(auth.backupId)||v.createdAt!=auth.createdAt||!v.sha256.equals(auth.sha256)){complete=false;continue;}
        long n=f.length();if(!f.delete()){complete=false;continue;}total-=n;removed.add(v.fileName);
      }
      java.util.List<LocalBackupIndexEntry> retained=new java.util.ArrayList<>();
      for(LocalBackupIndexEntry e:entries)if(!removed.contains(e.fileName)&&new File(directory,e.fileName).isFile())retained.add(e);
      if(removed.size()>0||retained.size()!=entries.size())try{writeLocalIndex(context,localIndexFile(context),retained);}
        catch(Exception error){complete=false;android.util.Log.w("AureliaBackup","Atomic index rewrite failed; previous index retained.",error);}
      int count=retained.size();
      return retentionResult(count,total,complete&&count<=MAX_LOCAL_BACKUPS&&total<=MAX_LOCAL_BACKUP_BYTES);
    }catch(Exception error){android.util.Log.w("AureliaBackup","Local backup retention did not complete.",error);try{return retentionResult(entries.size(),total,false);}catch(Exception ignored){return new JSONObject();}}
  }

  private static final class CloudBackupCandidate {
    final Uri uri;
    final String name;
    final long createdAt;
    final long bytes;
    CloudBackupCandidate(Uri uri, String name, long createdAt, long bytes) {
      this.uri = uri;
      this.name = name;
      this.createdAt = createdAt;
      this.bytes = bytes;
    }
  }

  private static JSONObject pruneCloudBackupsAfterVerifiedPublish(Context context, Uri tree,
      Uri databaseFolder, Uri publishedDocument) {
    java.util.List<CloudBackupCandidate> verified = new java.util.ArrayList<>();
    long totalBytes = 0L;
    boolean complete = true;
    try {
      Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(
          tree, DocumentsContract.getDocumentId(databaseFolder));
      try (Cursor cursor = context.getContentResolver().query(children,
          new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID,
              DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE},
          null, null, null)) {
        if (cursor == null) throw new IOException("Selected backup provider did not list its backup folder.");
        while (cursor.moveToNext()) {
          String name = cursor.getString(1);
          String mime = cursor.getString(2);
          if (name == null || !name.matches("^aurelia-pms-backup-.*\\.aurelia-backup$")
              || DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) continue;
          Uri candidateUri = DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0));
          File candidateDirectory = new File(context.getCacheDir(),
              "aurelia-cloud-retention-" + UUID.randomUUID());
          if (!candidateDirectory.mkdirs()) throw new IOException("Could not create a private cloud-retention verification directory.");
          File candidateFile = new File(candidateDirectory, name);
          try {
            copyDocumentToFile(context, candidateUri, candidateFile, MAX_ARCHIVE_BYTES);
            long timestamp = verifyLegacyDatabaseBackup(context, candidateFile);
            long length = candidateFile.length();
            if (length <= 0L || totalBytes > Long.MAX_VALUE - length) {
              throw new SecurityException("Cloud backup size accounting is invalid.");
            }
            verified.add(new CloudBackupCandidate(candidateUri, name, timestamp, length));
            totalBytes += length;
          } finally {
            deletePrivate(candidateFile);
            if (candidateDirectory.exists() && !candidateDirectory.delete()) {
              android.util.Log.w("AureliaBackup", "Cloud-retention verification directory could not be removed.");
            }
          }
        }
      }
      boolean containsPublished = false;
      for (CloudBackupCandidate candidate : verified) {
        if (publishedDocument.equals(candidate.uri)) { containsPublished = true; break; }
      }
      if (!containsPublished) return retentionResult(verified.size(), totalBytes, false);
      if (verified.size() < MIN_LOCAL_BACKUPS_TO_RETAIN) {
        return retentionResult(verified.size(), totalBytes,
            verified.size() <= MAX_LOCAL_BACKUPS && totalBytes <= MAX_LOCAL_BACKUP_BYTES);
      }
      java.util.Collections.sort(verified, (left, right) -> {
        int byTime = Long.compare(right.createdAt, left.createdAt);
        return byTime != 0 ? byTime : right.name.compareTo(left.name);
      });
      for (int index = verified.size() - 1;
          index >= 0 && verified.size() > MIN_LOCAL_BACKUPS_TO_RETAIN
              && (verified.size() > MAX_LOCAL_BACKUPS || totalBytes > MAX_LOCAL_BACKUP_BYTES);
          index--) {
        CloudBackupCandidate candidate = verified.get(index);
        if (publishedDocument.equals(candidate.uri)) continue;
        if (!DocumentsContract.deleteDocument(context.getContentResolver(), candidate.uri)) {
          complete = false;
          continue;
        }
        totalBytes -= candidate.bytes;
        verified.remove(index);
      }
      return retentionResult(verified.size(), totalBytes, complete
          && verified.size() <= MAX_LOCAL_BACKUPS && totalBytes <= MAX_LOCAL_BACKUP_BYTES);
    } catch (Exception error) {
      android.util.Log.w("AureliaBackup", "Cloud backup retention did not complete; provider files were preserved.", error);
      try { return retentionResult(verified.size(), totalBytes, false); }
      catch (Exception ignored) { return new JSONObject(); }
    }
  }

  static JSONObject createBackup(Context context, LocalPmsRepository repository, Uri tree)
      throws Exception {
    return createBackup(context, repository, tree, false);
  }

  static JSONObject createBackup(Context context, LocalPmsRepository repository, Uri tree,
      boolean allowPortableRecovery) throws Exception {
    long startedAt = android.os.SystemClock.elapsedRealtime();
    try { return createBackupInternal(context, repository, tree, allowPortableRecovery); }
    finally {
      PmsPerformanceMonitor.record(context, "backup", android.os.SystemClock.elapsedRealtime() - startedAt);
      PmsPerformanceMonitor.persist(context);
    }
  }

  private static JSONObject createBackupInternal(Context context, LocalPmsRepository repository, Uri tree,
      boolean allowPortableRecovery) throws Exception {
    requireTree(context, tree);
    ensureBackupScratchCapacity(context, false);
    LocalIdentity identity = localIdentity(context);
    String propertyId = identity.propertyId;
    String tenantId = identity.tenantId;
    String keyId = identity.installationId;
    String backupId = UUID.randomUUID().toString();
    long createdAt = System.currentTimeMillis();
    BackupCryptoContext crypto = null;
    File snapshot = new File(context.getCacheDir(), "aurelia-pms-snapshot-" + backupId + ".db");
    File archive = new File(context.getCacheDir(), "aurelia-pms-archive-" + backupId + ".tmp");
    File verifyDb = new File(context.getCacheDir(), "aurelia-pms-verify-" + backupId + ".db");
    Uri stageDocument = null;
    Uri publishedDocument = null;
    String finalName = BACKUP_PREFIX + new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT)
        .format(new Date(createdAt)) + "-" + backupId.substring(0, 8) + BACKUP_SUFFIX;
    try {
      repository.exportEncryptedSnapshot(snapshot);
      if (snapshot.length() > MAX_DATABASE_BYTES) {
        throw new SecurityException("PMS database exceeds the configured backup size limit.");
      }
      crypto = prepareBackupCrypto(context, propertyId, tenantId, keyId, backupId, createdAt, DATABASE_SCHEMA_VERSION, allowPortableRecovery);
      StreamingAead primitive = crypto.primitive;
      try (InputStream input = new BufferedInputStream(new FileInputStream(snapshot));
           OutputStream output = new BufferedOutputStream(new FileOutputStream(archive))) {
        output.write(crypto.header);
        output.flush();
        PmsBackupArchive.encrypt(input, output, primitive, crypto.header, MAX_DATABASE_BYTES);
      }
      if (!archive.isFile() || archive.length() <= crypto.header.length || archive.length() > MAX_ARCHIVE_BYTES) {
        throw new SecurityException("Encrypted PMS backup archive size is invalid.");
      }

      Uri root = ensureBackupCategoryFolder(context, tree, "Database");
      String stageName = "." + finalName + ".staging-" + backupId;
      stageDocument = createDriveDocument(context, root,
          "application/vnd.aurelia.pms-backup", stageName);
      if (stageDocument == null) throw new IllegalStateException("Could not create a staging file in the selected backup folder.");
      copyFileToDocument(context, archive, stageDocument, MAX_ARCHIVE_BYTES);

      File stageReadback = new File(context.getCacheDir(), "aurelia-pms-readback-" + backupId + ".tmp");
      try {
        copyDocumentToFile(context, stageDocument, stageReadback, MAX_ARCHIVE_BYTES);
        verifyArchive(context, stageReadback, propertyId, tenantId, keyId, verifyDb, snapshot);
      } finally {
        deletePrivate(stageReadback);
        deletePrivate(verifyDb);
      }

      try {
        publishedDocument = DocumentsContract.renameDocument(context.getContentResolver(), stageDocument, finalName);
      } catch (Exception renameUnsupported) {
        publishedDocument = null;
      }
      if (publishedDocument == null) {
        publishedDocument = createDriveDocument(context, root,
            "application/vnd.aurelia.pms-backup", finalName);
        if (publishedDocument == null) throw new IllegalStateException("Could not publish the verified PMS backup.");
        copyFileToDocument(context, archive, publishedDocument, MAX_ARCHIVE_BYTES);
      }
      File publishedReadback = new File(context.getCacheDir(), "aurelia-pms-published-" + backupId + ".tmp");
      File publishedDb = new File(context.getCacheDir(), "aurelia-pms-published-db-" + backupId + ".db");
      try {
        copyDocumentToFile(context, publishedDocument, publishedReadback, MAX_ARCHIVE_BYTES);
        verifyArchive(context, publishedReadback, propertyId, tenantId, keyId, publishedDb, snapshot);
      } finally {
        deletePrivate(publishedReadback);
        deletePrivate(publishedDb);
      }
      if (!publishedDocument.equals(stageDocument)) deleteDocumentQuiet(context, stageDocument);

      JSONObject result = new JSONObject();
      result.put("fileName", finalName);
      result.put("backupId", backupId);
      result.put("propertyId", propertyId);
      result.put("createdAt", createdAt);
      result.put("encrypted", true);
      result.put("verified", true);
      result.put("portableRecovery", crypto.portableRecovery);
      result.put("databaseBytes", snapshot.length());
      JSONObject retention = pruneCloudBackupsAfterVerifiedPublish(context, tree, root, publishedDocument);
      result.put("retainedBackupCount", retention.optInt("retainedBackupCount", 0));
      result.put("retainedBackupBytes", retention.optLong("retainedBackupBytes", 0L));
      result.put("retentionCleanupComplete", retention.optBoolean("retentionCleanupComplete", false));
      return result;
    } catch (Exception error) {
      if (publishedDocument != null) deleteDocumentQuiet(context, publishedDocument);
      if (stageDocument != null) deleteDocumentQuiet(context, stageDocument);
      throw error;
    } finally {
      if (crypto != null) crypto.close();
      deletePrivate(snapshot);
      deletePrivate(archive);
      deletePrivate(verifyDb);
    }
  }

  static JSONObject restoreSelectedBackup(Context context, Uri selected, byte[] databaseKey)
      throws Exception {
    if (context == null || selected == null || !"content".equalsIgnoreCase(selected.getScheme())) {
      throw new IllegalArgumentException("Select an encrypted Aurelia backup file from your storage provider.");
    }
    String fileName = queryDisplayName(context, selected);
    try (InputStream raw = context.getContentResolver().openInputStream(selected)) {
      if (raw == null) throw new IllegalStateException("The selected backup file could not be opened.");
      return restoreBackupStream(context, raw, fileName, databaseKey);
    }
  }

  /** Finds the newest encrypted database archive anywhere below the owner-selected folder. */
  static JSONObject restoreLatestCloudBackup(Context context, Uri tree, byte[] databaseKey) throws Exception {
    requireTree(context, tree);
    java.util.ArrayDeque<FolderNode> pending = new java.util.ArrayDeque<>();
    java.util.HashSet<String> visited = new java.util.HashSet<>();
    java.util.ArrayList<CloudBackupCandidate> candidates = new java.util.ArrayList<>();
    Uri root = treeRoot(context, tree);
    pending.add(new FolderNode(root, 0));
    int scanned = 0;
    int discovered = 1;
    while (!pending.isEmpty()) {
      FolderNode folder = pending.removeFirst();
      String folderId = DocumentsContract.getDocumentId(folder.uri);
      if (!visited.add(folderId)) continue;
      if (++scanned > 5000 || folder.depth > 12) {
        throw new SecurityException("Selected backup folder contains too many nested items to scan safely.");
      }
      Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folderId);
      try (Cursor cursor = context.getContentResolver().query(children,
          new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID,
              DocumentsContract.Document.COLUMN_DISPLAY_NAME,
              DocumentsContract.Document.COLUMN_MIME_TYPE}, null, null, null)) {
        if (cursor == null) continue;
        while (cursor.moveToNext()) {
          if (++discovered > 5000) throw new SecurityException("Selected backup folder contains too many items to scan safely.");
          String id = cursor.getString(0);
          String name = cursor.getString(1);
          String mime = cursor.getString(2);
          Uri child = DocumentsContract.buildDocumentUriUsingTree(tree, id);
          if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
            pending.addLast(new FolderNode(child, folder.depth + 1));
          } else if (name != null && name.startsWith(BACKUP_PREFIX) && name.endsWith(BACKUP_SUFFIX)) {
            try (InputStream raw = context.getContentResolver().openInputStream(child)) {
              if (raw != null) {
                Header header = readHeader(new DataInputStream(new BufferedInputStream(raw)));
                candidates.add(new CloudBackupCandidate(child, name, header.createdAt, 0L));
                java.util.Arrays.fill(header.associatedData, (byte) 0);
                if (header.ownerHash != null) java.util.Arrays.fill(header.ownerHash, (byte) 0);
                if (header.wrappedDatabaseKey != null) java.util.Arrays.fill(header.wrappedDatabaseKey, (byte) 0);
              }
            } catch (Exception invalidHeader) {
              android.util.Log.w("AureliaBackup", "Skipping a cloud backup candidate with an invalid header.");
            }
          }
        }
      }
    }
    if (candidates.isEmpty()) throw new IllegalStateException("NO_BACKUP_FOUND:No Aurelia encrypted database backup was found inside the selected folder.");
    // Candidate headers are parsed while scanning; the newest archive is fully
    // authenticated during restore. Corrupt newest content fails closed.
    candidates.sort((a, b) -> { int time = Long.compare(b.createdAt, a.createdAt); return time != 0 ? time : b.name.compareTo(a.name); });
    CloudBackupCandidate newest = candidates.get(0);
    try (InputStream raw = context.getContentResolver().openInputStream(newest.uri)) {
      if (raw == null) throw new IllegalStateException("The newest Aurelia backup could not be opened.");
      JSONObject result = restoreBackupStream(context, raw, newest.name, databaseKey);
      result.put("folderScan", true);
      result.put("scannedCandidates", candidates.size());
      return result;
    }
  }

  private static final class FolderNode {
    final Uri uri; final int depth;
    FolderNode(Uri uri, int depth) { this.uri = uri; this.depth = depth; }
  }
  static JSONObject restoreLatestLocalBackup(Context context, byte[] databaseKey) throws Exception {
    File directory=localBackupCategoryDirectory(context,"Database");
    java.util.List<LocalBackupIndexEntry> entries=loadLocalIndex(context);
    if(entries.isEmpty())throw new IllegalStateException("No authenticated local Aurelia backup is indexed.");
    entries.sort((x,y)->{int t=Long.compare(y.createdAt,x.createdAt);return t!=0?t:y.fileName.compareTo(x.fileName);});
    LocalBackupIndexEntry newest=entries.get(0);File archive=new File(directory,newest.fileName);
    if(!archive.isFile())throw new SecurityException("Newest indexed local backup is missing: "+newest.fileName);
    if(!newest.sha256.equals(sha256(archive)))throw new SecurityException("Newest indexed local backup failed SHA-256 verification: "+newest.fileName);
    LocalBackupIndexEntry actual=authenticatedIndexEntry(context,archive);
    if(!newest.backupId.equals(actual.backupId)||newest.createdAt!=actual.createdAt||!newest.sha256.equals(actual.sha256))throw new SecurityException("Newest indexed local backup authentication failed: "+newest.fileName);
    try(InputStream raw=new BufferedInputStream(new FileInputStream(archive))){JSONObject result=restoreBackupStream(context,raw,archive.getName(),databaseKey);result.put("indexed",true);result.put("backupId",newest.backupId);return result;}
  }

  private static JSONObject restoreBackupStream(Context context, InputStream raw, String fileName,
      byte[] databaseKey) throws Exception {
    if (databaseKey == null || databaseKey.length != 32) {
      throw new SecurityException("The unlocked SQLCipher database key is unavailable.");
    }
    if (fileName == null || !fileName.startsWith(BACKUP_PREFIX) || !fileName.endsWith(BACKUP_SUFFIX)) {
      throw new SecurityException("The selected file is not an Aurelia encrypted PMS backup.");
    }
    File stage = new File(context.getCacheDir(), "aurelia-pms-restore-" + UUID.randomUUID() + ".db");
    File rekeyed = new File(context.getCacheDir(), "aurelia-pms-restore-rekeyed-" + UUID.randomUUID() + ".db");
    PmsPortableBackupKeyManager.PortableBackupKeys portableKeys = null;
    try {
      DataInputStream input = new DataInputStream(new BufferedInputStream(raw));
      Header header = readHeader(input);
      StreamingAead primitive;
      byte[] sourceDatabaseKey;
      PmsBackupRestoreManager.IdentityChange identityChange = null;
      if (header.formatVersion == PORTABLE_FORMAT_VERSION) {
        portableKeys = PmsPortableBackupKeyManager.open(context, header.propertyId,
            header.tenantId, header.keyId, header.backupId, header.ownerHash,
            header.wrappedDatabaseKey, header.wrappedKeyset);
        identityChange = preparePortableIdentityChange(context, header.propertyId, header.tenantId);
        primitive = portableKeys.streamingAead;
        sourceDatabaseKey = portableKeys.databaseKey;
      } else {
        LocalIdentity currentIdentity = localIdentity(context);
        if (!currentIdentity.propertyId.equals(header.propertyId)) {
          throw new SecurityException("This legacy backup belongs to a different local property identity.");
        }
        primitive = PmsBackupKeyManager.getExisting(context);
        sourceDatabaseKey = databaseKey;
      }
      if (header.schemaVersion != DATABASE_SCHEMA_VERSION
          && header.schemaVersion != LEGACY_DATABASE_SCHEMA_VERSION) {
        throw new SecurityException("This backup uses an unsupported SQLCipher database schema version.");
      }
      PmsBackupArchive.Verification verification;
      try (FileOutputStream output = new FileOutputStream(stage)) {
        verification = PmsBackupArchive.decryptAndVerify(input, output, primitive,
            header.associatedData, MAX_DATABASE_BYTES);
        output.getFD().sync();
      }
      if (verification.plaintextBytes < 4096L || !stage.isFile()) {
        throw new SecurityException("Decrypted SQLCipher backup is incomplete.");
      }

      File restoreSnapshot = stage;
      if (header.formatVersion == PORTABLE_FORMAT_VERSION) {
        LocalPmsRepository.rekeyEncryptedSnapshot(context, stage, sourceDatabaseKey,
            databaseKey, rekeyed);
        restoreSnapshot = rekeyed;
      }
      LocalPmsRepository.normalizeSnapshotSchemaVersion(restoreSnapshot, databaseKey, header.schemaVersion);
      LocalPmsRepository.verifyEncryptedSnapshot(restoreSnapshot, databaseKey);
      PmsBackupRestoreManager.restoreDatabase(context, restoreSnapshot, databaseKey, identityChange);

      JSONObject result = new JSONObject();
      result.put("fileName", fileName);
      result.put("backupId", header.backupId);
      result.put("createdAt", header.createdAt);
      result.put("restored", true);
      result.put("portableRecovery", header.formatVersion == PORTABLE_FORMAT_VERSION);
      result.put("databaseBytes", verification.plaintextBytes);
      return result;
    } finally {
      if (portableKeys != null) portableKeys.close();
      deletePrivate(stage);
      deletePrivate(rekeyed);
    }
  }

  private static void verifyArchive(Context context, File archive, String expectedPropertyId,
      String expectedTenantId, String expectedKeyId, File decrypted, File expectedSnapshot) throws Exception {
    PmsPortableBackupKeyManager.PortableBackupKeys portableKeys = null;
    byte[] databaseKey = null;
    try (InputStream raw = new BufferedInputStream(new FileInputStream(archive))) {
      DataInputStream input = new DataInputStream(raw);
      Header header = readHeader(input);
      if (!expectedPropertyId.equals(header.propertyId)
          || (header.formatVersion == PORTABLE_FORMAT_VERSION
              && (!expectedTenantId.equals(header.tenantId)
                  || !expectedKeyId.equals(header.keyId)))) {
        throw new SecurityException("Backup property/tenant identity changed during read-back.");
      }
      StreamingAead primitive;
      if (header.formatVersion == PORTABLE_FORMAT_VERSION) {
        portableKeys = PmsPortableBackupKeyManager.open(context, header.propertyId,
            header.tenantId, header.keyId, header.backupId, header.ownerHash,
            header.wrappedDatabaseKey, header.wrappedKeyset);
        primitive = portableKeys.streamingAead;
        databaseKey = portableKeys.databaseKey;
      } else {
        primitive = PmsBackupKeyManager.getExisting(context);
        databaseKey = PmsDatabaseKeyManager.requireUnlockedDatabaseKey(context);
      }
      PmsBackupArchive.Verification verification;
      try (FileOutputStream output = new FileOutputStream(decrypted)) {
        verification = PmsBackupArchive.decryptAndVerify(input, output, primitive,
            header.associatedData, MAX_DATABASE_BYTES);
        output.getFD().sync();
      }
      if (verification.plaintextBytes != expectedSnapshot.length()
          || !verification.sha256.equals(sha256(expectedSnapshot))
          || !verification.sha256.equals(sha256(decrypted))) {
        throw new SecurityException("Encrypted backup read-back did not match the SQLCipher snapshot.");
      }
      LocalPmsRepository.verifyEncryptedSnapshot(decrypted, databaseKey);
    } finally {
      if (portableKeys != null) portableKeys.close();
      else if (databaseKey != null) java.util.Arrays.fill(databaseKey, (byte) 0);
    }
  }

  private static void verifyArchive(Context context, File archive, String expectedPropertyId,
      File decrypted, File expectedSnapshot) throws Exception {
    LocalIdentity identity = localIdentity(context);
    verifyArchive(context, archive, expectedPropertyId, identity.tenantId,
        identity.installationId, decrypted, expectedSnapshot);
  }

  private static String queryDisplayName(Context context, Uri document) throws Exception {
    try (Cursor cursor = context.getContentResolver().query(document,
        new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
      if (cursor == null || !cursor.moveToFirst()) throw new IllegalStateException("Backup file metadata is unavailable.");
      return cursor.getString(0);
    }
  }

  private static void copyFileToDocument(Context context, File source, Uri destination, long limit)
      throws Exception {
    try (InputStream input = new FileInputStream(source);
         OutputStream output = context.getContentResolver().openOutputStream(destination, "wt")) {
      if (output == null) throw new IllegalStateException("Selected backup provider refused a writable stream.");
      copyBounded(input, output, limit);
      output.flush();
    } catch (Exception error) {
      if (hasProviderQuotaError(error)) throw new DriveStorageFullException(error);
      throw error;
    }
  }

  private static void copyDocumentToFile(Context context, Uri source, File destination, long limit)
      throws Exception {
    try (InputStream input = context.getContentResolver().openInputStream(source);
         FileOutputStream output = new FileOutputStream(destination)) {
      if (input == null) throw new IllegalStateException("Selected backup provider refused a readable stream.");
      copyBounded(input, output, limit);
      output.flush();
      output.getFD().sync();
    }
  }

  private static void copyBounded(InputStream input, OutputStream output, long limit) throws Exception {
    byte[] buffer = new byte[COPY_BUFFER_BYTES];
    long total = 0L;
    try {
      int read;
      while ((read = input.read(buffer)) != -1) {
        if (read == 0) continue;
        if (total > limit - read) throw new SecurityException("Backup file exceeds its configured size limit.");
        total += read;
        output.write(buffer, 0, read);
      }
    } finally {
      java.util.Arrays.fill(buffer, (byte) 0);
    }
  }

  private static void requireTree(Context context, Uri tree) throws Exception {
    if (context == null || tree == null || !"content".equalsIgnoreCase(tree.getScheme())
        || !DocumentsContract.isTreeUri(tree)) {
      throw new IllegalArgumentException("Select an Android Storage Access Framework backup folder first.");
    }
    boolean granted = false;
    for (android.content.UriPermission permission : context.getContentResolver().getPersistedUriPermissions()) {
      if (tree.equals(permission.getUri()) && permission.isReadPermission() && permission.isWritePermission()) {
        granted = true;
        break;
      }
    }
    if (!granted) throw new SecurityException("The selected backup folder permission was revoked; select the folder again.");
    treeRoot(context, tree);
  }


  static void validateBackupFolder(Context context, Uri tree) throws Exception {
    Uri root = backupFolderRoot(context, tree);
    for (String category : new String[]{"Database", "GuestPhotos", "Documents", "Invoices", "Metadata"}) {
      ensureBackupCategoryFolder(context, tree, category);
    }
    String name = ".aurelia-access-check-" + UUID.randomUUID().toString() + ".tmp";
    Uri probe = DocumentsContract.createDocument(context.getContentResolver(), root, "application/octet-stream", name);
    if (probe == null) throw new IllegalStateException("The selected folder is not writable.");
    byte[] marker = "AURELIA_BACKUP_FOLDER_ACCESS_V1".getBytes(StandardCharsets.US_ASCII);
    try {
      try (OutputStream output = context.getContentResolver().openOutputStream(probe, "wt")) {
        if (output == null) throw new IllegalStateException("The selected folder refused write access.");
        output.write(marker);
        output.flush();
      }
      byte[] readback;
      try (InputStream input = context.getContentResolver().openInputStream(probe);
           ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
        if (input == null) throw new IllegalStateException("The selected folder refused read access.");
        byte[] buffer = new byte[256];
        int count;
        while ((count = input.read(buffer)) != -1) {
          if (bytes.size() + count > marker.length + 16) throw new SecurityException("Backup folder access check returned unexpected data.");
          bytes.write(buffer, 0, count);
        }
        readback = bytes.toByteArray();
      }
      if (!java.util.Arrays.equals(marker, readback)) throw new SecurityException("Backup folder read-back verification failed.");
    } finally {
      java.util.Arrays.fill(marker, (byte) 0);
      try { DocumentsContract.deleteDocument(context.getContentResolver(), probe); } catch (Exception cleanupError) { android.util.Log.w("AureliaBackup", "Temporary backup-folder verification document could not be deleted.", cleanupError); }
    }
  }

  private static Uri backupFolderRoot(Context context, Uri tree) throws Exception {
    requireTree(context, tree);
    Uri root = treeRoot(context, tree);
    String selectedName = queryDisplayName(context, root);
    if ("Backups".equalsIgnoreCase(selectedName)) return root;
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(root));
    try (Cursor cursor = context.getContentResolver().query(children,
        new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE}, null, null, null)) {
      if (cursor != null) {
        while (cursor.moveToNext()) {
          String name = cursor.getString(1);
          String mime = cursor.getString(2);
          if ("Backups".equalsIgnoreCase(name) && DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
            return DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0));
          }
        }
      }
    }
    Uri created = DocumentsContract.createDocument(context.getContentResolver(), root,
        DocumentsContract.Document.MIME_TYPE_DIR, "Backups");
    if (created == null) throw new IllegalStateException("Could not create the Backups folder in the selected location.");
    return created;
  }

  static JSONObject createLocalBackup(Context context, LocalPmsRepository repository) throws Exception {
    return createLocalBackup(context, repository, false);
  }

  static JSONObject createLocalBackup(Context context, LocalPmsRepository repository,
      boolean allowPortableRecovery) throws Exception {
    if (context == null || repository == null) throw new IllegalArgumentException("Local PMS storage is unavailable.");
    ensureBackupScratchCapacity(context, true);
    LocalIdentity identity = localIdentity(context);
    String propertyId = identity.propertyId;
    String tenantId = identity.tenantId;
    String keyId = identity.installationId;
    String backupId = UUID.randomUUID().toString();
    long createdAt = System.currentTimeMillis();
    BackupCryptoContext crypto = null;
    File snapshot = new File(context.getCacheDir(), "aurelia-pms-local-snapshot-" + backupId + ".db");
    File archive = new File(context.getCacheDir(), "aurelia-pms-local-archive-" + backupId + ".tmp");
    File verifyDb = new File(context.getCacheDir(), "aurelia-pms-local-verify-" + backupId + ".db");
    File backupDirectory = localBackupCategoryDirectory(context, "Database");
    String finalName = BACKUP_PREFIX + new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT)
        .format(new Date(createdAt)) + "-" + backupId.substring(0, 8) + BACKUP_SUFFIX;
    File staging = new File(backupDirectory, "." + finalName + ".staging");
    File published = new File(backupDirectory, finalName);
    try {
      if (!backupDirectory.exists() && !backupDirectory.mkdirs()) throw new IllegalStateException("Could not create the local Backups/Database folder.");
      for (String category : new String[]{"GuestPhotos", "Documents", "Invoices", "Metadata"}) {
        localBackupCategoryDirectory(context, category);
      }
      repository.exportEncryptedSnapshot(snapshot);
      if (snapshot.length() > MAX_DATABASE_BYTES) throw new SecurityException("PMS database exceeds the configured backup size limit.");
      crypto = prepareBackupCrypto(context, propertyId, tenantId, keyId, backupId, createdAt, DATABASE_SCHEMA_VERSION, allowPortableRecovery);
      StreamingAead primitive = crypto.primitive;
      try (InputStream input = new BufferedInputStream(new FileInputStream(snapshot));
           OutputStream output = new BufferedOutputStream(new FileOutputStream(archive))) {
        output.write(crypto.header);
        output.flush();
        PmsBackupArchive.encrypt(input, output, primitive, crypto.header, MAX_DATABASE_BYTES);
        output.flush();
      }
      if (!archive.isFile() || archive.length() <= crypto.header.length || archive.length() > MAX_ARCHIVE_BYTES) {
        throw new SecurityException("Encrypted local backup archive size is invalid.");
      }
      try (InputStream input = new FileInputStream(archive);
           FileOutputStream output = new FileOutputStream(staging)) {
        copyBounded(input, output, MAX_ARCHIVE_BYTES);
        output.flush();
        output.getFD().sync();
      }
      verifyArchive(context, staging, propertyId, tenantId, keyId, verifyDb, snapshot);
      if (published.exists()) throw new IllegalStateException("A backup with the same identifier already exists.");
      if (!staging.renameTo(published)) throw new IllegalStateException("Could not publish the verified local backup.");
      verifyArchive(context, published, propertyId, tenantId, keyId, verifyDb, snapshot);
      boolean indexed = appendLocalIndex(context,published);
      JSONObject result = new JSONObject();
      result.put("fileName", finalName);
      result.put("backupId", backupId);
      result.put("propertyId", propertyId);
      result.put("createdAt", createdAt);
      result.put("encrypted", true);
      result.put("verified", true);
      result.put("indexed", indexed);
      result.put("databaseBytes", snapshot.length());
      result.put("destination", "local");
      result.put("portableRecovery", crypto.portableRecovery);
      JSONObject retention = pruneLocalBackupsAfterVerifiedPublish(context, backupDirectory, published);
      result.put("retainedBackupCount", retention.optInt("retainedBackupCount", 0));
      result.put("retainedBackupBytes", retention.optLong("retainedBackupBytes", 0L));
      result.put("retentionCleanupComplete", retention.optBoolean("retentionCleanupComplete", false));
      return result;
    } catch (Exception error) {
      if (staging.exists() && !staging.delete()) android.util.Log.w("AureliaBackup", "Could not remove incomplete local backup staging file.");
      if (published.exists()) {
        try { verifyArchive(context, published, propertyId, verifyDb, snapshot); }
        catch (Exception invalidPublished) { if (!published.delete()) android.util.Log.e("AureliaBackup", "Could not remove an unverified local backup file."); }
      }
      throw error;
    } finally {
      if (crypto != null) crypto.close();
      deletePrivate(snapshot);
      deletePrivate(archive);
      deletePrivate(verifyDb);
    }
  }


  static Uri ensureBackupCategoryFolder(Context context, Uri tree, String category) throws Exception {
    if (category == null || !category.matches("[A-Za-z0-9_-]{1,64}")) {
      throw new IllegalArgumentException("Backup category name is invalid.");
    }
    Uri backupRoot = backupFolderRoot(context, tree);
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(backupRoot));
    try (Cursor cursor = context.getContentResolver().query(children,
        new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE}, null, null, null)) {
      if (cursor != null) {
        while (cursor.moveToNext()) {
          if (category.equalsIgnoreCase(cursor.getString(1))
              && DocumentsContract.Document.MIME_TYPE_DIR.equals(cursor.getString(2))) {
            return DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0));
          }
        }
      }
    }
    Uri created = DocumentsContract.createDocument(context.getContentResolver(), backupRoot,
        DocumentsContract.Document.MIME_TYPE_DIR, category);
    if (created == null) throw new IllegalStateException("Could not create the " + category + " backup folder.");
    return created;
  }

  private static Uri treeRoot(Context context, Uri tree) {
    return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
  }

  private static String localPropertyId(Context context) throws Exception {
    return localIdentity(context).propertyId;
  }

  private static LocalIdentity localIdentity(Context context) throws Exception {
    android.content.SharedPreferences prefs =
        context.getSharedPreferences(IDENTITY_PREFS, Context.MODE_PRIVATE);
    String sealed = prefs.getString("identity", null);
    if (sealed == null) {
      KeyStore store = KeyStore.getInstance("AndroidKeyStore");
      store.load(null);
      if (store.containsAlias(IDENTITY_ALIAS) || PmsBackupKeyManager.hasAnyKeyMaterial(context)) {
        throw new SecurityException("The existing local PMS identity is missing while device backup keys remain; refusing to generate a replacement identity.");
      }
      String installation = "ins_" + UUID.randomUUID();
      JSONObject identity = new JSONObject();
      identity.put("schemaVersion", 1);
      identity.put("installationId", installation);
      identity.put("tenantId", "local_" + installation);
      identity.put("propertyId", "property_" + UUID.randomUUID());
      identity.put("deviceId", "device_" + UUID.randomUUID());
      identity.put("createdAt", String.valueOf(System.currentTimeMillis()));
      identity.put("scope", "LOCAL_ONLY");
      generateIdentityKey();
      sealed = encryptIdentityEnvelope(context, identity);
      if (!prefs.edit().putString("identity", sealed).commit()) {
        throw new IllegalStateException("Could not persist the local PMS identity.");
      }
    }
    JSONObject identity = decryptIdentityEnvelope(context, sealed);
    String propertyId = identity.optString("propertyId", "");
    String tenantId = identity.optString("tenantId", "");
    String installationId = identity.optString("installationId", "");
    if (!propertyId.matches("[A-Za-z0-9._:-]{1,128}")
        || !tenantId.matches("[A-Za-z0-9._:-]{1,128}")
        || !installationId.matches("[A-Za-z0-9._:-]{1,128}")) {
      throw new SecurityException("The local PMS property/tenant identity is invalid.");
    }
    return new LocalIdentity(propertyId, tenantId, installationId);
  }

  private static PmsBackupRestoreManager.IdentityChange preparePortableIdentityChange(
      Context context, String propertyId, String tenantId) throws Exception {
    if (!propertyId.matches("[A-Za-z0-9._:-]{1,128}")
        || !tenantId.matches("[A-Za-z0-9._:-]{1,128}")) {
      throw new SecurityException("Portable backup property/tenant identity is invalid.");
    }
    android.content.SharedPreferences prefs =
        context.getSharedPreferences(IDENTITY_PREFS, Context.MODE_PRIVATE);
    String previous = prefs.getString("identity", null);
    JSONObject identity;
    boolean identityKeyCreated = false;
    if (previous == null) {
      KeyStore store = KeyStore.getInstance("AndroidKeyStore");
      store.load(null);
      if (store.containsAlias(IDENTITY_ALIAS) || PmsBackupKeyManager.hasAnyKeyMaterial(context)) {
        throw new SecurityException("The local PMS identity key or legacy backup material exists without its identity envelope.");
      }
      String installation = "ins_" + UUID.randomUUID();
      identity = new JSONObject();
      identity.put("schemaVersion", 1);
      identity.put("installationId", installation);
      identity.put("deviceId", "device_" + UUID.randomUUID());
      identity.put("createdAt", String.valueOf(System.currentTimeMillis()));
      identity.put("scope", "LOCAL_ONLY");
      identityKeyCreated = true;
    } else {
      identity = decryptIdentityEnvelope(context, previous);
      if (propertyId.equals(identity.optString("propertyId", ""))
          && tenantId.equals(identity.optString("tenantId", ""))) {
        return null;
      }
    }
    identity.put("propertyId", propertyId);
    identity.put("tenantId", tenantId);
    return new PmsBackupRestoreManager.IdentityChange(
        previous, identity.toString(), null, identityKeyCreated);
  }

  private static void generateIdentityKey() throws Exception {
    KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    generator.init(new KeyGenParameterSpec.Builder(IDENTITY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(256)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .build());
    generator.generateKey();
  }

  private static String encryptIdentityEnvelope(Context context, JSONObject identity) throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    KeyStore.Entry entry = store.getEntry(IDENTITY_ALIAS, null);
    if (!(entry instanceof KeyStore.SecretKeyEntry)) {
      throw new SecurityException("The local PMS identity Keystore key is missing.");
    }
    SecretKey key = ((KeyStore.SecretKeyEntry) entry).getSecretKey();
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, key);
    byte[] iv = cipher.getIV();
    byte[] encrypted = cipher.doFinal(identity.toString().getBytes(StandardCharsets.UTF_8));
    try {
      return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" +
          Base64.encodeToString(encrypted, Base64.NO_WRAP);
    } finally {
      java.util.Arrays.fill(iv, (byte) 0);
      java.util.Arrays.fill(encrypted, (byte) 0);
    }
  }

  private static JSONObject decryptIdentityEnvelope(Context context, String sealed) throws Exception {
    String[] parts = sealed.split(":", 2);
    if (parts.length != 2) throw new SecurityException("The local PMS identity envelope is invalid.");
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    KeyStore.Entry entry = store.getEntry(IDENTITY_ALIAS, null);
    if (!(entry instanceof KeyStore.SecretKeyEntry)) {
      throw new SecurityException("The local PMS identity Keystore key is missing.");
    }
    SecretKey key = ((KeyStore.SecretKeyEntry) entry).getSecretKey();
    byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
    byte[] ciphertext = Base64.decode(parts[1], Base64.NO_WRAP);
    byte[] plaintext = null;
    try {
      if (iv.length != 12 || ciphertext.length < 17) {
        throw new SecurityException("The local PMS identity envelope is malformed.");
      }
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
      plaintext = cipher.doFinal(ciphertext);
      return new JSONObject(new String(plaintext, StandardCharsets.UTF_8));
    } finally {
      java.util.Arrays.fill(iv, (byte) 0);
      java.util.Arrays.fill(ciphertext, (byte) 0);
      if (plaintext != null) java.util.Arrays.fill(plaintext, (byte) 0);
    }
  }

  private static byte[] encodeHeader(String propertyId, String backupId, long createdAt, int schemaVersion)
      throws Exception {
    return encodeHeaderFields(LEGACY_FORMAT_VERSION, propertyId, null, null, backupId,
        createdAt, schemaVersion, null, null, null);
  }

  private static byte[] encodePortableHeader(String propertyId, String tenantId, String keyId,
      String backupId, long createdAt, int schemaVersion, byte[] ownerHash,
      byte[] wrappedDatabaseKey, String wrappedKeyset) throws Exception {
    if (ownerHash == null || ownerHash.length != 32
        || wrappedDatabaseKey == null || wrappedDatabaseKey.length < 28
        || wrappedDatabaseKey.length > 256
        || wrappedKeyset == null || wrappedKeyset.isEmpty() || wrappedKeyset.length() > 8192) {
      throw new SecurityException("Portable backup key envelope metadata is invalid.");
    }
    return encodeHeaderFields(PORTABLE_FORMAT_VERSION, propertyId, tenantId, keyId, backupId,
        createdAt, schemaVersion, ownerHash, wrappedDatabaseKey, wrappedKeyset);
  }

  private static byte[] encodeHeaderFields(int formatVersion, String propertyId, String tenantId,
      String keyId, String backupId, long createdAt, int schemaVersion, byte[] ownerHash,
      byte[] wrappedDatabaseKey, String wrappedKeyset) throws Exception {
    byte[] property = propertyId.getBytes(StandardCharsets.UTF_8);
    byte[] tenant = tenantId == null ? null : tenantId.getBytes(StandardCharsets.UTF_8);
    byte[] keyIdBytes = keyId == null ? null : keyId.getBytes(StandardCharsets.UTF_8);
    byte[] id = backupId.getBytes(StandardCharsets.US_ASCII);
    byte[] keyset = wrappedKeyset == null ? null : wrappedKeyset.getBytes(StandardCharsets.UTF_8);
    if (property.length < 1 || property.length > 256 || id.length != 36
        || !propertyId.matches("[A-Za-z0-9._:-]{1,128}")
        || (formatVersion == PORTABLE_FORMAT_VERSION
            && (tenant == null || tenant.length < 1 || tenant.length > 256
                || !tenantId.matches("[A-Za-z0-9._:-]{1,128}")
                || keyIdBytes == null || keyIdBytes.length < 1 || keyIdBytes.length > 256
                || !keyId.matches("[A-Za-z0-9._:-]{1,128}")))) {
      throw new IllegalArgumentException("PMS backup metadata is invalid.");
    }
    ByteArrayOutputStream bytes = new ByteArrayOutputStream(1024);
    try (DataOutputStream output = new DataOutputStream(bytes)) {
      output.write(MAGIC);
      output.writeInt(formatVersion);
      output.writeLong(createdAt);
      output.writeInt(schemaVersion);
      output.writeShort(property.length);
      output.write(property);
      if (formatVersion == PORTABLE_FORMAT_VERSION) {
        output.writeShort(tenant.length);
        output.write(tenant);
        output.writeShort(keyIdBytes.length);
        output.write(keyIdBytes);
      }
      output.writeShort(id.length);
      output.write(id);
      if (formatVersion == PORTABLE_FORMAT_VERSION) {
        output.writeByte(ownerHash.length);
        output.write(ownerHash);
        output.writeShort(wrappedDatabaseKey.length);
        output.write(wrappedDatabaseKey);
        output.writeShort(keyset.length);
        output.write(keyset);
      }
      output.flush();
    } finally {
      java.util.Arrays.fill(property, (byte) 0);
      if (tenant != null) java.util.Arrays.fill(tenant, (byte) 0);
      if (keyIdBytes != null) java.util.Arrays.fill(keyIdBytes, (byte) 0);
      java.util.Arrays.fill(id, (byte) 0);
      if (keyset != null) java.util.Arrays.fill(keyset, (byte) 0);
    }
    if (bytes.size() > 12 * 1024) throw new SecurityException("PMS backup header exceeds its size limit.");
    return bytes.toByteArray();
  }

  private static Header readHeader(DataInputStream input) throws Exception {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream(1024);
    DataOutputStream copy = new DataOutputStream(bytes);
    byte[] magic = new byte[MAGIC.length];
    input.readFully(magic);
    if (!MessageDigest.isEqual(MAGIC, magic)) throw new SecurityException("Backup archive magic is invalid.");
    copy.write(magic);
    int version = input.readInt();
    long createdAt = input.readLong();
    int schemaVersion = input.readInt();
    int propertyLength = input.readUnsignedShort();
    if ((version != LEGACY_FORMAT_VERSION && version != PORTABLE_FORMAT_VERSION)
        || createdAt <= 0L || schemaVersion < 1 || propertyLength < 1 || propertyLength > 256) {
      throw new SecurityException("Backup archive header is invalid.");
    }
    byte[] propertyBytes = new byte[propertyLength];
    byte[] tenantBytes = null, keyIdBytes = null, idBytes = null, ownerHash = null;
    byte[] wrappedDatabaseKey = null, keysetBytes = null;
    try {
      input.readFully(propertyBytes);
      copy.writeInt(version);
      copy.writeLong(createdAt);
      copy.writeInt(schemaVersion);
      copy.writeShort(propertyLength);
      copy.write(propertyBytes);

      String tenantId = null;
      String keyId = null;
      if (version == PORTABLE_FORMAT_VERSION) {
        int tenantLength = input.readUnsignedShort();
        if (tenantLength < 1 || tenantLength > 256) throw new SecurityException("Backup tenant ID length is invalid.");
        tenantBytes = new byte[tenantLength];
        input.readFully(tenantBytes);
        copy.writeShort(tenantLength);
        copy.write(tenantBytes);
        tenantId = new String(tenantBytes, StandardCharsets.UTF_8);
        int keyIdLength = input.readUnsignedShort();
        if (keyIdLength < 1 || keyIdLength > 256) {
          throw new SecurityException("Backup installation key ID length is invalid.");
        }
        keyIdBytes = new byte[keyIdLength];
        input.readFully(keyIdBytes);
        copy.writeShort(keyIdLength);
        copy.write(keyIdBytes);
        keyId = new String(keyIdBytes, StandardCharsets.UTF_8);
      }

      int idLength = input.readUnsignedShort();
      if (idLength != 36) throw new SecurityException("Backup ID length is invalid.");
      idBytes = new byte[idLength];
      input.readFully(idBytes);
      copy.writeShort(idLength);
      copy.write(idBytes);

      if (version == PORTABLE_FORMAT_VERSION) {
        int ownerLength = input.readUnsignedByte();
        if (ownerLength != 32) throw new SecurityException("Backup owner identity length is invalid.");
        ownerHash = new byte[ownerLength];
        input.readFully(ownerHash);
        copy.writeByte(ownerLength);
        copy.write(ownerHash);

        int databaseKeyLength = input.readUnsignedShort();
        if (databaseKeyLength < 28 || databaseKeyLength > 256) {
          throw new SecurityException("Wrapped SQLCipher DEK length is invalid.");
        }
        wrappedDatabaseKey = new byte[databaseKeyLength];
        input.readFully(wrappedDatabaseKey);
        copy.writeShort(databaseKeyLength);
        copy.write(wrappedDatabaseKey);

        int keysetLength = input.readUnsignedShort();
        if (keysetLength < 1 || keysetLength > 8192) {
          throw new SecurityException("Wrapped Tink keyset length is invalid.");
        }
        keysetBytes = new byte[keysetLength];
        input.readFully(keysetBytes);
        copy.writeShort(keysetLength);
        copy.write(keysetBytes);
      }
      copy.flush();
      String propertyId = new String(propertyBytes, StandardCharsets.UTF_8);
      String backupId = new String(idBytes, StandardCharsets.US_ASCII);
      String wrappedKeyset = keysetBytes == null ? null : new String(keysetBytes, StandardCharsets.UTF_8);
      if (!propertyId.matches("[A-Za-z0-9._:-]{1,128}")
          || (tenantId != null && !tenantId.matches("[A-Za-z0-9._:-]{1,128}"))
          || (keyId != null && !keyId.matches("[A-Za-z0-9._:-]{1,128}"))
          || !backupId.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")) {
        throw new SecurityException("Backup archive identity metadata is invalid.");
      }
      return new Header(version, propertyId, tenantId, keyId, backupId, createdAt, schemaVersion,
          ownerHash, wrappedDatabaseKey, wrappedKeyset, bytes.toByteArray());
    } finally {
      java.util.Arrays.fill(propertyBytes, (byte) 0);
      if (tenantBytes != null) java.util.Arrays.fill(tenantBytes, (byte) 0);
      if (keyIdBytes != null) java.util.Arrays.fill(keyIdBytes, (byte) 0);
      if (idBytes != null) java.util.Arrays.fill(idBytes, (byte) 0);
      if (ownerHash != null) java.util.Arrays.fill(ownerHash, (byte) 0);
      if (wrappedDatabaseKey != null) java.util.Arrays.fill(wrappedDatabaseKey, (byte) 0);
      if (keysetBytes != null) java.util.Arrays.fill(keysetBytes, (byte) 0);
    }
  }

  private static String sha256(File file) throws Exception {
    MessageDigest digest = MessageDigest.getInstance("SHA-256");
    byte[] buffer = new byte[COPY_BUFFER_BYTES];
    try (InputStream input = new FileInputStream(file)) {
      int read;
      while ((read = input.read(buffer)) != -1) if (read > 0) digest.update(buffer, 0, read);
    } finally {
      java.util.Arrays.fill(buffer, (byte) 0);
    }
    StringBuilder result = new StringBuilder(64);
    for (byte value : digest.digest()) result.append(String.format(Locale.ROOT, "%02x", value & 0xff));
    return result.toString();
  }

  private static void deletePrivate(File file) {
    if (file != null && file.exists() && !file.delete()) {
      android.util.Log.w("AureliaBackup", "Could not remove a private temporary backup file.");
    }
  }

  private static void deleteDocumentQuiet(Context context, Uri document) {
    try { DocumentsContract.deleteDocument(context.getContentResolver(), document); }
    catch (Exception error) { android.util.Log.w("AureliaBackup", "Could not remove an incomplete backup document."); }
  }

  private static BackupCryptoContext prepareBackupCrypto(Context context, String propertyId,
      String tenantId, String keyId, String backupId, long createdAt, int schemaVersion,
      boolean allowPortableRecovery) throws Exception {
    byte[] databaseKey = PmsDatabaseKeyManager.requireUnlockedDatabaseKey(context);
    PmsPortableBackupKeyManager.PortableBackupKeys portable = null;
    try {
      portable = allowPortableRecovery
          ? PmsPortableBackupKeyManager.create(context, propertyId, tenantId, keyId, backupId, databaseKey)
          : null;
      if (portable != null) {
        byte[] header = encodePortableHeader(propertyId, tenantId, keyId, backupId, createdAt,
            schemaVersion, portable.ownerHash, portable.wrappedDatabaseKey, portable.wrappedKeyset);
        return new BackupCryptoContext(header, portable.streamingAead, true, databaseKey, portable);
      }
      byte[] header = encodeHeader(propertyId, backupId, createdAt, schemaVersion);
      StreamingAead primitive = PmsBackupKeyManager.getOrCreate(context);
      return new BackupCryptoContext(header, primitive, false, databaseKey, null);
    } catch (Exception error) {
      if (portable != null) portable.close();
      if (databaseKey != null) java.util.Arrays.fill(databaseKey, (byte) 0);
      throw error;
    }
  }

  private static final class BackupCryptoContext implements AutoCloseable {
    final byte[] header;
    final StreamingAead primitive;
    final boolean portableRecovery;
    final byte[] databaseKey;
    final PmsPortableBackupKeyManager.PortableBackupKeys portableKeys;
    BackupCryptoContext(byte[] header, StreamingAead primitive, boolean portableRecovery,
        byte[] databaseKey, PmsPortableBackupKeyManager.PortableBackupKeys portableKeys) {
      this.header = header;
      this.primitive = primitive;
      this.portableRecovery = portableRecovery;
      this.databaseKey = databaseKey;
      this.portableKeys = portableKeys;
    }
    @Override public void close() {
      java.util.Arrays.fill(header, (byte) 0);
      if (databaseKey != null) java.util.Arrays.fill(databaseKey, (byte) 0);
      if (portableKeys != null) portableKeys.close();
    }
  }

  private static final class LocalIdentity {
    final String propertyId;
    final String tenantId;
    final String installationId;
    LocalIdentity(String propertyId, String tenantId, String installationId) {
      this.propertyId = propertyId;
      this.tenantId = tenantId;
      this.installationId = installationId;
    }
  }

  private static final class Header {
    final int formatVersion;
    final String propertyId;
    final String tenantId;
    final String keyId;
    final String backupId;
    final long createdAt;
    final int schemaVersion;
    final byte[] ownerHash;
    final byte[] wrappedDatabaseKey;
    final String wrappedKeyset;
    final byte[] associatedData;
    Header(int formatVersion, String propertyId, String tenantId, String keyId, String backupId,
        long createdAt, int schemaVersion, byte[] ownerHash, byte[] wrappedDatabaseKey,
        String wrappedKeyset, byte[] associatedData) {
      this.formatVersion = formatVersion;
      this.propertyId = propertyId;
      this.tenantId = tenantId;
      this.keyId = keyId;
      this.backupId = backupId;
      this.createdAt = createdAt;
      this.schemaVersion = schemaVersion;
      this.ownerHash = ownerHash == null ? null : ownerHash.clone();
      this.wrappedDatabaseKey = wrappedDatabaseKey == null ? null : wrappedDatabaseKey.clone();
      this.wrappedKeyset = wrappedKeyset;
      this.associatedData = associatedData;
    }
  }
}
