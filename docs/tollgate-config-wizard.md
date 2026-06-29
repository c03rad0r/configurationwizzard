# TollGate Configuration Wizard

A guided, step-by-step onboarding flow that walks a router operator through the
initial TollGate setup. It lives in the same admin SPA as the rest of the
dashboard, so it runs identically inside the OpenWrt LuCI webview and a
standalone browser.

## Where it lives

- `src/routes/setup.tsx` — the wizard component (steps + state + save logic)
- `src/admin-main.tsx` — renders the wizard full-screen at the `setup` route
- `src/lib/router.ts` — `setup` route (`/#/setup`)
- `src/routes/dashboard.tsx` — the "Start Setup" banner shown when
  `config.show_setup === true`
- `src/styles/admin.css` — `.wizard-*` and `.setup-banner` styles

## The flow

The wizard edits a local copy of the live config (loaded via
`tollgate.config_get`) and, on save, writes the **merged** config back with
`tollgate.config_save`. Unrelated fields (`upstream_detector`, identities, etc.)
are preserved verbatim.

```
Dashboard banner (show_setup=true)
        │  Start Setup
        ▼
┌─────────────────────────────────────────────────────┐
│ 1. Cashu Mints      add/remove mint URLs + price     │
│ 2. Pricing          per-byte vs time-based metering  │
│                     (metric: bytes | milliseconds),  │
│                     step size, margin                │
│ 3. Profit Share     identity + factor rows           │
│ 4. Upstream WiFi    scan → connect to upstream AP    │
│ 5. Review           summary → Save Configuration     │
└─────────────────────────────────────────────────────┘
        │  Save  (show_setup := false)
        ▼
   Complete screen → Dashboard
```

### Pricing model mapping

The TollGate `metric` config field drives metering:

| UI choice    | `metric` value     | meaning                     |
|--------------|--------------------|-----------------------------|
| Per-byte     | `bytes`            | charge by data transferred  |
| Time-based   | `milliseconds`     | charge by connection time   |

`step_size` is expressed in bytes (per-byte) or milliseconds (time-based),
mirroring the unit selected.

## Triggering it

The wizard is shown on demand. The dashboard advertises it with a banner
whenever the config flag `show_setup` is `true`. Completing the wizard flips
that flag to `false`, so the banner disappears until an operator re-enables it
from the Settings page.

An operator can always re-open the wizard directly at `/#/setup`.

## Backend contract

The wizard relies only on ubus calls the admin app already uses:

| call                          | used for                          |
|-------------------------------|-----------------------------------|
| `tollgate.config_get`         | load current config               |
| `tollgate.config_save`        | write merged config on completion |
| `tollgate.upstream_scan`      | list available WiFi networks      |
| `tollgate.upstream_connect`   | connect to a chosen network       |

No new backend methods are required.

## Testing

End-to-end tests are in `tests/browser/setup-wizard.spec.mjs` and run with
Playwright against the mock admin build (`VITE_MOCK=true`), so they need no
router. The mock layer in `src/lib/ubus.mock.ts` answers every call the wizard
makes.

```sh
# run the suite
npx playwright test

# run and record a video of the flow
npm run test:e2e:video
```

A recorded run of the full flow is committed at
[docs/setup-wizard-flow.webm](setup-wizard-flow.webm) (VP8, ~7s) for reference.

Videos and HTML reports land under `test-results/` and `playwright-report/`.
Manual per-step screenshots can be regenerated with
`node tests/browser/screenshot-wizard.mjs` (needs the preview server running).
