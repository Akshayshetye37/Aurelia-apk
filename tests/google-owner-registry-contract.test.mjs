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
  assert.ok(identity.includes("getProviderData()"));
  assert.ok(identity.includes('"google.com"'));
  assert.ok(identity.includes("googleSubject"));
  assert.ok(identity.includes("signInWithCredential"));
  assert.equal(identity.includes('put("idToken"'), false);
  assert.equal(identity.includes('put("accessToken"'), false);
  assert.equal(identity.includes('put("refreshToken"'), false);
});

test("Google Mode resolves one owner-bound Property ID before backup folder selection", () => {
  assert.ok(identity.includes('collection("aurelia_owner_registry")'));
  assert.ok(identity.includes("runTransaction"));
  assert.ok(identity.includes("activePropertyId"));
  assert.ok(identity.includes("user.getUid()"));
  assert.ok(html.includes("async function verifyGoogleOwnerProperty"));
  assert.ok(html.includes("await verifyGoogleOwnerProperty()"));
  const signIn = html.slice(html.indexOf('if (act === "google-sign-in")'), html.indexOf('if (act === "connect-google-drive")'));
  assert.ok(signIn.indexOf("verifyGoogleOwnerProperty()") < signIn.indexOf("chooseNativeBackupFolder()"));
  const connect = html.slice(html.indexOf('if (act === "connect-google-drive")'), html.indexOf('if (act === "google-sign-out")'));
  assert.ok(connect.indexOf("verifyGoogleOwnerProperty()") < connect.indexOf("chooseNativeBackupFolder()"));
  assert.ok(html.includes("Google owner/property verification failed"));
});

test("Firestore owner registry stores metadata only and denies enumeration, mutation and deletion", () => {
  assert.equal(firebase.firestore.rules, "firestore.rules");
  assert.ok(rules.includes("match /aurelia_owner_registry/{uid}"));
  assert.ok(rules.includes("request.auth.uid == uid"));
  assert.ok(rules.includes("activePropertyId"));
  assert.ok(rules.includes("googleSubject"));
  assert.ok(rules.includes("allow get: if signedInOwner();"));
  assert.ok(rules.includes("allow list: if false"));
  assert.ok(rules.includes("allow update, delete: if false"));
  assert.equal(rules.includes("allow get: if signedInOwner() && resource.data.uid == uid;"), false);
  assert.doesNotMatch(rules, /guest|booking|folio|payment|databaseKey|backupBytes/i);
});

test("generated Android project installs Firebase Firestore through the Firebase BOM", () => {
  assert.ok(patch.includes("com.google.firebase:firebase-firestore"));
  assert.ok(patch.includes("com.google.firebase:firebase-bom"));
});

test("Google owner registry failures expose safe Firestore categories for actionable recovery", () => {
  assert.ok(identity.includes("ownerRegistryFailureCode"));
  assert.ok(identity.includes("PERMISSION_DENIED"));
  assert.ok(identity.includes("UNAUTHENTICATED"));
  assert.ok(identity.includes("OWNER_RECORD_INVALID"));
  assert.ok(identity.includes("AURELIA_OWNER_REGISTRY_PERMISSION_DENIED"));
  assert.ok(identity.includes("AURELIA_OWNER_REGISTRY_UNAVAILABLE"));
  assert.ok(identity.includes("Firestore owner registry failed"));
  assert.doesNotMatch(identity, /error\\.getMessage\\(\\).*call\\.reject/);
});
