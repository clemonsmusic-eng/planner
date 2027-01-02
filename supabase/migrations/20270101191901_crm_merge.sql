-- A single transaction is required: deleting the second contact alone would
-- cascade its private history and detach completed clients. Only the private
-- function can relink the otherwise read-only completed directory.
create schema if not exists planner_private;
revoke all on schema planner_private from public, anon;
grant usage on schema planner_private to authenticated;

create or replace function planner_private.merge_crm_contacts(review jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  survivor text := review->'contact'->>'id';
  duplicate text := review->>'duplicate';
  person jsonb := review->'contact';
  history jsonb := review->'history';
  row_data jsonb;
  delta jsonb;
  source jsonb;
  target jsonb;
  group_key text;
  now_version timestamptz;
  was_blocked boolean;
begin
  if auth.uid() is null or public.is_admin() is not true then
    raise exception 'Only administrators can merge contacts.' using errcode = '42501';
  end if;
  if nullif(survivor,'') is null or nullif(duplicate,'') is null or survivor = duplicate or
      coalesce(nullif(btrim(person->>'company'),''),nullif(btrim(person->>'name'),'')) is null then
    raise exception 'Choose two different CRM contacts.';
  end if;

  -- Hold writers while validating the complete set of incoming links. This
  -- rare, explicit admin operation never rewrites whole project documents.
  lock table public.crm_contacts, public.crm_relationships, public.projects,
    public.app_settings, public.completed_clients in share row exclusive mode;
  select to_jsonb(c) into target from public.crm_contacts c where c.id = survivor
    and c.updated_at = (review->>'keepVersion')::timestamptz;
  select to_jsonb(c) into source from public.crm_contacts c where c.id = duplicate
    and c.updated_at = (review->>'dropVersion')::timestamptz;
  if source is null or target is null then
    raise exception 'A contact changed. Sync and review the merge again.';
  end if;
  if (lower(btrim(target->>'contact_type')) = 'community') is distinct from
     (lower(btrim(source->>'contact_type')) = 'community') then
    raise exception 'A community cannot be merged into a person.';
  end if;
  if (select updated_at from public.crm_relationships where id=survivor) is distinct from
       (review->>'keepHistoryVersion')::timestamptz or
     (select updated_at from public.crm_relationships where id=duplicate) is distinct from
       (review->>'dropHistoryVersion')::timestamptz then
    raise exception 'Contact history changed. Sync and review the merge again.';
  end if;
  select exists (select 1 from public.crm_relationships where id in (survivor,duplicate)
    and status='Do not contact') into was_blocked;
  if history->>'id' is distinct from survivor or jsonb_typeof(history->'activities') is distinct from 'array'
    or (was_blocked and ((history->>'status') is distinct from 'Do not contact'
       or nullif(history->>'followUpDate','') is not null)) then
    raise exception 'Invalid contact history or opt-out.';
  end if;
  update public.crm_contacts set
    company=person->>'company', name=person->>'name', work_phone=person->>'workPhone',
    cell_phone=person->>'cellPhone', email=person->>'email', address=person->>'address',
    service_description=person->>'serviceDescription', notes=person->>'notes'
    where id=survivor;
  insert into public.crm_relationships(id,status,follow_up_date,follow_up_note,activities)
    values (survivor, history->>'status', nullif(history->>'followUpDate','')::date,
      history->>'followUpNote', history->'activities')
    on conflict (id) do update set status=excluded.status, follow_up_date=excluded.follow_up_date,
      follow_up_note=excluded.follow_up_note, activities=excluded.activities;

  for row_data in select value from jsonb_array_elements(review->'projects') loop
    delta := row_data->'patch';
    if jsonb_typeof(delta) is distinct from 'object' or
        delta - array['contacts','contractors','communityId'] <> '{}'::jsonb then
      raise exception 'Invalid project contact update.';
    end if;
    update public.projects set inputs = inputs || delta
      where id=row_data->>'id' and updated_at=(row_data->>'version')::timestamptz;
    if not found then raise exception 'Project changed. Sync and review the merge again.'; end if;
  end loop;

  for row_data in select value from jsonb_array_elements(review->'groups') loop
    group_key := 'community_group/' || (row_data->>'id');
    select updated_at into now_version from public.app_settings where key=group_key;
    if now_version is distinct from (row_data->>'version')::timestamptz then
      raise exception 'Community changed. Sync and review the merge again.';
    end if;
    if row_data->>'id' = duplicate then
      delete from public.app_settings where key=group_key;
    elsif row_data->'value'->>'id' = row_data->>'id' and jsonb_typeof(row_data->'value'->'members') = 'array' then
      insert into public.app_settings(key,value) values(group_key,row_data->'value')
        on conflict (key) do update set value=excluded.value;
    else raise exception 'Invalid community group.'; end if;
  end loop;

  -- A stale preview can omit a new reference even when versions of every
  -- row it displayed match. Never leave dangling links in that situation.
  if exists (select 1 from public.projects p where
       p.inputs->>'communityId'=duplicate
       or p.inputs->'contacts' @> jsonb_build_array(jsonb_build_object('crmId',duplicate))
       or p.inputs->'contractors' @> jsonb_build_array(jsonb_build_object('contacts',
          jsonb_build_array(jsonb_build_object('crmId',duplicate)))))
     or exists (select 1 from public.app_settings s where starts_with(s.key,'community_group/') and
       (s.key='community_group/'||duplicate or s.value->>'coordinatorId'=duplicate or
        s.value->'members' @> jsonb_build_array(jsonb_build_object('contactId',duplicate)) or
        s.value->'excludedIds' @> jsonb_build_array(duplicate))) then
    raise exception 'A link changed. Sync and review the merge again.';
  end if;
  update public.completed_clients set crm_id=survivor where crm_id=duplicate;
  delete from public.crm_contacts where id=duplicate;
end;
$$;
revoke all on function planner_private.merge_crm_contacts(jsonb) from public, anon, authenticated;
grant execute on function planner_private.merge_crm_contacts(jsonb) to authenticated;

create or replace function public.merge_crm_contacts(review jsonb)
returns void language sql security invoker set search_path = ''
as $$ select planner_private.merge_crm_contacts(review); $$;
revoke all on function public.merge_crm_contacts(jsonb) from public, anon, authenticated;
grant execute on function public.merge_crm_contacts(jsonb) to authenticated;
