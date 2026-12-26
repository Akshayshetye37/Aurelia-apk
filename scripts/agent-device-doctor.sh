#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

failures=0
check_command() {
  local name="$1"
  if command -v "$name" >/dev/null 2>&1; then
    printf 'FOUND %-12s %s\n' "$name" "$(command -v "$name")"
  else
    printf 'MISSING      %s\n' "$name"
    failures=$((failures + 1))
  fi
}

printf '%s\n' "Aurelia PMS — Agent Device / Android environment check"
printf 'Repository: %s\n' "$ROOT"
printf 'Node: %s\n' "$(node --version 2>/dev/null || printf 'not found')"
printf 'Java: %s\n' "$(java -version 2>&1 | head -n 1 || true)"

sdk_root="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
if [[ -n "$sdk_root" && -d "$sdk_root" ]]; then
  # Resolve SDK tools from the configured SDK root even when shell PATH is incomplete.
  for sdk_bin in "$sdk_root/platform-tools" "$sdk_root/emulator" "$sdk_root/cmdline-tools/latest/bin"; do
    if [[ -d "$sdk_bin" ]]; then PATH="$sdk_bin:$PATH"; fi
  done
  export PATH
fi

check_command node
check_command npm
check_command npx
check_command java
check_command adb
check_command emulator
check_command sdkmanager

if [[ -n "$sdk_root" && -d "$sdk_root" ]]; then
  printf 'SDK ROOT     %s\n' "$sdk_root"
elif [[ -n "$sdk_root" ]]; then
  printf 'INVALID SDK  %s (directory does not exist)\n' "$sdk_root"
  failures=$((failures + 1))
else
  printf '%s\n' "SDK ROOT     ANDROID_SDK_ROOT / ANDROID_HOME are not set"
  failures=$((failures + 1))
fi

if command -v adb >/dev/null 2>&1; then
  printf '\n%s\n' "ADB devices (read-only):"
  adb devices -l || failures=$((failures + 1))
fi

if command -v emulator >/dev/null 2>&1; then
  printf '\n%s\n' "Configured Android Virtual Devices (read-only):"
  emulator -list-avds || failures=$((failures + 1))
fi

printf '\n%s\n' "Running pinned Agent Device doctor (no device actions requested)..."
if npx --yes agent-device@0.22.14 doctor; then
  printf '%s\n' "Agent Device doctor: passed"
else
  printf '%s\n' "Agent Device doctor: failed"
  failures=$((failures + 1))
fi

if (( failures > 0 )); then
  printf '\nEnvironment check finished with %s missing/failed checks. No device data was changed.\n' "$failures"
  exit 1
fi

printf '\n%s\n' "Environment check passed. This confirms prerequisites only; it does not prove an MCP session or app test."
