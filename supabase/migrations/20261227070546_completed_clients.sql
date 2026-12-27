-- Imported move history is independent of the scheduling and device sync tables.
-- The directory reads it alongside archived projects and can link a confirmed match.
create table public.completed_clients (
  id uuid primary key default gen_random_uuid(),
  project_id text unique references public.projects(id) on delete set null,
  crm_id text references public.crm_contacts(id) on delete set null,
  first_name text not null default '',
  last_name text not null default '',
  nickname text not null default '',
  community text not null default '',
  room text not null default '',
  move_date date,
  month_day text not null default '',
  move_type text not null default '',
  contacts jsonb not null default '[]'::jsonb,
  pets text not null default '',
  notes text not null default '',
  check (btrim(first_name) <> '' or btrim(last_name) <> ''),
  check (month_day = '' or (move_date is null and month_day ~ '^(0?[1-9]|1[0-2])/(0?[1-9]|[12][0-9]|3[01])$')),
  check (jsonb_typeof(contacts) = 'array')
);

create index completed_clients_crm_id_idx on public.completed_clients (crm_id);

alter table public.completed_clients enable row level security;
revoke all on public.completed_clients from public, anon, authenticated;
grant select on public.completed_clients to authenticated;
create policy "Admins can read client history"
  on public.completed_clients for select to authenticated
  using ((select public.is_admin()));
