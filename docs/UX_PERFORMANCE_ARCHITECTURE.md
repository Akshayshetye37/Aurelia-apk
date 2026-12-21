# Aurelia Horizon UI and performance architecture

## Scope

Aurelia Horizon is the presentation layer for the existing Aurelia PMS application. It does not create a second router, duplicate business state, change financial rules, or replace native encrypted storage.

The six primary destinations remain Overview, Rooms, Bookings, Folios, Dining, and Settings. Existing secondary operational destinations remain reachable through the current Settings/operations navigation and are not removed by this redesign.

## Design system

- Responsive application shell: wide content canvas and a compact desktop navigation rail; six-column bottom navigation on phones.
- Shared dark and light semantic tokens for surfaces, text, borders, status, and focus.
- Consistent card, KPI, form, table, modal, alert, and action treatments.
- Native system font stack and local assets only; no remote font, CSS framework, or runtime dependency.
- Android safe-area insets, touch-sized controls, visible keyboard focus, reduced-motion support, and forced-colors support.
- Modals retain the mobile bottom-sheet pattern on narrow screens and use a centered dialog on larger screens.

## Performance decisions

- Removed full-screen and per-card backdrop-filter effects from the active presentation layer to reduce WebView compositing work.
- Reduced decorative shadows and hover/active transforms; content remains legible without continuous GPU effects.
- Added layout/style containment to repeated operational rows and table surfaces without paint containment, which could clip menus or overflowing content.
- Chart.js animations are disabled for operational charts.
- Chart canvas device-pixel ratio is capped at 2 to avoid excessive backing-store memory on high-density devices.
- Chart resize work is delayed by 120 ms to avoid repeated layout work during window resizing.
- Existing native performance telemetry remains bounded and local-only; no guest, booking, phone, or payment data is added to diagnostics.

## Data and security boundaries

- SQLCipher/native storage remains the canonical Android PMS workspace.
- UI rendering and navigation remain separate from storage authorization and native action allowlists.
- Google sign-in and cloud backup remain optional provider workflows; local PMS operation is not made dependent on cloud services.
- Existing payment confirmation, audit, booking, folio, dining, and backup rules are unchanged by the visual layer.
- No experimental database engine, remote cache, or new backend service is introduced for UI performance.

## Qualification

The repository contract suite and production web preparation must pass on the exact candidate commit. Native compilation remains a separate check. Physical-device qualification is still required to measure frame pacing, memory pressure, large-property datasets, chart rendering, keyboard/IME behavior, and navigation under realistic Android load.

No numerical performance improvement is claimed until those device measurements exist.
