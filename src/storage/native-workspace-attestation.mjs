const SHA256_HEX = /^[a-f0-9]{64}$/;
const AUTHORITY_STATES = new Set(["legacy", "migrating", "canonical"]);
const KEY_PROTECTION = "android-keystore-auth-per-use-device-credential";

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export async function sha256Hex(value) {
  if (typeof value !== "string" || !value) {
    fail("PMS_SQLCIPHER_DIGEST_INPUT_INVALID", "A non-empty workspace snapshot is required for digest verification.");
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof TextEncoder !== "function") {
    fail("PMS_SQLCIPHER_CRYPTO_UNAVAILABLE", "Web Crypto is unavailable; the SQLCipher workspace cannot be independently verified.");
  }
  const bytes = new TextEncoder().encode(value);
  try {
    const digest = await subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  } finally {
    bytes.fill(0);
  }
}

export function assertNativeSqlCipherContract(initialized) {
  const integrity = initialized?.integrity;
  const valid = initialized?.success === true &&
    initialized.engine === "android-sqlcipher" &&
    initialized.contractVersion === 2 &&
    initialized.keyProtection === KEY_PROTECTION &&
    integrity?.ok === true &&
    integrity.engine === "sqlcipher-android" &&
    integrity.cipherStatus === 1 &&
    integrity.cipherIntegrityErrors === 0 &&
    Number.isSafeInteger(integrity.databaseVersion) &&
    integrity.databaseVersion > 0 &&
    AUTHORITY_STATES.has(initialized?.authority?.state) &&
    typeof initialized.workspaceEverCanonical === "boolean";
  if (!valid) {
    fail("PMS_SQLCIPHER_ATTESTATION_INVALID",
      "Native PMS storage did not satisfy the authenticated SQLCipher v2 integrity and authority contract.");
  }
  return initialized;
}

export async function verifyNativeWorkspaceDigest(raw, claimedDigest) {
  if (typeof claimedDigest !== "string" || !SHA256_HEX.test(claimedDigest)) {
    fail("PMS_SQLCIPHER_DIGEST_INVALID", "Native SQLCipher returned invalid workspace integrity metadata.");
  }
  const actualDigest = await sha256Hex(raw);
  if (actualDigest !== claimedDigest) {
    fail("PMS_SQLCIPHER_DIGEST_MISMATCH", "Native SQLCipher workspace digest did not match the exact snapshot bytes.");
  }
  return actualDigest;
}

export async function verifyNativeWorkspaceSnapshot(workspace) {
  if (!workspace || typeof workspace !== "object" || typeof workspace.raw !== "string" ||
      !Number.isSafeInteger(workspace.version) || workspace.version < 1) {
    fail("PMS_SQLCIPHER_WORKSPACE_METADATA_INVALID", "Canonical SQLCipher workspace metadata is invalid.");
  }
  await verifyNativeWorkspaceDigest(workspace.raw, workspace.sha256);
  let state;
  try {
    state = JSON.parse(workspace.raw);
  } catch (_) {
    fail("PMS_SQLCIPHER_WORKSPACE_JSON_INVALID", "Canonical SQLCipher workspace is not valid JSON.");
  }
  if (!state || typeof state !== "object" || Array.isArray(state) ||
      !Array.isArray(state.rooms) || !Array.isArray(state.bookings) ||
      !Array.isArray(state.guests) || !Array.isArray(state.tables) ||
      !state.settings || typeof state.settings !== "object" || Array.isArray(state.settings)) {
    fail("PMS_SQLCIPHER_WORKSPACE_SCHEMA_INVALID", "Canonical SQLCipher workspace does not match the required PMS schema.");
  }
  return state;
}

export async function verifyNativeWorkspaceCommit({ raw, result, workspace, expectedVersion } = {}) {
  if (typeof raw !== "string" || !raw ||
      !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 ||
      !result || !Number.isSafeInteger(result.version) ||
      result.version !== expectedVersion + 1 ||
      !workspace || workspace.version !== result.version) {
    fail("PMS_SQLCIPHER_COMMIT_VERSION_MISMATCH",
      "Committed SQLCipher workspace version did not advance exactly once from the expected version.");
  }
  if (workspace.raw !== raw) {
    fail("PMS_SQLCIPHER_COMMIT_READBACK_MISMATCH",
      "Committed SQLCipher workspace bytes do not match the submitted snapshot.");
  }
  const state = await verifyNativeWorkspaceSnapshot(workspace);
  if (typeof result.sha256 !== "string" || result.sha256 !== workspace.sha256) {
    fail("PMS_SQLCIPHER_COMMIT_DIGEST_MISMATCH",
      "Native SQLCipher commit digest does not match the independently read-back workspace digest.");
  }
  await verifyNativeWorkspaceDigest(raw, result.sha256);
  return state;
}

export async function verifyNativeWorkspaceMigration({ workspace, result, raw, sourceRaw } = {}) {
  if (typeof raw !== "string" || typeof sourceRaw !== "string" ||
      !workspace || workspace.raw !== raw ||
      !result || result.version !== 1 || workspace.version !== 1) {
    fail("PMS_SQLCIPHER_MIGRATION_READBACK_INVALID", "Migrated SQLCipher workspace did not match the exact expected snapshot and version.");
  }
  const state = await verifyNativeWorkspaceSnapshot(workspace);
  const digest = await verifyNativeWorkspaceDigest(raw, result.sha256);
  if (workspace.sha256 !== digest) {
    fail("PMS_SQLCIPHER_MIGRATION_DIGEST_MISMATCH", "Migrated SQLCipher workspace digest metadata is inconsistent.");
  }
  await verifyNativeWorkspaceDigest(sourceRaw, result.sourceSha256);
  return state;
}
