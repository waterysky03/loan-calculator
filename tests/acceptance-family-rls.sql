-- Run only against the isolated family test table. This transaction rolls back every write.
begin;
do $check$
declare
  members uuid[];
  starting_revision int;
  seen_revision int;
  original_plan jsonb;
begin
  select array_agg(user_id order by user_id) into members from public.household_asset_members;
  if cardinality(members) is distinct from 2 then raise exception 'Expected exactly two family members'; end if;
  select revision,plan into strict starting_revision,original_plan from public.household_asset_test_plan where id=1;
  if starting_revision <> 0 then raise exception 'Refusing to use a non-empty test environment'; end if;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', members[1]::text, true);
  if (select count(*) from public.household_asset_test_plan where id=1) <> 1 then raise exception 'Member A cannot read'; end if;
  update public.household_asset_test_plan set revision=starting_revision+1,
    plan=jsonb_set(plan,'{property,sale}','1234567'::jsonb)
    where id=1 and revision=starting_revision;
  if not found then raise exception 'Member A cannot save'; end if;

  perform set_config('request.jwt.claim.sub', members[2]::text, true);
  select revision into strict seen_revision from public.household_asset_test_plan
    where id=1 and plan #>> '{property,sale}' = '1234567';
  if seen_revision <> starting_revision+1 then raise exception 'Member B did not receive A’s save'; end if;
  update public.household_asset_test_plan set revision=starting_revision+1,
    plan=jsonb_set(plan,'{property,sale}','9999999'::jsonb) where id=1 and revision=starting_revision;
  if found then raise exception 'Stale save overwrote member A'; end if;
  update public.household_asset_test_plan set revision=seen_revision+1,
    plan=jsonb_set(plan,'{property,sale}','2345678'::jsonb) where id=1 and revision=seen_revision;
  if not found then raise exception 'Member B cannot save after refresh'; end if;

  perform set_config('request.jwt.claim.sub', members[1]::text, true);
  if not exists (select 1 from public.household_asset_test_plan where id=1 and plan #>> '{property,sale}' = '2345678') then
    raise exception 'Member A did not receive member B’s refreshed save';
  end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000000',true);
  if exists(select 1 from public.household_asset_test_plan where id=1) then raise exception 'Nonmember could read'; end if;
  update public.household_asset_test_plan set plan=original_plan where id=1;
  if found then raise exception 'Nonmember could write'; end if;
  execute 'reset role';

  execute 'set local role anon';
  begin
    perform 1 from public.household_asset_test_plan where id=1;
    raise exception 'Anonymous access was not denied';
  exception when insufficient_privilege then
    null;
  end;
  execute 'reset role';
end $check$;
rollback;
select revision as revision_after_rollback, (plan #>> '{property,sale}')::bigint as sale_after_rollback
from public.household_asset_test_plan where id=1;
