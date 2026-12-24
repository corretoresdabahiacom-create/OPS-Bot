// Gera packages/connectors/src/migrations.generated.ts a partir de migrations/NNNN_*.sql
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const probes = {
  '0001_core_security': "to_regclass('public.organizations') is not null",
  '0002_supabase_accounts': "to_regclass('public.supabase_accounts') is not null",
  '0004_audit_chain': "to_regprocedure('public.audit_append(uuid,text,text,text,text)') is not null",
  '0006_single_owner': "exists (select 1 from pg_proc where proname = 'create_organization' and prosrc like '%single-owner%')",
  '0005_sov_store': "to_regprocedure('public.sov_rpc(text,text,jsonb)') is not null",
  '0003_bootstrap_auth': "exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_organization')",
};
const items = readdirSync('migrations').filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort().map((f) => {
  const name = f.replace(/\.sql$/, '');
  if (!probes[name]) throw new Error(`Defina um probe para ${name} em scripts/gen-migrations.mjs`);
  return { name, sql: readFileSync(`migrations/${f}`, 'utf8').replace(/\r\n/g, '\n'), probe: probes[name] };
});
writeFileSync('packages/connectors/src/migrations.generated.ts',
  `// GERADO por scripts/gen-migrations.mjs — não edite.\nexport const MIGRATIONS: { name: string; sql: string; probe: string }[] = ${JSON.stringify(items, null, 2)};\n`);
console.log(`gerado: ${items.map((i) => i.name).join(', ')}`);
