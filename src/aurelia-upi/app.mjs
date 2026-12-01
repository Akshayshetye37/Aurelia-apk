import {
  AURELIA_UPI_POLICY,
  SESSION_STATUS,
  parseMoneyToPaise,
  formatPaise,
  normalizeVpa,
  createPaymentSession,
  transitionSession,
  enqueueSession,
  promoteNextSession,
  parseIncomingUpiNotification,
  parseBankStatementCsv,
  matchEvidenceToSessions,
  matchEvidenceToFolios,
  createRefundRecord,
  completeRefundRecord,
  markCustomerPaid
} from "./domain.mjs";
import { createAureliaUPIRepository } from "./repository.mjs";
import { persistSessionChanges as persistSessionChangesTransaction } from "./session-persistence.mjs";

const repository = createAureliaUPIRepository();
const state = {
  view: "overview",
  sessions: [],
  evidence: [],
  folios: [],
  payments: [],
  refunds: [],
  audit: [],
  draft: null,
  loaded: false,
  loading: false,
  storageError: "",
  observerStatus: null,
  mode: repository.isNative ? "NATIVE" : "PREVIEW",
  lastRefresh: null
};
let context = null;
let ticker = null;
let domObserver = null;
const actionLocks = new Set();
let collectionInFlight = false;

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const iso = value => {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? new Date(time).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
};
const dateMs = value => {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : 0;
};
const settings = () => context?.getSettings?.() || {};
const vpa = () => {
  const config = settings();
  return String(config.upi || "").trim();
};
const payeeName = () => String(settings().name || "Aurelia").trim();
const notify = message => context?.toast?.(message);
const rerender = () => context?.render?.();
const allSessions = () => [...state.sessions].sort((a, b) => dateMs(b.createdAt) - dateMs(a.createdAt));
const activeSession = () => state.sessions.find(row => [SESSION_STATUS.ACTIVE, SESSION_STATUS.PROCESSING, SESSION_STATUS.OBSERVED, SESSION_STATUS.REVIEW_REQUIRED].includes(row.status)) || null;
const statusLabel = status => ({
  CREATED: "Created", QUEUED: "Queued", ACTIVE: "Awaiting payment",
  OBSERVED: "Alert observed", REVIEW_REQUIRED: "Needs verification",
  CONFIRMED: "Confirmed", EXPIRED: "Expired", CANCELLED: "Cancelled", REJECTED: "Rejected"
}[status] || status);
const badge = status => '<span class="au-badge au-' + esc(String(status || "").toLowerCase()) + '">' + esc(statusLabel(status)) + '</span>';

async function persistSessionChanges(previousSessions, nextSessions, eventType) {
  try {
    const changed = await persistSessionChangesTransaction(
      previousSessions,
      nextSessions,
      (session, changeType) => repository.saveSession(session, changeType),
      eventType
    );
    state.storageError = "";
    return changed;
  } catch (error) {
    state.storageError = error?.message || "Aurelia UPI queue persistence failed.";
    throw error;
  }
}

function audit(action, detail) {
  const entry = {
    id: "audit_" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)),
    action,
    detail: String(detail || "").slice(0, 300),
    at: new Date().toISOString(),
    rail: "AURELIA_UPI"
  };
  state.audit.unshift(entry);
  state.audit = state.audit.slice(0, 500);
  repository.saveAudit(entry).catch(error => { state.storageError = error.message || "Audit storage unavailable"; });
}

async function refreshData() {
  if (state.loading) return;
  state.loading = true;
  try {
    const [sessions, evidence, payments, refunds, auditRows, nativeEvidence, observerStatus] = await Promise.all([
      repository.listSessions(),
      repository.listEvidence(),
      repository.listPayments(),
      repository.listRefunds(),
      repository.listAudit(),
      repository.listNativeNotificationEvidence(),
      repository.getUpiObserverStatus().catch(() => ({ available: false, notificationAccessEnabled: false, listenerConnected: false, lastConnectedAt: 0 }))
    ]);
    state.sessions = sessions.map(row => row.data || row);
    state.folios = (context?.getBookings?.() || []).filter(row => row?.id && String(row.guestName || "").trim() && Number.isSafeInteger(Number(row.balancePaise)) && Number(row.balancePaise) > 0);
    state.payments = payments.map(row => row.data || row);
    // A manually verified payment awaiting PMS posting keeps its VPA queue slot
    // reserved. Do not promote another request until the posting saga is complete.
    const pendingSessionIds = new Set(state.payments
      .filter(row => row.status === "CONFIRMED_PENDING_PMS")
      .map(row => row.sessionId));
    const pendingVpas = new Set(state.sessions
      .filter(row => pendingSessionIds.has(row.id))
      .map(row => String(row.vpa || "").toLowerCase()).filter(Boolean));
    // Recover FIFO ownership after process death or an interrupted previous promotion.
    for (const receivingVpa of new Set(state.sessions.map(row => String(row.vpa || "").toLowerCase()).filter(Boolean))) {
      if (pendingVpas.has(receivingVpa)) continue;
      const promoted = promoteNextSession(state.sessions, receivingVpa);
      if (promoted.promoted) {
        await persistSessionChanges(state.sessions, promoted.sessions, "AURELIA_UPI_QUEUE_RECOVERED");
        state.sessions = promoted.sessions;
      }
    }
    state.evidence = evidence.map(row => row.data || row);
    state.refunds = refunds.map(row => row.data || row);
    state.audit = auditRows.map(row => row.data || row);
    state.observerStatus = observerStatus;
    for (const item of nativeEvidence) {
      const normalized = {
        id: item.evidenceId || item.id,
        source: "ANDROID_NOTIFICATION",
        sourcePackage: item.sourcePackage || "",
        senderName: item.senderName || null,
        amountPaise: Number(item.amountPaise),
        currency: "INR",
        utr: item.utr || null,
        senderVpa: item.senderVpa || null,
        receivedAt: typeof item.receivedAt === "number" ? new Date(item.receivedAt).toISOString() : (item.receivedAt || new Date().toISOString()),
        rawText: item.rawText || "",
        status: item.status || "UNMATCHED",
        native: true
      };
      if (normalized.id) {
        const existingEvidence = state.evidence.find(row => row.id === normalized.id);
        if (existingEvidence) {
          const terminal = [existingEvidence.status, existingEvidence.matchDecision]
            .some(value => ["DUPLICATE", "CONFLICT", "REJECTED", "CONFIRMED"].includes(value));
          // A suggested session is already an explicit assignment (automatic or operator-selected).
          // Preserve it: payer-controlled notification names must never retarget reviewed evidence.
          const operatorAssigned = existingEvidence.matchReason === "operator_assigned_exact_amount" ||
            !!existingEvidence.suggestedSessionId;
          // Revisit only previously unmatched native evidence. Never remap an assigned or reviewed payment.
          if (!terminal && !existingEvidence.bookingId && !existingEvidence.suggestedSessionId && !operatorAssigned) {
            const folioMatch = matchEvidenceToFolios(normalized, state.folios);
            if (folioMatch.decision === "FOLIO_MATCHED_PENDING") {
              const folio = folioMatch.folio;
              const matchedEvidence = {
                ...existingEvidence,
                senderName: normalized.senderName || existingEvidence.senderName || null,
                senderVpa: normalized.senderVpa || existingEvidence.senderVpa || null,
                utr: normalized.utr || existingEvidence.utr || null,
                bookingId: String(folio.id),
                matchedGuestName: folio.guestName,
                matchedRoom: folio.room || "",
                matchedBalancePaise: Number(folio.balancePaise),
                status: "REVIEW_REQUIRED",
                matchDecision: "REVIEW_REQUIRED",
                matchReason: folioMatch.reason,
                suggestedSessionId: null
              };
              const pendingPayment = {
                id: "notification_payment_" + normalized.id,
                evidenceId: normalized.id,
                bookingId: String(folio.id),
                guestName: folio.guestName,
                room: folio.room || "",
                amountPaise: normalized.amountPaise,
                currency: "INR",
                rail: "AURELIA_UPI",
                status: "PENDING_VERIFICATION",
                transactionReference: normalized.utr || null,
                senderVpa: normalized.senderVpa || null,
                createdAt: normalized.receivedAt,
                manualVerified: false
              };
              if (!state.payments.some(row => row.id === pendingPayment.id)) {
                await repository.savePayment(pendingPayment, "AURELIA_UPI_NOTIFICATION_FOLIO_MATCHED");
                state.payments.unshift(pendingPayment);
              }
              await repository.saveEvidence(matchedEvidence, "AURELIA_UPI_NOTIFICATION_EVIDENCE_MATCHED");
              state.evidence = state.evidence.map(row => row.id === normalized.id ? matchedEvidence : row);
              announceMatchedPayment({ ...normalized, matchedGuestName: folio.guestName, matchedRoom: folio.room || "" });
            } else if (folioMatch.decision === "AMBIGUOUS" && existingEvidence.matchDecision !== "AMBIGUOUS") {
              const ambiguousEvidence = { ...existingEvidence, matchDecision: "AMBIGUOUS", matchReason: folioMatch.reason };
              await repository.saveEvidence(ambiguousEvidence, "AURELIA_UPI_NOTIFICATION_MATCH_AMBIGUOUS");
              state.evidence = state.evidence.map(row => row.id === normalized.id ? ambiguousEvidence : row);
            }
          }
          continue;
        }
        const folioMatch = matchEvidenceToFolios(normalized, state.folios);
        const terminalEvidenceStatus = ["DUPLICATE", "CONFLICT", "REJECTED", "CONFIRMED"].includes(normalized.status);
        normalized.matchDecision = terminalEvidenceStatus ? normalized.status :
          (folioMatch.decision === "FOLIO_MATCHED_PENDING" ? "REVIEW_REQUIRED" : folioMatch.decision);
        normalized.matchReason = terminalEvidenceStatus ? "native_evidence_status_" + normalized.status.toLowerCase() : folioMatch.reason;
        normalized.suggestedSessionId = null;
        if (!terminalEvidenceStatus && folioMatch.decision === "FOLIO_MATCHED_PENDING") {
          const folio = folioMatch.folio;
          normalized.bookingId = String(folio.id);
          normalized.matchedGuestName = folio.guestName;
          normalized.matchedRoom = folio.room || "";
          normalized.matchedBalancePaise = Number(folio.balancePaise);
          normalized.status = "REVIEW_REQUIRED";
          const pendingPayment = {
            id: "notification_payment_" + normalized.id,
            evidenceId: normalized.id,
            bookingId: String(folio.id),
            guestName: folio.guestName,
            room: folio.room || "",
            amountPaise: normalized.amountPaise,
            currency: "INR",
            rail: "AURELIA_UPI",
            status: "PENDING_VERIFICATION",
            transactionReference: normalized.utr || null,
            senderVpa: normalized.senderVpa || null,
            createdAt: normalized.receivedAt,
            manualVerified: false
          };
          if (!state.payments.some(row => row.id === pendingPayment.id)) {
            await repository.savePayment(pendingPayment, "AURELIA_UPI_NOTIFICATION_FOLIO_MATCHED");
            state.payments.unshift(pendingPayment);
          }
          announceMatchedPayment(normalized);
        }
        await repository.saveEvidence(normalized, "AURELIA_UPI_NOTIFICATION_EVIDENCE_MATCHED");
        state.evidence.unshift(normalized);
      }
    }
    state.lastRefresh = new Date().toISOString();
    state.storageError = "";
  } catch (error) {
    state.storageError = error?.message || "Encrypted Aurelia UPI storage is locked or unavailable.";
  } finally {
    state.loading = false;
    state.loaded = true;
    state.mode = repository.isNative ? "NATIVE" : "PREVIEW";
  }
}


const announcedEvidenceIds = new Set();
function announceMatchedPayment(evidence) {
  if (!evidence?.id || announcedEvidenceIds.has(evidence.id)) return;
  announcedEvidenceIds.add(evidence.id);
  const message = "Payment alert matched. " + evidence.matchedGuestName + ", room " +
    (evidence.matchedRoom || "not specified") + ", " + formatPaise(evidence.amountPaise) +
    (evidence.utr ? ", bank reference ending " + String(evidence.utr).slice(-4).split("").join(" ") : "") +
    ". Verify the bank credit before posting.";
  try {
    const nativeAnnouncer = window.Capacitor?.Plugins?.AureliaNativeActions;
    if (nativeAnnouncer && typeof nativeAnnouncer.announcePayment === "function") {
      nativeAnnouncer.announcePayment({ message }).catch(() => {
        if (window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function") {
          const utterance = new window.SpeechSynthesisUtterance(message);
          utterance.lang = "en-IN";
          utterance.rate = 0.95;
          window.speechSynthesis.speak(utterance);
        } else notify(message);
      });
      return;
    }
    if (window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function") {
      const utterance = new window.SpeechSynthesisUtterance(message);
      utterance.lang = "en-IN";
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    } else notify(message);
  } catch (_) { notify(message); }
}


async function ensureLoaded() {
  if (!state.loaded && !state.loading) {
    await refreshData();
    rerender();
  }
}

function setView(view) {
  if (!["overview", "collect", "activity", "review", "refunds", "controls"].includes(view)) return;
  state.view = view;
  rerender();
  if (view === "collect") renderQrNodes();
}

function statusSummary() {
  const active = state.sessions.filter(x => [SESSION_STATUS.ACTIVE, SESSION_STATUS.PROCESSING].includes(x.status)).length;
  const queued = state.sessions.filter(x => x.status === "QUEUED").length;
  const terminalEvidenceStates = ["CONFIRMED", "REJECTED", "DUPLICATE", "CONFLICT"];
  const review = state.evidence.filter(x =>
    ![x.status, x.matchDecision].some(value => terminalEvidenceStates.includes(value)) &&
    ["REVIEW_REQUIRED", "AMBIGUOUS"].includes(x.matchDecision || x.status)
  ).length;
  const unmatched = state.evidence.filter(x =>
    ![x.status, x.matchDecision].some(value => terminalEvidenceStates.includes(value)) &&
    (x.matchDecision || x.status) === "UNMATCHED"
  ).length;
  const confirmed = state.payments.filter(x => ["CONFIRMED", "APPLIED_TO_PMS"].includes(x.status));
  const today = new Date().toISOString().slice(0, 10);
  const collected = confirmed.filter(x => String(x.confirmedAt || "").slice(0, 10) === today).reduce((sum, x) => sum + Number(x.amountPaise || 0), 0);
  return { active, queued, review, unmatched, collected };
}

function renderTabs() {
  const tabs = [
    ["overview", "Overview"], ["collect", "Collect"], ["activity", "Activity"],
    ["review", "Incoming UPI Alerts"], ["refunds", "Refunds"], ["controls", "Controls"]
  ];
  return '<nav class="au-tabs" aria-label="Aurelia UPI workspace">' + tabs.map(([key, label]) =>
    '<button type="button" role="tab" aria-selected="' + (state.view === key) +
    '" class="' + (state.view === key ? "is-active" : "") +
    '" data-upi-view="' + key + '">' + label + '</button>'
  ).join("") + '</nav>';
}

function renderMetric(label, value, note) {
  return '<article class="au-metric"><span>' + esc(label) + '</span><strong>' + esc(value) + '</strong><small>' + esc(note) + '</small></article>';
}

function renderOpenBalances() {
  const bookings = context?.getBookings?.() || [];
  const tables = context?.getTables?.() || [];
  const folios = bookings.filter(row => Number(row.balancePaise) > 0);
  const dining = tables.filter(row => Number(row.amountPaise) > 0);
  const folioRows = folios.map(row => '<article class="au-row"><div class="au-row-main"><strong>' + esc(row.guestName) + ' · Room ' + esc(row.room) + '</strong><div class="au-row-meta">Open folio balance</div></div><div class="au-row-end"><strong>' + esc(formatPaise(row.balancePaise)) + '</strong><button class="au-link" type="button" data-upi-action="collect-folio" data-id="' + esc(row.id) + '">Collect with UPI</button><button class="au-link" type="button" data-upi-action="cash-folio" data-id="' + esc(row.id) + '">Collect cash</button></div></article>').join("");
  const diningRows = dining.map(row => '<article class="au-row"><div class="au-row-main"><strong>Dining Table ' + esc(row.id) + ' · ' + esc(row.guestName || "Walk-in") + '</strong><div class="au-row-meta">Open dining ticket</div></div><div class="au-row-end"><strong>' + esc(formatPaise(row.amountPaise)) + '</strong><button class="au-link" type="button" data-upi-action="collect-dining" data-id="' + esc(row.id) + '">Collect with UPI</button><button class="au-link" type="button" data-upi-action="cash-dining" data-id="' + esc(row.id) + '">Collect cash</button></div></article>').join("");
  return '<section class="au-panel au-open-balances"><div class="au-panel-head"><div><span class="au-kicker">FRONT DESK</span><h3>Open balances ready to collect</h3><p class="au-hint">Each folio and dining ticket offers UPI or cash collection.</p></div></div>' +
    (folioRows.length || diningRows.length ? '<div class="au-list">' + folioRows + diningRows + '</div>' : '<div class="au-empty"><strong>All balances are settled</strong><p>No open folio or dining balance needs collection.</p></div>') + '</section>';
}

function renderIncomingAlerts() {
  const rows = state.evidence.filter(row => row.matchDecision === "REVIEW_REQUIRED" && (row.suggestedSessionId || row.bookingId))
    .sort((a, b) => dateMs(b.receivedAt) - dateMs(a.receivedAt)).slice(0, 5);
  return '<section class="au-panel"><div class="au-panel-head"><div><span class="au-kicker">EXACT GUEST MATCHES ONLY</span><h3>Incoming UPI Alerts</h3></div><button class="au-link" type="button" data-upi-view="review">Review all</button></div>' +
    (rows.length ? '<div class="au-list">' + rows.map(row => {
      const session = state.sessions.find(item => item.id === row.suggestedSessionId);
      const guestName = row.matchedGuestName || session?.guestName || row.senderName || "Guest identity matched from alert";
      const room = row.matchedRoom || session?.room || "";
      return '<article class="au-row"><div class="au-row-main"><strong>' + esc(formatPaise(row.amountPaise)) + ' · Aurelia UPI Notification</strong><div class="au-row-meta">' + esc(guestName) + (row.utr ? ' · UTR ' + esc(row.utr) : '') + '</div><div class="au-row-meta">' + (row.bookingId ? 'Matched active folio: ' : 'Suggested collection: ') + esc(guestName) + (room ? ' · Room ' + esc(room) : '') + '</div></div><div class="au-row-end"><button class="au-link" type="button" data-upi-view="review">Reconcile</button></div></article>';
    }).join("") + '</div>' : '<div class="au-empty"><strong>No exact guest-folio alert matches</strong><p>Alerts appear here only when the guest identity, amount and time match a named open folio. Other alerts remain in manual review.</p></div>') + '</section>';
}

function renderVerifiedHistory() {
  const rows = state.payments.filter(row => row.status === "APPLIED_TO_PMS")
    .sort((a, b) => dateMs(b.confirmedAt) - dateMs(a.confirmedAt)).slice(0, 5);
  return '<section class="au-panel"><div class="au-panel-head"><div><span class="au-kicker">POSTED TO PMS</span><h3>Verified Settlement History</h3></div><button class="au-link" type="button" data-upi-view="activity">Full history</button></div>' +
    (rows.length ? '<div class="au-list">' + rows.map(row => {
      const session = state.sessions.find(item => item.id === row.sessionId);
      return '<article class="au-row"><div class="au-row-main"><strong>' + esc(session?.guestName || row.kind || "Verified payment") + '</strong><div class="au-row-meta">' + esc(row.transactionReference || row.sessionId) + ' · ' + esc(iso(row.confirmedAt)) + '</div></div><div class="au-row-end"><strong>' + esc(formatPaise(row.amountPaise)) + '</strong><span class="au-status">Verified</span></div></article>';
    }).join("") + '</div>' : '<div class="au-empty"><strong>No verified settlements yet</strong><p>Verified payments appear here after bank-credit review and successful PMS posting.</p></div>') + '</section>';
}

function renderSessionRow(session, compact = false) {
  const canCancel = ["CREATED", "QUEUED", "ACTIVE"].includes(session.status);
  const canShare = session.status === "ACTIVE" && !!session.upiUri;
  return '<article class="au-row"><div class="au-row-main"><div class="au-row-title">' +
    '<strong>' + esc(session.guestName || (session.kind === "restaurant" ? "Dining collection" : "Aurelia UPI collection")) + '</strong>' +
    badge(session.status) + '</div><div class="au-row-meta">' +
    esc(session.kind.toUpperCase()) + ' · ' + esc(session.reference) + ' · ' + esc(iso(session.createdAt)) +
    (session.room ? ' · Room ' + esc(session.room) : "") +
    (session.tableId ? ' · Table ' + esc(session.tableId) : "") +
    '</div></div><div class="au-row-end"><strong>' + esc(formatPaise(session.amountPaise)) + '</strong>' +
    (canShare ? '<button class="au-link" type="button" data-upi-action="whatsapp" data-id="' + esc(session.id) + '">Send payment link on WhatsApp</button>' : "") +
    (state.payments.some(payment => payment.sessionId === session.id && payment.status === "CONFIRMED_PENDING_PMS")
      ? '<button class="au-link" type="button" data-upi-action="retry-posting" data-id="' + esc(session.id) + '">Retry PMS posting</button>' : "") +
    (canCancel ? '<button class="au-link" type="button" data-upi-action="cancel" data-id="' + esc(session.id) + '">Cancel</button>' : "") +
    '</div></article>';
}

function renderOverview() {
  const metrics = statusSummary();
  const active = activeSession();
  const latest = allSessions().slice(0, 5);
  return '<section class="au-hero"><div><span class="au-kicker">DIRECT COLLECTION RAIL · INR</span>' +
    '<h2>Payments, under your control.</h2><p>Collect directly to your configured UPI ID. Review incoming evidence before posting any folio payment.</p>' +
    '<div class="au-hero-actions"><button class="au-primary" type="button" data-upi-view="collect">＋ New collection</button>' +
    '<button class="au-secondary" type="button" data-upi-view="review">Review payment alerts</button></div></div>' +
    '<div class="au-hero-mark"><span>AU</span><small>AURELIA<br>UPI</small></div></section>' +
    '<div class="au-metrics">' +
    renderMetric("Collected today", formatPaise(metrics.collected), "Manually verified payments") +
    renderMetric("Active requests", String(metrics.active), metrics.queued + " queued in FIFO order") +
    renderMetric("Needs review", String(metrics.review), "Alerts awaiting operator verification") +
    renderMetric("Unmatched alerts", String(metrics.unmatched), "No safe exact candidate") +
    '</div>' + renderOpenBalances() + renderIncomingAlerts() + renderVerifiedHistory() +
    '<div class="au-columns"><section class="au-panel"><div class="au-panel-head"><div><span class="au-kicker">LIVE SESSION</span><h3>Collection queue</h3></div><button class="au-link" type="button" data-upi-view="activity">View all</button></div>' +
    (active ? renderActiveSession(active) : '<div class="au-empty"><span class="au-empty-icon">↗</span><strong>No active collection</strong><p>Create a request to generate an amount-specific Aurelia UPI QR.</p><button class="au-primary" type="button" data-upi-view="collect">Create collection</button></div>') +
    '</section><section class="au-panel"><div class="au-panel-head"><div><span class="au-kicker">RECENT</span><h3>Payment activity</h3></div><button class="au-link" type="button" data-upi-view="activity">History</button></div>' +
    (latest.length ? '<div class="au-list">' + latest.map(row => renderSessionRow(row, true)).join("") + '</div>' : '<div class="au-empty"><strong>No payment activity yet</strong><p>Your Aurelia UPI requests and review decisions will appear here.</p></div>') +
    '</section></div>' +
    '<div class="au-footnote"><span class="au-dot"></span> ' + (repository.isNative ? "Encrypted on-device PMS storage" : "Preview mode · payment records are not persisted") +
    ' · No external payment gateway · Notifications are evidence only.</div>';
}

function renderActiveSession(session) {
  const target = session.status === SESSION_STATUS.ACTIVE ? dateMs(session.expiresAt) :
    session.status === SESSION_STATUS.PROCESSING ? dateMs(session.verificationExpiresAt) : 0;
  const remaining = target ? Math.max(0, Math.ceil((target - Date.now()) / 1000)) : 0;
  const timerLabel = session.status === SESSION_STATUS.ACTIVE ? "Payment window" :
    session.status === SESSION_STATUS.PROCESSING ? "Verification window" : "Next action";
  const timerText = session.status === SESSION_STATUS.ACTIVE || session.status === SESSION_STATUS.PROCESSING
    ? (remaining ? Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0") : "Elapsed")
    : "Operator review";
  return '<div class="au-active"><div class="au-active-top"><div><span class="au-kicker">REQUEST ' + esc(session.reference) + '</span><h4>' + esc(formatPaise(session.amountPaise)) + '</h4><p>' + esc(session.guestName || "Guest payment") + '</p></div>' +
    badge(session.status) + '</div>' +
    '<div class="au-active-bottom"><div><small>Receiving UPI ID</small><strong>' + esc(session.vpa) + '</strong></div>' +
    '<div><small>' + timerLabel + '</small><strong id="au-countdown" data-status="' + esc(session.status) + '" data-expires="' + target + '">' + timerText + '</strong></div></div>' +
    (session.status === SESSION_STATUS.ACTIVE ? '<div class="au-active-qr"><img alt="Aurelia UPI exact-amount QR" data-aurelia-upi-qr="1" data-upi-payload="' + esc(session.upiUri) + '"></div>' +
      '<button class="au-primary au-wide" type="button" data-upi-action="whatsapp" data-id="' + esc(session.id) + '">Send exact-amount link to guest on WhatsApp</button>' +
      '<button class="au-secondary au-wide" type="button" data-upi-action="copy-link" data-id="' + esc(session.id) + '">Copy UPI payment link</button>' +
      '<button class="au-link au-wide" type="button" data-upi-action="customer-paid" data-id="' + esc(session.id) + '">Customer says payment sent</button>' :
      '<div class="au-warning">Payment is not settled. Verify the actual credit in the receiving bank account before posting it to a folio.</div>') +
    '</div>';
}

function renderCollect() {
  const config = settings();
  const bookings = context?.getBookings?.() || [];
  const tables = context?.getTables?.() || [];
  const draft = state.draft || {};
  const currentVpa = vpa();
  const bookingOptions = bookings.map(row => '<option value="' + esc(row.id) + '" ' + (String(draft.bookingId) === String(row.id) ? "selected" : "") + '>' +
    esc(row.guestName) + ' · Room ' + esc(row.room) + ' · ' + esc(formatPaise(row.balancePaise)) + ' due</option>').join("");
  const tableOptions = tables.map(row => '<option value="' + esc(row.id) + '" ' + (String(draft.tableId) === String(row.id) ? "selected" : "") + '>' +
    'Table ' + esc(row.id) + ' · ' + esc(formatPaise(row.amountPaise)) + '</option>').join("");
  return '<section class="au-page-heading"><div><span class="au-kicker">NEW REQUEST</span><h3>Create Aurelia UPI collection</h3><p>One active request per receiving VPA. Additional requests wait in FIFO order.</p></div></section>' +
    '<div class="au-collect-grid"><form class="au-panel au-form" id="au-collect-form">' +
    '<label><span>Collection source</span><select name="kind" id="au-kind">' +
    '<option value="folio" ' + (draft.kind === "folio" ? "selected" : "") + '>Guest folio</option>' +
    '<option value="restaurant" ' + (draft.kind === "restaurant" ? "selected" : "") + '>Dining / POS</option>' +
    '<option value="general" ' + (!draft.kind || draft.kind === "general" ? "selected" : "") + '>General collection</option></select></label>' +
    '<label id="au-booking-wrap"><span>Guest folio</span><select name="bookingId" id="au-booking"><option value="">Select a guest folio</option>' + bookingOptions + '</select></label>' +
    '<label id="au-table-wrap"><span>Dining table</span><select name="tableId" id="au-table"><option value="">Select a table</option>' + tableOptions + '</select></label>' +
    '<div class="au-form-grid"><label><span>Guest / payer name</span><input name="guestName" maxlength="100" value="' + esc(draft.guestName || "") + '" placeholder="Guest name"></label>' +
    '<label><span>Guest WhatsApp number</span><input name="guestPhone" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" value="' + esc(draft.guestPhone || "") + '" placeholder="+91 98765 43210"></label></div>' +
    '<label><span>Room / reference</span><input name="room" maxlength="64" value="' + esc(draft.room || "") + '" placeholder="Room or internal reference"></label>' +
    '<label><span>Amount (INR)</span><input name="amount" id="au-amount" inputmode="decimal" type="text" required value="' + esc(draft.amount || "") + '" placeholder="0.00"></label>' +
    '<label><span>Payment note</span><input name="note" maxlength="80" value="' + esc(draft.note || "Aurelia UPI payment") + '" placeholder="Booking or bill reference"></label>' +
    '<div class="au-config-preview"><span>Receiving account</span><strong>' + esc(currentVpa || "Configure UPI ID in More → Settings") + '</strong><small>' + esc(config.name || "Aurelia") + ' · INR only</small></div>' +
    '<button class="au-primary au-wide" type="submit">Generate Aurelia UPI request</button>' +
    '<p class="au-hint">The QR and UPI intent are generated on this device. No payment gateway or QR-generation website is called.</p>' +
    '</form><aside class="au-panel au-side-note"><span class="au-kicker">PAYMENT SAFETY</span><h3>Evidence is not settlement.</h3>' +
    '<ul><li>Customer scans the exact-amount QR.</li><li>Incoming alerts are stored as unverified evidence.</li><li>Staff checks the receiving bank account and UTR.</li><li>Only an explicit staff decision can post a folio payment.</li></ul>' +
    '<div class="au-warning">Never mark a payment paid because a QR was scanned, an app opened, or a notification appeared.</div></aside></div>';
}

function renderActivity() {
  const rows = allSessions();
  return '<section class="au-page-heading"><div><span class="au-kicker">SESSION LEDGER</span><h3>Collection activity</h3><p>Session history, queue order, expiry and operator decisions.</p></div></section>' +
    '<section class="au-panel"><div class="au-list">' + (rows.length ? rows.map(row => renderSessionRow(row)).join("") : '<div class="au-empty"><strong>No sessions recorded</strong><p>Create your first Aurelia UPI collection.</p></div>') + '</div></section>' +
    '<section class="au-panel au-audit"><div class="au-panel-head"><div><span class="au-kicker">IMMUTABLE EVENT INTENT</span><h3>Recent audit entries</h3></div></div>' +
    (state.audit.length ? state.audit.slice(0, 20).map(row => '<div class="au-audit-row"><strong>' + esc(row.action) + '</strong><span>' + esc(row.detail) + '</span><small>' + esc(iso(row.at)) + '</small></div>').join("") : '<div class="au-empty">No audit events yet.</div>') +
    '</section>';
}

function renderReviewCard(evidence) {
  const terminalDecision = [evidence.status, evidence.matchDecision].find(value =>
    ["CONFIRMED", "REJECTED", "DUPLICATE", "CONFLICT"].includes(value)
  );
  const postedPayment = state.payments.find(row => row.evidenceId === evidence.id && row.status === "APPLIED_TO_PMS");
  const decision = terminalDecision || evidence.matchDecision || evidence.status || "UNMATCHED";
  const session = state.sessions.find(row => row.id === evidence.suggestedSessionId);
  const folio = evidence.bookingId ? (state.folios.find(row => String(row.id) === String(evidence.bookingId)) || {
    id: evidence.bookingId, guestName: evidence.matchedGuestName, room: evidence.matchedRoom
  }) : null;
  const isNative = !!evidence.native;
  const canReview = decision === "REVIEW_REQUIRED" || decision === "AMBIGUOUS" || decision === "UNMATCHED";
  const candidateLabel = folio ? folio.guestName + " · Room " + (folio.room || "—") + " · Active folio " + folio.id :
    session ? (session.guestName || session.reference) + " · " + session.reference : "No unique guest / folio match";
  return '<article class="au-evidence-card"><div class="au-row-title"><strong>' + esc(formatPaise(Number(evidence.amountPaise || 0))) + '</strong>' + badge(decision) + '</div>' +
    '<div class="au-row-meta">' + esc(evidence.source || "MANUAL_IMPORT") + (evidence.sourcePackage ? " · " + esc(evidence.sourcePackage) : "") + ' · ' + esc(iso(evidence.receivedAt)) + '</div>' +
    '<div class="au-evidence-grid"><div><small>UTR / RRN</small><strong>' + esc(evidence.utr || "Not detected") + '</strong></div><div><small>Sender name</small><strong>' + esc(evidence.senderName || "Not detected") + '</strong></div><div><small>Sender VPA</small><strong>' + esc(evidence.senderVpa || "Not detected") + '</strong></div><div><small>Suggested session</small><strong>' + esc(candidateLabel) + '</strong></div></div>' +
    (evidence.matchReason ? '<p class="au-hint">Match result: ' + esc(evidence.matchReason) + '. Matching is a suggestion only.</p>' : '') +
    (canReview ? '<label class="au-review-check"><input type="checkbox" id="au-verify-' + esc(evidence.id) + '"><span>I checked the credit in the receiving bank account and verified this transaction.</span></label>' +
      '<label class="au-review-utr"><span>Verified UTR / bank reference</span><input id="au-utr-' + esc(evidence.id) + '" value="' + esc(evidence.utr || "") + '" maxlength="30" placeholder="Enter bank UTR / RRN (required)"></label>' +
      (folio ? '<button class="au-primary au-wide" type="button" data-upi-action="confirm-folio" data-id="' + esc(evidence.id) + '">Verify bank credit and post to matched folio</button>' :
      session ? '<button class="au-primary au-wide" type="button" data-upi-action="confirm" data-id="' + esc(evidence.id) + '">Verify and apply payment</button>' :
      '<label><span>Assign exact-amount collection</span><select id="au-assign-' + esc(evidence.id) + '"><option value="">Select request</option>' +
      matchEvidenceToSessions(evidence, state.sessions).candidates.filter(row => ["ACTIVE", "EXPIRED", "CANCELLED", "REVIEW_REQUIRED"].includes(row.status)).map(row => '<option value="' + esc(row.id) + '">' + esc(row.reference + " · " + row.guestName) + '</option>').join("") +
      '</select></label><button class="au-secondary au-wide" type="button" data-upi-action="assign" data-id="' + esc(evidence.id) + '">Assign for manual review</button>') +
      '<button class="au-link au-danger" type="button" data-upi-action="reject" data-id="' + esc(evidence.id) + '">Reject / not a credit</button>'
      : '<div class="au-hint">This evidence has already been reviewed. It cannot trigger a second settlement.</div>') +
    (postedPayment ? '<button class="au-link au-danger" type="button" data-upi-action="undo-folio-settlement" data-id="' + esc(postedPayment.id) + '">Undo folio ledger posting</button><small class="au-hint">Undo restores the folio balance. It does not refund or reverse the bank transaction.</small>' : '') +
    (isNative ? '<small class="au-native-source">Captured by Aurelia Android notification observer · encrypted local queue</small>' : '') +
    '</article>';
}

function renderReview() {
  const rows = [...state.evidence].sort((a, b) => dateMs(b.receivedAt) - dateMs(a.receivedAt));
  return '<section class="au-page-heading"><div><span class="au-kicker">EVIDENCE & RECONCILIATION</span><h3>Incoming UPI Alerts</h3><p>Import a bank alert or review an Android notification. An alert never marks a folio paid by itself.</p></div></section>' +
    '<section class="au-panel au-import"><label><span>Paste incoming UPI credit alert</span><textarea id="au-alert-text" rows="4" maxlength="4000" placeholder="Paste the notification text exactly as received. Do not paste OTPs or unrelated messages."></textarea></label>' +
    '<button class="au-primary" type="button" data-upi-action="import-evidence">Add evidence for review</button><p class="au-hint">Aurelia parses amount and UTR locally. Raw alert text is stored only in encrypted on-device storage when available.</p>' +
    '<div class="au-statement-import"><label><span>Import bank statement CSV</span><input id="au-statement-file" type="file" accept=".csv,text/csv"></label><p class="au-hint">Only dated UPI credit rows with an exact amount and UTR/RRN are imported. The original file is not retained. CSV rows remain unverified evidence and never settle a payment automatically.</p></div></section>' +
    '<section class="au-panel"><div class="au-panel-head"><div><span class="au-kicker">REVIEW QUEUE</span><h3>' + rows.length + ' evidence record(s)</h3></div><button class="au-link" type="button" data-upi-action="refresh">Refresh</button></div>' +
    (rows.length ? '<div class="au-evidence-list">' + rows.map(renderReviewCard).join("") + '</div>' : '<div class="au-empty"><strong>No payment alerts yet</strong><p>Incoming credits will appear here after manual import or Android notification access is enabled.</p></div>') +
    '</section>';
}

function renderRefunds() {
  return '<section class="au-page-heading"><div><span class="au-kicker">REFUND REGISTER</span><h3>Refund requests</h3><p>Aurelia records refunds; complete the transfer in your bank or UPI app, then record its UTR here.</p></div></section>' +
    '<section class="au-panel"><div class="au-list">' +
    (state.refunds.length ? state.refunds.map(row => '<article class="au-evidence-card"><div class="au-row-title"><strong>' + esc(formatPaise(row.amountPaise)) + '</strong>' + badge(row.status) + '</div><div class="au-row-meta">' + esc(row.paymentId) + ' · ' + esc(row.reason || "Refund") + '</div>' +
      (row.status === "MANUAL_TRANSFER_REQUIRED" ? '<label><span>Completed bank transfer UTR / reference</span><input id="au-refund-utr-' + esc(row.id) + '" maxlength="30" placeholder="Enter refund transfer UTR"></label><label class="au-review-check"><input type="checkbox" id="au-refund-verify-' + esc(row.id) + '"><span>I completed this refund transfer and verified it in the bank account.</span></label><button class="au-secondary au-wide" type="button" data-upi-action="complete-refund" data-id="' + esc(row.id) + '">Record completed refund</button>' : '<div class="au-row-meta">' + esc(row.transferReference || "Transfer reference not available") + '</div>') +
      '</article>').join("") : '<div class="au-empty"><strong>No refund records</strong><p>Refund requests can be created from confirmed Aurelia UPI payments.</p></div>') +
    '</div></section>';
}

function renderControls() {
  const config = settings();
  const observer = state.observerStatus || {};
  const observerState = !observer.available ? "Not included in this distribution build; verify UPI credits manually." :
    observer.notificationAccessEnabled ? (observer.listenerConnected ? "Access enabled · listener connected" : "Access enabled · listener status unavailable") :
    "Optional notification access is not enabled";
  const observerTime = observer.lastConnectedAt ? "Last connected: " + new Date(observer.lastConnectedAt).toLocaleString() : "Optional; the workspace works without notification access.";
  return '<section class="au-page-heading"><div><span class="au-kicker">AURELIA UPI CONFIGURATION</span><h3>Controls and device status</h3><p>One receiving VPA. No gateway accounts, provider keys or external payment adapters.</p></div></section>' +
    '<div class="au-columns"><section class="au-panel"><span class="au-kicker">RECEIVING ACCOUNT</span><h3>' + esc(config.name || "Aurelia") + '</h3>' +
    '<div class="au-config-preview"><span>Configured Aurelia UPI ID</span><strong>' + esc(vpa() || "Not configured") + '</strong><small>Change this in Vault → Settings → Hotel identity.</small></div>' +
    '<button class="au-secondary au-wide" type="button" data-upi-action="copy-vpa">Copy UPI ID</button>' +
    '<div class="au-footnote">Currency is fixed to INR. The VPA is used to create direct UPI intents and amount-specific QR codes.</div></section>' +
    '<section class="au-panel"><span class="au-kicker">ANDROID OBSERVER</span><h3>Incoming notification evidence</h3>' +
    '<p class="au-copy">' + esc(observerState) + '</p><p class="au-muted">' + esc(observerTime) + '</p>' +
    (observer.available ? '<button class="au-secondary au-wide" type="button" data-upi-action="notification-settings">Enable / manage notification access</button>' :
      '<p class="au-muted">Notification matching is unavailable in this distribution build. Manual bank verification remains supported.</p>') +
    '<p class="au-muted">Payment announcement: Enabled · Android voice with in-app fallback.</p>' +
    '<div class="au-warning">Observer access is optional and sensitive. Aurelia reads allowlisted bank and UPI app notifications plus bank SMS previews from known bank sender IDs; personal SMS previews are discarded and no SMS inbox permission is requested. Matched folio alerts are announced aloud. Evidence is persisted only while the encrypted PMS store is unlocked.</div>' +
    '<div class="au-warning"><strong>AUTOMATIC SETTLEMENT: DISABLED BY DESIGN</strong><br>Notification text is not bank-authenticated proof. Alerts can be delayed, repeated, incomplete or misleading. Aurelia may identify a unique guest and prepare a review, but it will never mark a folio paid automatically from a notification or CSV. An operator must verify the credit in the receiving bank account, confirm the unique active folio and provide the bank UTR before posting. This prevents false credits; no ₹500 auto-settlement exception is enabled.</div>' +
    '</section></div>' +
    '<section class="au-panel"><div class="au-panel-head"><div><span class="au-kicker">STORAGE</span><h3>' + (repository.isNative ? "Encrypted local repository" : "Preview storage") + '</h3></div>' +
    badge(repository.isNative ? "NATIVE" : "PREVIEW") + '</div>' +
    '<p class="au-copy">' + (state.storageError ? esc(state.storageError) : repository.isNative ? "Sessions, payment events, refunds and audit entries use the SQLCipher-backed Aurelia PMS repository and transactional outbox." : "This browser preview uses volatile memory only. Install the Android app and unlock PMS storage before recording or confirming payments.") + '</p>' +
    '<div class="au-footnote">A QR scan, UPI app launch, customer claim, notification, UTR text or email cannot independently settle a payment.</div></section>';
}

async function createCollection(form) {
  const config = settings();
  const data = new FormData(form);
  const kind = String(data.get("kind") || "general");
  const vpaValue = normalizeVpa(vpa());
  let amountPaise = parseMoneyToPaise(data.get("amount"));
  let bookingId = data.get("bookingId") || null;
  let tableId = data.get("tableId") || null;
  let guestName = String(data.get("guestName") || "").trim();
  let guestPhone = String(data.get("guestPhone") || "").trim();
  let room = String(data.get("room") || "").trim();

  if (kind === "folio") {
    const booking = (context?.getBookings?.() || []).find(row => String(row.id) === String(bookingId));
    if (!booking) throw new Error("Select a valid guest folio.");
    if (amountPaise > booking.balancePaise) throw new Error("Collection amount exceeds the current folio balance.");
    guestName = guestName || booking.guestName;
    guestPhone = guestPhone || booking.guestPhone || "";
    room = room || booking.room;
  }
  if (kind === "restaurant") {
    const table = (context?.getTables?.() || []).find(row => String(row.id) === String(tableId));
    if (!table) throw new Error("Select a valid dining table.");
    if (amountPaise !== table.amountPaise) throw new Error("Dining bill changed. Refresh the table and create a new request.");
    guestName = guestName || table.guestName || "Dining guest";
  }

  const now = Date.now();
  const session = createPaymentSession({
    kind, bookingId, tableId, guestName, guestPhone, room, amountPaise, vpa: vpaValue,
    payeeName: config.name || "Aurelia",
    note: String(data.get("note") || "Aurelia UPI payment").trim()
  }, now);
  const before = [...state.sessions];
  const after = enqueueSession(before, session, { nowMs: now });
  await persistSessionChanges(before, after, "AURELIA_UPI_SESSION_QUEUED");
  state.sessions = after;
  const committedSession = after.find(row => row.id === session.id) || session;
  audit("Collection created", session.reference + " · " + formatPaise(amountPaise) + " · " + committedSession.status);
  state.draft = null;
  state.view = "overview";
  notify(committedSession.status === "ACTIVE" ? "Aurelia UPI request is active." : "Request added to the Aurelia UPI FIFO queue.");
  rerender();
}

async function importEvidence() {
  const text = document.getElementById("au-alert-text")?.value || "";
  const parsed = parseIncomingUpiNotification({ text, source: "MANUAL_IMPORT" });
  if (!parsed.ok) throw new Error("Alert not accepted: " + parsed.reason.replaceAll("_", " ") + ".");
  const evidence = parsed.evidence;
  const normalizedText = evidence.rawText.toLowerCase().replace(/\s+/g, " ").trim();
  evidence.fingerprint = [evidence.amountPaise, evidence.utr || "", normalizedText].join("|").slice(0, 4200);
  const duplicate = state.evidence.find(row => evidence.utr && row.utr &&
    String(row.utr).toUpperCase() === String(evidence.utr).toUpperCase());
  const sameFingerprint = state.evidence.find(row => row.fingerprint && row.fingerprint === evidence.fingerprint);
  const match = matchEvidenceToSessions(evidence, state.sessions);
  if (sameFingerprint || (duplicate && Number(duplicate.amountPaise) === evidence.amountPaise)) {
    evidence.matchDecision = "DUPLICATE";
    evidence.matchReason = "duplicate_evidence";
    evidence.suggestedSessionId = null;
    evidence.candidateSessionIds = [];
    evidence.status = "DUPLICATE";
  } else if (duplicate && Number(duplicate.amountPaise) !== evidence.amountPaise) {
    evidence.matchDecision = "CONFLICT";
    evidence.matchReason = "same_utr_different_amount";
    evidence.suggestedSessionId = null;
    evidence.candidateSessionIds = [];
    evidence.status = "CONFLICT";
  } else {
    evidence.matchDecision = match.decision;
    evidence.matchReason = match.reason;
    evidence.suggestedSessionId = match.suggestedSessionId || null;
    evidence.candidateSessionIds = match.candidates.map(row => row.id);
    evidence.status = match.decision;
  }
  await repository.saveEvidence(evidence);
  state.evidence.unshift(evidence);
  if (evidence.suggestedSessionId) {
    const session = state.sessions.find(row => row.id === evidence.suggestedSessionId);
    if (session && [SESSION_STATUS.ACTIVE, SESSION_STATUS.PROCESSING, SESSION_STATUS.EXPIRED, SESSION_STATUS.CANCELLED, SESSION_STATUS.OBSERVED].includes(session.status)) {
      const updated = transitionSession(session, SESSION_STATUS.REVIEW_REQUIRED, {
        observedEvidenceId: evidence.id
      });
      await repository.saveSession(updated, "AURELIA_UPI_EVIDENCE_MATCHED");
      state.sessions = state.sessions.map(row => row.id === updated.id ? updated : row);
    }
  }
  audit("Incoming evidence imported", (evidence.utr || "No UTR") + " · " + formatPaise(evidence.amountPaise));
  notify("Payment alert added for manual review. No settlement was made.");
  state.view = "review";
  rerender();
}

async function assignEvidence(id) {
  const evidence = state.evidence.find(row => row.id === id);
  if (!evidence) throw new Error("Payment evidence was not found.");
  const selectedId = document.getElementById("au-assign-" + id)?.value;
  const session = state.sessions.find(row => row.id === selectedId);
  if (!session) throw new Error("Select a collection request to assign this evidence.");
  if (Number(session.amountPaise) !== Number(evidence.amountPaise)) throw new Error("Evidence amount does not exactly match the selected collection.");
  if (!["ACTIVE", "PROCESSING", "EXPIRED", "CANCELLED", "REVIEW_REQUIRED"].includes(session.status)) throw new Error("Only active or late-payment sessions can be reviewed.");
  evidence.suggestedSessionId = session.id;
  evidence.matchDecision = "REVIEW_REQUIRED";
  evidence.matchReason = "operator_assigned_exact_amount";
  evidence.status = "REVIEW_REQUIRED";
  if (session.status !== SESSION_STATUS.REVIEW_REQUIRED) {
    const updated = transitionSession(session, SESSION_STATUS.REVIEW_REQUIRED, { observedEvidenceId: evidence.id });
    await repository.saveSession(updated, "AURELIA_UPI_EVIDENCE_MANUALLY_ASSIGNED");
    state.sessions = state.sessions.map(row => row.id === updated.id ? updated : row);
  }
  await repository.saveEvidence(evidence, "AURELIA_UPI_EVIDENCE_MANUALLY_ASSIGNED");
  audit("Evidence assigned for review", evidence.id + " → " + session.reference);
  rerender();
}

async function importStatementFile(file) {
  if (!file || !/\.csv$/i.test(file.name || "") && !/text\/csv/i.test(file.type || "")) {
    throw new Error("Select a bank statement CSV file.");
  }
  if (Number(file.size || 0) > 5 * 1024 * 1024) throw new Error("Bank statement CSV must be 5 MB or smaller.");
  const csvText = typeof file.text === "function" ? await file.text() : await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read the selected CSV file."));
    reader.readAsText(file);
  });
  const parsed = parseBankStatementCsv(csvText);
  if (!parsed.rows.length) throw new Error("No dated UPI credit rows with a valid amount and UTR were found.");
  let duplicates = 0, conflicts = 0, matched = 0;
  for (let index = 0; index < parsed.rows.length; index++) {
    const row = parsed.rows[index];
    const evidence = {
      ...row,
      id: "statement_" + (globalThis.crypto?.randomUUID?.() || (Date.now() + "_" + index)),
      sourcePackage: "LOCAL_BANK_STATEMENT_CSV",
      fingerprint: [row.amountPaise, row.utr || "", row.receivedAt, row.rawText].join("|").slice(0, 1200),
      status: "UNMATCHED",
      matchDecision: "UNMATCHED",
      candidateSessionIds: [],
      suggestedSessionId: null,
      createdAt: new Date().toISOString()
    };
    const duplicate = state.evidence.find(existing => existing.utr &&
      String(existing.utr).toUpperCase() === String(evidence.utr).toUpperCase());
    const sameFingerprint = state.evidence.find(existing => existing.fingerprint === evidence.fingerprint);
    const match = matchEvidenceToSessions(evidence, state.sessions);
    if (sameFingerprint || (duplicate && Number(duplicate.amountPaise) === evidence.amountPaise)) {
      evidence.status = evidence.matchDecision = "DUPLICATE";
      evidence.matchReason = "duplicate_evidence";
      duplicates++;
    } else if (duplicate && Number(duplicate.amountPaise) !== evidence.amountPaise) {
      evidence.status = evidence.matchDecision = "CONFLICT";
      evidence.matchReason = "same_utr_different_amount";
      conflicts++;
    } else {
      evidence.matchDecision = match.decision;
      evidence.matchReason = match.reason;
      evidence.suggestedSessionId = match.suggestedSessionId || null;
      evidence.candidateSessionIds = match.candidates.map(candidate => candidate.id);
      evidence.status = match.decision;
    }
    // Persist the evidence before blocking its collection session for review.
    await repository.saveEvidence(evidence, "AURELIA_UPI_BANK_STATEMENT_IMPORTED");
    state.evidence.unshift(evidence);
    if (evidence.suggestedSessionId) {
      matched++;
      const session = state.sessions.find(candidate => candidate.id === evidence.suggestedSessionId);
      if (session && [SESSION_STATUS.ACTIVE, SESSION_STATUS.PROCESSING, SESSION_STATUS.EXPIRED, SESSION_STATUS.CANCELLED, SESSION_STATUS.OBSERVED].includes(session.status)) {
        const updated = transitionSession(session, SESSION_STATUS.REVIEW_REQUIRED, { observedEvidenceId: evidence.id });
        await repository.saveSession(updated, "AURELIA_UPI_STATEMENT_MATCHED");
        state.sessions = state.sessions.map(candidate => candidate.id === updated.id ? updated : candidate);
      }
    }
  }
  audit("Bank statement CSV imported", parsed.rows.length + " UPI row(s) · " + duplicates + " duplicate(s) · " + conflicts + " conflict(s)");
  notify("Imported " + parsed.rows.length + " UPI statement row(s). " + matched + " matched for review; none were settled automatically.");
  state.view = "review";
  rerender();
}

async function importSignal(signal = {}) {
  const amountPaise = Number(signal.amountPaise);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new Error("Legacy UPI signal has an invalid amount.");
  const evidence = {
    id: "legacy_" + String(signal.id || globalThis.crypto?.randomUUID?.() || Date.now()).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100),
    source: "LEGACY_NOTIFICATION",
    sourcePackage: String(signal.source || "AURELIA_LEGACY_SIGNAL").slice(0, 160),
    amountPaise,
    currency: "INR",
    utr: String(signal.utr || "").trim().toUpperCase().slice(0, 30) || null,
    receivedAt: Number.isFinite(Date.parse(signal.receivedAt || "")) ? new Date(signal.receivedAt).toISOString() : new Date().toISOString(),
    rawText: String(signal.rawText || ("UPI payment received INR " + (amountPaise / 100).toFixed(2))).slice(0, 4000),
    status: "UNMATCHED"
  };
  const normalizedText = evidence.rawText.toLowerCase().replace(/\s+/g, " ").trim();
  evidence.fingerprint = [evidence.amountPaise, evidence.utr || "", normalizedText].join("|").slice(0, 4200);
  const duplicate = state.evidence.find(row => evidence.utr && row.utr && String(row.utr).toUpperCase() === evidence.utr);
  const sameFingerprint = state.evidence.find(row => row.fingerprint && row.fingerprint === evidence.fingerprint);
  const match = matchEvidenceToSessions(evidence, state.sessions);
  if (sameFingerprint || (duplicate && Number(duplicate.amountPaise) === amountPaise)) {
    evidence.matchDecision = "DUPLICATE"; evidence.matchReason = "duplicate_evidence"; evidence.status = "DUPLICATE";
  } else if (duplicate && Number(duplicate.amountPaise) !== amountPaise) {
    evidence.matchDecision = "CONFLICT"; evidence.matchReason = "same_utr_different_amount"; evidence.status = "CONFLICT";
  } else {
    evidence.matchDecision = match.decision; evidence.matchReason = match.reason;
    evidence.suggestedSessionId = match.suggestedSessionId || null;
    evidence.candidateSessionIds = match.candidates.map(row => row.id);
    evidence.status = match.decision;
  }
  await repository.saveEvidence(evidence, "AURELIA_UPI_LEGACY_SIGNAL_IMPORTED");
  state.evidence.unshift(evidence);
  if (evidence.suggestedSessionId) {
    const session = state.sessions.find(row => row.id === evidence.suggestedSessionId);
    if (session && [SESSION_STATUS.ACTIVE, SESSION_STATUS.PROCESSING, SESSION_STATUS.EXPIRED, SESSION_STATUS.CANCELLED].includes(session.status)) {
      const updated = transitionSession(session, SESSION_STATUS.REVIEW_REQUIRED, { observedEvidenceId: evidence.id });
      await repository.saveSession(updated, "AURELIA_UPI_LEGACY_SIGNAL_MATCHED");
      state.sessions = state.sessions.map(row => row.id === updated.id ? updated : row);
    }
  }
  audit("Legacy payment signal imported for review", evidence.utr || evidence.id);
  state.view = "review";
  context?.go?.("upi");
  rerender();
  return evidence;
}


async function undoFolioSettlement(paymentId) {
  const payment = state.payments.find(row => row.id === paymentId);
  if (!payment || !["APPLIED_TO_PMS", "REVERSED"].includes(payment.status) || !payment.evidenceId) {
    throw new Error("Only a notification folio posting can be reversed.");
  }
  if (!repository.isNative) throw new Error("Unlock encrypted PMS storage before reversing a folio posting.");
  if (payment.status !== "REVERSED" && !window.confirm("Undo restores the folio balance only; it does not refund or reverse the actual bank transaction.")) return;
  await context.undoNotificationFolioPayment(String(payment.bookingId), String(payment.evidenceId));
  payment.status = "REVERSED";
  payment.reversedAt = payment.reversedAt || new Date().toISOString();
  payment.reversedBy = "LOCAL_OPERATOR";
  await repository.savePayment(payment, "AURELIA_UPI_NOTIFICATION_FOLIO_SETTLEMENT_REVERSED");
  state.payments = state.payments.map(row => row.id === paymentId ? payment : row);
  audit("UPI folio ledger posting reversed", payment.guestName + " · " + formatPaise(payment.amountPaise) + " · bank transaction unchanged");
  await refreshData();
  rerender();
}

async function confirmFolioEvidence(id) {
  const evidence = state.evidence.find(row => row.id === id);
  if (!evidence?.bookingId || !evidence.senderName) throw new Error("This alert has no verified sender name and unique active-folio match.");
  if ([evidence.status, evidence.matchDecision].some(value => ["CONFIRMED", "REJECTED", "DUPLICATE", "CONFLICT"].includes(value))) {
    throw new Error("This payment notification has already been reviewed.");
  }
  if (document.getElementById("au-verify-" + id)?.checked !== true) {
    throw new Error("Confirm that you checked the credit in the receiving bank account.");
  }
  if (!repository.isNative) throw new Error("Unlock native encrypted PMS storage before posting a payment.");
  const amountPaise = Number(evidence.amountPaise);
  const utr = String(document.getElementById("au-utr-" + id)?.value || evidence.utr || "").trim().toUpperCase();
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new Error("The detected payment amount is invalid.");
  if (!/^[A-Z0-9]{8,30}$/.test(utr)) throw new Error("A valid bank UTR / RRN is required to prevent duplicate settlement.");
  if (state.payments.some(row => row.evidenceId !== id && String(row.transactionReference || "").toUpperCase() === utr)) {
    throw new Error("This UTR is already linked to another payment, including reversed or pending records.");
  }
  if (state.evidence.some(row => row.id !== id && String(row.utr || "").toUpperCase() === utr &&
      ![row.status, row.matchDecision].includes("DUPLICATE"))) {
    throw new Error("This UTR already exists in another non-duplicate evidence record.");
  }

  const paymentId = "notification_payment_" + id;
  const existing = state.payments.find(row => row.id === paymentId);
  if (existing && (String(existing.bookingId) !== String(evidence.bookingId) || Number(existing.amountPaise) !== amountPaise ||
      (existing.transactionReference && String(existing.transactionReference).toUpperCase() !== utr))) {
    throw new Error("A prior interrupted payment attempt has different immutable details. Stop and reconcile it; do not overwrite it.");
  }
  if (existing?.status === "REVERSED") throw new Error("This notification payment was reversed in the PMS ledger and cannot be posted again.");

  const alreadyInFolio = context?.hasNotificationFolioPayment?.(String(evidence.bookingId), id, amountPaise, utr) === true;
  if (alreadyInFolio && !existing) throw new Error("A folio payment exists without its durable pending record. Stop for manual reconciliation.");
  if (existing?.status === "APPLIED_TO_PMS" && !alreadyInFolio) {
    throw new Error("The payment record says applied, but the matching PMS ledger entry is missing. Stop for manual reconciliation.");
  }
  let folio;
  if (alreadyInFolio) {
    folio = { id: evidence.bookingId, guestName: existing.guestName, room: existing.room || "" };
  } else {
    const activeFolios = (context?.getBookings?.() || []).filter(row => row?.id && Number.isSafeInteger(Number(row.balancePaise)) && Number(row.balancePaise) > 0);
    const liveMatch = matchEvidenceToFolios(evidence, activeFolios);
    if (liveMatch.decision !== "FOLIO_MATCHED_PENDING" || String(liveMatch.folio?.id) !== String(evidence.bookingId)) {
      throw new Error("The sender does not resolve to exactly one current active folio. Refresh and allocate manually; no payment was posted.");
    }
    folio = liveMatch.folio;
    if (existing && (String(existing.guestName || "") !== String(folio.guestName || "") || String(existing.room || "") !== String(folio.room || ""))) {
      throw new Error("The active folio identity changed since this payment was prepared. Manual reconciliation is required.");
    }
    if (amountPaise > Number(folio.balancePaise)) throw new Error("The detected payment exceeds the current folio balance.");
  }
  if (existing && !["PENDING_VERIFICATION", "APPLIED_TO_PMS"].includes(existing.status)) {
    throw new Error("This notification payment is in an unsupported state and requires manual reconciliation.");
  }
  const payment = {
    ...(existing || {}), id: paymentId, evidenceId: id, bookingId: String(folio.id),
    guestName: folio.guestName, room: folio.room || "", amountPaise,
    currency: "INR", rail: "AURELIA_UPI",
    status: alreadyInFolio && existing?.status === "APPLIED_TO_PMS" ? "APPLIED_TO_PMS" : "PENDING_VERIFICATION",
    transactionReference: utr, senderVpa: evidence.senderVpa || null,
    manualVerified: true, confirmedAt: existing?.confirmedAt || new Date().toISOString(),
    postingStartedAt: existing?.postingStartedAt || new Date().toISOString()
  };

  // Durable saga: write the idempotency key and immutable transaction details first.
  // If the app stops after the PMS write, the same evidence can safely resume this exact posting.
  if (!alreadyInFolio || existing?.status !== "APPLIED_TO_PMS") {
    await repository.savePayment(payment, "AURELIA_UPI_NOTIFICATION_FOLIO_PAYMENT_PENDING");
  }
  state.payments = existing ? state.payments.map(row => row.id === paymentId ? payment : row) : [payment, ...state.payments];
  await context.applyNotificationFolioPayment(String(folio.id), amountPaise, utr, id);

  payment.status = "APPLIED_TO_PMS";
  payment.postedAt = new Date().toISOString();
  await repository.savePayment(payment, "AURELIA_UPI_NOTIFICATION_FOLIO_PAYMENT_APPLIED");
  state.payments = state.payments.map(row => row.id === paymentId ? payment : row);
  evidence.status = "CONFIRMED";
  evidence.matchDecision = "CONFIRMED";
  evidence.reviewedAt = new Date().toISOString();
  evidence.reviewedBy = "LOCAL_OPERATOR";
  evidence.transactionReference = utr;
  if (evidence.native) await repository.updateNativeNotificationEvidence(evidence.id, "CONFIRMED", "Operator-verified bank credit posted to active folio");
  await repository.saveEvidence(evidence, "AURELIA_UPI_NOTIFICATION_FOLIO_VERIFIED");
  audit("Incoming notification payment posted to folio", folio.guestName + " · Room " + folio.room + " · " + formatPaise(amountPaise));
  rerender();
}


async function confirmEvidence(id) {
  const evidence = state.evidence.find(row => row.id === id);
  if (!evidence) throw new Error("Payment evidence was not found.");
  const session = state.sessions.find(row => row.id === evidence.suggestedSessionId);
  if (!session) throw new Error("This alert has no unique collection session. Manual folio allocation is required.");
  const terminalEvidenceStates = ["DUPLICATE", "CONFLICT", "REJECTED", "CONFIRMED"];
  if ([evidence.status, evidence.matchDecision].some(value => terminalEvidenceStates.includes(value))) {
    throw new Error("This evidence has already been reviewed and cannot settle another collection.");
  }
  if (!Number.isSafeInteger(Number(evidence.amountPaise)) ||
      Number(evidence.amountPaise) !== Number(session.amountPaise)) {
    throw new Error("Evidence amount does not exactly match the selected Aurelia UPI collection.");
  }
  const verified = document.getElementById("au-verify-" + id)?.checked === true;
  if (!verified) throw new Error("Confirm that you checked the credit in the receiving bank account.");
  if (!repository.isNative) throw new Error("Preview mode cannot confirm or post payments. Unlock the Android PMS storage first.");
  const utr = String(document.getElementById("au-utr-" + id)?.value || evidence.utr || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{8,30}$/.test(utr)) throw new Error("A valid bank UTR / RRN is required to prevent duplicate settlement.");
  if (state.payments.some(row => row.sessionId !== session.id && String(row.transactionReference || "").toUpperCase() === utr)) {
    throw new Error("This UTR is already linked to another Aurelia UPI payment, including pending or reversed records.");
  }
  if (state.evidence.some(row => row.id !== evidence.id && String(row.utr || "").toUpperCase() === utr &&
      ![row.status, row.matchDecision].includes("DUPLICATE"))) {
    throw new Error("This UTR is already linked to another non-duplicate evidence record.");
  }
  if (!["ACTIVE", "PROCESSING", "OBSERVED", "REVIEW_REQUIRED", "EXPIRED", "CANCELLED", "CONFIRMED"].includes(session.status)) {
    throw new Error("This collection is not eligible for payment reconciliation.");
  }

  const existingPayment = state.payments.find(row => row.sessionId === session.id);
  if (existingPayment && (String(existingPayment.bookingId || "") !== String(session.bookingId || "") ||
      String(existingPayment.tableId || "") !== String(session.tableId || "") ||
      Number(existingPayment.amountPaise) !== Number(session.amountPaise))) {
    throw new Error("The existing payment record conflicts with this collection's immutable folio, table or amount.");
  }
  if (existingPayment?.transactionReference && String(existingPayment.transactionReference).toUpperCase() !== utr) {
    throw new Error("This collection already has a different bank UTR. Reconcile the existing payment; do not replace its reference.");
  }
  if (existingPayment?.status === "REVERSED") throw new Error("This collection payment was reversed and cannot be posted again.");
  const alreadyApplied = ["CONFIRMED", "APPLIED_TO_PMS"].includes(existingPayment?.status);
  const now = new Date().toISOString();
  const alreadyConfirmed = session.status === SESSION_STATUS.CONFIRMED;

  // Persist the review lock first. This keeps the FIFO slot occupied while a
  // verified payment is being applied to the PMS ledger.
  const reviewSession = alreadyConfirmed || session.status === SESSION_STATUS.REVIEW_REQUIRED
    ? session
    : transitionSession(session, SESSION_STATUS.REVIEW_REQUIRED, { observedEvidenceId: id });
  if (!alreadyConfirmed && reviewSession !== session) {
    await repository.saveSession(reviewSession, "AURELIA_UPI_PAYMENT_REVIEW_LOCKED");
    state.sessions = state.sessions.map(row => row.id === reviewSession.id ? reviewSession : row);
  }

  const payment = {
    ...(existingPayment || {}),
    id: existingPayment?.id || "payment_" + session.id,
    sessionId: session.id,
    evidenceId: evidence.id,
    bookingId: session.bookingId,
    tableId: session.tableId,
    kind: session.kind,
    amountPaise: session.amountPaise,
    currency: "INR",
    rail: "AURELIA_UPI",
    status: alreadyApplied ? existingPayment.status : "CONFIRMED_PENDING_PMS",
    transactionReference: utr || existingPayment?.transactionReference || null,
    confirmedAt: existingPayment?.confirmedAt || now,
    confirmedBy: "LOCAL_OPERATOR",
    manualVerified: true
  };
  await repository.savePayment(payment, "AURELIA_UPI_PAYMENT_VERIFIED_PENDING_PMS");
  state.payments = existingPayment
    ? state.payments.map(row => row.id === payment.id ? payment : row)
    : [payment, ...state.payments];

  const confirmedSession = alreadyConfirmed ? session : transitionSession(reviewSession, SESSION_STATUS.CONFIRMED, {
    manualVerified: true,
    confirmedBy: "LOCAL_OPERATOR",
    confirmedAt: now,
    transactionReference: utr || null
  });

  try {
    if (!alreadyApplied) {
      if (session.kind === "folio" && session.bookingId) {
        if (typeof context?.applyFolioPayment !== "function") throw new Error("Aurelia folio posting bridge is unavailable.");
        await context.applyFolioPayment(session, utr);
        payment.status = "APPLIED_TO_PMS";
      } else if (session.kind === "restaurant" && session.tableId) {
        if (typeof context?.applyRestaurantPayment !== "function") throw new Error("Aurelia dining posting bridge is unavailable.");
        await context.applyRestaurantPayment(session, utr);
        payment.status = "APPLIED_TO_PMS";
      } else {
        payment.status = "CONFIRMED";
      }
    }

    // The bank-confirmed session is finalized only after the PMS post succeeds.
    // If this write fails, the pending payment remains retryable and the review
    // state continues to reserve the queue slot.
    if (!alreadyConfirmed) {
      await repository.saveSession(confirmedSession, "AURELIA_UPI_PAYMENT_MANUALLY_CONFIRMED");
      state.sessions = state.sessions.map(row => row.id === confirmedSession.id ? confirmedSession : row);
    }
    await repository.savePayment(payment, "AURELIA_UPI_PAYMENT_APPLIED");
  } catch (error) {
    if (!alreadyApplied) payment.status = "CONFIRMED_PENDING_PMS";
    await repository.savePayment(payment, "AURELIA_UPI_PMS_APPLY_FAILED").catch(() => {});
    state.payments = state.payments.map(row => row.id === payment.id ? payment : row);
    throw new Error("Bank credit verified and recorded, but PMS posting/finalization needs retry: " + (error?.message || "unknown error"));
  }

  state.payments = state.payments.map(row => row.id === payment.id ? payment : row);
  evidence.status = "CONFIRMED";
  evidence.matchDecision = "CONFIRMED";
  evidence.reviewedAt = now;
  evidence.reviewedBy = "LOCAL_OPERATOR";
  evidence.transactionReference = utr || null;
  if (evidence.native) await repository.updateNativeNotificationEvidence(evidence.id, "CONFIRMED", "Verified by local operator");
  await repository.saveEvidence(evidence, "AURELIA_UPI_EVIDENCE_REVIEWED");
  for (const sibling of state.evidence.filter(row => row.id !== evidence.id && row.suggestedSessionId === session.id &&
    !["CONFIRMED", "REJECTED", "DUPLICATE", "CONFLICT"].includes(row.status))) {
    sibling.status = "DUPLICATE";
    sibling.matchDecision = "DUPLICATE";
    sibling.matchReason = "collection_already_settled";
    if (sibling.native) await repository.updateNativeNotificationEvidence(sibling.id, "DUPLICATE", "Aurelia UPI collection already settled");
    await repository.saveEvidence(sibling, "AURELIA_UPI_DUPLICATE_EVIDENCE_LINKED");
  }
  state.sessions = state.sessions.map(row => row.id === confirmedSession.id ? confirmedSession : row);
  state.evidence = state.evidence.map(row => row.id === evidence.id ? evidence : row);
  state.payments = state.payments.map(row => row.id === payment.id ? payment : row);
  audit("Payment verified", session.reference + " · " + formatPaise(session.amountPaise));
  const promoted = promoteNextSession(state.sessions, session.vpa);
  if (promoted.promoted) {
    await persistSessionChanges(state.sessions, promoted.sessions, "AURELIA_UPI_QUEUE_PROMOTED");
    state.sessions = promoted.sessions;
  }
  notify("Aurelia UPI payment verified and posted.");
  state.view = "overview";
  rerender();
}

async function retryPendingPosting(sessionId) {
  const session = state.sessions.find(row => row.id === sessionId);
  const payment = state.payments.find(row => row.sessionId === sessionId && row.status === "CONFIRMED_PENDING_PMS");
  if (!session || !payment || payment.manualVerified !== true) {
    throw new Error("No manually verified Aurelia UPI payment is waiting for PMS posting.");
  }
  if (!repository.isNative) throw new Error("Unlock encrypted Android PMS storage before retrying posting.");

  let reviewSession = session;
  if (session.status !== SESSION_STATUS.CONFIRMED && session.status !== SESSION_STATUS.REVIEW_REQUIRED) {
    reviewSession = transitionSession(session, SESSION_STATUS.REVIEW_REQUIRED, {
      observedEvidenceId: payment.evidenceId || session.observedEvidenceId || null
    });
    await repository.saveSession(reviewSession, "AURELIA_UPI_PAYMENT_REVIEW_RECOVERED");
    state.sessions = state.sessions.map(row => row.id === reviewSession.id ? reviewSession : row);
  }

  if (session.kind === "folio" && session.bookingId) {
    if (typeof context?.applyFolioPayment !== "function") throw new Error("Aurelia folio posting bridge is unavailable.");
    await context.applyFolioPayment(session, payment.transactionReference || "");
  } else if (session.kind === "restaurant" && session.tableId) {
    if (typeof context?.applyRestaurantPayment !== "function") throw new Error("Aurelia dining posting bridge is unavailable.");
    await context.applyRestaurantPayment(session, payment.transactionReference || "");
  }

  if (reviewSession.status !== SESSION_STATUS.CONFIRMED) {
    const confirmed = transitionSession(reviewSession, SESSION_STATUS.CONFIRMED, {
      manualVerified: true,
      confirmedBy: payment.confirmedBy || "LOCAL_OPERATOR",
      confirmedAt: payment.confirmedAt || new Date().toISOString(),
      transactionReference: payment.transactionReference || null
    });
    await repository.saveSession(confirmed, "AURELIA_UPI_PAYMENT_CONFIRMATION_RECOVERED");
    state.sessions = state.sessions.map(row => row.id === confirmed.id ? confirmed : row);
  }

  payment.status = session.kind === "general" ? "CONFIRMED" :
    (session.kind === "folio" || session.kind === "restaurant" ? "APPLIED_TO_PMS" : "CONFIRMED");
  await repository.savePayment(payment, "AURELIA_UPI_PMS_POSTING_RETRIED");
  state.payments = state.payments.map(row => row.id === payment.id ? payment : row);

  audit("PMS posting recovered", session.reference);
  const promoted = promoteNextSession(state.sessions, session.vpa);
  if (promoted.promoted) {
    await persistSessionChanges(state.sessions, promoted.sessions, "AURELIA_UPI_QUEUE_PROMOTED");
    state.sessions = promoted.sessions;
  }
  notify("The verified Aurelia UPI payment is now posted to the PMS ledger.");
  rerender();
}

async function rejectEvidence(id) {
  const evidence = state.evidence.find(row => row.id === id);
  if (!evidence) return;
  const linkedPayment = state.payments.find(row => row.evidenceId === id);
  if (linkedPayment && ["PENDING_VERIFICATION", "CONFIRMED_PENDING_PMS", "APPLIED_TO_PMS"].includes(linkedPayment.status)) {
    const hasLedgerEntry = linkedPayment.status === "PENDING_VERIFICATION" && linkedPayment.manualVerified !== true &&
      linkedPayment.transactionReference &&
      context?.hasNotificationFolioPayment?.(String(linkedPayment.bookingId), id, Number(linkedPayment.amountPaise), String(linkedPayment.transactionReference)) === true;
    if (linkedPayment.status !== "PENDING_VERIFICATION" || linkedPayment.manualVerified === true || hasLedgerEntry) {
      throw new Error("This evidence has a verified or applied payment posting. Reconcile or reverse that ledger entry before rejecting the evidence.");
    }
    const rejectedPayment = {
      ...linkedPayment, status: "REJECTED", rejectedAt: new Date().toISOString(),
      rejectionReason: "Operator rejected unmatched or incorrectly matched notification evidence",
      rejectedBy: "LOCAL_OPERATOR"
    };
    await repository.savePayment(rejectedPayment, "AURELIA_UPI_NOTIFICATION_PAYMENT_REJECTED");
    state.payments = state.payments.map(row => row.id === linkedPayment.id ? rejectedPayment : row);
  }
  evidence.status = "REJECTED";
  evidence.matchDecision = "REJECTED";
  if (evidence.native) await repository.updateNativeNotificationEvidence(id, "REJECTED", "Rejected by local operator");
  await repository.saveEvidence(evidence, "AURELIA_UPI_EVIDENCE_REJECTED");
  const session = state.sessions.find(row => row.id === evidence.suggestedSessionId);
  if (session && [SESSION_STATUS.REVIEW_REQUIRED, SESSION_STATUS.PROCESSING].includes(session.status)) {
    const reviewSession = session.status === SESSION_STATUS.PROCESSING
      ? transitionSession(session, SESSION_STATUS.REVIEW_REQUIRED, { rejectionReviewedAt: new Date().toISOString() })
      : session;
    const rejected = transitionSession(reviewSession, SESSION_STATUS.REJECTED, { rejectedAt: new Date().toISOString() });
    await repository.saveSession(rejected, "AURELIA_UPI_SESSION_REJECTED");
    state.sessions = state.sessions.map(row => row.id === rejected.id ? rejected : row);
    const promoted = promoteNextSession(state.sessions, session.vpa);
    if (promoted.promoted) {
      await persistSessionChanges(state.sessions, promoted.sessions, "AURELIA_UPI_QUEUE_PROMOTED");
      state.sessions = promoted.sessions;
    }
  }
  audit("Evidence rejected", evidence.utr || evidence.id);
  await refreshData();
  state.view = "review";
  rerender();
}

async function markCustomerReportedPaid(id) {
  const session = state.sessions.find(row => row.id === id);
  if (!session || session.status !== SESSION_STATUS.ACTIVE) throw new Error("Only the active request can be marked as customer-reported paid.");
  const nowMs = Date.now();
  const updated = markCustomerPaid(session, nowMs, AURELIA_UPI_POLICY.verificationWindowMs);
  const existingClaim = state.evidence.find(row => row.id === "claim_" + session.id);
  const claim = existingClaim || {
    id: "claim_" + session.id,
    source: "CUSTOMER_CLAIM",
    sourcePackage: "AURELIA_PMS",
    amountPaise: session.amountPaise,
    currency: "INR",
    utr: null,
    receivedAt: new Date(nowMs).toISOString(),
    rawText: "Customer reported that the UPI payment was sent. This is a claim only, not bank confirmation.",
    status: "REVIEW_REQUIRED",
    matchDecision: "REVIEW_REQUIRED",
    matchReason: "customer_claim_only",
    suggestedSessionId: session.id
  };
  await repository.saveSession(updated, "AURELIA_UPI_CUSTOMER_MARKED_PAID");
  if (!existingClaim) await repository.saveEvidence(claim, "AURELIA_UPI_CUSTOMER_CLAIM_RECORDED");
  state.sessions = state.sessions.map(row => row.id === updated.id ? updated : row);
  if (!existingClaim) state.evidence.unshift(claim);
  audit("Customer reported payment sent", session.reference + " · awaiting bank verification");
  notify("Customer claim recorded. Check the receiving bank account; no payment has been settled.");
  rerender();
}

async function cancelSession(id) {
  const session = state.sessions.find(row => row.id === id);
  if (!session || !["CREATED", "QUEUED", "ACTIVE"].includes(session.status)) return;
  const cancelled = transitionSession(session, SESSION_STATUS.CANCELLED, { cancelledAt: new Date().toISOString() });
  await repository.saveSession(cancelled, "AURELIA_UPI_SESSION_CANCELLED");
  state.sessions = state.sessions.map(row => row.id === id ? cancelled : row);
  if (session.status === "ACTIVE") {
    const promoted = promoteNextSession(state.sessions, session.vpa);
    if (promoted.promoted) {
      await persistSessionChanges(state.sessions, promoted.sessions, "AURELIA_UPI_QUEUE_PROMOTED");
      state.sessions = promoted.sessions;
    }
  }
  audit("Collection cancelled", session.reference);
  rerender();
}

async function completeRefund(id) {
  const refund = state.refunds.find(row => row.id === id);
  if (!refund) throw new Error("Refund record was not found.");
  const verified = document.getElementById("au-refund-verify-" + id)?.checked === true;
  const transferReference = String(document.getElementById("au-refund-utr-" + id)?.value || "").trim().toUpperCase();
  if (transferReference && state.refunds.some(row => row.id !== id &&
      String(row.transferReference || "").toUpperCase() === transferReference)) {
    throw new Error("This refund transfer UTR is already recorded against another refund.");
  }
  const completed = completeRefundRecord(refund, { transferReference, manualVerified: verified });
  await repository.saveRefund(completed, "AURELIA_UPI_REFUND_TRANSFER_RECORDED");
  state.refunds = state.refunds.map(row => row.id === id ? completed : row);
  audit("Refund transfer recorded", refund.paymentId + " · " + transferReference);
  notify("Refund transfer recorded with its bank reference. Aurelia did not initiate the transfer.");
  rerender();
}

async function createRefund(id) {
  const payment = state.payments.find(row => row.id === id && ["CONFIRMED", "APPLIED_TO_PMS"].includes(row.status));
  if (!payment) throw new Error("Only a confirmed Aurelia UPI payment can be refunded.");
  const amount = parseMoneyToPaise(document.getElementById("au-refund-amount")?.value || "");
  const reason = String(document.getElementById("au-refund-reason")?.value || "").trim();
  const alreadyRefundedPaise = state.refunds
    .filter(row => row.paymentId === payment.id)
    .reduce((sum, row) => sum + Number(row.amountPaise || 0), 0);
  const refund = createRefundRecord({
    paymentId: payment.id,
    amountPaise: amount,
    capturedPaise: payment.amountPaise,
    alreadyRefundedPaise,
    reason
  });
  await repository.saveRefund(refund);
  state.refunds.unshift(refund);
  audit("Refund requested", refund.id + " · " + formatPaise(amount) + " · manual bank transfer required");
  notify("Refund request recorded. Complete the transfer in your bank app and record its reference.");
  state.view = "refunds";
  rerender();
}

function renderRefundControls() {
  const payments = state.payments.filter(row => ["CONFIRMED", "APPLIED_TO_PMS"].includes(row.status));
  if (!payments.length) return "";
  return '<section class="au-panel"><span class="au-kicker">MANUAL REFUND REGISTER</span><h3>Record a refund request</h3>' +
    '<label><span>Confirmed payment</span><select id="au-refund-payment">' + payments.map(row => '<option value="' + esc(row.id) + '">' + esc(row.id) + ' · ' + esc(formatPaise(row.amountPaise)) + '</option>').join("") + '</select></label>' +
    '<label><span>Refund amount (INR)</span><input id="au-refund-amount" inputmode="decimal" placeholder="0.00"></label>' +
    '<label><span>Reason</span><input id="au-refund-reason" maxlength="240" placeholder="Reason for refund"></label>' +
    '<button class="au-secondary" type="button" data-upi-action="refund">Record manual refund request</button></section>';
}

function renderRefundsWithForm() {
  return renderRefunds() + renderRefundControls();
}

function renderQrNodes(root = document) {
  const QRCode = globalThis.QRCode;
  if (!QRCode?.toDataURL) return;
  root.querySelectorAll("[data-aurelia-upi-qr]").forEach(node => {
    if (node.dataset.qrRendered === "1") return;
    const payload = node.dataset.upiPayload || "";
    if (!payload) return;
    node.dataset.qrRendered = "1";
    QRCode.toString(payload, {
      type: "svg", width: 256, margin: 1, errorCorrectionLevel: "M",
      color: { dark: "#0d2a1d", light: "#ffffff" }
    })
      .then(svg => { if (node.isConnected) node.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); })
      .catch(() => { node.dataset.qrRendered = "0"; node.alt = "QR generation failed. Use the UPI app link."; });
  });
}

function render(ctx) {
  context = ctx || context || globalThis.AureliaPmsContext;
  ensureLoaded();
  return renderView();
}

function renderView() {
  const mode = repository.isNative ? "Encrypted device" : "Preview only";
  let body;
  switch (state.view) {
    case "collect": body = renderCollect(); break;
    case "activity": body = renderActivity(); break;
    case "review": body = renderReview(); break;
    case "refunds": body = renderRefundsWithForm(); break;
    case "controls": body = renderControls(); break;
    default: body = renderOverview();
  }
  return '<div class="au-shell"><header class="au-header"><div class="au-brand"><span class="au-monogram">A</span><div><span class="au-kicker">AURELIA PAYMENT DESK</span><h2>Aurelia UPI</h2></div></div><div class="au-header-right"><span class="au-mode">' + esc(mode) + '</span><span class="au-rail">DIRECT · INR</span></div></header>' + renderTabs() +
    (state.storageError ? '<div class="au-storage-warning" role="status">' + esc(state.storageError) + '</div>' : "") + body + '</div>';
}

function normalizeWhatsAppNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
}

async function shareSessionOnWhatsApp(sessionId) {
  const session = state.sessions.find(row => row.id === sessionId);
  if (!session || session.status !== SESSION_STATUS.ACTIVE || !session.upiUri) {
    throw new Error("Only an active Aurelia UPI request can be shared with the guest.");
  }
  const phone = normalizeWhatsAppNumber(session.guestPhone);
  const message = [
    "Aurelia PMS · Aurelia UPI payment request",
    "Guest: " + (session.guestName || "Guest"),
    "Folio: " + (session.note || session.reference),
    "Exact amount due: " + formatPaise(session.amountPaise),
    "UPI payment link: " + session.upiUri,
    "Tap this link on your phone, choose your preferred UPI app, and approve the exact amount.",
    "Payment is confirmed only after the receiving bank credit is verified."
  ].join("\n");
  if (!phone) {
    if (typeof navigator !== "undefined" && navigator.share) {
      await navigator.share({ title: "Aurelia PMS · Aurelia UPI", text: message });
      return;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(message);
      notify("Payment message copied. Add the guest's WhatsApp number and send it.");
      return;
    }
    throw new Error("Add the guest's WhatsApp number in the guest profile.");
  }
  const url = "https://wa.me/" + phone + "?text=" + encodeURIComponent(message);
  const opened = await context?.launchExternalUrl?.(url);
  if (!opened && typeof window !== "undefined") window.location.assign(url);
}

async function copySessionPaymentLink(sessionId) {
  const session = state.sessions.find(row => row.id === sessionId);
  if (!session || session.status !== SESSION_STATUS.ACTIVE || !session.upiUri) {
    throw new Error("Only an active Aurelia UPI request can be copied.");
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(session.upiUri);
  } else {
    const field = document.createElement("textarea");
    field.value = session.upiUri;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand?.("copy") === true;
    field.remove();
    if (!copied) throw new Error("Clipboard access is unavailable. Share the QR or use WhatsApp.");
  }
  notify("UPI payment link copied. Send it to the guest; the guest pays on their own phone.");
}

function onActionClick(event) {
  const view = event.target.closest("[data-upi-view]");
  if (view) {
    event.preventDefault();
    setView(view.dataset.upiView);
    return;
  }
  const button = event.target.closest("[data-upi-action]");
  if (!button) return;
  event.preventDefault();
  const action = button.dataset.upiAction;
  const id = button.dataset.id;
  const run = async () => {
    if (action === "refresh") { await refreshData(); rerender(); return; }
    if (action === "copy-vpa") {
      const value = vpa();
      if (!value) throw new Error("Configure the Aurelia UPI ID in Settings first.");
      await navigator.clipboard.writeText(value);
      notify("Aurelia UPI ID copied.");
      return;
    }
    if (action === "notification-settings") {
      if (!state.observerStatus?.available) {
        notify("Notification matching is not included in this distribution build. Verify the bank credit manually.");
        return;
      }
      const ok = await context?.openNotificationSettings?.();
      if (!ok) notify("Open Android Settings → Special app access → Notification access → Aurelia PMS.");
      return;
    }
    if (action === "collect-folio") {
      const row = (context?.getBookings?.() || []).find(item => String(item.id) === String(id));
      if (!row) throw new Error("The guest folio is no longer open.");
      openCollection({ kind: "folio", bookingId: row.id, guestName: row.guestName, guestPhone: row.guestPhone, room: row.room, amountPaise: row.balancePaise, note: "Guest folio · Room " + row.room });
      return;
    }
    if (action === "collect-dining") {
      const row = (context?.getTables?.() || []).find(item => String(item.id) === String(id));
      if (!row) throw new Error("The dining ticket is no longer open.");
      openCollection({ kind: "restaurant", tableId: row.id, guestName: row.guestName, guestPhone: row.phone, amountPaise: row.amountPaise, note: "Dining table " + row.id });
      return;
    }
    if (action === "cash-folio") {
      const ok = await context?.openCashFolioPayment?.(id);
      if (!ok) throw new Error("Could not open the guest cash collection panel.");
      return;
    }
    if (action === "cash-dining") {
      const ok = await context?.openCashDiningPayment?.(id);
      if (!ok) throw new Error("Could not open the dining cash collection panel.");
      return;
    }
    if (action === "copy-link") { await copySessionPaymentLink(id); return; }
    if (action === "whatsapp") { await shareSessionOnWhatsApp(id); return; }
    if (action === "customer-paid") { await markCustomerReportedPaid(id); return; }
    if (action === "cancel") { await cancelSession(id); return; }
    if (action === "import-evidence") { await importEvidence(); return; }
    if (action === "assign") { await assignEvidence(id); return; }
    if (action === "confirm") { await confirmEvidence(id); return; }
    if (action === "confirm-folio") { await confirmFolioEvidence(id); return; }
    if (action === "undo-folio-settlement") { await undoFolioSettlement(id); return; }
    if (action === "reject") { await rejectEvidence(id); return; }
    if (action === "refund") {
      const paymentId = document.getElementById("au-refund-payment")?.value;
      await createRefund(paymentId);
      return;
    }
    if (action === "complete-refund") { await completeRefund(id); return; }
    if (action === "retry-posting") { await retryPendingPosting(id); return; }
  };
  const lockKey = action + ":" + String(id || "");
  if (actionLocks.has(lockKey)) return;
  actionLocks.add(lockKey);
  button.disabled = true;
  run().catch(error => notify(error?.message || "Aurelia UPI action failed."))
    .finally(() => {
      actionLocks.delete(lockKey);
      if (button.isConnected) button.disabled = false;
    });
}

function onSubmit(event) {
  if (event.target?.id !== "au-collect-form") return;
  event.preventDefault();
  if (collectionInFlight) return;
  collectionInFlight = true;
  const submit = event.target.querySelector('[type="submit"]');
  if (submit) submit.disabled = true;
  createCollection(event.target)
    .catch(error => notify(error?.message || "Could not create Aurelia UPI request."))
    .finally(() => {
      collectionInFlight = false;
      if (submit?.isConnected) submit.disabled = false;
    });
}

function onKindChange(event) {
  if (event.target?.id !== "au-kind") return;
  const kind = event.target.value;
  const booking = document.getElementById("au-booking-wrap");
  const table = document.getElementById("au-table-wrap");
  if (booking) booking.hidden = kind !== "folio";
  if (table) table.hidden = kind !== "restaurant";
}

function onBookingChange(event) {
  if (event.target?.id !== "au-booking") return;
  const booking = (context?.getBookings?.() || []).find(row => String(row.id) === String(event.target.value));
  const amount = document.getElementById("au-amount");
  const guest = document.querySelector('#au-collect-form [name="guestName"]');
  const room = document.querySelector('#au-collect-form [name="room"]');
  const phone = document.querySelector('#au-collect-form [name="guestPhone"]');
  if (booking) {
    if (amount) amount.value = (booking.balancePaise / 100).toFixed(2);
    if (guest) guest.value = booking.guestName || "";
    if (phone) phone.value = booking.guestPhone || "";
    if (room) room.value = booking.room || "";
  }
}

function onStatementFileChange(event) {
  if (event.target?.id !== "au-statement-file") return;
  const input = event.target;
  const file = input.files?.[0];
  if (!file) return;
  importStatementFile(file)
    .catch(error => notify(error?.message || "Could not import bank statement CSV."))
    .finally(() => { input.value = ""; });
}

function onTableChange(event) {
  if (event.target?.id !== "au-table") return;
  const table = (context?.getTables?.() || []).find(row => String(row.id) === String(event.target.value));
  const amount = document.getElementById("au-amount");
  const guest = document.querySelector('#au-collect-form [name="guestName"]');
  if (table) {
    if (amount) amount.value = (table.amountPaise / 100).toFixed(2);
    if (guest) guest.value = table.guestName || "Dining guest";
  }
}

function startTicker() {
  if (ticker) return;
  ticker = globalThis.setInterval(async () => {
    if (!document.hidden && Date.now() - dateMs(state.lastRefresh) >= 15000) await refreshData();
    const active = activeSession();
    const countdown = document.getElementById("au-countdown");
    if (!active) return;
    if (active.status === SESSION_STATUS.ACTIVE && active.expiresAt) {
      const remaining = Math.max(0, Math.ceil((dateMs(active.expiresAt) - Date.now()) / 1000));
      if (countdown) countdown.textContent = remaining ? Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0") : "Elapsed";
      if (remaining > 0) return;
      try {
        const expired = transitionSession(active, SESSION_STATUS.EXPIRED, { expiredAt: new Date().toISOString() });
        await repository.saveSession(expired, "AURELIA_UPI_SESSION_EXPIRED");
        state.sessions = state.sessions.map(row => row.id === expired.id ? expired : row);
        const promoted = promoteNextSession(state.sessions, expired.vpa);
        if (promoted.promoted) {
          await persistSessionChanges(state.sessions, promoted.sessions, "AURELIA_UPI_QUEUE_PROMOTED");
          state.sessions = promoted.sessions;
        }
        audit("Collection expired", active.reference);
        rerender();
      } catch (error) { state.storageError = error?.message || "Could not update the Aurelia UPI queue."; }
      return;
    }
    if (active.status === SESSION_STATUS.PROCESSING && active.verificationExpiresAt) {
      const remaining = Math.max(0, Math.ceil((dateMs(active.verificationExpiresAt) - Date.now()) / 1000));
      if (countdown) countdown.textContent = remaining ? Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0") : "Elapsed";
      if (remaining > 0) return;
      try {
        const review = transitionSession(active, SESSION_STATUS.REVIEW_REQUIRED, {
          verificationWindowElapsedAt: new Date().toISOString()
        });
        await repository.saveSession(review, "AURELIA_UPI_VERIFICATION_WINDOW_ELAPSED");
        state.sessions = state.sessions.map(row => row.id === review.id ? review : row);
        audit("Verification window elapsed", active.reference + " · manual bank review required");
        rerender();
      } catch (error) { state.storageError = error?.message || "Could not move the payment into manual review."; }
    }
  }, 1000);
}

function openCollection(options = {}) {
  state.draft = {
    kind: options.kind || "general",
    bookingId: options.bookingId ?? "",
    tableId: options.tableId ?? "",
    guestName: options.guestName || "",
    guestPhone: options.guestPhone || "",
    room: options.room || "",
    amount: options.amountPaise != null ? (Number(options.amountPaise) / 100).toFixed(2) : "",
    note: options.note || "Aurelia UPI payment"
  };
  state.view = "collect";
  context?.go?.("upi");
  rerender();
}

function renderSessionQr(session) {
  if (!session) return "";
  return '<div class="au-qr-card"><img alt="Aurelia UPI amount-specific QR" data-aurelia-upi-qr="1" data-upi-payload="' + esc(session.upiUri) + '">' +
    '<strong>' + esc(formatPaise(session.amountPaise)) + '</strong><small>' + esc(session.vpa) + '</small>' +
    '<button class="au-secondary" type="button" data-upi-action="copy-link" data-id="' + esc(session.id) + '">Copy payment link</button></div>';
}

function initialize() {
  if (typeof document === "undefined") return;
  document.addEventListener("click", onActionClick);
  document.addEventListener("submit", onSubmit);
  document.addEventListener("change", onKindChange);
  document.addEventListener("change", onBookingChange);
  document.addEventListener("change", onTableChange);
  document.addEventListener("change", onStatementFileChange);
  globalThis.addEventListener?.("focus", () => refreshData());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshData(); });
  domObserver = new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1) renderQrNodes(node);
      }
    }
  });
  domObserver.observe(document.documentElement, { childList: true, subtree: true });
  startTicker();
}

if (typeof document !== "undefined") initialize();

globalThis.AureliaUPI = Object.freeze({
  render,
  openCollection,
  importSignal,
  refresh: refreshData,
  renderQrNodes,
  getPolicy: () => AURELIA_UPI_POLICY,
  getState: () => ({ ...state, sessions: [...state.sessions], folios: [...state.folios], evidence: [...state.evidence], payments: [...state.payments] }),
  isNativeStorageAvailable: () => repository.isNative
});
