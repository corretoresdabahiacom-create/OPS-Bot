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
    expect(r1.done.map((d) => d.action)).toEqual(['applied', 'applied', 'applied', 'applied', 'applied', 'applied']);
    const r2 = await apply(exec, MIGRATIONS);
    expect(r2.done).toEqual([]);
    expect(r2.status.every((s) => s.state === 'applied')).toBe(true);
  });
  it('adota migrations aplicadas manualmente e aplica só o que falta', async () => {
    const db = fresh('uob_t2');
    for (const m of MIGRATIONS.slice(0, 2)) psql(db, m.sql);
    const exec = mkExec(db);
    expect((await migrationStatus(exec, MIGRATIONS)).map((s) => s.state)).toEqual(['adopted', 'adopted', 'pending', 'pending', 'pending', 'pending']);
    const r = await apply(exec, MIGRATIONS);
    expect(r.done.map((d) => d.action)).toEqual(['adopted', 'adopted', 'applied', 'applied', 'applied', 'applied']);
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

describe.skipIf(!PG)('auditoria encadeada no banco (0004)', () => {
  const U1 = '11111111-1111-1111-1111-111111111111', U2 = '22222222-2222-2222-2222-222222222222', ORG = '99999999-9999-9999-9999-999999999999';
  const as = (db: string, uid: string, aal: string, sql: string) =>
    psql(db, `begin; set local role authenticated; select set_config('request.jwt.claim.sub','${uid}',true), set_config('request.jwt.claims','{"aal":"${aal}"}',true); ${sql}; commit;`)
      .split('\n').filter((l) => l && !/^(BEGIN|COMMIT|SET)$/.test(l) && !l.includes(uid) ).join('\n');
  const setup = async (name: string) => {
    const db = fresh(name); await apply(mkExec(db), MIGRATIONS);
    psql(db, `insert into auth.users values ('${U1}'),('${U2}'); insert into public.organizations(id,name,owner_id) values ('${ORG}','t','${U1}'); insert into public.memberships(org_id,user_id,role) values ('${ORG}','${U1}','owner')`);
    return db;
  };
  it('single-owner (0006): conta estranha não cria organização nem troca a chave do substituto', async () => {
    const db = await setup('uob_a0');
    const X = '66666666-6666-6666-6666-666666666666'; psql(db, `insert into auth.users values ('${X}')`);
    expect(() => as(db, X, 'aal2', "select public.create_organization('invasor')")).toThrow();
    psql(db, `insert into public.organizations(name,owner_id,created_at) values ('antiga-invasora','${X}', now() + interval '1 day')`);
    psql(db, `insert into public.memberships(org_id,user_id,role) select id,'${X}','owner' from public.organizations where owner_id='${X}'`);
    expect(() => as(db, X, 'aal2', "select public.sov_provision(repeat('a',64))")).toThrow();
    expect(as(db, U1, 'aal2', "select public.sov_provision(repeat('b',64))").trim()).toBe('t');
  });
  it('encadeia, verifica e detecta adulteração', async () => {
    const db = await setup('uob_a1');
    for (const a of ['um', 'dois', 'tres']) as(db, U1, 'aal2', `select public.audit_append('${ORG}','${a}','r','ok','test')`);
    expect(as(db, U1, 'aal2', `select ok, total from public.audit_verify('${ORG}')`).trim()).toBe('t|3');
    psql(db, `alter table public.audit_log disable trigger audit_immutable; update public.audit_log set result='denied' where action='dois'; alter table public.audit_log enable trigger audit_immutable`);
    expect(as(db, U1, 'aal2', `select ok from public.audit_verify('${ORG}')`).trim()).toBe('f');
  });
  it('exige aal2 e vínculo com a organização; cliente não escreve nem altera', async () => {
    const db = await setup('uob_a2');
    expect(() => as(db, U1, 'aal1', `select public.audit_append('${ORG}','x','r','ok')`)).toThrow(/MFA/);
    expect(() => as(db, U2, 'aal2', `select public.audit_append('${ORG}','x','r','ok')`)).toThrow(/sem acesso/);
    expect(() => as(db, U1, 'aal2', `insert into public.audit_log(org_id,actor,action,resource,result,prev_hash,hash) values ('${ORG}','a','b','c','ok','0','0')`)).toThrow(/permission denied/);
    as(db, U1, 'aal2', `select public.audit_append('${ORG}','x','r','ok')`);
    expect(() => as(db, U1, 'aal2', `update public.audit_log set result='error'`)).toThrow();
  });
  it('redige segredos e fixa o ator no servidor', async () => {
    const db = await setup('uob_a3');
    as(db, U1, 'aal2', `select public.audit_append('${ORG}','usou sbp_${'a'.repeat(30)}','r','ok','agent')`);
    const row = psql(db, `select action, actor from public.audit_log`).trim();
    expect(row).toBe(`usou [REDACTED]|${U1}:agent`);
  });
});
