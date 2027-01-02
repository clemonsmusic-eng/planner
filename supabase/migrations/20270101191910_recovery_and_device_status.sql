-- Automatic recovery of synced records. No credentials, invitations or device secrets.
create schema if not exists planner_private;
revoke create on schema planner_private from public, anon, authenticated;
create extension if not exists pg_cron;

create table public.planner_devices (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  device_id uuid not null,
  label text not null check (length(label) between 1 and 80),
  last_success timestamptz,
  reported_at timestamptz not null default clock_timestamp(),
  phase text not null check (phase in ('idle','offline','error','syncing','conflict','unlinked')),
  pending integer not null check (pending>=0),
  files integer not null check (files>=0),
  last_error text check (length(last_error)<=250),
  error_at timestamptz,
  primary key(user_id,device_id)
);
alter table public.planner_devices enable row level security;
revoke all on public.planner_devices from public, anon, authenticated;
grant select, insert, update on public.planner_devices to authenticated;
create policy "Admins see device reports, individuals see their own" on public.planner_devices
  for select to authenticated using ((select public.is_admin()) or user_id=(select auth.uid()));
create policy "Send own status" on public.planner_devices for insert to authenticated
  with check (user_id=(select auth.uid()) and (select public.my_role()) is not null);
create policy "Update own status" on public.planner_devices for update to authenticated
  using (user_id=(select auth.uid()) and (select public.my_role()) is not null)
  with check (user_id=(select auth.uid()) and (select public.my_role()) is not null);
create function planner_private.received_at() returns trigger language plpgsql set search_path='' as $$
begin
  new.reported_at:=clock_timestamp();
  return new;
end $$;
revoke all on function planner_private.received_at() from public,anon,authenticated;
create trigger planner_device_report before insert or update on public.planner_devices
  for each row execute function planner_private.received_at();

create table public.planner_versions (
  revision bigint generated always as identity primary key,
  recorded_at timestamptz not null default clock_timestamp(),
  actor uuid, actor_name text not null,
  entity text not null, record_id text not null, label text not null,
  operation text not null check (operation in ('insert','update','delete','daily','restore')),
  fields text[] not null default '{}',
  backup_day date,
  snapshot jsonb
);
alter table public.planner_versions enable row level security;
revoke all on public.planner_versions from public,anon,authenticated;
grant select on public.planner_versions to authenticated;
create policy "Administrative change history" on public.planner_versions
  for select to authenticated using ((select public.is_admin()));
create index planner_versions_by_row on public.planner_versions(entity,record_id,revision desc);
create index planner_versions_activity on public.planner_versions(revision desc) where backup_day is null;
create unique index planner_daily_once on public.planner_versions(backup_day,entity,record_id) where backup_day is not null;

create function planner_private.record_label(data jsonb) returns text language sql immutable set search_path='' as $$
 select coalesce(nullif(data->>'client_name',''),nullif(data#>>'{inputs,projectName}',''),
   nullif(data->>'name',''),nullif(data->>'company',''),nullif(data->>'label',''),
   nullif(data->>'last_name',''),data->>'key',data->>'id','Record')
$$;
revoke all on function planner_private.record_label(jsonb) from public,anon,authenticated;

-- An update captures the exact pre-change values for rollback. Inserts capture
-- the original record. Trigger attribution always comes from the signed-in session.
create function planner_private.log_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  before_row jsonb := case when tg_op='INSERT' then '{}'::jsonb else to_jsonb(old) end;
  after_row jsonb := case when tg_op='DELETE' then '{}'::jsonb else to_jsonb(new) end;
  source_row jsonb := case when tg_op='INSERT' then after_row else before_row end;
  description jsonb := case when tg_op='DELETE' then before_row else after_row end;
  who uuid := auth.uid();
  changes text[];
  action text := lower(tg_op);
begin
  select array_agg(k order by k) into changes from (
    select key k from jsonb_object_keys(before_row || after_row) key
    where key not in ('updated_at','created_at','created_by','client_name','project_manager_id','inputs','documents')
      and before_row->key is distinct from after_row->key
    union
    select prefix||'.'||n from (values ('inputs'),('documents')) as fields(prefix)
    cross join lateral jsonb_object_keys(
      coalesce(nullif(before_row->prefix,'null'::jsonb),'{}') ||
      coalesce(nullif(after_row->prefix,'null'::jsonb),'{}')
    ) n where before_row->prefix->n is distinct from after_row->prefix->n
  ) t;
  if changes is null and tg_op='UPDATE' then return null; end if;
  if current_setting('planner.restore',true) = 'on' and public.is_admin() then action:='restore'; end if;
  insert into public.planner_versions(actor,actor_name,entity,record_id,label,operation,fields,snapshot)
  values(who,coalesce((select coalesce(nullif(full_name,''),email) from public.profiles where id=who),
        case when who is null then 'Database' else who::text end),
      tg_table_name,coalesce(source_row->>'id',source_row->>'key'),planner_private.record_label(description),
      action,coalesce(changes,'{}'),case when tg_table_name in ('projects','team_members') then source_row end);
  return null;
end $$;
revoke all on function planner_private.log_change() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['projects','team_members','crm_contacts','crm_relationships','completed_clients',
    'automation_actions','app_settings','supply_items','supply_categories','lists','phase_templates',
    'service_categories','checklist_sections'] loop
    execute format('create trigger planner_audit after insert or update or delete on public.%I
      for each row execute function planner_private.log_change()',t);
  end loop;
end $$;

-- Capture every project and Team member once per UTC date even with no browsers open.
-- Only generated recovery records are rotated. The underlying planner data is untouched.
create function planner_private.daily_recovery() returns void language plpgsql set search_path='' as $$
declare
  d date := (now() at time zone 'UTC')::date;
begin
  insert into public.planner_versions(actor_name,entity,record_id,label,operation,backup_day,snapshot)
    select 'Daily backup', kind, data->>'id', planner_private.record_label(data), 'daily', d, data
    from (select 'projects' kind,to_jsonb(p) data from public.projects p
      union all select 'team_members',to_jsonb(t) from public.team_members t) originals
    on conflict do nothing;
  delete from public.planner_versions where backup_day < d-34 or
    (backup_day is null and recorded_at < now()-interval '90 days');
end $$;
revoke all on function planner_private.daily_recovery() from public,anon,authenticated;
select planner_private.daily_recovery();
select cron.schedule('planner-daily-recovery', '5 8 * * *', 'select planner_private.daily_recovery()');

-- Restore through normal administrator RLS. The original server row is locked and
-- checked against the version the reviewer saw. Retain current login associations.
create function public.restore_planner_version(p_revision bigint, p_part text, p_expected timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
  v public.planner_versions%rowtype;
  prior public.projects%rowtype;
  live public.projects%rowtype;
  worker public.team_members%rowtype;
  stamp timestamptz;
  k text;
  docs jsonb;
  pics jsonb;
  updates jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_admin(),false) then raise exception 'Admin access required'; end if;
  select * into strict v from public.planner_versions where revision=p_revision;
  if v.snapshot is null or v.entity not in ('team_members','projects') or v.snapshot->>'id' is distinct from v.record_id
    then raise exception 'No restorable data'; end if;
  perform set_config('planner.restore','on',true);
  if v.entity='team_members' and p_part='team' then
    worker:=jsonb_populate_record(null::public.team_members,v.snapshot);
    select updated_at into stamp from public.team_members where id=v.record_id for update;
    if stamp is distinct from p_expected then raise exception 'The Team record changed. Refresh and review again.'; end if;
    if stamp is null then
      insert into public.team_members(id,name,phase_roles,availability,min_hours_per_week,max_hours_per_week,
        is_priority,experience,time_off,sort_order)
      values(worker.id,worker.name,worker.phase_roles,worker.availability,worker.min_hours_per_week,
        worker.max_hours_per_week,worker.is_priority,worker.experience,worker.time_off,worker.sort_order);
    else
      update public.team_members set name=worker.name,phase_roles=worker.phase_roles,availability=worker.availability,
        min_hours_per_week=worker.min_hours_per_week,max_hours_per_week=worker.max_hours_per_week,
        is_priority=worker.is_priority,experience=worker.experience,time_off=worker.time_off,sort_order=worker.sort_order
        where id=worker.id;
    end if;
  elsif v.entity='projects' then
    prior:=jsonb_populate_record(null::public.projects,v.snapshot);
    select * into live from public.projects where id=v.record_id for update;
    if live.updated_at is distinct from p_expected then raise exception 'The project changed. Refresh and review again.'; end if;
    if live.id is null and p_part='project' then
      insert into public.projects(id,inputs,schedule,checklist,documents,created_at,created_by)
      values(prior.id,prior.inputs,prior.schedule,prior.checklist,prior.documents,prior.created_at,auth.uid());
    elsif live.id is null then raise exception 'Restore the whole project first.';
    elsif p_part='project' then
      update public.projects set inputs=prior.inputs,schedule=prior.schedule,checklist=prior.checklist,documents=prior.documents where id=live.id;
    elsif p_part='schedule' then
      updates:=live.inputs;
      foreach k in array array['phaseDateMoves','shiftEdits','addedShifts','removedShifts','shiftNotes','shiftStartTimes','dateOverrides'] loop
        updates:=updates-k;
        if prior.inputs ? k then updates:=jsonb_set(updates,array[k],prior.inputs->k,true); end if;
      end loop;
      update public.projects set inputs=updates,schedule=prior.schedule where id=live.id;
    elsif p_part='inventory' then
      docs:=coalesce(live.documents,'{}');
      foreach k in array array['furniture','finalInventory','roomDimensions'] loop
        docs:=docs-k;
        if prior.documents ? k then docs:=jsonb_set(docs,array[k],prior.documents->k,true); end if;
      end loop;
      select coalesce(jsonb_agg(x),'[]') into pics from (
        select x from jsonb_array_elements(coalesce(live.documents#>'{photos,Inventory}','[]')) x
          where nullif(x->>'inventoryItemId','') is null
        union all
        select x from jsonb_array_elements(coalesce(prior.documents#>'{photos,Inventory}','[]')) x
          where nullif(x->>'inventoryItemId','') is not null
      ) photos;
      docs:=jsonb_set(docs,'{photos}',coalesce(docs->'photos','{}')||jsonb_build_object('Inventory',pics));
      update public.projects set documents=docs where id=live.id;
    else raise exception 'Invalid restore scope'; end if;
  else raise exception 'Invalid restore scope'; end if;
  perform set_config('planner.restore','off',true);
  return v.record_id;
end $$;
revoke all on function public.restore_planner_version(bigint,text,timestamptz) from public,anon,authenticated;
grant execute on function public.restore_planner_version(bigint,text,timestamptz) to authenticated;
