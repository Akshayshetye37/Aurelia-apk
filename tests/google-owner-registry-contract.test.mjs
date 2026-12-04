import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(path, "utf8");
const identity = read("android/templates/AureliaGoogleIdentityPlugin.java");
const html = read("index.html");
const patch = read("scripts/patch-android.js");
const rules = read("firestore.rules");
const firebase = JSON.parse(read("firebase.json"));

test("Firebase sign-in exposes a verified Google provider subject without exposing tokens", () => {
  assert.match(identity, /getProviderData\\(\\)/);
  assert.match(identity, /"google\\.com"/);
  assert.match(identity, /googleSubject/);
  assert.match(identity, /FirebaseAuth\\.getInstance\\(\\)\\.signInWithCredential/);
  assert.doesNotMatch(identity, /put\\(["'](?:idToken|accessToken|refreshToken)["']/i);
});

test("Google Mode resolves one owner-bound Property ID before backup folder selection", () => {
  assert.match(identity, /collection\\("aurelia_owner_registry"\\)/);
  assert.match(identity, /runTransaction/);
  assert.match(identity, /activePropertyId/);
  assert.match(identity, /user\\.getUid\\(\\)/);
  assert.match(html, /async function verifyGoogleOwnerProperty/);
  assert.match(html, /await verifyGoogleOwnerProperty\\(\\)/);
  const signIn = html.slice(html.indexOf('if (act === "google-sign-in")'), html.indexOf('if (act === "connect-google-drive")'));
  assert.ok(signIn.indexOf("verifyGoogleOwnerProperty()") < signIn.indexOf("chooseNativeBackupFolder()"));
  const connect = html.slice(html.indexOf('if (act === "connect-google-drive")'), html.indexOf('if (act === "google-sign-out")'));
  assert.ok(connect.indexOf("verifyGoogleOwnerProperty()") < connect.indexOf("chooseNativeBackupFolder()"));
  assert.match(html, /Google owner\\/property verification failed/);
});

test("Firestore owner registry stores metadata only and denies enumeration, mutation and deletion", () => {
  assert.equal(firebase.firestore.rules, "firestore.rules");
  assert.match(rules, /match \\/aurelia_owner_registry\\/{uid}/);
  assert.match(rules, /request\\.auth\\.uid == uid/);
  assert.match(rules, /activePropertyId/);
  assert.match(rules, /googleSubject/);
  assert.match(rules, /allow list: if false/);
  assert.match(rules, /allow update, delete: if false/);
  assert.doesNotMatch(rules, /guest|booking|folio|payment|databaseKey|backupBytes/i);
});

test("generated Android project installs Firebase Firestore through the Firebase BOM", () => {
  assert.match(patch, /com\\.google\\.firebase:firebase-firestore/);
  assert.match(patch, /com\\.google\\.firebase:firebase-bom/);
});
