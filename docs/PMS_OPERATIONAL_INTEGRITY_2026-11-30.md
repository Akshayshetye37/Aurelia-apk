# PMS operational integrity implementation — 2026-11-30

## Branch and scope

Implementation branch: `fix/aurelia-pms-native-operational-integrity`

The branch is based on the native SQLCipher/device-credential foundation in `feature/aurelia-pms-final-qualification`. It is a stacked follow-up and does not modify PR #98.

## Implemented safeguards

- Native Android PMS workspace reads and writes use the authenticated SQLCipher plugin and versioned workspace writes. Native persistence failures do not fall back to browser storage.
- Room nightly rates are snapshotted onto new bookings. Legacy bookings without a snapshot receive the current room rate during first normalization; the original historic negotiated rate cannot be reconstructed if it was never stored.
- Room identifiers are unique on create and edit. Rooms with booking history cannot be renamed or deleted; room renames preserve dining table links, and linked rooms cannot be deleted.
- Reservation, room, check-in, checkout, stay extension, folio payment, folio charge/discount, dining settlement, dining-to-room posting, dining ticket, table, menu, dining room-link and settings mutations wait for persistence and restore the previous in-memory state if the save fails. Check-in only accepts a confirmed reservation; dining tables with sales history cannot be deleted.
- Guest profile changes and linked booking-name updates, housekeeping status changes, inventory opening stock/purchases/issues/removal, and expense record/void actions also wait for persistence and roll back on failure.
- Manual bank references are validated and duplicate UTRs are rejected across active/cancelled folios, dining sales and the financial ledger. Dining sale IDs use the workspace sequence rather than a short timestamp suffix.
- Stock-linked dining lines record their inventory item identity. Quantity increases consume stock; quantity decreases return stock; negative inventory is rejected and compensating movements are recorded.
- Dashboard occupancy counts distinct occupied rooms.
- Health Check validates room and booking identities, overlapping active reservations, orphan room references, housekeeping/occupancy status, room rates, folio values, duplicate dining sale IDs, orphan dining room links, inventory quantities, dining ticket lines and persisted legacy API secrets.
- Legacy booking API bearer credentials are removed from the PMS settings object and are not sent as browser Authorization headers.

## Migration and compatibility limits

- Existing encrypted SQLCipher data is never overwritten by a new key or empty database. If the previous PIN/recovery-key envelope cannot be opened through an already-configured legacy biometric migration path, startup must remain blocked and the original database must be preserved. The new unlock flow does not reintroduce the rejected Aurelia PIN/recovery-key UX.
- The current backup keyset and SQLCipher DEK are device-bound. SAF backup/restore is same-device only; loss of the original device does not currently have a qualified cross-device decryption/recovery path. Do not represent these backups as recoverable on a replacement phone.
- Legacy bookings that never stored their negotiated rate are snapshotted using the room's current rate at migration time. That prevents future repricing, but cannot restore an unknown historic rate.
- Existing dining ticket rows that predate the stock-item identity marker cannot be safely treated as inventory-linked without an operator reconciliation; only newly stock-linked ticket lines receive automatic stock reversal.
- The booking API integration is an HTTPS data-export endpoint without a browser-stored bearer token. Private endpoints must enforce authorization at a trusted server boundary.
- Browser preview continues to use browser persistence and is not equivalent to native SQLCipher storage.

## CI verification

- Node contract tests: 219 passed, 0 failed — run 46402170522.
- Web bundle preparation: passed in the Node workflow.
- Android project generation, native template application, Capacitor sync and Gradle Java compilation: passed — run 46402170518. No APK was assembled.
- Dependency security audit: passed — run 46402170577.

## Device qualification still required

A physical Android device must still qualify device-credential unlock, fresh installation, legacy migration, app restart, room/booking/folio/dining workflows, backup restore and failure rollback before production release. CI Java compilation does not prove device runtime behavior.

## UPI notification reconciliation and ledger safety

- The Android observer accepts only the configured bank/UPI application package allowlist. SMS previews are accepted only from configured bank sender IDs; unrelated personal SMS previews are discarded before parsing and no SMS inbox permission is requested.
- Incoming notification text is evidence only. It is not a bank-authenticated settlement signal. Aurelia never auto-posts a folio payment from an Android notification or imported CSV; no ₹500 exception is enabled. An operator must independently verify the credit in the receiving bank account.
- Automatic matching requires a parsed sender name, an exact normalized guest-name match, one unique active folio, a fresh notification and an amount within the current outstanding balance. Missing names, duplicate names, stale evidence and over-balance amounts remain unmatched or require review.
- Folio posting requires the operator confirmation, a valid UTR/RRN and a second live match against the current active folios. Duplicate UTRs are rejected across payment/evidence history, including reversed and pending records.
- Posting is a resumable saga across the encrypted UPI entity/outbox store and the PMS workspace: first persist the immutable pending payment/idempotency record, then apply the folio mutation, then mark the payment applied and confirm evidence. If the app stops between steps, the same evidence can resume the same payment; a different folio, amount or UTR is rejected.
- Folio undo is a compensating ledger entry: it marks the original folio payment reversed, restores the outstanding balance and records the operator/reason. It does not refund, cancel or reverse the actual bank transaction. The original UTR remains reserved against duplicate use.
- Browser preview cannot confirm, post or reverse payments. These actions require the installed Android app and unlocked encrypted PMS storage.
