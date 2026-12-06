import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  assertNativeSqlCipherContract,
  sha256Hex,
  verifyNativeWorkspaceDigest,
  verifyNativeWorkspaceSnapshot,
  verifyNativeWorkspaceMigration
} from "../src/storage/native-workspace-attestation.mjs";

if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;

const validContract = () => ({
  success: true,
  engine: "android-sqlcipher",
  contractVersion: 2,
  keyProtection: "android-keystore-auth-per-use-device-credential",
  integrity: {
    ok: true,
    engine: "sqlcipher-android",
    cipherStatus: 1,
    cipherIntegrityErrors: 0,
    databaseVersion: 9
  },
  authority: { state: "canonical" },
  workspaceEverCanonical: true
});

const workspaceState = () => ({
  rooms: [], bookings: [], guests: [], tables: [], settings: { currencyCode: "INR" }
});

test("native startup requires the complete SQLCipher v2 engine, key and page-integrity attestation", () => {
  assert.equal(assertNativeSqlCipherContract(validContract()).contractVersion, 2);
  for (const mutate of [
    value => { value.engine = "android-sqlite"; },
    value => { value.contractVersion = 1; },
    value => { value.keyProtection = "software-key"; },
    value => { value.integrity.engine = "sqlite"; },
    value => { value.integrity.cipherStatus = 0; },
    value => { value.integrity.cipherIntegrityErrors = 1; },
    value => { value.integrity.databaseVersion = 0; },
    value => { value.authority.state = "unknown"; },
    value => { value.workspaceEverCanonical = "true"; }
  ]) {
    const invalid = validContract();
    mutate(invalid);
    assert.throws(() => assertNativeSqlCipherContract(invalid), error =>
      error.code === "PMS_SQLCIPHER_ATTESTATION_INVALID");
  }
});

test("native workspace snapshot is accepted only when exact raw bytes match its SHA-256 digest and schema", async () => {
  const raw = JSON.stringify(workspaceState());
  const digest = await sha256Hex(raw);
  const parsed = await verifyNativeWorkspaceSnapshot({ raw, sha256: digest, version: 1 });
  assert.deepEqual(parsed, workspaceState());
  await assert.rejects(
    verifyNativeWorkspaceSnapshot({ raw: raw + " ", sha256: digest, version: 1 }),
    error => error.code === "PMS_SQLCIPHER_DIGEST_MISMATCH"
  );
  await assert.rejects(
    verifyNativeWorkspaceSnapshot({ raw, sha256: "not-a-digest", version: 1 }),
    error => error.code === "PMS_SQLCIPHER_DIGEST_INVALID"
  );
  const invalidSchema = JSON.stringify({ rooms: [], bookings: [], guests: [], tables: [], settings: [] });
  await assert.rejects(
    verifyNativeWorkspaceSnapshot({ raw: invalidSchema, sha256: await sha256Hex(invalidSchema), version: 1 }),
    error => error.code === "PMS_SQLCIPHER_WORKSPACE_SCHEMA_INVALID"
  );
  await assert.rejects(
    verifyNativeWorkspaceSnapshot({ raw: "{", sha256: await sha256Hex("{"), version: 1 }),
    error => error.code === "PMS_SQLCIPHER_WORKSPACE_JSON_INVALID"
  );
});

test("every native SQLCipher save digest is independently checked before accepting its new version", async () => {
  const raw = JSON.stringify(workspaceState());
  const digest = await sha256Hex(raw);
  assert.equal(await verifyNativeWorkspaceDigest(raw, digest), digest);
  await assert.rejects(
    verifyNativeWorkspaceDigest(raw, "0".repeat(64)),
    error => error.code === "PMS_SQLCIPHER_DIGEST_MISMATCH"
  );
});

test("legacy-to-SQLCipher migration verifies canonical and original source digests and exact read-back", async () => {
  const raw = JSON.stringify(workspaceState());
  const sourceRaw = JSON.stringify({ legacy: true });
  const result = { version: 1, sha256: await sha256Hex(raw), sourceSha256: await sha256Hex(sourceRaw) };
  const workspace = { raw, sha256: result.sha256, version: 1 };
  assert.deepEqual(await verifyNativeWorkspaceMigration({ workspace, result, raw, sourceRaw }), workspaceState());
  await assert.rejects(
    verifyNativeWorkspaceMigration({ workspace, result: { ...result, sourceSha256: "0".repeat(64) }, raw, sourceRaw }),
    error => error.code === "PMS_SQLCIPHER_DIGEST_MISMATCH"
  );
  await assert.rejects(
    verifyNativeWorkspaceMigration({ workspace: { ...workspace, raw: raw + " " }, result, raw, sourceRaw }),
    error => error.code === "PMS_SQLCIPHER_MIGRATION_READBACK_INVALID"
  );
  await assert.rejects(
    verifyNativeWorkspaceMigration({ workspace, result: { ...result, version: 2 }, raw, sourceRaw }),
    error => error.code === "PMS_SQLCIPHER_MIGRATION_READBACK_INVALID"
  );
});

test("native startup and migration paths are wired to the attestation helpers", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /assertNativeSqlCipherContract\(initialized\)/);
  assert.match(html, /verifyNativeWorkspaceSnapshot\(workspace\)/);
  assert.match(html, /verifyNativeWorkspaceMigration\(\{ workspace, result, raw, sourceRaw \}\)/);
  assert.match(html, /verifyNativeWorkspaceCommit\(\{ raw: serialized, result, workspace, expectedVersion \}\)/);
});

test("workspace save is accepted only after independent committed SQLCipher read-back matches bytes, digest and version", async () => {
  const { verifyNativeWorkspaceCommit } = await import("../src/storage/native-workspace-attestation.mjs");
  const raw = JSON.stringify(workspaceState());
  const digest = await sha256Hex(raw);
  const workspace = { raw, sha256: digest, version: 2 };
  const result = { version: 2, sha256: digest };
  assert.deepEqual(await verifyNativeWorkspaceCommit({ raw, result, workspace, expectedVersion: 1 }), workspaceState());
  await assert.rejects(
    verifyNativeWorkspaceCommit({ raw, result, workspace: { ...workspace, raw: raw + " " }, expectedVersion: 1 }),
    error => error.code === "PMS_SQLCIPHER_COMMIT_READBACK_MISMATCH"
  );
  await assert.rejects(
    verifyNativeWorkspaceCommit({ raw, result: { ...result, version: 3 }, workspace, expectedVersion: 1 }),
    error => error.code === "PMS_SQLCIPHER_COMMIT_VERSION_MISMATCH"
  );
});
