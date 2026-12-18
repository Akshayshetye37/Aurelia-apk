# Direct Bluetooth thermal printing

## Supported scope

- Android native app only.
- Classic Bluetooth SPP printers implementing ESC/POS.
- Generic 58mm and 80mm receipt profiles.
- Devices must be paired in Android Settings before Aurelia can list them.
- A4/PDF printing and unsupported printer models continue to use Android Print Service.

BLE-only printers, USB printers and network printers are not part of this direct transport.

## Setup

1. Pair the printer in Android Bluetooth settings.
2. Open Aurelia PMS → Settings → Printer & receipts → Configure Bluetooth printer.
3. Grant Nearby devices permission when Android 12+ requests it.
4. Refresh paired devices, select the printer and its 58mm/80mm profile, then save.
5. Open a folio/dining thermal receipt or the printer test receipt and choose **Bluetooth Print**.

The Android integration uses BLUETOOTH_CONNECT on Android 12+ and legacy BLUETOOTH permission through API 30. It does not declare BLUETOOTH_SCAN, BLUETOOTH_ADVERTISE, BLUETOOTH_ADMIN, or location permissions. Pairing is delegated to Android Settings; Aurelia does not perform discovery.

## Durable queue and retry semantics

Print jobs are stored as print_job entities through the canonical PMS repository bridge in the encrypted SQLCipher database. Print audit entries are appended to the encrypted audit entity.

| State | Meaning |
| --- | --- |
| QUEUED | Persisted, but no transport attempt has started. |
| SENDING | A transport attempt is in progress. |
| SENT_TO_PRINTER | The complete ESC/POS byte payload was accepted by the Bluetooth socket. This does not prove paper output. |
| RETRY_REQUIRED | No payload bytes were reported as sent; inspect the printer before retrying. |
| UNKNOWN | A partial/ambiguous write or interrupted process may have reached the printer. Never retry automatically. |

Aurelia serializes native print operations and bounds the native queue. If the app is interrupted while a job is SENDING, the next app startup changes it to UNKNOWN before the printer UI is available. Queued jobs can be resumed from Printer Settings. RETRY_REQUIRED and UNKNOWN jobs require an explicit operator confirmation that no receipt was printed; retries are capped.

## Permissions and data handling

- Printer configuration is saved in the property's canonical PMS workspace.
- Receipt jobs and audit events are persisted through the SQLCipher domain repository; browser storage is rejected for the print queue.
- Guest phone numbers, if later supplied to the receipt model, are masked to the final four digits.
- ESC/POS payloads are bounded to 64 KiB and the native byte buffer is cleared after use.
- No Bluetooth scan, location, notification-listener, or broad storage permission is required.

## Hardware qualification still required

CI can validate Java compilation, module packaging, schema contracts and queue behavior. It cannot verify a physical printer. Before production release, test the actual printer models used by the property for:

- pairing and permission grant/denial;
- 58mm and 80mm alignment, wrapping, totals and cut behavior;
- printer switched off, out of range and Bluetooth disabled;
- interrupted connection during payload transfer;
- app process termination during SENDING;
- manual retry only after confirming the first receipt was not produced.

The UI intentionally says **sent to printer**, not **printed**, because generic ESC/POS SPP transport provides no reliable physical-paper acknowledgement.
