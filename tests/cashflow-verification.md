# Cashflow verification — 2026-12-02

- 37 automated tests passed: original model/acceptance regression, current cashflow model, actual app DOM events and isolated PostgreSQL write guard/RLS.
- Private acceptance fixture: 9 expected/actual comparisons passed. Fixture and actual amounts are intentionally excluded from this public repository.
- Production snapshot conversion: original values and IDs retained exactly, valid after conversion, JSON backup roundtrip passed. No production writes performed.
- Chrome: all six menus opened at 1440×900 and 390×844; no horizontal overflow. Screenshots saved privately. Mobile add/save/reload/aggregate update and edit/cancel verified against the actual app. Existing calculator renders without console errors. Calculator HTML, engine and Supabase client match the base commit.
- DOM simulation verifies deletion despite unrelated invalid input, cancel without write, partial payment, paid-item archival, account/loan edits and preservation of calculator storage keys. These are not real-device Safari tests.
- Isolated PostgreSQL verifies two family members' access, nonmember/anonymous rejection, stale revision handling, old direct-writer rejection and unconverted-plan rejection. Production auth sessions, cross-device delivery and production RPC deployment remain unverified until the approved deployment checks.

## Reproduce

Run `node --test tests/asset-plan.test.mjs tests/acceptance-plan.test.mjs tests/current-plan.test.mjs`.

DOM/database tests use `happy-dom@21.0.4` and `@electric-sql/pglite@0.6.1`. Install them in a separate test directory and set `HAPPY_DOM_MODULE` and `PGLITE_MODULE` to their entrypoint file URLs, then run `node --test tests/current-dom.test.mjs tests/write-protection.test.mjs`.

`node tests/preview-server.mjs` serves the exact deployment files with only the Supabase adapter replaced by isolated fictional storage. It binds loopback only. `assets.html?demo` is a separate fictional browser-local plan. Never use the private acceptance fixture as public demo content. Old browser automation scripts target the previous UI and are not represented as passed for this branch.

Production release is gated by user review and `docs/cashflow-release.md`; do not merge or execute the SQL template automatically.
