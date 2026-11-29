import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const architecture = read("../docs/BLOCKSTORE-RECOVERY-ARCHITECTURE.md");
const accountRecovery = read("../docs/GOOGLE-ACCOUNT-RECOVERY-ARCHITECTURE.md");
const lifecycle = read("../docs/PROPERTY-LIFECYCLE-AND-RECOVERY-DECISIONS.md");
const security = read("../docs/SECURITY.md");
const readme = read("../README.md");

test("Block Store is selected only as an encrypted recovery-key carrier, not PMS storage", () => {
  assert.match(architecture, /1,024 bytes/);
  assert.match(architecture, /16 entries/);
  assert.match(architecture, /isEndToEndEncryptionAvailable/);
  assert.match(architecture, /Do not store guest data, bookings, folios, backup bytes/);
  assert.match(accountRecovery, /Block Store is selected/);
});

test("cloud and D2D Block Store records are separated to preserve existing cloud backup", () => {
  assert.match(architecture, /separate Block Store keys for cloud-enabled and D2D-only records/);
  assert.match(architecture, /never overwrite the cloud entry/);
  assert.match(architecture, /cloud backup requested\/pending/);
});

test("portable backup design wraps both Tink keyset and SQLCipher DEK", () => {
  assert.match(architecture, /per-backup Tink Streaming AEAD keyset/);
  assert.match(architecture, /SQLCipher database DEK/);
  assert.match(architecture, /HKDF-SHA256/);
  assert.match(architecture, /AES-256-GCM/);
  assert.match(lifecycle, /wrap a fresh Tink Streaming AEAD keyset and the SQLCipher DEK separately/);
});

test("global one-property enforcement is not falsely attributed to asynchronous Block Store", () => {
  assert.match(architecture, /not a live, strongly consistent registry/);
  assert.match(architecture, /must not claim a globally enforced one-active-property/);
  assert.match(lifecycle, /Strict global enforcement remains a release blocker/);
});

test("legacy KMS and Restore Credentials are not selected as the backup-key recovery path", () => {
  assert.match(accountRecovery, /not a general-purpose exportable key/);
  assert.match(accountRecovery, /BACKUP-KEY-RECOVERY-CONTRACT.md remains rejected/i);
  assert.match(security, /Block Store as a small encrypted carrier/);
  assert.match(readme, /Block Store has been selected as the no-Aurelia-server recovery-key carrier/);
});
