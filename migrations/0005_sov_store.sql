-- 0005: armazenamento RESERVA do estado soberano (substituto do Durable Object).
-- Segurança: schema privado (não exposto pela API REST), RLS ligado SEM policies, nenhum privilégio para anon/authenticated.
-- Único acesso: public.sov_rpc(chave, op, args), SECURITY DEFINER, que só responde com a chave correta (guardamos só o SHA-256 dela).
create schema if not exists sov;
revoke all on schema sov from public, anon, authenticated;

create table if not exists sov.kv (k text primary key check (length(k) between 1 and 200), v jsonb not null);
create table if not exists sov.meta (id boolean primary key default true check (id), gen bigint not null default 0, key_hash text check (key_hash is null or key_hash ~ '^[0-9a-f]{64}$'), set_at timestamptz);
insert into sov.meta (id) values (true) on conflict do nothing;
alter table sov.kv enable row level security;
alter table sov.meta enable row level security;
revoke all on all tables in schema sov from public, anon, authenticated;

-- Transação otimista: leituras devolvem a geração; o commit só vale se a geração não mudou (serializável).
create or replace function public.sov_rpc(p_key text, p_op text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; w jsonb; n int := 0; pfx text;
begin
  select gen, key_hash into m from sov.meta where id;
  if m.key_hash is null or p_key is null or encode(sha256(convert_to(p_key, 'utf8')), 'hex') <> m.key_hash then
    raise exception 'denied' using errcode = '28000';
  end if;
  if p_op = 'ping' then return jsonb_build_object('gen', m.gen); end if;
  if p_op = 'get' then
    return jsonb_build_object('gen', m.gen, 'v', (select v from sov.kv where k = p_args->>'k'));
  end if;
  if p_op = 'list' then
    pfx := coalesce(p_args->>'prefix', '');
    return jsonb_build_object('gen', m.gen, 'rows', coalesce((select jsonb_agg(jsonb_build_object('k', k, 'v', v) order by k) from (select k, v from sov.kv where starts_with(k, pfx) order by k limit 1000) t), '[]'::jsonb));
  end if;
  if p_op = 'commit' then
    select gen into m from sov.meta where id for update;
    if m.gen <> (p_args->>'gen')::bigint then return jsonb_build_object('ok', false, 'gen', m.gen); end if;
    if jsonb_typeof(p_args->'writes') <> 'array' or jsonb_array_length(p_args->'writes') > 200 then raise exception 'writes inválido'; end if;
    for w in select * from jsonb_array_elements(p_args->'writes') loop
      if length(coalesce(w->>'k', '')) not between 1 and 200 then raise exception 'chave inválida'; end if;
      if coalesce((w->>'del')::boolean, false) then delete from sov.kv where k = w->>'k';
      else
        if w->'v' is null or octet_length((w->'v')::text) > 65536 then raise exception 'valor inválido'; end if;
        insert into sov.kv (k, v) values (w->>'k', w->'v') on conflict (k) do update set v = excluded.v;
      end if;
      n := n + 1;
    end loop;
    update sov.meta set gen = gen + 1 where id;
    return jsonb_build_object('ok', true, 'gen', m.gen + 1, 'n', n);
  end if;
  raise exception 'op desconhecida';
end $$;

-- Só o PROPRIETÁRIO autenticado com MFA (aal2) define/troca o hash da chave de acesso.
create or replace function public.sov_provision(p_hash text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'aal', '') <> 'aal2' then raise exception 'denied' using errcode = '28000'; end if;
  if not exists (select 1 from public.memberships where user_id = auth.uid() and role = 'owner') then raise exception 'denied' using errcode = '28000'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'hash inválido'; end if;
  update sov.meta set key_hash = p_hash, set_at = now() where id;
  return true;
end $$;

revoke all on function public.sov_rpc(text, text, jsonb), public.sov_provision(text) from public, anon, authenticated;
grant execute on function public.sov_rpc(text, text, jsonb) to anon, authenticated;
grant execute on function public.sov_provision(text) to authenticated;
