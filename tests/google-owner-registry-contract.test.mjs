import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(path, "utf8");
const identity = read("android/templates/AureliaGoogleIdentityPlugin.java");
const html = read("index.html");
const patch = read("scripts/patch-android.js");
const backupService = read("android/templates/PmsBackupService.java");
const storage = read("android/templates/CapacitorPmsStoragePlugin.java");

test("Google authentication returns identity without requiring Firestore owner registry", () => {
  assert.ok(identity.includes('"google.com"'));
  assert.ok(identity.includes("googleSubject"));
  assert.ok(identity.includes("signInWithCredential"));
  assert.equal(identity.includes("FirebaseFirestore"), false);
  assert.equal(identity.includes("resolveOwnerProperty"), false);
  assert.equal(identity.includes('put("idToken"'), false);
  assert.equal(identity.includes('put("accessToken"'), false);
  assert.equal(identity.includes('put("refreshToken"'), false);
  assert.equal(patch.includes("firebase-firestore"), false);
});

test("successful Google sign-in asks before opening optional encrypted Drive folder selection", () => {
  assert.equal(html.includes("verifyGoogleOwnerProperty"), false);
  const signIn = html.slice(html.indexOf('if (act === "google-sign-in")'), html.indexOf('if (act === "connect-google-drive")'));
  assert.ok(signIn.indexOf("plugin.signIn()") < signIn.indexOf("askCloudBackupConsent()"));
  assert.ok(signIn.indexOf("askCloudBackupConsent()") < signIn.indexOf("chooseNativeBackupFolder()"));
  assert.ok(html.includes("Google identity is not file permission"));
  assert.ok(signIn.includes('const selectedMode = useCloudBackup ? "google" : "local"'));
  assert.ok(signIn.includes("Cloud backup was skipped; Aurelia continues with encrypted local storage"));
  assert.ok(html.includes('data-action="backup-consent-allow"'));
  assert.ok(html.includes('data-action="backup-consent-skip"'));
  assert.ok(html.includes('stored === "google" && googleIdentityState.signedIn'));
  assert.ok(!html.includes("Google owner/property verification failed"));
});



test("portable recovery requires explicit Google backup destination consent", () => {
  assert.ok(patch.includes('final boolean allowPortableRecovery = "google".equals(destination) && !folderUri.isEmpty();'));
  assert.ok(patch.includes("createNativeBackup(folderUri, allowPortableRecovery,"));
  assert.ok(storage.includes("createNativeBackup(String treeUri, boolean allowPortableRecovery"));
  assert.ok(storage.includes("PmsBackupService.createLocalBackup(instance.getContext(), instance.repository(), allowPortableRecovery)"));
  assert.ok(storage.includes("PmsBackupService.createBackup(instance.getContext(), instance.repository(), Uri.parse(treeUri), allowPortableRecovery)"));
  assert.ok(backupService.includes("portable = allowPortableRecovery"));
  assert.ok(backupService.includes(": null;"));
  assert.ok(backupService.includes("return createLocalBackup(context, repository, false);"));
  assert.ok(backupService.includes("return createBackup(context, repository, tree, false);"));
});

test("Drive folder cancellation or absence never blocks local PMS access", () => {
  assert.ok(html.includes("completeAccessGate(selectedMode)"));
  assert.ok(html.includes("wantsCloudBackup"));
  assert.ok(html.includes("folderReady === true"));
  assert.ok(html.includes("Local Mode works offline without an account"));
  assert.ok(patch.includes("Intent.ACTION_OPEN_DOCUMENT_TREE"));
  assert.ok(patch.includes("PmsBackupService.validateBackupFolder"));
  assert.ok(patch.includes("takePersistableUriPermission"));
});

test("guest photo capture uses the native picker and remains independent of cloud backup availability", () => {
  const photoAction = html.slice(html.indexOf('if (act === "guest-photo")'), html.indexOf('if (act === "choose-native-backup-folder")'));
  assert.ok(photoAction.includes("if (nativeActionsAvailable()) void pickAndSaveGuestPhoto"));
  assert.ok(photoAction.includes('else toast("Guest photo capture is available in the Aurelia Android app.")'));
  const photoSave = html.slice(html.indexOf("async function pickAndSaveGuestPhoto"), html.indexOf("function photoKeysIn"));
  assert.ok(photoSave.includes('nativePhotoAction("photoPickAndStore"'));
  assert.ok(photoSave.includes('if (cloudFolderSelected) await nativePhotoAction("photoUploadToDrive"'));
  assert.ok(photoSave.includes('else await nativePhotoAction("photoBackupLocal"'));
  assert.ok(html.includes("Guest photo is encrypted and saved on this device"));
});
