-- Contas Supabase múltiplas por organização + vínculo projeto → conta.
-- Segredos ficam no Supabase Vault (vault_secret_id); esta tabela guarda só metadados.
create table public.supabase_accounts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  label text not null,
  auth_method text not null default 'pat' check (auth_method in ('pat','oauth')),
  vault_secret_id uuid,
  project_limit int not null default 2 check (project_limit > 0),
  project_count int not null default 0,
  organizations text[] not null default '{}',
  status text not null default 'active' check (status in ('active','invalid','revoked')),
  last_checked_at timestamptz,
  created_at timestamptz default now(),
  unique (org_id, label)
);
create table public.project_supabase_bindings (
  project_id uuid primary key references public.projects(id) on delete cascade,
  account_id uuid not null references public.supabase_accounts(id),
  project_ref text not null,
  bound_by uuid not null references auth.users(id),
  bound_at timestamptz default now()
);
alter table public.supabase_accounts enable row level security;
alter table public.project_supabase_bindings enable row level security;
create policy sba_read on public.supabase_accounts for select using (has_role(org_id, array['owner','admin']));
create policy sba_owner on public.supabase_accounts for all using (has_role(org_id, array['owner'])) with check (has_role(org_id, array['owner']));
create policy psb_read on public.project_supabase_bindings for select using (has_role(project_org(project_id), array['owner','admin','member']));
create policy psb_owner on public.project_supabase_bindings for all using (has_role(project_org(project_id), array['owner'])) with check (has_role(project_org(project_id), array['owner']) and bound_by = auth.uid());
-- vault_secret_id nunca é exposto ao cliente. REVOKE de coluna não vale se existe GRANT na tabela inteira,
-- então removemos o grant da tabela e concedemos somente as colunas seguras.
revoke all on public.supabase_accounts from anon, authenticated;
grant select (id, org_id, label, auth_method, project_limit, project_count, organizations, status, last_checked_at, created_at) on public.supabase_accounts to authenticated;
grant insert (org_id, label, auth_method, project_limit) on public.supabase_accounts to authenticated;
grant update (label, project_limit) on public.supabase_accounts to authenticated;
revoke all on public.project_supabase_bindings from anon;
