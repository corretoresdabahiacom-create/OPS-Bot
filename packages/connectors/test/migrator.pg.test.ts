// @ts-nocheck — roda só com Postgres real: UOB_TEST_PG="-h /tmp -p 5544 -U pgu" npm test
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../src/migrations.generated';
import { apply, migrationStatus } from '../src/migrator';

const PG = process.env.UOB_TEST_PG?.split(' ').filter(Boolean);
const psql = (db: string, sql: string, extra: string[] = []) => {
  const r = spawnSync('psql', [...PG!, '-d', db, '-X', '-At', '-v', 'ON_ERROR_STOP=1', ...extra, '-c', sql], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
};
const mkExec = (db: string) => async (q: string) =>
  /^\s*select/i.test(q) ? JSON.parse(psql(db, `select coalesce(json_agg(t), '[]'::json) from (${q.replace(/;\s*$/, '')}) t`)) : (psql(db, q), []);
const fresh = (name: string) => {
  psql('postgres', `drop database if exists ${name}`); psql('postgres', `create database ${name}`);
  const r = spawnSync('psql', [...PG!, '-d', name, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', 'packages/connectors/test/auth-stub.sql'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return name;
};

describe.skipIf(!PG)('migrator em Postgres real', () => {
  it('aplica em banco vazio, é idempotente e registra hash', async () => {
    const exec = mkExec(fresh('uob_t1'));
    expect((await migrationStatus(exec, MIGRATIONS)).every((s) => s.state === 'pending')).toBe(true);
    const r1 = await apply(exec, MIGRATIONS);
    expect(r1.done.map((d) => d.action)).toEqual(['applied', 'applied', 'applied']);
    const r2 = await apply(exec, MIGRATIONS);
    expect(r2.done).toEqual([]);
    expect(r2.status.every((s) => s.state === 'applied')).toBe(true);
  });
  it('adota migrations aplicadas manualmente e aplica só o que falta', async () => {
    const db = fresh('uob_t2');
    for (const m of MIGRATIONS.slice(0, 2)) psql(db, m.sql);
    const exec = mkExec(db);
    expect((await migrationStatus(exec, MIGRATIONS)).map((s) => s.state)).toEqual(['adopted', 'adopted', 'pending']);
    const r = await apply(exec, MIGRATIONS);
    expect(r.done.map((d) => d.action)).toEqual(['adopted', 'adopted', 'applied']);
  });
  it('detecta divergência e recusa aplicar', async () => {
    const db = fresh('uob_t3'); const exec = mkExec(db);
    await apply(exec, MIGRATIONS);
    psql(db, `update public.uob_migrations set sha256 = 'alterado' where name = '${MIGRATIONS[0]!.name}'`);
    await expect(apply(exec, MIGRATIONS)).rejects.toThrow(/Divergência/);
  });
  it('falha atômica: SQL inválido não registra a migration', async () => {
    const exec = mkExec(fresh('uob_t4'));
    await expect(apply(exec, [...MIGRATIONS, { name: '9999_quebrada', sql: 'create table t_ok(a int); select 1/0;', probe: 'false' }])).rejects.toThrow();
    const st = await migrationStatus(exec, [...MIGRATIONS, { name: '9999_quebrada', sql: 'x', probe: 'false' }]);
    expect(st.find((s) => s.name === '9999_quebrada')!.state).toBe('pending');
    expect(psql('uob_t4', "select to_regclass('public.t_ok') is null").trim()).toBe('t');
  });
  it('arquivos SQL e módulo gerado estão em sincronia', () => {
    for (const m of MIGRATIONS) expect(readFileSync(`migrations/${m.name}.sql`, 'utf8').replace(/\r\n/g, '\n')).toBe(m.sql);
  });
});
