# Aurelia PMS — Codex project instructions

## Repository workflow
- Read this file and the relevant repository documentation before changing code.
- Work on a dedicated task branch. Never push directly to `main`.
- Preserve existing application behavior, payment restrictions, feature gates, data and signing configuration.
- Use the repository's documented Node, npm, Capacitor and Gradle commands. Run tests in batches after a coherent change.
- Do not claim a build, device test or acceptance gate passed without command output or GitHub Actions evidence.

## Agent Device integration
- The project-scoped MCP server is configured in `.codex/config.toml` as `agent-device`. Codex must trust this repository and restart/reload its MCP server configuration before expecting the tools to appear.
- The MCP command uses the exact reviewed CLI version `agent-device@0.22.14`; do not replace it with `@latest` or an unpinned package.
- Use Agent Device only for app/device automation. Use its MCP tools or the CLI in the integrated terminal.
- For an ordinary Android app-driving task, run `agent-device open com.aurelia.pms --platform android --foreground` in the integrated terminal (or the equivalent MCP open tool), then continue from the first interactive snapshot. Prefer inspect → act → re-snapshot → verify. Use current refs from the latest snapshot.
- Run each `agent-device` CLI call as its own command. Do not chain it with `;`, `&&` or pipes.
- If the MCP server is not available, inspect the exact startup error and the result of `scripts/agent-device-doctor.sh`. Do not silently substitute another device service. Ask before installing/updating a different CLI version or using a paid cloud device provider.
- The MCP server exposes device actions, not arbitrary shell execution. Use the integrated terminal for build, ADB and Gradle commands.

## Android environment
- Required local Android tools: Node.js 22.12+, Java, Android SDK, `adb`, and (for emulator tests) Android Emulator.
- Run `scripts/agent-device-doctor.sh` to inspect toolchain and device readiness. It must not boot, reset, wipe, uninstall, or modify a device.
- Use `com.aurelia.pms` as the app package ID. Verify the installed build identity before interacting with it.
- A connected device or emulator must be explicitly identified. Do not assume a previously used emulator is still connected or disposable.
- Keep emulator tests synthetic. Do not connect production services, process payments, or exercise live settlement/refund paths.
- Never clear app data, uninstall a data-bearing app, wipe/recreate an emulator, rotate/re-key a database, or overwrite device state without explicit owner approval and proof that the target is disposable.
- Capture screenshots/logcat only when useful; redact personal data, tokens, credentials and sensitive business data.

## Aurelia security invariants
- Do not read, print, commit, or copy secrets from `.env`, CI secrets, signing files, Android Keystore, or local credential stores.
- Never place provider credentials, API secrets, DEKs or private keys in source, WebView JavaScript, APK resources, logs, screenshots, or repository config.
- Keep the active payment collection policy Aurelia UPI only. Do not enable provider gateways, cloud sync, recovery, `uiCutover`, automatic settlement, refunds, or other disabled capabilities.
- Do not alter release-signing workflows or dispatch production/release workflows unless the owner explicitly authorizes it.
- Emulator qualification is not physical-device qualification and cannot satisfy physical-device or owner-signoff gates.
