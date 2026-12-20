import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createGuestMessageDraft,
  createSmsComposerUri,
  createWhatsAppMessageUrl,
  normalizeGuestMessagePhone
} from "../src/communication/guest-message-drafts.mjs";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const build = await readFile(new URL("../scripts/prepare-web.js", import.meta.url), "utf8");
const nativePlugin = await readFile(new URL("../android/templates/AureliaNativeActionsPlugin.java", import.meta.url), "utf8");
const androidPatch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");

const base = {
  guestName: "Aarav Patil",
  propertyName: "Aurelia Beach Stay",
  rooms: "2, 3",
  arrivalLabel: "01 Jan 2027",
  departureLabel: "03 Jan 2027",
  checkInTime: "12:00",
  checkOutTime: "10:00",
  balanceText: "₹2,500.00"
};

test("all fixed guest message events render in English, Marathi and Hindi from booking data", () => {
  for (const type of ["booking_confirmed", "payment_due", "checkout_completed"]) {
    for (const language of ["en", "mr", "hi"]) {
      const draft = createGuestMessageDraft({ ...base, type, language });
      assert.equal(draft.type, type);
      assert.equal(draft.language, language);
      assert.ok(draft.text.includes(base.guestName));
      assert.ok(draft.text.includes(base.propertyName));
      assert.ok(draft.text.includes(base.rooms));
      assert.ok(draft.text.length > 40);
    }
  }
});

test("payment reminders require an actual current balance and do not claim payment was received", () => {
  assert.throws(() => createGuestMessageDraft({ ...base, type: "payment_due", balanceText: "" }), /outstanding balance/i);
  const draft = createGuestMessageDraft({ ...base, type: "payment_due", language: "en" });
  assert.match(draft.text, /₹2,500\.00/);
  assert.match(draft.text, /only after receipt is verified/i);
  assert.throws(() => createGuestMessageDraft({ ...base, type: "unknown" }), /Unsupported guest message type/);
  assert.throws(() => createGuestMessageDraft({ ...base, type: "booking_confirmed", language: "xx" }), /Unsupported guest message language/);
});

test("phone normalization accepts Indian local and international numbers but rejects malformed numbers", () => {
  assert.equal(normalizeGuestMessagePhone("98765 43210"), "919876543210");
  assert.equal(normalizeGuestMessagePhone("09876543210"), "919876543210");
  assert.equal(normalizeGuestMessagePhone("+44 7700 900123"), "447700900123");
  assert.equal(normalizeGuestMessagePhone("12345"), "");
});

test("WhatsApp and SMS handoff URLs encode Unicode message text and reject invalid payloads", () => {
  const whatsapp = createWhatsAppMessageUrl("9876543210", "नमस्कार, booking confirmed");
  assert.equal(new URL(whatsapp).hostname, "wa.me");
  assert.equal(new URL(whatsapp).pathname, "/919876543210");
  assert.equal(new URL(whatsapp).searchParams.get("text"), "नमस्कार, booking confirmed");
  const sms = createSmsComposerUri("+91 98765 43210", "नमस्कार, booking confirmed");
  assert.equal(sms.split("?")[0], "smsto:919876543210");
  assert.equal(new URLSearchParams(sms.split("?")[1]).get("body"), "नमस्कार, booking confirmed");
  assert.throws(() => createWhatsAppMessageUrl("12345", "hello"), /valid guest phone/i);
  assert.throws(() => createSmsComposerUri("9876543210", "x".repeat(1601)), /1,600 characters/);
});

test("booking, payment-due and checkout drafts are persisted on their booking and exposed through guest communication UI", () => {
  assert.match(html, /communicationDrafts/);
  assert.match(html, /"booking_confirmed"/);
  assert.match(html, /"payment_due"/);
  assert.match(html, /"checkout_completed"/);
  assert.match(html, /data-action="guest-communication"/);
  assert.match(html, /data-action="message-create-draft"/);
  assert.match(html, /data-action="message-mark-sent"/);
  assert.match(html, /draft_ready/);
  assert.match(html, /handoff_requested/);
  assert.match(html, /marked_sent/);
  assert.match(html, /msgLang/);
  assert.match(html, /English/);
  assert.match(html, /मराठी/);
  assert.match(html, /हिन्दी/);
  assert.match(html, /await addGuestCommunicationDraft\(leadBooking\.id, "booking_confirmed"/);
  assert.match(html, /await addGuestCommunicationDraft\(b\.id, "checkout_completed"/);
  assert.match(html, /message-create-draft/);
  assert.match(html, /payment_due/);
  assert.match(html, /Message text is kept as a snapshot/);
  assert.match(html, /sourceBookingId: requestedBooking\.id/);
  assert.match(html, /messageBookings = type === "checkout_completed" \? \[requestedBooking\] : linked/);
  assert.match(html, /guestMessageDraftModulePromise/);
});

test("manual communication only records a handoff request or an operator's sent confirmation", () => {
  assert.match(html, /Handoff requested/);
  assert.match(html, /Staff marked sent/);
  assert.match(html, /draft\.status !== "handoff_requested"/);
  assert.match(html, /Open WhatsApp or SMS first/);
  assert.doesNotMatch(html, /Delivered to guest|Read by guest|Delivery confirmed/);
  assert.match(html, /Open WhatsApp/);
  assert.match(html, /Open SMS/);
});

test("SMS composer uses the Android ACTION_SENDTO native intent and a strict Capacitor allowlist", () => {
  assert.match(nativePlugin, /openSmsComposer/);
  assert.match(androidPatch, /"openSmsComposer"\.equals\(type\)/);
  assert.match(androidPatch, /Intent\.ACTION_SENDTO/);
  assert.match(androidPatch, /Uri\.fromParts\("smsto"/);
  assert.match(androidPatch, /putExtra\("sms_body"/);
  assert.match(androidPatch, /\[0-9\]\{10,15\}/);
  assert.match(androidPatch, /body\.length\(\) > 1600/);
  assert.match(androidPatch, /aureliaSmsComposerResult/);
  assert.ok(androidPatch.includes('q(operationRequestId) + ",false,"'));
  assert.doesNotMatch(androidPatch, /aureliaSmsComposerResult\([\s\S]{0,80},true,""\)/);
});

test("production web preparation packages the local communication module without a runtime vendor dependency", () => {
  assert.match(build, /src', 'communication/);
  assert.match(build, /guest-message-drafts\.mjs/);
  assert.doesNotMatch(html, /api\.whatsapp|graph\.facebook\.com|n8n|wacrm/i);
});
