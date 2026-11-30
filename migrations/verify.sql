-- Rode após apply_all.sql. Todas as linhas devem retornar ok = true.
select 'RLS ligada em todas as tabelas' as check,
  bool_and(c.relrowsecurity) as ok
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('organizations','memberships','projects','connections','policies','approvals','audit_log','system_state','constitution_versions','supabase_accounts','project_supabase_bindings');
select 'anon sem acesso a supabase_accounts' as check,
  not has_table_privilege('anon','public.supabase_accounts','select') as ok;
select 'authenticated sem ler vault_secret_id' as check,
  not has_column_privilege('authenticated','public.supabase_accounts','vault_secret_id','select') as ok;
select 'audit_log append-only (trigger)' as check,
  exists (select 1 from pg_trigger where tgname = 'audit_immutable') as ok;
