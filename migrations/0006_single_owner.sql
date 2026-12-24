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
