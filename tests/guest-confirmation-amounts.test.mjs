import test from "node:test";
import assert from "node:assert/strict";
import { createGuestMessageDraft } from "../src/communication/guest-message-drafts.mjs";

const base = {
  guestName: "Rohan Kulkarni",
  propertyName: "Aurelia",
  rooms: "408, 409",
  arrivalLabel: "19 Dec 2026",
  departureLabel: "22 Dec 2026",
  totalText: "₹31,968.00",
  advanceText: "₹10,000.00",
  dueText: "₹21,968.00"
};

test("booking confirmations include one consolidated total, verified advance and exact balance in all languages", () => {
  for (const language of ["en", "mr", "hi"]) {
    const draft = createGuestMessageDraft({ ...base, type: "booking_confirmed", language });
    assert.ok(draft.text.includes("₹31,968.00"));
    assert.ok(draft.text.includes("₹10,000.00"));
    assert.ok(draft.text.includes("₹21,968.00"));
    assert.ok(draft.text.includes("408, 409"));
  }
});
