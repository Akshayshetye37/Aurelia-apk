import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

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
  assert.match(instructions, /agent-device open com\.aurelia\.pms --platform android/);
  assert.doesNotMatch(instructions, /agent-device open[^\n]*--foreground/);
});

test('Agent Device doctor is read-only, syntactically valid and uses the pinned CLI version', () => {
  assert.match(doctor, /agent-device@0\.22\.14 doctor/);
  assert.match(doctor, /adb devices -l/);
  assert.match(doctor, /emulator -list-avds/);
  assert.doesNotMatch(doctor, /adb\s+(wipe|uninstall|shell pm clear)|emulator\s+-wipe-data/);
  const syntax = spawnSync('bash', ['-n', doctorPath], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test('Agent Device doctor resolves Android SDK tools from ANDROID_HOME when PATH omits SDK subdirectories', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelia-agent-device-'));
  const sdk = path.join(temp, 'sdk');
  const stubBin = path.join(temp, 'bin');
  for (const dir of ['platform-tools', 'emulator', 'cmdline-tools/latest/bin']) {
    fs.mkdirSync(path.join(sdk, dir), { recursive: true });
  }
  fs.mkdirSync(stubBin, { recursive: true });
  const stubs = {
    node: 'echo v24.24.0',
    npm: 'echo npm-stub',
    npx: 'echo Agent Device doctor: passed',
    java: 'echo openjdk version "21.0.0" >&2',
    adb: 'echo List of devices attached',
    emulator: 'echo aurelia-test-avd',
    sdkmanager: 'echo sdkmanager-stub'
  };
  for (const [name, body] of Object.entries(stubs)) {
    const file = path.join(stubBin, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
    fs.chmodSync(file, 0o755);
  }
  for (const name of ['adb', 'emulator', 'sdkmanager']) {
    const source = path.join(stubBin, name);
    const destination = name === 'adb'
      ? path.join(sdk, 'platform-tools', name)
      : name === 'emulator'
        ? path.join(sdk, 'emulator', name)
        : path.join(sdk, 'cmdline-tools/latest/bin', name);
    fs.copyFileSync(source, destination);
    fs.chmodSync(destination, 0o755);
    fs.unlinkSync(source);
  }
  try {
    const result = spawnSync('bash', [doctorPath], {
      encoding: 'utf8',
      env: { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: '', PATH: `${stubBin}:/usr/bin:/bin` }
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    for (const name of ['adb', 'emulator', 'sdkmanager']) {
      assert.match(result.stdout, new RegExp(`FOUND ${name}\\s+${sdk.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}`));
    }
    assert.match(result.stdout, /Environment check passed/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
