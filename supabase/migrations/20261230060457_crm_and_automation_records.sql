-- CRM history is private to administrators. Existing contacts are unchanged.
create table public.crm_relationships (
  id text primary key references public.crm_contacts(id) on delete cascade,
  status text not null default '',
  follow_up_date date,
  follow_up_note text not null default '',
  activities jsonb not null default '[]'::jsonb check (jsonb_typeof(activities) = 'array'),
  updated_at timestamptz not null default now()
);
alter table public.crm_relationships enable row level security;
revoke all on public.crm_relationships from anon, public, authenticated;
grant select, insert, update, delete on public.crm_relationships to authenticated;
create policy "Administrators manage CRM history" on public.crm_relationships
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create trigger touch_crm_relationships before update on public.crm_relationships
  for each row execute function public.touch_updated_at();

-- One decision per occurrence. Global and CRM decisions stay with admins.
create table public.automation_actions (
  id text primary key,
  project_id text references public.projects(id) on delete cascade,
  status text not null check (status in ('open','snoozed','done')),
  until_date date,
  label text not null,
  due date not null,
  updated_at timestamptz not null default now(),
  check ((status = 'snoozed') = (until_date is not null))
);
create index automation_project_idx on public.automation_actions(project_id);
alter table public.automation_actions enable row level security;
revoke all on public.automation_actions from anon, public, authenticated;
grant select, insert, update on public.automation_actions to authenticated;
create policy "Manage actions on editable projects" on public.automation_actions
  for all to authenticated
  using ((select public.is_admin()) or (starts_with(id, 'p/' || project_id || '/') and exists (
    select 1 from public.projects p where p.id = project_id and public.can_edit_project(p.project_manager_id)
  )))
  with check ((select public.is_admin()) or (starts_with(id, 'p/' || project_id || '/') and exists (
    select 1 from public.projects p where p.id = project_id and public.can_edit_project(p.project_manager_id)
  )));
create trigger touch_automation_actions before update on public.automation_actions
  for each row execute function public.touch_updated_at();

alter publication supabase_realtime add table public.crm_relationships, public.automation_actions;
