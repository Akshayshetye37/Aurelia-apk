import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const config = fs.readFileSync(path.join(root, '.codex', 'config.toml'), 'utf8');
const instructions = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
const doctor = fs.readFileSync(path.join(root, 'scripts', 'agent-device-doctor.sh'), 'utf8');

test('Codex project MCP uses the pinned official Agent Device server in structured mode', () => {
  assert.match(config, /\[mcp_servers\.agent-device\]/);
  assert.match(config, /command\s*=\s*"npx"/);
  assert.match(config, /agent-device@0\.22\.14/);
  assert.match(config, /"mcp",\s*"--structured"/);
  assert.doesNotMatch(config, /agent-device@latest|agent-device",\s*"mcp"/);
});

test('Codex instructions preserve Aurelia data and payment safety boundaries', () => {
  assert.match(instructions, /Never clear app data/);
  assert.match(instructions, /Aurelia UPI only/);
  assert.match(instructions, /Never place provider credentials/);
  assert.match(instructions, /physical-device qualification/);
});

test('Agent Device doctor is read-only and uses the same pinned CLI version', () => {
  assert.match(doctor, /agent-device@0\.22\.14 doctor/);
  assert.match(doctor, /adb devices -l/);
  assert.match(doctor, /emulator -list-avds/);
  assert.doesNotMatch(doctor, /adb\s+(wipe|uninstall|shell pm clear)|emulator\s+-wipe-data/);
});
