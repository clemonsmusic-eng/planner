-- An old project, a draft or a snapshot can outlive the CRM entry it links.
-- Keep identifiers only. Historical snapshots remain unchanged.
create table planner_private.crm_redirects (
  former_id text primary key,
  survivor_id text not null check (survivor_id <> former_id)
);
alter table planner_private.crm_redirects enable row level security;
revoke all on planner_private.crm_redirects from public, anon, authenticated;
create index crm_redirects_by_survivor on planner_private.crm_redirects(survivor_id);

-- Only the wrapper may execute the underlying merge. Its existing locks and
-- validation cover both the relinking and this additional write until commit.
alter function planner_private.merge_crm_contacts(jsonb) rename to merge_crm_rows;
revoke all on function planner_private.merge_crm_rows(jsonb) from public, anon, authenticated;

create function planner_private.merge_crm_contacts(review jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  former text := review->>'duplicate';
  kept text := review->'contact'->>'id';
begin
  if auth.uid() is null or public.is_admin() is not true then
    raise exception 'Only administrators can merge contacts.' using errcode = '42501';
  end if;
  perform planner_private.merge_crm_rows(review);
  -- Collapse A → B → C to A → C and B → C in the same transaction.
  update planner_private.crm_redirects set survivor_id = kept where survivor_id = former;
  insert into planner_private.crm_redirects(former_id, survivor_id) values (former, kept);
end $$;
revoke all on function planner_private.merge_crm_contacts(jsonb) from public, anon, authenticated;
grant execute on function planner_private.merge_crm_contacts(jsonb) to authenticated;

-- Rebind the existing API to the new wrapper, including on long-lived connections.
create or replace function public.merge_crm_contacts(review jsonb)
returns void language sql security invoker set search_path = ''
as $$ select planner_private.merge_crm_contacts(review); $$;

-- Even a client with an old backup cannot reuse an ID reserved by a merge.
create function planner_private.guard_merged_id() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null and current_setting('role') in ('authenticated','anon') then
    raise exception 'Sign in before changing contacts.' using errcode = '42501';
  end if;
  if exists (select from planner_private.crm_redirects where former_id = new.id) then
    raise exception 'This contact has been merged. Sync and review the remaining contact.' using errcode = '23505';
  end if;
  return new;
end $$;
revoke all on function planner_private.guard_merged_id() from public, anon, authenticated;
create trigger crm_guard_merged_id before insert or update of id on public.crm_contacts
  for each row execute function planner_private.guard_merged_id();

-- Keep the survivor's existing row ID where possible. A provider can have
-- several roles filled by the same person, so retain all their assignments.
create function planner_private.relink_contacts(links jsonb, keep_roles boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matched as (
    select item, pos, r.survivor_id, coalesce(r.survivor_id, item->>'crmId') as target
    from jsonb_array_elements(links) with ordinality as link(item, pos)
    left join planner_private.crm_redirects r on r.former_id = item->>'crmId'
  ), ranked as (
    select *,
      bool_or(survivor_id is not null) over (partition by target) as redirected,
      row_number() over (partition by target order by survivor_id is not null, pos) as preferred
    from matched
  )
  select coalesce(jsonb_agg(
    case when survivor_id is null then item else jsonb_set(item, '{crmId}', to_jsonb(survivor_id)) end
    order by pos
  ), '[]'::jsonb)
  from ranked where keep_roles or not redirected or preferred = 1
$$;
revoke all on function planner_private.relink_contacts(jsonb, boolean) from public, anon, authenticated;

-- This BEFORE trigger only normalizes the proposed row. RLS still checks
-- project ownership, and the existing AFTER trigger records the actual change.
create function planner_private.relink_project() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  office text;
  providers jsonb;
begin
  if auth.uid() is null and current_setting('role') in ('authenticated','anon') then
    raise exception 'Sign in before changing projects.' using errcode = '42501';
  end if;
  if (tg_op = 'UPDATE' and new.inputs is not distinct from old.inputs)
    or not exists (select from planner_private.crm_redirects) then return new; end if;

  select survivor_id into office from planner_private.crm_redirects where former_id = new.inputs->>'communityId';
  if office is not null then
    new.inputs := jsonb_set(new.inputs, '{communityId}', to_jsonb(office));
  end if;
  if jsonb_typeof(new.inputs->'contacts') = 'array' then
    new.inputs := jsonb_set(new.inputs, '{contacts}', planner_private.relink_contacts(new.inputs->'contacts', false));
  end if;
  if jsonb_typeof(new.inputs->'contractors') = 'array' then
    select jsonb_agg(
      case when jsonb_typeof(provider->'contacts') = 'array'
        then jsonb_set(provider, '{contacts}', planner_private.relink_contacts(provider->'contacts', true))
        else provider end order by pos
    ) into providers
    from jsonb_array_elements(new.inputs->'contractors') with ordinality as p(provider, pos);
    if providers is not null then
      new.inputs := jsonb_set(new.inputs, '{contractors}', providers);
    end if;
  end if;
  return new;
end $$;
revoke all on function planner_private.relink_project() from public, anon, authenticated;
create trigger project_relink_merged before insert or update of inputs on public.projects
  for each row execute function planner_private.relink_project();
