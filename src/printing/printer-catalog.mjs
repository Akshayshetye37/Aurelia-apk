export const PRINTER_MODELS = Object.freeze([
  Object.freeze({ id: "generic-bt-58mm", name: "Generic 58mm Bluetooth ESC/POS", paperWidthMm: 58, transport: "bluetooth-spp", protocol: "escpos" }),
  Object.freeze({ id: "generic-bt-80mm", name: "Generic 80mm Bluetooth ESC/POS", paperWidthMm: 80, transport: "bluetooth-spp", protocol: "escpos" })
]);
export function getPrinterModel(id) { return PRINTER_MODELS.find(model => model.id === id) ?? null; }
export function resolvePrinterSupport(printer) {
  const model = getPrinterModel(printer?.modelId);
  if (!model) throw new Error("PRINTER_MODEL_UNSUPPORTED");
  if (printer.transport && printer.transport !== model.transport) throw new Error("PRINTER_TRANSPORT_UNSUPPORTED");
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(String(printer.address || ""))) throw new Error("PRINTER_ADDRESS_INVALID");
  return model;
}
