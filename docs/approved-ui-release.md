# Approved UI rollout

- Scope: six asset-management views, responsive navigation and separate edit dialog.
- Domain calculations, plan schema, save/revision protocol, authentication adapter, membership, and the separate loan calculator are unchanged.
- The existing browser-only `?demo` mode exercises the actual deployment entry point and edit/save handlers with fictional data. It never writes to production.
- View values come from `project`, `budgetSummary`, `currentAssetFunding`, and `budgetExpenseSummary`. Rendering does not modify plans. Unknown cash and provisional balances keep their existing meaning.
- Existing field bindings, explicit save/cancel, paid-history archival, backups, scenarios, and loan comparison linking remain available. Read-only views reveal detail on demand; edit dialogs focus the requested item.

## Release and recovery

1. Run the complete Node regression suite with Happy DOM and PGlite dependencies; compare all calculated outputs against the previous production code using the same private snapshot.
2. Before publishing, take a fresh private snapshot of the live row, revision, memberships and access policies. Verify its checksum against the current row. Never commit private snapshots or acceptance amounts.
3. Keep the pre-release source archive and Git recovery tag at `bcf86e62f2ca047f4481473189f2409ea2706a7f`.
4. Merge only the tested UI commit. No database migration or production-data conversion is required.
5. Verify deployed assets match the merge commit, both production URLs load, and the live revision/checksum and access controls remain unchanged.
6. For a material UI failure, revert the UI commit and redeploy the previous compatible web code. Keep the current live plan and revision: never overwrite post-release edits with an older snapshot. Database write protection stays enabled.

Real iPhone Safari and a second family member's device remain user-device checks; desktop responsive emulation does not establish those results.
