-- Save an administrator-only snapshot before enabling the receipt-aware writer.
create schema if not exists private_household_release_backup;
revoke all on schema private_household_release_backup from public, anon, authenticated, service_role;

lock table public.household_asset_live_plan in share mode;
create table private_household_release_backup.pre_realization_plan_20261208 as
select id, revision, plan, statement_timestamp() as backed_up_at from public.household_asset_live_plan;

revoke all on private_household_release_backup.pre_realization_plan_20261208
from public, anon, authenticated, service_role;
alter table private_household_release_backup.pre_realization_plan_20261208 enable row level security;

create or replace function public.save_household_cashflow(submitted jsonb, expected_revision integer, client_version integer)
returns integer language plpgsql security invoker set search_path = '' as $$
declare next_revision integer;
begin
  if client_version is null or client_version not in (3, 4)
     or submitted->>'calculationVersion' is distinct from '3'
     or submitted->>'version' is distinct from '2'
     or jsonb_typeof(submitted->'property') is distinct from 'object'
     or jsonb_typeof(submitted->'assets') is distinct from 'array'
     or jsonb_typeof(submitted->'expenses') is distinct from 'array'
     or jsonb_typeof(submitted->'payments') is distinct from 'array'
     or jsonb_typeof(submitted->'scenarios') is distinct from 'array' then
    raise exception 'Unsupported plan format' using errcode = '23514';
  end if;
  if client_version = 3 and (
    jsonb_path_exists(submitted, '$.assets[*].realizations[*]')
    or exists (select 1 from public.household_asset_live_plan
      where id=1 and jsonb_path_exists(plan, '$.assets[*].realizations[*]'))
  ) then
    raise exception '현금화 이력을 보호하려면 페이지를 새로고침하고 다시 저장하세요.' using errcode = '23514';
  end if;
  perform set_config('household.cashflow_writer','3',true);
  update public.household_asset_live_plan set plan=submitted,revision=revision+1
  where id=1 and revision=expected_revision
  returning revision into next_revision;
  perform set_config('household.cashflow_writer','',true);
  return next_revision;
end;
$$;
revoke all on function public.save_household_cashflow(jsonb,integer,integer) from public,anon;
grant execute on function public.save_household_cashflow(jsonb,integer,integer) to authenticated;
