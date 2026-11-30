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
