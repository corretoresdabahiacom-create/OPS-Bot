-- Universal Ops Bot — núcleo multi-tenant, aprovações, auditoria e controle soberano.
-- NÃO executado automaticamente. Aplicar em projeto de DESENVOLVIMENTO após aprovação (R3).
create extension if not exists pgcrypto;

create table public.organizations (id uuid primary key default gen_random_uuid(), name text not null, owner_id uuid not null references auth.users(id), created_at timestamptz default now());
create table public.memberships (org_id uuid references public.organizations(id) on delete cascade, user_id uuid references auth.users(id) on delete cascade, role text not null check (role in ('owner','admin','member','viewer')), primary key (org_id, user_id));
create table public.projects (id uuid primary key default gen_random_uuid(), org_id uuid not null references public.organizations(id) on delete cascade, name text not null, created_at timestamptz default now());
create index on public.projects(org_id);

-- Metadados de conexão. O segredo fica no cofre (Vault), nunca nesta tabela.
create table public.connections (id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade, provider text not null, scopes text[] not null default '{}', vault_secret_id uuid, status text not null default 'pending', expires_at timestamptz, revoked_at timestamptz, created_at timestamptz default now());
create table public.policies (id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade, rule jsonb not null, created_by uuid not null references auth.users(id), created_at timestamptz default now());
create table public.approvals (id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects(id) on delete cascade, operation_id text not null, fingerprint text not null, risk text not null check (risk in ('R1','R2','R3','R4')), summary jsonb not null, approved_by uuid references auth.users(id), status text not null default 'pending' check (status in ('pending','approved','rejected','used','expired')), expires_at timestamptz not null, used_at timestamptz, created_at timestamptz default now());

-- Auditoria imutável: encadeada por hash, sem UPDATE/DELETE.
create table public.audit_log (seq bigserial primary key, org_id uuid not null references public.organizations(id), actor text not null, action text not null, resource text not null, result text not null, prev_hash text not null, hash text not null, at timestamptz default now());
create or replace function public.forbid_mutation() returns trigger language plpgsql as $$ begin raise exception 'audit_log é append-only'; end $$;
create trigger audit_immutable before update or delete on public.audit_log for each row execute function public.forbid_mutation();

-- Estado soberano (singleton por organização). Somente owner com MFA (aal2) altera.
create table public.system_state (org_id uuid primary key references public.organizations(id) on delete cascade, state text not null default 'ACTIVE' check (state in ('ACTIVE','PAUSED','DISABLED','EMERGENCY_LOCKDOWN')), changed_by uuid references auth.users(id), changed_at timestamptz default now());
create table public.constitution_versions (version int primary key, sha256 text not null, created_by uuid not null references auth.users(id), created_at timestamptz default now());

create or replace function public.has_role(o uuid, roles text[]) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from memberships m where m.org_id = o and m.user_id = auth.uid() and m.role = any(roles)) $$;
create or replace function public.project_org(p uuid) returns uuid language sql stable security definer set search_path = public as $$ select org_id from projects where id = p $$;

alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.projects enable row level security;
alter table public.connections enable row level security;
alter table public.policies enable row level security;
alter table public.approvals enable row level security;
alter table public.audit_log enable row level security;
alter table public.system_state enable row level security;
alter table public.constitution_versions enable row level security;

create policy org_read on public.organizations for select using (has_role(id, array['owner','admin','member','viewer']));
create policy org_create on public.organizations for insert with check (owner_id = auth.uid());
create policy mem_read on public.memberships for select using (has_role(org_id, array['owner','admin','member','viewer']));
create policy mem_admin on public.memberships for all using (has_role(org_id, array['owner'])) with check (has_role(org_id, array['owner']));
create policy proj_read on public.projects for select using (has_role(org_id, array['owner','admin','member','viewer']));
create policy proj_write on public.projects for all using (has_role(org_id, array['owner','admin'])) with check (has_role(org_id, array['owner','admin']));
create policy conn_read on public.connections for select using (has_role(project_org(project_id), array['owner','admin','member']));
create policy conn_write on public.connections for all using (has_role(project_org(project_id), array['owner','admin'])) with check (has_role(project_org(project_id), array['owner','admin']));
create policy pol_read on public.policies for select using (has_role(project_org(project_id), array['owner','admin','member']));
create policy pol_write on public.policies for all using (has_role(project_org(project_id), array['owner']) and (auth.jwt()->>'aal') = 'aal2') with check (has_role(project_org(project_id), array['owner']) and (auth.jwt()->>'aal') = 'aal2');
create policy appr_read on public.approvals for select using (has_role(project_org(project_id), array['owner','admin','member']));
create policy appr_decide on public.approvals for update using (has_role(project_org(project_id), array['owner','admin']) and status = 'pending') with check (approved_by = auth.uid());
create policy audit_read on public.audit_log for select using (has_role(org_id, array['owner','admin']));
create policy state_read on public.system_state for select using (has_role(org_id, array['owner','admin','member']));
create policy state_owner on public.system_state for update using (has_role(org_id, array['owner']) and (auth.jwt()->>'aal') = 'aal2') with check (changed_by = auth.uid());
create policy const_read on public.constitution_versions for select using (auth.uid() is not null);
-- Inserções em audit_log, approvals e constitution_versions: somente pelo backend (secret key). Sem policy de insert = negado ao cliente.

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

-- Bootstrap seguro: a 1ª organização só nasce via função (exige MFA/aal2) e cria dono + estado soberano.
create or replace function public.create_organization(org_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); oid uuid;
begin
  if uid is null then raise exception 'não autenticado'; end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2' then raise exception 'MFA obrigatório'; end if;
  if exists (select 1 from organizations where owner_id = uid) then raise exception 'organização já existe'; end if;
  insert into organizations(name, owner_id) values (left(trim(org_name), 80), uid) returning id into oid;
  insert into memberships(org_id, user_id, role) values (oid, uid, 'owner');
  insert into system_state(org_id, changed_by) values (oid, uid);
  return oid;
end $$;
revoke all on function public.create_organization(text) from public, anon;
grant execute on function public.create_organization(text) to authenticated;

-- Sem criação direta de organização pelo cliente e sem acesso anônimo às tabelas/funções do núcleo.
drop policy if exists org_create on public.organizations;
revoke all on public.organizations, public.memberships, public.projects, public.connections, public.policies,
  public.approvals, public.audit_log, public.system_state, public.constitution_versions from anon;
revoke all on function public.has_role(uuid, text[]), public.project_org(uuid) from public, anon;
grant execute on function public.has_role(uuid, text[]), public.project_org(uuid) to authenticated;

-- Teste de invasão: qualquer conta nova criava a própria organização e virava "owner". O bot tem um dono só.
create or replace function public.create_organization(org_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); oid uuid;
begin
  if uid is null then raise exception 'não autenticado'; end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2' then raise exception 'MFA obrigatório'; end if;
  lock table organizations in exclusive mode;
  if exists (select 1 from organizations) then raise exception 'este bot já tem dono (single-owner)'; end if;
  insert into organizations(name, owner_id) values (left(trim(org_name), 80), uid) returning id into oid;
  insert into memberships(org_id, user_id, role) values (oid, uid, 'owner');
  insert into system_state(org_id, changed_by) values (oid, uid);
  return oid;
end $$;

create or replace function public.sov_provision(p_hash text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'aal', '') <> 'aal2' then raise exception 'denied' using errcode = '28000'; end if;
  if not exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.role = 'owner'
    and m.org_id = (select o.id from public.organizations o order by o.created_at, o.id limit 1)) then raise exception 'denied' using errcode = '28000'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'hash inválido'; end if;
  update sov.meta set key_hash = p_hash, set_at = now() where id;
  return true;
end $$;
