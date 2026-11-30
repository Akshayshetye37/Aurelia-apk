# PMS operational integrity implementation — 2026-11-30

## Branch and scope

Implementation branch: `fix/aurelia-pms-native-operational-integrity`

The branch is based on the native SQLCipher/device-credential foundation in `feature/aurelia-pms-final-qualification`. It is a stacked follow-up and does not modify PR #98.

## Implemented safeguards

- Native Android PMS workspace reads and writes use the authenticated SQLCipher plugin and versioned workspace writes. Native persistence failures do not fall back to browser storage.
- Room nightly rates are snapshotted onto new bookings. Legacy bookings without a snapshot receive the current room rate during first normalization; the original historic negotiated rate cannot be reconstructed if it was never stored.
- Room identifiers are unique on create and edit.
- Reservation, room, check-in, checkout, stay extension, folio payment, folio charge/discount, dining settlement, dining-to-room posting, dining ticket, table, menu and settings mutations wait for persistence and restore the previous in-memory state if the save fails.
- Guest profile changes and linked booking-name updates, housekeeping status changes, inventory opening stock/purchases/issues/removal, and expense record/void actions also wait for persistence and roll back on failure.
- Stock-linked dining lines record their inventory item identity. Quantity increases consume stock; quantity decreases return stock; negative inventory is rejected and compensating movements are recorded.
- Dashboard occupancy counts distinct occupied rooms.
- Health Check validates room and booking identities, overlapping active reservations, orphan room references, room rates, folio values, inventory quantities, dining ticket lines and persisted legacy API secrets.
- Legacy booking API bearer credentials are removed from the PMS settings object and are not sent as browser Authorization headers.

## Migration and compatibility limits

- Existing encrypted SQLCipher data is never overwritten by a new key or empty database. If the previous PIN/recovery-key envelope cannot be opened through an already-configured legacy biometric migration path, startup must remain blocked and the original database must be preserved. The new unlock flow does not reintroduce the rejected Aurelia PIN/recovery-key UX.
- The current backup keyset and SQLCipher DEK are device-bound. SAF backup/restore is same-device only; loss of the original device does not currently have a qualified cross-device decryption/recovery path. Do not represent these backups as recoverable on a replacement phone.
- Legacy bookings that never stored their negotiated rate are snapshotted using the room's current rate at migration time. That prevents future repricing, but cannot restore an unknown historic rate.
- Existing dining ticket rows that predate the stock-item identity marker cannot be safely treated as inventory-linked without an operator reconciliation; only newly stock-linked ticket lines receive automatic stock reversal.
- The booking API integration is an HTTPS data-export endpoint without a browser-stored bearer token. Private endpoints must enforce authorization at a trusted server boundary.
- Browser preview continues to use browser persistence and is not equivalent to native SQLCipher storage.

## Verification still required

CI must pass for this follow-up, including repository contract tests, web bundle preparation, dependency audit and Java-only Android compilation. A physical Android device must still qualify device-credential unlock, fresh installation, legacy migration, app restart, room/booking/folio/dining workflows, backup restore and failure rollback before production release. Java compilation does not prove device runtime behavior.
