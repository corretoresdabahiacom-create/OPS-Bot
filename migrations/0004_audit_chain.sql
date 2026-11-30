-- Auditoria persistente: o hash é calculado NO BANCO (o cliente não escolhe hash, ator nem horário).
-- Anexar exige sessão com MFA (aal2) e ser membro da organização; verificar exige owner/admin.

create or replace function public._audit_hash(o uuid, a text, ac text, r text, res text, prev text, t timestamptz) returns text
language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(concat_ws('|', o::text, a, ac, r, res, prev, to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'UTF8')), 'hex')
$$;

create or replace function public.audit_append(p_org uuid, p_action text, p_resource text, p_result text, p_source text default 'ui')
returns bigint language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); prev text; ts timestamptz := clock_timestamp(); act text; res text; ac text; sq bigint;
begin
  if uid is null then raise exception 'não autenticado'; end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2' then raise exception 'MFA obrigatório'; end if;
  if not exists (select 1 from memberships m where m.org_id = p_org and m.user_id = uid) then raise exception 'sem acesso à organização'; end if;
  if p_result not in ('ok', 'denied', 'error') then raise exception 'resultado inválido'; end if;
  if p_source !~ '^[a-z0-9._-]{1,30}$' then raise exception 'origem inválida'; end if;
  -- redige segredos e limita tamanho
  act := left(regexp_replace(p_action, '(sb_secret_|github_pat_|sbp_|gh[pousr]_|sk-)[A-Za-z0-9_-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}', '[REDACTED]', 'g'), 300);
  res := left(regexp_replace(p_resource, '(sb_secret_|github_pat_|sbp_|gh[pousr]_|sk-)[A-Za-z0-9_-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}', '[REDACTED]', 'g'), 300);
  ac := uid::text || ':' || p_source;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 0));
  select hash into prev from audit_log where org_id = p_org order by seq desc limit 1;
  prev := coalesce(prev, repeat('0', 64));
  insert into audit_log(org_id, actor, action, resource, result, prev_hash, hash, at)
  values (p_org, ac, act, res, p_result, prev, _audit_hash(p_org, ac, act, res, p_result, prev, ts), ts)
  returning seq into sq;
  return sq;
end $$;

create or replace function public.audit_verify(p_org uuid)
returns table(ok boolean, total bigint, broken_seq bigint) language plpgsql security definer set search_path = public as $$
declare r record; prev text := repeat('0', 64); n bigint := 0;
begin
  if (auth.jwt()->>'aal') is distinct from 'aal2' then raise exception 'MFA obrigatório'; end if;
  if not has_role(p_org, array['owner', 'admin']) then raise exception 'sem permissão'; end if;
  for r in select * from audit_log where org_id = p_org order by seq loop
    n := n + 1;
    if r.prev_hash <> prev or r.hash <> _audit_hash(p_org, r.actor, r.action, r.resource, r.result, r.prev_hash, r.at) then
      return query select false, n, r.seq; return;
    end if;
    prev := r.hash;
  end loop;
  return query select true, n, null::bigint;
end $$;

revoke all on function public.audit_append(uuid, text, text, text, text), public.audit_verify(uuid), public._audit_hash(uuid, text, text, text, text, text, timestamptz) from public, anon;
grant execute on function public.audit_append(uuid, text, text, text, text), public.audit_verify(uuid) to authenticated;
-- leitura continua pela policy audit_read (owner/admin); nenhuma escrita direta para o cliente.
revoke insert, update, delete on public.audit_log from authenticated;
