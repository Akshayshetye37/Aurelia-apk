import { bootstrapSecureFolio } from "./secure-folio.mjs";

const ready = bootstrapSecureFolio().then(service => {
  Object.defineProperty(globalThis, "AureliaSecureFolio", {
    value: service, writable: false, configurable: false, enumerable: false
  });
  return service;
}).catch(() => null);

Object.defineProperty(globalThis, "AureliaSecureFolioReady", {
  value: ready, writable: false, configurable: false, enumerable: false
});
