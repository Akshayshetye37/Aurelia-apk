import { readFile } from "node:fs/promises";

export async function readPmsSource(baseUrl) {
  const [html, safeStorage, app] = await Promise.all([
    readFile(new URL("../index.html", baseUrl), "utf8"),
    readFile(new URL("../scripts/aurelia-safe-storage.js", baseUrl), "utf8"),
    readFile(new URL("../scripts/aurelia-pms.js", baseUrl), "utf8")
  ]);
  return html + "\n/* External safe-storage source for static contract assertions. */\n" + safeStorage +
    "\n/* External application source for static contract assertions. */\n" + app;
}
