import { resolvePrinterSupport } from "./printer-catalog.mjs";
import { layoutReceipt } from "./receipt-layout.mjs";
import { encodeEscPos } from "./escpos.mjs";
function makeId() {
  if (!globalThis.crypto?.randomUUID) throw new Error("Secure print job ID generation is unavailable");
  return "print_" + globalThis.crypto.randomUUID();
}
function encodeJob(job) { return encodeEscPos(layoutReceipt(job.receipt, job.paper), { cut: true }); }

export function createPrintService({ repository, transports = {}, now = () => new Date().toISOString() } = {}) {
  if (!repository || typeof repository.enqueue !== "function" || typeof repository.getJob !== "function" ||
      typeof repository.updateJob !== "function" || typeof repository.appendPrintLog !== "function") {
    throw new TypeError("Durable SQLCipher print queue repository is required");
  }
  async function dispatch(jobId) {
    let job = await repository.getJob(jobId);
    if (!job) throw new Error("PRINT_JOB_NOT_FOUND");
    if (job.status !== "QUEUED") return job;
    const transport = transports[job.transport];
    if (typeof transport !== "function") throw new Error("PRINTER_TRANSPORT_UNAVAILABLE");
    const bytes = encodeJob(job);
    job = await repository.updateJob(jobId, { status: "SENDING", attempts: job.attempts + 1, updatedAt: now() }, "printing.job_started");
    let result;
    try { result = await transport({ printer: job.printer, bytes }); }
    catch (error) { result = { success: false, bytesWritten: Number.isSafeInteger(error?.bytesWritten) ? error.bytesWritten : 0, code: "PRINT_TRANSPORT_FAILED" }; }
    if (result?.success === true && result.bytesWritten === bytes.length) {
      const sentAt = now();
      job = await repository.updateJob(jobId, { status: "SENT_TO_PRINTER", sentAt, bytesWritten: bytes.length, resultCode: "DATA_SENT" }, "printing.job_data_sent");
      try {
        await repository.appendPrintLog({ jobId, billNo: job.billNo, staffId: job.staffId, sentAt, result: "SENT_TO_PRINTER" });
      } catch (_) {
        try {
          job = await repository.updateJob(jobId, { auditLogPending: true }, "printing.audit_log_pending");
        } catch (_) {
          job = { ...job, auditLogPending: true };
        }
      }
      return job;
    }
    const uncertain = Number.isSafeInteger(result?.bytesWritten) && result.bytesWritten > 0;
    return repository.updateJob(jobId, {
      status: uncertain ? "UNKNOWN" : "RETRY_REQUIRED",
      bytesWritten: uncertain ? result.bytesWritten : 0,
      resultCode: String(result?.code || "PRINT_CONNECT_FAILED").slice(0, 64)
    }, uncertain ? "printing.job_result_unknown" : "printing.job_retry_required");
  }
  async function submit({ printer, receipt, staff = { id: "local-device-operator", role: "local-operator" } } = {}) {
    const model = resolvePrinterSupport(printer);
    if (!receipt || !Array.isArray(receipt.items)) throw new TypeError("A validated receipt model is required");
    if (!staff?.id || !staff?.role) throw new TypeError("Local operator attribution is required");
    const paper = model.paperWidthMm === 80 ? "80mm" : "58mm";
    // Validate and encode before creating a durable job so malformed receipts never become stuck as SENDING.
    encodeEscPos(layoutReceipt(receipt, paper), { cut: true });
    const jobId = makeId(), timestamp = now();
    const job = {
      jobId, billNo: receipt.billNo, staffId: String(staff.id).slice(0, 120), staffRole: String(staff.role).slice(0, 80),
      printer: { id: String(printer.id || printer.address), modelId: model.id, name: String(printer.name || model.name).slice(0, 100),
        address: String(printer.address).toUpperCase(), paperWidthMm: model.paperWidthMm },
      transport: "bluetooth-spp", protocol: "escpos", jobKind: "receipt",
      paper, receipt, attempts: 0, status: "QUEUED",
      createdAt: timestamp, updatedAt: timestamp
    };
    await repository.enqueue(job);
    return dispatch(jobId);
  }
  async function retry(jobId, { confirmedNotPrinted = false } = {}) {
    if (confirmedNotPrinted !== true) throw new Error("PRINT_RETRY_REQUIRES_OPERATOR_CONFIRMATION");
    const job = await repository.getJob(jobId);
    if (!job || !["RETRY_REQUIRED", "UNKNOWN"].includes(job.status)) throw new Error("PRINT_JOB_NOT_RETRYABLE");
    if (job.attempts >= 3) throw new Error("PRINT_RETRY_LIMIT_REACHED");
    await repository.updateJob(jobId, { status: "QUEUED", resultCode: null, bytesWritten: 0 }, "printing.job_operator_retry");
    return dispatch(jobId);
  }
  return Object.freeze({
    submit, dispatch, retry,
    recoverInterruptedJobs: () => repository.recoverInterruptedJobs(),
    listRecentJobs: () => repository.listRecentJobs()
  });
}
