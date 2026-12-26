import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const config = fs.readFileSync(path.join(root, '.codex', 'config.toml'), 'utf8');
const instructions = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
const doctorPath = path.join(root, 'scripts', 'agent-device-doctor.sh');
const doctor = fs.readFileSync(doctorPath, 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('Codex project MCP uses the pinned official Agent Device server in structured mode', () => {
  assert.match(config, /\[mcp_servers\.agent-device\]/);
  assert.match(config, /command\s*=\s*"npx"/);
  assert.match(config, /agent-device@0\.22\.14/);
  assert.match(config, /"mcp",\s*"--structured"/);
  assert.doesNotMatch(config, /agent-device@latest|agent-device",\s*"mcp"/);
  assert.equal(packageJson.scripts['android:agent-device:doctor'], 'bash scripts/agent-device-doctor.sh');
});

test('Codex instructions preserve Aurelia data and payment safety boundaries', () => {
  assert.match(instructions, /Never clear app data/);
  assert.match(instructions, /Aurelia UPI only/);
  assert.match(instructions, /Never place provider credentials/);
  assert.match(instructions, /physical-device qualification/);
  assert.match(instructions, /agent-device open com\.aurelia\.pms --platform android --foreground/);
});

test('Agent Device doctor is read-only, syntactically valid and uses the pinned CLI version', () => {
  assert.match(doctor, /agent-device@0\.22\.14 doctor/);
  assert.match(doctor, /adb devices -l/);
  assert.match(doctor, /emulator -list-avds/);
  assert.doesNotMatch(doctor, /adb\s+(wipe|uninstall|shell pm clear)|emulator\s+-wipe-data/);
  const syntax = spawnSync('bash', ['-n', doctorPath], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});
