-- Reviewed deployment template. NOT applied by the application or tests to production.
-- Install only inside the approved, locked conversion transaction described in cashflow-release.md.
create or replace function public.guard_household_cashflow()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('household.cashflow_writer', true) is distinct from '3'
     or old.plan->>'calculationVersion' is distinct from '3'
     or new.plan->>'calculationVersion' is distinct from '3'
     or new.id is distinct from old.id or new.revision <> old.revision + 1 then
    raise exception 'Refresh required: unsupported plan writer' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_household_cashflow() from public;
drop trigger if exists household_cashflow_writer on public.household_asset_live_plan;
create trigger household_cashflow_writer before update on public.household_asset_live_plan
for each row execute function public.guard_household_cashflow();

create or replace function public.save_household_cashflow(submitted jsonb, expected_revision integer, client_version integer)
returns integer language plpgsql security invoker set search_path = '' as $$
declare next_revision integer;
begin
  if client_version is distinct from 3 or submitted->>'calculationVersion' is distinct from '3'
     or submitted->>'version' is distinct from '2'
     or jsonb_typeof(submitted->'property') is distinct from 'object'
     or jsonb_typeof(submitted->'assets') is distinct from 'array'
     or jsonb_typeof(submitted->'expenses') is distinct from 'array'
     or jsonb_typeof(submitted->'payments') is distinct from 'array'
     or jsonb_typeof(submitted->'scenarios') is distinct from 'array' then
    raise exception 'Unsupported plan format' using errcode = '23514';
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
-- Existing membership policies, table grants and Auth are deliberately unchanged.
