-- Preserve the pre-release operating records in an admin-only database schema.
-- No UPDATE, DELETE or TRUNCATE is performed on the original operating table.
create schema private_household_release_backup;
revoke all on schema private_household_release_backup from public, anon, authenticated, service_role;

create table private_household_release_backup.pre_v3_plan_20261201 as
select id, revision, plan, statement_timestamp() as backed_up_at from public.household_asset_plan;

create table private_household_release_backup.pre_v3_members_20261201 as
select user_id, statement_timestamp() as backed_up_at from public.household_asset_members;

revoke all on all tables in schema private_household_release_backup from public, anon, authenticated, service_role;
alter table private_household_release_backup.pre_v3_plan_20261201 enable row level security;
alter table private_household_release_backup.pre_v3_members_20261201 enable row level security;

-- The new production route starts empty and keeps the original operating records intact.
create table public.household_asset_live_plan (
  like public.household_asset_plan including defaults including constraints including indexes
);
alter table public.household_asset_live_plan enable row level security;

revoke all on public.household_asset_live_plan from public, anon, authenticated;
grant select on public.household_asset_live_plan to authenticated;
grant update (plan, revision) on public.household_asset_live_plan to authenticated;

create policy household_live_read
on public.household_asset_live_plan for select to authenticated
using (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())));

create policy household_live_edit
on public.household_asset_live_plan for update to authenticated
using (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())))
with check (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())));

insert into public.household_asset_live_plan (id, plan) values (1, '{
  "version": 2,
  "property": {"sale":0,"purchase":0,"debt":0,"saleFee":0,"saleOther":0,"saleConsumed":0,"refund":0,
    "debtPaid":0,"saleFeePaid":0,"saleOtherPaid":0,"refundPaid":0,"settlementDate":"","refundDate":""},
  "assets":[], "payments":[], "expenses":[],
  "scenarios":[{"id":"live-default","name":"기본안","uses":{},"loan":null,"loanDate":""}],
  "notes":[], "categoryBudgets":{}, "reserve":null
}'::jsonb);
