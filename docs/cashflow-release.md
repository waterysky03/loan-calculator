# Cashflow release gate

This branch is review-only. Do not merge to the production Pages branch or execute the SQL template until the user approves both deployment and data conversion.

## Data preservation

- Conversion uses `prepareCurrentPlan` on a copy: it retains IDs, legacy fields, settlements, installments, scenarios and notes. It adds a calculation marker and marks account balances unconfirmed. No actual amounts are inferred.
- Private production snapshots and private acceptance fixtures must stay outside this public repository. Refresh the snapshot immediately before deployment; the earlier review snapshot is not sufficient if the revision changes.
- Keep the existing table, members, RLS and Auth. Existing calculator HTML, engine, keys and Supabase client are unchanged.

## Approved conversion procedure

1. Record source commit, production revision and full JSON checksum; export the complete row to private storage and verify a roundtrip. Preserve a second administrator-only DB snapshot.
2. Start a database transaction and lock `public.household_asset_live_plan` against concurrent writes. Re-read and compare the approved revision/checksum; abort on any change.
3. Generate the converted JSON from that exact snapshot using `prepareCurrentPlan`. Validate the backup structure and `validateCurrentPlan`, verify every original field/ID is retained, and review calculated differences privately. Do not resolve suspected duplicates by deleting data.
4. Inside the same transaction, update only the reviewed JSON and advance revision; install `cashflow-write-protection.sql`. The conversion must precede the trigger installation. Commit atomically. The trigger rejects old browser updates; the RPC preserves existing RLS and uses optimistic revision checking.
5. Publish the tested commit. During any release gap the old browser can read but cannot save; it must refresh. The new browser refuses to write an unconverted plan.
6. Verify both family accounts, outsider/anonymous denial, cross-device read/save, account-balance confirmation and the unchanged calculator. Do not mark the result fully ready until these checks pass.

## Rollback

Prefer reverting the web UI to a compatible read-only recovery build while keeping write protection enabled. Never silently restore an older JSON over post-release edits. Take another private snapshot, reconcile any new transactions, and obtain approval before a data rollback. Disable the guard only inside an explicitly approved, locked rollback transaction with a verified compatible plan. Retain all backups and do not drop the live table.

## Test boundary

`assets.html`, `assets.js`, `asset-app.js` and their calculation/storage modules are the deployment files. The local preview server serves those files unchanged and replaces only the backend adapter with fictional isolated storage. `review-v3.html` redirects to the same app. Local simulation does not establish real-family login, real-device Safari behavior or production RPC deployment.
