import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createDirtyTrackedState } from "../src/performance/dirty-state.mjs";

const index = await readFile(new URL("../index.html", import.meta.url), "utf8");
const androidPatch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");

test("dirty state tracker observes nested writes, array mutations and deletes", () => {
  let revisions = 0;
  const state = createDirtyTrackedState({
    settings: { name: "Property" },
    bookings: [{ id: 1, status: "reserved" }],
    tab: "home"
  }, () => { revisions += 1; });

  state.settings.name = "Updated";
  assert.equal(revisions, 1);
  state.bookings.push({ id: 2, status: "checked-in" });
  assert.ok(revisions >= 2);
  delete state.bookings[0].status;
  assert.ok(revisions >= 3);
});

test("dirty state tracker ignores non-serializable runtime objects", () => {
  let revisions = 0;
  const runtimeDate = new Date("2026-12-06T00:00:00.000Z");
  const state = createDirtyTrackedState({ runtimeDate, settings: { name: "Property" } }, () => { revisions += 1; });
  assert.equal(state.runtimeDate, runtimeDate);
  state.settings.name = "Changed";
  assert.equal(revisions, 1);
});

test("dirty state tracker ignores transient root UI state", () => {
  let revisions = 0;
  const state = createDirtyTrackedState({ tab: "home", settings: { name: "Property" } },
    () => { revisions += 1; }, { ignoredRootKeys: ["tab"] });
  state.tab = "bookings";
  assert.equal(revisions, 0);
  state.settings.name = "Changed";
  assert.equal(revisions, 1);
});

test("Aurelia wraps loaded workspace state and skips full serialization on clean renders", () => {
  assert.match(index, /createDirtyTrackedState/);
  assert.match(index, /dirtyStateReady/);
  assert.match(index, /await dirtyStateReady/);
  assert.match(index, /lastSavedStateMutationRevision/);
  assert.match(index, /mutationRevision === lastSavedStateMutationRevision/);
  assert.ok(index.includes("function normalizeLoadedState(value)"));
  assert.ok(index.includes("S = trackDirtyState(S);"));
  assert.match(index, /trackDirtyState\(S/);
});

test("guest photo capture uses the native picker without sending image bytes over the JS bridge", () => {
  assert.match(index, /nativePhotoAction\("photoPickAndStore"/);
  assert.match(index, /photoViewThumbnail/);
  assert.match(index, /photoViewOriginal/);
  assert.doesNotMatch(index, /compressGuestPhoto|gp-photo-input|nativePhotoAction\("photoStore"/);
  const start = androidPatch.indexOf('if ("photoPickAndStore".equals(type))');
  assert.notEqual(start, -1, "native photo picker action must exist");
  const end = androidPatch.indexOf('else if ("photoBackupLocal".equals(type))', start);
  assert.notEqual(end, -1, "native photo picker action must have a bounded branch");
  const branch = androidPatch.slice(start, end);
  assert.doesNotMatch(branch, /optString\("data"/);
  assert.match(androidPatch, /MediaStore\.ACTION_PICK_IMAGES/);
  assert.match(androidPatch, /Intent\.ACTION_GET_CONTENT/);
  assert.match(androidPatch, /importGuestPhotoFromUri/);
  assert.match(androidPatch, /showGuestPhoto/);
  assert.match(androidPatch, /BitmapFactory\.decodeByteArray/);
  assert.match(androidPatch, /photoViewThumbnail/);
  assert.match(androidPatch, /photoViewOriginal/);

});

test("guest photo thumbnails are encrypted, bounded and cache-only", () => {
  assert.match(androidPatch, /photoThumbnailFile/);
  assert.match(androidPatch, /PHOTO_THUMBNAIL_CACHE_MAX_BYTES/);
  assert.match(androidPatch, /writePhoto\(.*thumbnail/s);
  assert.match(androidPatch, /onTrimMemory/);
  assert.match(androidPatch, /name\.endsWith\("\.thumb"\)/);
  assert.match(androidPatch, /photoDelete/);
});

test("encrypted thumbnail AAD accepts only the original photo key or its thumbnail suffix", () => {
  assert.ok(androidPatch.includes('key.matches("[A-Za-z0-9_-]{1,120}(:thumbnail)?")'));
  assert.match(androidPatch, /TRIM_MEMORY_UI_HIDDEN/);
});


test("failed guest photo imports stage both encrypted files and preserve the previous photo pair", () => {
  const start = androidPatch.indexOf("private void importGuestPhotoFromUri(");
  const end = androidPatch.indexOf("private void writePhoto(", start);
  assert.ok(start >= 0 && end > start);
  const importer = androidPatch.slice(start, end);
  assert.match(importer, /stagedOriginal/);
  assert.match(importer, /stagedThumbnail/);
  assert.match(importer, /restorePhotoImportTarget/);
  assert.match(importer, /renameTo\(original\)/);
  assert.match(importer, /renameTo\(thumb\)/);
  assert.doesNotMatch(importer, /original\.delete\(\)/);
  assert.doesNotMatch(importer, /thumb\.delete\(\)/);
});


test("generated native photo bridge retains the validator used by encrypted photo reads and writes", () => {
  const start = androidPatch.indexOf("private void validatePhotoData(String value)");
  const end = androidPatch.indexOf("private void writePhoto(", start);
  assert.ok(start >= 0 && end > start);
  const validator = androidPatch.slice(start, end);
  assert.match(validator, /value\.length\(\) > PHOTO_MAX_CHARS/);
  assert.ok(validator.includes("data:image/(png|jpeg|webp);base64"));
  assert.match(androidPatch, /validatePhotoData\(value\)/);
  assert.match(androidPatch, /validatePhotoData\(legacy\)/);
});
