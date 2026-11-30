import { sha256 } from '@uob/security';
import type { MigrationStatus } from '@uob/contracts';

export type Exec = (query: string) => Promise<Record<string, unknown>[]>;
export interface Migration { name: string; sql: string; probe: string }

const ENSURE = `create table if not exists public.uob_migrations (name text primary key, sha256 text not null, how text not null default 'applied', applied_at timestamptz not null default now()); alter table public.uob_migrations enable row level security;`;

/** applied = registrada e íntegra · adopted = já existe no banco mas sem registro · pending · diverged = arquivo mudou após aplicar */
export async function migrationStatus(exec: Exec, migrations: readonly Migration[]): Promise<MigrationStatus[]> {
  await exec(ENSURE);
  const rec = new Map((await exec('select name, sha256 from public.uob_migrations')).map((r) => [String(r.name), String(r.sha256)]));
  const out: MigrationStatus[] = [];
  for (const m of migrations) {
    const known = rec.get(m.name);
    if (known !== undefined) { out.push({ name: m.name, state: known === (await sha256(m.sql)) ? 'applied' : 'diverged' }); continue; }
    const probe = await exec(`select (${m.probe}) as present`);
    out.push({ name: m.name, state: probe[0]?.present === true ? 'adopted' : 'pending' });
  }
  return out;
}

export interface ApplyResult { done: { name: string; action: 'applied' | 'adopted' }[]; status: MigrationStatus[] }

export async function apply(exec: Exec, migrations: readonly Migration[]): Promise<ApplyResult> {
  const before = await migrationStatus(exec, migrations);
  const bad = before.find((s) => s.state === 'diverged');
  if (bad) throw new Error(`Divergência em ${bad.name}: migration já aplicada foi alterada. Crie uma nova migration em vez de editar.`);
  const done: ApplyResult['done'] = [];
  for (const m of migrations) {
    const state = before.find((s) => s.name === m.name)?.state;
    if (state === 'applied') continue;
    const hash = await sha256(m.sql);
    if (state === 'adopted') {
      await exec(`insert into public.uob_migrations(name, sha256, how) values ('${m.name}', '${hash}', 'adopted') on conflict do nothing;`);
      done.push({ name: m.name, action: 'adopted' });
    } else { // SQL + registro na mesma requisição (transação única): ou aplica tudo ou nada
      await exec(`${m.sql}\n;\ninsert into public.uob_migrations(name, sha256) values ('${m.name}', '${hash}');`);
      done.push({ name: m.name, action: 'applied' });
    }
  }
  const status = await migrationStatus(exec, migrations);
  if (status.some((s) => s.state !== 'applied')) throw new Error('Verificação pós-aplicação falhou: ' + JSON.stringify(status));
  return { done, status };
}
