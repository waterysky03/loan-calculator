-- Provision the test area explicitly. This script never writes to the operating plan.
create table public.household_asset_test_plan (
  like public.household_asset_plan including defaults including constraints including indexes
);
alter table public.household_asset_test_plan enable row level security;

revoke all on public.household_asset_test_plan from public, anon, authenticated;
grant select on public.household_asset_test_plan to authenticated;
grant update (plan, revision) on public.household_asset_test_plan to authenticated;

create policy household_test_read
on public.household_asset_test_plan for select to authenticated
using (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())));

create policy household_test_edit
on public.household_asset_test_plan for update to authenticated
using (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())))
with check (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())));

insert into public.household_asset_test_plan (id, plan) values (1, '{
  "version": 2,
  "property": {"sale":0,"purchase":0,"debt":0,"saleFee":0,"saleOther":0,"saleConsumed":0,"refund":0,
    "debtPaid":0,"saleFeePaid":0,"saleOtherPaid":0,"refundPaid":0,"settlementDate":"","refundDate":""},
  "assets":[], "payments":[], "expenses":[],
  "scenarios":[{"id":"test-default","name":"기본안","uses":{},"loan":null,"loanDate":""}],
  "notes":[], "categoryBudgets":{}, "reserve":null
}'::jsonb);
