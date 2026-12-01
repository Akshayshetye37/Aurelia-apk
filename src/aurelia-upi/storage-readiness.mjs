/**
 * Holds feature-level native reads behind the canonical PMS boot transaction.
 * Browser preview has no native boot promise and remains usable independently.
 */
export async function awaitPmsStorageReady(
  readiness = globalThis.AureliaPmsReady,
  diagnostic = globalThis.AureliaPmsBootError
) {
  if (readiness == null) return true;
  const ready = await readiness;
  if (ready === true) return true;
  const detail = typeof diagnostic === "function" ? diagnostic() : diagnostic;
  throw new Error(String(detail || "Native PMS storage is not ready; UPI reads and writes are blocked."));
}
