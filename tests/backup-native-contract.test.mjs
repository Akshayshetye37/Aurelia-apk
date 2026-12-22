import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const archive = await readFile(new URL("../android/templates/PmsBackupArchive.java", import.meta.url), "utf8");
const generator = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
const envelope = await readFile(new URL("../src/security/backup-envelope.mjs", import.meta.url), "utf8");
const repository = await readFile(new URL("../android/templates/LocalPmsRepository.java", import.meta.url), "utf8");
const restoreManager = await readFile(new URL("../android/templates/PmsBackupRestoreManager.java", import.meta.url), "utf8");
const backupService = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
const keyManager = await readFile(new URL("../android/templates/PmsBackupKeyManager.java", import.meta.url), "utf8");
const storagePlugin = await readFile(new URL("../android/templates/CapacitorPmsStoragePlugin.java", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("native backup archive uses Tink Streaming AEAD and consumes decrypting stream through authenticated EOF", () => {
  assert.match(archive, /com\.google\.crypto\.tink\.StreamingAead/);
  assert.match(archive, /newEncryptingStream/);
  assert.match(archive, /newDecryptingStream/);
  assert.match(archive, /while \(\(read = decrypted\.read\(buffer\)\) != -1\)/);
  assert.match(archive, /authenticated EOF/);
  assert.match(archive, /maxPlaintextBytes/);
  assert.match(archive, /MessageDigest\.getInstance\("SHA-256"\)/);
});

test("Android generation pins and installs the native Tink implementation", () => {
  assert.match(generator, /com\.google\.crypto\.tink:tink-android:1\.24\.0/);
  assert.match(generator, /'PmsBackupArchive\.java'/);
});

test("legacy browser envelope remains fail-closed and is not mistaken for the native implementation", () => {
  assert.match(envelope, /validateKeyService\(keyRecovery\)/);
  assert.match(envelope, /Server-managed backup key recovery is not configured/);
  assert.doesNotMatch(envelope, /PmsBackupArchive/);
});

test("Tink keyset is device-bound to Android Keystore and refuses plaintext or missing-key fallback", async () => {
  const keyManager = await readFile(new URL("../android/templates/PmsBackupKeyManager.java", import.meta.url), "utf8");
  assert.match(keyManager, /withMasterKeyUri\(MASTER_KEY_URI\)/);
  assert.match(keyManager, /withSharedPref\(app, KEYSET_NAME, PREFS_NAME\)/);
  assert.match(keyManager, /manager\.isUsingKeystore\(\)/);
  assert.match(keyManager, /plaintext keyset fallback is prohibited/);
  assert.match(keyManager, /getExisting\(Context context\)/);
  assert.match(keyManager, /keysetExists/);
});

test("native backup key manager imports Tink Streaming AEAD classes from the 1.24 package", () => {
  assert.ok(keyManager.includes("import com.google.crypto.tink.streamingaead.StreamingAeadConfig;"));
  assert.ok(keyManager.includes("import com.google.crypto.tink.streamingaead.StreamingAeadKeyTemplates;"));
  assert.match(keyManager, /static synchronized boolean hasKeyset/);
  assert.match(keyManager, /static synchronized boolean hasAnyKeyMaterial/);
  assert.match(keyManager, /keysetExists != masterKeyExists/);
});

test("Android Gradle generation uses a valid dependencies-block regex", () => {
  const slash = String.fromCharCode(92);
  assert.ok(generator.includes("gradle.replace(/dependencies" + slash + "s*" + slash + "{/"));
  assert.ok(!generator.includes("dependencies" + slash.repeat(2) + "s"));
});

test("restore journal uses Android AtomicFile APIs and a durable repository-validated commit marker", () => {
  assert.ok(!restoreManager.includes("journal.exists()"));
  assert.ok(restoreManager.includes("hasJournalFile(journal)"));
  assert.ok(restoreManager.includes('new File(base.getPath() + ".bak")'));
  assert.ok(restoreManager.includes("if (\"VALIDATED\".equals(phase))"));
  assert.ok(restoreManager.includes("writeJournal(journal, \"COMMITTED\""));
  assert.ok(restoreManager.includes("if (\"COMMITTED\".equals(phase))"));
});

test("first backup identity initializes only when no prior device backup key material exists", () => {
  assert.ok(backupService.includes("PmsBackupKeyManager.hasAnyKeyMaterial(context)"));
  assert.ok(keyManager.includes("contains(KEYSET_NAME)"));
});

test("native SQLCipher backup snapshot is checkpointed, encrypted and integrity-verified", () => {
  assert.match(repository, /exportEncryptedSnapshot\(File destination\)/);
  assert.match(repository, /PRAGMA wal_checkpoint\(TRUNCATE\)/);
  assert.match(repository, /ATTACH DATABASE \? AS aurelia_backup KEY \?/);
  assert.match(repository, /rawExecSQL\("SELECT sqlcipher_export\('aurelia_backup'\)"\)/);
  assert.match(repository, /verifyEncryptedSnapshot\(target, databaseKey\)/);
  assert.match(repository, /PRAGMA integrity_check/);
  assert.match(repository, /PRAGMA cipher_integrity_check/);
  assert.match(repository, /pms_outbox/);
  assert.match(repository, /aurelia_upi_evidence/);
});

test("Cloud quota exhaustion keeps local PMS and guest-photo capture available while pausing cloud upload", () => {
  assert.ok(backupService.includes("import java.io.IOException;"));
  assert.match(backupService, /DriveStorageFullException extends IOException/);
  assert.match(backupService, /hasProviderQuotaError\(error\)/);
  assert.ok(backupService.includes("createDriveDocument(context, root,"));
  assert.match(backupService, /instanceof DriveStorageFullException/);
  assert.match(backupService, /isDriveStorageFull/);
  assert.match(backupService, /DRIVE_STORAGE_FULL/);
  assert.match(storagePlugin, /DRIVE_STORAGE_FULL:/);
  assert.match(generator, /photoUploadToDrive/);
  assert.ok(generator.includes('"photoUploadToDrive".equals(operationType) && isDriveStorageFull(error)'));
  assert.match(generator, /drive_storage_full/);
  assert.match(html, /Cloud Storage Full/);
  assert.match(html, /textOnlyMode/);
  assert.match(html, /PMS records and new guest photos continue saving in encrypted device storage/);
  assert.match(html, /data-action="guest-photo"/);
  assert.match(html, /Cloud synchronization can be configured separately/);
  assert.match(html, /data-action="backup-retry"/);
});

test("guest photos remain encrypted and are routed into the active Backups destination", () => {
  assert.match(generator, /uploadPhotoToDrive/);
  assert.match(generator, /photoFile\(key\)/);
  assert.match(generator, /sha256\(bytes\)\.equals\(sha256\(readDocument\(stage\)\)\)/);
  assert.match(generator, /copyPhotoToLocalBackup/);
  assert.match(generator, /Backups.*GuestPhotos/);
  assert.match(generator, /PmsBackupService\.ensureBackupCategoryFolder\(this, tree, "GuestPhotos"\)/);
  assert.match(html, /nativePhotoAction\("photoPickAndStore"/);
  const photoSave = html.slice(html.indexOf("async function pickAndSaveGuestPhoto"), html.indexOf("function photoKeysIn"));
  assert.match(photoSave, /if \(cloudFolderSelected\) await nativePhotoAction\("photoUploadToDrive"/);
  assert.match(photoSave, /else await nativePhotoAction\("photoBackupLocal"/);
});

test("Aurelia inline application script parses after the Drive-full UI integration", () => {
  const start = html.indexOf("<script>");
  const end = html.indexOf("</script>", start + 8);
  assert.ok(start >= 0 && end > start, "main inline application script must exist");
  try {
    new vm.Script(html.slice(start + 8, end), { filename: "index.html inline application script" });
  } catch (error) {
    console.error(error.stack);
    throw error;
  }
});

test("Google Sign-In selects the owner folder and automatically restores its newest nested cloud backup", async () => {
  assert.match(html, /await chooseNativeBackupFolder\(\)/);
  assert.match(html, /const freshWorkspace = S\.onboarding\?\.completed !== true && !propertySetup\.hasPropertyOperationalHistory\(S\)/);
  assert.match(html, /if \(useCloudBackup && freshWorkspace\) await restoreLatestCloudBackupAfterSignIn\(\)/);
  assert.match(html, /restoreLatestCloudBackup/);
  assert.match(html, /const selectedMode = useCloudBackup \? "google" : "local"/);
  assert.doesNotMatch(html, /const wantsCloudBackup = existingCloudFolder \|\| await askCloudBackupConsent\(\)/);
  assert.doesNotMatch(html.slice(html.indexOf('if (act === "google-sign-in")'), html.indexOf('if (act === "connect-google-drive")')), /Confirm Backup Restore/);
  const patch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const plugin = await readFile(new URL("../android/templates/CapacitorPmsStoragePlugin.java", import.meta.url), "utf8");
  assert.match(patch, /Intent\.ACTION_OPEN_DOCUMENT_TREE/);
  assert.match(patch, /restoreLatestCloudBackup/);
  assert.match(patch, /PmsBackupService\.validateBackupFolder/);
  assert.match(patch, /getPersistedUriPermissions/);
  assert.match(service, /restoreLatestCloudBackup\(Context context, Uri tree/);
  assert.match(service, /buildChildDocumentsUriUsingTree/);
  assert.match(service, /scanned > 5000/);
  assert.match(service, /candidate\.createdAt/);
  assert.match(plugin, /restoreNativeBackupFromTree/);
  assert.match(plugin, /NO_BACKUP_FOUND/);
});

test("restore supports latest local backup and explicit SAF file selection for provider backups", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const plugin = await readFile(new URL("../android/templates/CapacitorPmsStoragePlugin.java", import.meta.url), "utf8");
  const patch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
  assert.match(html, /selectBackupToRestore/);
  assert.match(html, /restore-local-latest/);
  assert.match(html, /restoreLatestLocalBackup/);
  assert.match(html, /Confirm Backup Restore/);
  assert.match(html, /confirm-selected-backup-restore/);
  assert.match(patch, /Intent\.ACTION_OPEN_DOCUMENT/);
  assert.match(patch, /PICK_BACKUP_FILE/);
  assert.match(patch, /restoreLatestLocalBackup/);
  assert.match(patch, /restoreSelectedBackup/);
  assert.match(plugin, /restoreNativeBackup\(String documentUri/);
  assert.match(service, /restoreSelectedBackup\(Context context, Uri selected/);
  assert.match(service, /restoreLatestLocalBackup\(Context context/);
  assert.match(service, /The selected file is not an Aurelia encrypted PMS backup/);
  assert.doesNotMatch(patch, /PmsBackupService\.hasBackup/);
});

test("local encrypted backups stay in private internal storage and latest restore fails closed", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const localDirectory = service.slice(service.indexOf("static File localBackupCategoryDirectory"), service.indexOf("static JSONObject createBackup"));
  const restore = service.slice(service.indexOf("static JSONObject restoreLatestLocalBackup"), service.indexOf("private static JSONObject restoreBackupStream"));
  assert.match(localDirectory, /context\.getFilesDir\(\)/);
  assert.match(localDirectory, /return internalDirectory/);
  assert.match(localDirectory, /migrateLegacyExternalBackups/);
  assert.match(localDirectory, /sha256\(source\)\.equals\(sha256\(staging\)\)/);
  assert.match(localDirectory, /ensureLocalIndex\(context, internalDirectory\)/);
  assert.match(restore, /loadLocalIndex\(context\)/);
  assert.match(restore, /entries\.get\(0\)/);
  assert.match(restore, /newest indexed local backup is missing/i);
  assert.match(restore, /SHA-256 verification/);
  assert.doesNotMatch(restore, /listFiles|Collections\.sort|usedFallbackBackup|verifiedFiles/);
});

test("legacy external database backups are fully authenticated before private-store promotion", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const migration = service.slice(
    service.indexOf("private static void migrateLegacyExternalBackups"),
    service.indexOf("private static long availableBytesForBackupPath")
  );
  const verifierStart = service.indexOf("private static long verifyLegacyDatabaseBackup");
  const verifierEnd = service.indexOf("private static void migrateLegacyExternalBackups");
  assert.ok(verifierStart >= 0 && verifierEnd > verifierStart, "legacy backup verifier must exist");
  const verifier = service.slice(verifierStart, verifierEnd);
  assert.match(verifier, /PmsBackupKeyManager\.getExisting\(context\)/);
  assert.match(verifier, /PmsBackupArchive\.decryptAndVerify/);
  assert.match(verifier, /expectedPropertyId\.equals\(header\.propertyId\)/);
  assert.match(verifier, /header\.schemaVersion != DATABASE_SCHEMA_VERSION/);
  assert.match(verifier, /header\.associatedData/);
  assert.match(verifier, /verification\.plaintextBytes < 4096L/);
  assert.ok(migration.indexOf("authenticatedIndexEntry(context, source)") < migration.indexOf("File destination ="));
  assert.ok(migration.indexOf("verifyLegacyDatabaseBackup(context, staging)") < migration.indexOf("staging.renameTo(destination)"));
  assert.ok(migration.indexOf("staging.renameTo(destination)") < migration.indexOf("authenticatedIndexEntry(context,destination)"));
  assert.ok(migration.indexOf("sameIdentity != null") < migration.indexOf("sameIdentity.sha256.equals(sourceEntry.sha256)"));
  assert.ok(migration.indexOf("sameIdentity.sha256.equals(sourceEntry.sha256)") < migration.indexOf("source.delete()"));
  assert.doesNotMatch(migration, /aurelia-photo-|GuestPhotos.*\\.bin/);
  assert.match(migration, /Skipping an unauthenticated legacy database backup/);
  assert.match(migration, /Skipping an unauthenticated legacy database backup copy/);
  assert.match(migration, /sourceEntry\.backupId/);
  assert.match(migration, /sameIdentity != null/);
  assert.match(migration, /hasLocalBackupMigrationCapacity\(internalDirectory, source\.length\(\)\)/);
  assert.match(migration, /hasLocalBackupMigrationCapacity\(internalDirectory, staging\.length\(\)\)/);
  const migrationCapacity = service.slice(
    service.indexOf("private static boolean hasLocalBackupMigrationCapacity"),
    service.indexOf("private static void migrateLegacyExternalBackups")
  );
  assert.match(migrationCapacity, /count < MAX_LOCAL_BACKUPS/);
  assert.match(migrationCapacity, /MAX_LOCAL_BACKUP_BYTES/);
  const entryCatch = migration.slice(migration.lastIndexOf("} catch (Exception error)"));
  assert.match(entryCatch, /markLegacyBackupMigrationSkipped\(context\)/);
  assert.match(entryCatch, /Log\.w/);
  assert.doesNotMatch(entryCatch, /throw new IOException|throw \(IOException\)|throw \(SecurityException\)/);
});

test("automatic restore reports when malformed candidates were skipped", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const native = await readFile(new URL("../android/templates/CapacitorPmsStoragePlugin.java", import.meta.url), "utf8");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const restore = service.slice(service.indexOf("static JSONObject restoreLatestLocalBackup"), service.indexOf("private static JSONObject restoreBackupStream"));
  assert.match(restore, /Newest indexed local backup is missing/);
  assert.match(restore, /failed SHA-256 verification/);
  assert.doesNotMatch(restore, /usedFallbackBackup|verifiedFiles|listFiles/);
  assert.doesNotMatch(service, /usedFallbackBackup/);
  assert.match(native, /restoreLatestLocalBackup/);
  assert.match(html, /newest backup could not be authenticated/i);
  assert.match(html, /Verify recent bookings and payments before continuing/i);
});


test("local backup retention is bounded and preserves at least two fully authenticated recovery points", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  assert.match(service, /MAX_LOCAL_BACKUPS\s*=\s*5/);
  assert.match(service, /MAX_LOCAL_BACKUP_BYTES\s*=\s*2L\s*\*\s*1024L\s*\*\s*1024L\s*\*\s*1024L/);
  assert.match(service, /MIN_LOCAL_BACKUPS_TO_RETAIN\s*=\s*2/);
  assert.match(service, /pruneLocalBackupsAfterVerifiedPublish/);
  assert.match(service, /loadLocalIndex\(context\)/);
  assert.match(service, /authenticatedIndexEntry\(context,f\)/);
  assert.match(service, /writeLocalIndex\(context,localIndexFile\(context\),retained\)/);
  assert.doesNotMatch(service.slice(service.indexOf("private static JSONObject pruneLocalBackupsAfterVerifiedPublish"),service.indexOf("private static final class CloudBackupCandidate")), /listFiles/);
  assert.match(service, /retainedBackupCount/);
  assert.match(service, /retentionCleanupComplete/);
  const create = service.slice(service.indexOf("static JSONObject createLocalBackup"), service.indexOf("static Uri ensureBackupCategoryFolder"));
  assert.ok(create.indexOf("verifyArchive(context, published") < create.indexOf("pruneLocalBackupsAfterVerifiedPublish"));
});

test("cloud backup retention is provider-independent, authenticated and runs only after published read-back verification", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  assert.match(service, /pruneCloudBackupsAfterVerifiedPublish/);
  assert.match(service, /buildChildDocumentsUriUsingTree/);
  assert.match(service, /DocumentsContract\.deleteDocument/);
  assert.match(service, /copyDocumentToFile\(context, candidateUri, candidateFile, MAX_ARCHIVE_BYTES\)/);
  assert.match(service, /verifyLegacyDatabaseBackup\(context, candidateFile\)/);
  assert.match(service, /MIN_LOCAL_BACKUPS_TO_RETAIN/);
  assert.match(service, /publishedDocument\.equals\(candidate\.uri\)/);
  const create = service.slice(service.indexOf("private static JSONObject createBackupInternal"), service.indexOf("static JSONObject restoreSelectedBackup"));
  assert.ok(create.indexOf("verifyArchive(context, publishedReadback") < create.indexOf("pruneCloudBackupsAfterVerifiedPublish"));
  assert.match(create, /retentionCleanupComplete/);
});



test("backup creation checks private scratch capacity before exporting snapshots without guessing provider quotas", async () => {
  assert.match(backupService, /private static long ensureBackupScratchCapacity\(Context context, boolean localDestination\)/);
  const preflightStart = backupService.indexOf("private static long ensureBackupScratchCapacity");
  const preflightEnd = backupService.indexOf("private static JSONObject retentionResult", preflightStart);
  assert.ok(preflightStart >= 0 && preflightEnd > preflightStart, "backup capacity preflight must be defined before retention");
  const preflight = backupService.slice(preflightStart, preflightEnd);
  assert.match(backupService, /getAllocatableBytes/);
  assert.match(backupService, /getUsableSpace/);
  assert.match(preflight, /getDatabasePath\("aurelia-pms\.db"\)/);
  assert.match(preflight, /MAX_DATABASE_BYTES/);
  assert.match(preflight, /Insufficient private storage for a safe backup/);
  assert.match(preflight, /Math\.multiplyExact/);
  assert.ok(preflight.includes("localDestination ? 3L : 4L"));

  const cloudCreate = backupService.slice(
    backupService.indexOf("private static JSONObject createBackupInternal"),
    backupService.indexOf("static JSONObject restoreSelectedBackup")
  );
  const localCreate = backupService.slice(
    backupService.indexOf("static JSONObject createLocalBackup"),
    backupService.indexOf("static Uri ensureBackupCategoryFolder")
  );
  assert.ok(cloudCreate.indexOf("ensureBackupScratchCapacity(context, false)") < cloudCreate.indexOf("repository.exportEncryptedSnapshot(snapshot)"));
  assert.ok(localCreate.indexOf("ensureBackupScratchCapacity(context, true)") < localCreate.indexOf("repository.exportEncryptedSnapshot(snapshot)"));
  assert.match(backupService, /SAF providers do not expose a portable quota API/);
});

test("backup retention cleanup failures remain visible in persistent backup settings", async () => {
  assert.match(html, /retentionCleanupPending/);
  assert.match(html, /Backup retention cleanup pending/);
  assert.match(html, /Older backups were preserved because the provider could not safely complete cleanup/);
  assert.match(html, /up to 5 authenticated database backups and 2 GiB total/);
  assert.match(html, /never prune below 2 verified recovery points/);
});


test("guest-photo exports reject plaintext and recheck local and Drive staging envelopes", async () => {
  const patch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
  const local = patch.slice(patch.indexOf("private void copyPhotoToLocalBackup"), patch.indexOf("private void backupAllPhotosToLocal"));
  const privateRead = patch.slice(patch.indexOf("private byte[] readPrivatePhotoBytes"), patch.indexOf("private void uploadPhotoToDrive"));
  const drive = patch.slice(patch.indexOf("private void uploadPhotoToDrive"), patch.indexOf("private void performanceResult"));
  assert.ok(local.indexOf("readPhoto(source, key)") < local.indexOf("assertPhotoEnvelopeFile(source)"));
  assert.match(local, /assertPhotoEnvelopeFile\(staging\)/);
  assert.match(privateRead, /assertPhotoEnvelope\(bytes\)/);
  assert.match(patch, /bytes\.length < 1 \+ PHOTO_IV_BYTES \+ 16/);
  assert.match(patch, /PHOTO_ENVELOPE_VERSION/);
  assert.match(patch, /data:image/);
  assert.match(drive, /assertPhotoEnvelope\(stagedBytes\)/);
  assert.match(drive, /assertPhotoEnvelope\(publishedBytes\)/);
  assert.match(drive, /deleteDocument\(getContentResolver\(\), stage\)/);
  assert.doesNotMatch(drive, /deleteDocument\(getContentResolver\(\), published\)/);
  assert.match(drive, /private source photo is untouched/);
});


test("local backup index is Keystore-authenticated, atomically enrolled, and fail-closed", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const enrollment = service.slice(service.indexOf("private static void ensureLocalIndex"), service.indexOf("private static java.util.List<LocalBackupIndexEntry> loadLocalIndex"));
  const read = service.slice(service.indexOf("private static JSONObject readLocalIndex"), service.indexOf("private static java.util.List<LocalBackupIndexEntry> parseLocalIndex"));
  assert.match(service, /local-backup-index\.bin/);
  assert.match(service, /aurelia\.pms\.local\.backup-index\.v1/);
  assert.match(service, /new AtomicFile\(f\)/);
  assert.match(service, /atomic\.startWrite\(\)/);
  assert.match(service, /atomic\.finishWrite\(out\)/);
  assert.match(service, /atomic\.failWrite\(out\)/);
  assert.match(enrollment, /dir\.listFiles/);
  assert.match(enrollment, /authenticatedIndexEntry\(c,archive\)/);
  assert.match(service, /verifyLegacyDatabaseBackup\(c,f\)/);
  assert.match(service, /authenticatedIndexEntry\(c,archive\)/);
  assert.match(read, /localIndexKey\(c,false\)/);
  assert.match(read, /AES\/GCM\/NoPadding/);
  assert.match(service, /Duplicate backup IDs or filenames/);
  assert.match(service, /Local backup index Keystore key missing; refusing replacement/);
});

test("local backup creation indexes only after publish verification and pruning rewrites the same index", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const create = service.slice(service.indexOf("static JSONObject createLocalBackup"), service.indexOf("static Uri ensureBackupCategoryFolder"));
  const prune = service.slice(service.indexOf("private static JSONObject pruneLocalBackupsAfterVerifiedPublish"), service.indexOf("private static final class CloudBackupCandidate"));
  assert.ok(create.indexOf("verifyArchive(context, published") < create.indexOf("appendLocalIndex(context,published)"));
  assert.match(create, /result\.put\("indexed", indexed\)/);
  assert.match(prune, /!f\.delete\(\)/);
  assert.match(prune, /writeLocalIndex\(context,localIndexFile\(context\),retained\)/);
  assert.match(prune, /MIN_LOCAL_BACKUPS_TO_RETAIN/);
  assert.doesNotMatch(prune, /listFiles/);
});

test("legacy guest-photo binary archives are never promoted", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const migration = service.slice(service.indexOf("private static void migrateLegacyExternalBackups"), service.indexOf("private static long availableBytesForBackupPath"));
  assert.doesNotMatch(migration, /GuestPhotos|aurelia-photo-|\.bin/);
});


test("index append retries authenticated unindexed private archives only after validating the current newest entry", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const append = service.slice(service.indexOf("private static boolean appendLocalIndex"), service.indexOf("private PmsBackupService()"));
  assert.ok(append.indexOf("readLocalIndex(c,f)") < append.indexOf("newestFile.isFile()"));
  assert.ok(append.indexOf("newestFile.isFile()") < append.indexOf("sha256(newestFile)"));
  assert.ok(append.indexOf("sha256(newestFile)") < append.indexOf("authenticatedIndexEntry(c,newestFile)"));
  assert.ok(append.indexOf("authenticatedIndexEntry(c,newestFile)") < append.indexOf("directory.listFiles"));
  assert.match(append, /authenticatedIndexEntry\(c,candidate\)/);
  assert.match(append, /Skipping an unauthenticated private archive/);
  assert.match(append, /clean\.size\(\)>=MAX_LOCAL_BACKUPS\+1/);
  assert.match(append, /Math\.addExact\(indexedBytes,candidateBytes\)>MAX_LOCAL_BACKUP_BYTES/);
  assert.ok(append.indexOf("clean.add(add)") < append.indexOf("directory.listFiles"));
  assert.match(append, /archives==null/);
  assert.match(append, /writeLocalIndex\(c,f,clean\)/);
  assert.equal((append.match(/writeLocalIndex\(/g) || []).length, 1);
  assert.match(append, /Newest indexed backup is missing; refusing to advance index/);
  assert.match(append, /Newest indexed backup hash mismatch; refusing to advance index/);
});

test("verified but unindexed local archives are not reported as automatic restore points", async () => {
  const plugin = await readFile(new URL("../android/templates/CapacitorPmsStoragePlugin.java", import.meta.url), "utf8");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(plugin, /result\.optBoolean\("indexed", false\)/);
  assert.match(plugin, /NOT_INDEXED:/);
  const callback = html.slice(html.indexOf("window.aureliaNativeDeviceBackupResult ="), html.indexOf("window.aureliaNativeBackupFolderResult ="));
  assert.match(callback, /completedBackupRequest\.destination !== "google"/);
  assert.match(callback, /indexed: localDestination \? !notIndexed : null/);
  assert.match(callback, /automaticRestorePoint: localDestination \? !notIndexed : null/);
  assert.match(callback, /notIndexed\) \{/);
  assert.match(callback, /not an automatic restore point/);
  assert.ok(callback.indexOf("if (notIndexed)") < callback.indexOf("toast(retentionPending"), "unindexed archive must take the manual-restore notice path");
});


test("legacy backup migration staging filenames retain the authenticated backup identity suffix", async () => {
  const service = backupService;
  assert.ok(service.includes('new File(internalDirectory, ".migration-" + UUID.randomUUID() + "-" + name)'));
  assert.match(service, /String expectedSuffix = "-" \+ header\.backupId\.substring\(0, 8\) \+ BACKUP_SUFFIX/);
  assert.match(service, /verifyLegacyDatabaseBackup\(context, staging\)/);
  const promotionStart = service.indexOf("if (!staging.renameTo(destination))");
  const promotionEnd = service.indexOf("if (!source.delete())", promotionStart);
  const promotion = service.slice(promotionStart, promotionEnd);
  assert.ok(promotion.includes("authenticatedIndexEntry(context,destination)"));
  assert.ok(promotion.includes("if (!appendLocalIndex(context,destination))"));
  assert.ok(promotion.includes("catch (Exception indexError)"));
  const authenticated = promotion.indexOf("authenticatedIndexEntry(context,destination)");
  const indexFailure = promotion.indexOf("if (!appendLocalIndex(context,destination))");
  const rollback = promotion.indexOf("destination.delete()", indexFailure);
  const stageFallback = promotion.indexOf("destination.renameTo(staging)", indexFailure);
  const rollbackCatch = promotion.indexOf("catch (Exception indexError)");
  assert.ok(authenticated >= 0 && indexFailure > authenticated && rollbackCatch > indexFailure);
  assert.ok(rollback > rollbackCatch && stageFallback > rollback);
  assert.ok(service.includes("if (staging.exists() && !staging.delete())"));
});


test("local backup preflight includes atomic index rewrite capacity before retention deletes archives", () => {
  assert.match(backupService, /localIndexRewriteRequiredBytes/);
  assert.match(backupService, /ensureLocalIndexWriteCapacity/);
  const retentionStart = backupService.indexOf("private static JSONObject pruneLocalBackupsAfterVerifiedPublish");
  const retentionEnd = backupService.indexOf("\n  private static", retentionStart + 20);
  const retention = backupService.slice(retentionStart, retentionEnd);
  const preflight = retention.indexOf("ensureLocalIndexWriteCapacity(context)");
  const deletion = retention.indexOf("f.delete()");
  assert.ok(retentionStart >= 0 && retentionEnd > retentionStart);
  assert.ok(preflight >= 0 && deletion > preflight, "retention index capacity must be checked before deleting an archive");
  assert.ok(backupService.includes("filesRequired = localDestination"));
  assert.ok(backupService.includes("indexRewriteRequired"));
});


test("private backup reconciliation removes invalid and duplicate orphan archives and enforces authenticated retention bounds", () => {
  const service = backupService;
  const reconcileStart = service.indexOf("private static void reconcileUnindexedLocalArchives");
  const reconcileEnd = service.indexOf("private static void migrateLegacyExternalBackups", reconcileStart);
  assert.ok(reconcileStart >= 0 && reconcileEnd > reconcileStart);
  const reconcile = service.slice(reconcileStart, reconcileEnd);
  assert.match(reconcile, /loadLocalIndex\(context\)/);
  assert.match(reconcile, /authenticatedIndexEntry\(context, archive\)/);
  assert.match(reconcile, /indexedIds\.contains\(candidate\.backupId\)/);
  assert.match(reconcile, /archive\.delete\(\)/);
  assert.match(reconcile, /MAX_LOCAL_BACKUPS/);
  assert.match(reconcile, /MAX_LOCAL_BACKUP_BYTES/);
  assert.match(reconcile, /pruneLocalBackupsAfterVerifiedPublish\(context, directory, archive\)/);
  assert.match(reconcile, /retentionCleanupComplete/);
  const migration = service.slice(reconcileEnd, service.indexOf("private static long availableBytesForBackupPath", reconcileEnd));
  assert.ok(migration.indexOf("reconcileUnindexedLocalArchives(context, internalDirectory)") >= 0);
  assert.ok(migration.indexOf("reconcileUnindexedLocalArchives(context, internalDirectory)") < migration.indexOf("getExternalFilesDir"));
});


test("first-time private backup index enrollment deduplicates authenticated copies and enforces count and byte retention", () => {
  const service = backupService;
  const start = service.indexOf("private static void ensureLocalIndex");
  const end = service.indexOf("private static java.util.List<LocalBackupIndexEntry> loadLocalIndex", start);
  assert.ok(start >= 0 && end > start);
  const enrollment = service.slice(start, end);
  assert.match(enrollment, /authenticatedIndexEntry\(c,archive\)/);
  assert.match(enrollment, /identities\.get\(candidate\.backupId\)/);
  assert.match(enrollment, /previous\.sha256\.equals\(candidate\.sha256\)/);
  assert.match(enrollment, /archive\.delete\(\)/);
  assert.match(enrollment, /Long\.compare\(b\.createdAt,a\.createdAt\)/);
  assert.match(enrollment, /entries\.size\(\)>MAX_LOCAL_BACKUPS/);
  assert.match(enrollment, /totalBytes>MAX_LOCAL_BACKUP_BYTES/);
  assert.match(enrollment, /entries\.size\(\)>MIN_LOCAL_BACKUPS_TO_RETAIN/);
  assert.match(enrollment, /obsolete\.delete\(\)/);
});


test("guest photo backup enumeration fails closed instead of reporting a successful empty sync", () => {
  const local = generator.slice(generator.indexOf("private void backupAllPhotosToLocal"), generator.indexOf("private void syncAllPhotosToDrive"));
  const cloud = generator.slice(generator.indexOf("private void syncAllPhotosToDrive"), generator.indexOf("private static void assertPhotoEnvelope"));
  assert.match(local, /files == null\) throw new IllegalStateException/);
  assert.match(cloud, /files == null\) throw new IllegalStateException/);
  assert.doesNotMatch(local, /files == null\) return/);
  assert.doesNotMatch(cloud, /files == null\) return/);
});

test("deleting a guest photo removes its exact local and selected-provider encrypted backup copies first", () => {
  assert.match(generator, /private void deletePhotoBackupCopies\(String key\)/);
  assert.match(generator, /aurelia-photo-\" \+ key \+ \"\.bin/);
  assert.match(generator, /DocumentsContract\.deleteDocument\(getContentResolver\(\), document\)/);
  assert.match(generator, /Could not enumerate selected guest photo backups for deletion/);
  const deletion = generator.slice(generator.indexOf('} else if ("photoDelete".equals(type))'), generator.indexOf('} else if ("chooseDeviceBackupFolder".equals(type))'));
  assert.ok(deletion.indexOf("deletePhotoBackupCopies(key)") < deletion.indexOf("file.delete()"));
});


test("startup reconciliation repairs an index committed before a process-death retention prune", async () => {
  const service = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
  const start = service.indexOf("private static void reconcileUnindexedLocalArchives");
  const end = service.indexOf("private static void migrateLegacyExternalBackups", start);
  assert.ok(start >= 0 && end > start);
  const reconcile = service.slice(start, end);
  assert.ok(reconcile.indexOf("entries = loadLocalIndex(context)") < reconcile.indexOf("indexedBytesBeforeRecovery"));
  assert.match(reconcile, /entries\.size\(\) > MAX_LOCAL_BACKUPS/);
  assert.match(reconcile, /indexedBytesBeforeRecovery > MAX_LOCAL_BACKUP_BYTES/);
  assert.match(reconcile, /pruneLocalBackupsAfterVerifiedPublish\(context, directory, newestIndexedArchive\)/);
  assert.match(reconcile, /recoveredRetention\.optBoolean\("retentionCleanupComplete", false\)/);
  assert.ok(reconcile.indexOf("pruneLocalBackupsAfterVerifiedPublish") < reconcile.indexOf("directory.listFiles"));
});


test("guest photo cloud synchronization removes duplicate same-key provider documents after verified publication", () => {
  assert.match(generator, /private void pruneDuplicatePhotoDocuments\(Uri root, Uri keep, String name\)/);
  const upload = generator.slice(generator.indexOf("private void uploadPhotoToDrive"), generator.indexOf("private void performanceResult"));
  assert.ok(upload.indexOf("read-back verification") < upload.indexOf("pruneDuplicatePhotoDocuments(root, published, name)"));
  assert.match(generator, /Could not enumerate guest photo backups for duplicate cleanup/);
  assert.match(generator, /selected backup provider refused to remove a duplicate guest photo copy/);
});


test("local encrypted guest photo backups enforce explicit count and byte ceilings without evicting existing photos", () => {
  assert.match(generator, /MAX_LOCAL_PHOTO_BACKUP_COUNT = 5000/);
  assert.match(generator, /MAX_LOCAL_PHOTO_BACKUP_BYTES = 2L \* 1024L \* 1024L \* 1024L/);
  const copy = generator.slice(generator.indexOf("private void copyPhotoToLocalBackup"), generator.indexOf("private void pruneDuplicatePhotoDocuments"));
  assert.match(copy, /directory\.listFiles/);
  assert.match(copy, /existingBackups == null\) throw new IllegalStateException/);
  assert.match(copy, /resultingCount > MAX_LOCAL_PHOTO_BACKUP_COUNT/);
  assert.match(copy, /resultingBytes > MAX_LOCAL_PHOTO_BACKUP_BYTES/);
  assert.match(copy, /Existing backups were preserved/);
});


test("restore is not acknowledged when the durable COMMITTED journal marker fails", () => {
  const restoreFlow = storagePlugin.slice(storagePlugin.indexOf("static void restoreNativeBackup"), storagePlugin.indexOf("private static String safeBackupError"));
  assert.doesNotMatch(restoreFlow, /catch \(Exception cleanupError\)/);
  const finalizeStart = restoreManager.indexOf("static synchronized void finalizeRestore");
  const finalizeEnd = restoreManager.indexOf("static synchronized void rollbackValidatedRestore", finalizeStart);
  const finalize = restoreManager.slice(finalizeStart, finalizeEnd);
  assert.ok(finalize.indexOf('writeJournal(journal, "COMMITTED"') >= 0);
  assert.ok(finalize.indexOf('writeJournal(journal, "COMMITTED"') < finalize.indexOf("deleteIfPresent(rollback)"));
  assert.match(finalize, /catch \(IOException cleanupError\)/);
  assert.match(finalize, /commit marker is durable/i);
});


test('backup startup reclaims only stale app-private scratch files left by interrupted backup jobs', () => {
  assert.match(backupService, /cleanupStaleBackupScratch\(context\)/);
  assert.match(backupService, /STALE_BACKUP_SCRATCH_AGE_MS/);
  assert.match(backupService, /aurelia-pms-(?:local-)?(?:snapshot|archive|verify|readback|published|restore)-/);
  assert.match(backupService, /aurelia-legacy-backup-verify-/);
});

test("all restore phases recognize AtomicFile .bak journals before skipping recovery", () => {
  assert.match(restoreManager, /base\.getPath\(\) \+ "\.bak"/);
  assert.match(restoreManager, /private static boolean hasJournalFile\(AtomicFile journal\)/);
  assert.equal((restoreManager.match(/if \(!hasJournalFile\(journal\)\) return;/g) || []).length, 3);
});
