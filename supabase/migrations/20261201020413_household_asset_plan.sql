create table public.household_asset_members (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.household_asset_plan (
  id smallint primary key check (id = 1),
  revision integer not null default 0 check (revision >= 0),
  plan jsonb not null check (
    jsonb_typeof(plan) = 'object' and
    plan ?& array['property', 'payments', 'expenses', 'scenarios', 'notes'] and
    jsonb_typeof(plan->'property') = 'object' and
    jsonb_typeof(plan->'payments') = 'array' and
    jsonb_typeof(plan->'expenses') = 'array' and
    case when jsonb_typeof(plan->'scenarios') = 'array'
      then jsonb_array_length(plan->'scenarios') > 0 else false end and
    jsonb_typeof(plan->'notes') = 'array'
  )
);

alter table public.household_asset_members enable row level security;
alter table public.household_asset_plan enable row level security;

revoke all on public.household_asset_members, public.household_asset_plan from public, anon, authenticated;
grant select on public.household_asset_members, public.household_asset_plan to authenticated;
grant update (plan, revision) on public.household_asset_plan to authenticated;

create policy household_member_self
on public.household_asset_members for select to authenticated
using (user_id = (select auth.uid()));

create policy household_plan_read
on public.household_asset_plan for select to authenticated
using (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())));

create policy household_plan_edit
on public.household_asset_plan for update to authenticated
using (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())))
with check (exists (select 1 from public.household_asset_members where user_id = (select auth.uid())));
