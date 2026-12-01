// @ts-nocheck — roda só com Postgres real: UOB_TEST_PG="-h /tmp -p 5544 -U pgu" npm test
import { describe, expect, it } from 'vitest';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { MIGRATIONS } from '../src/migrations.generated';
import { PgStore, SovereignCore, dispatch } from '../../../apps/api/src/sovereign';

const PG = process.env.UOB_TEST_PG?.split(' ').filter(Boolean);
const run = promisify(execFile);
const psql = (db: string, sql: string) => { const r = spawnSync('psql', [...PG!, '-d', db, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr }; };
const must = (db: string, sql: string) => { const r = psql(db, sql); if (!r.ok) throw new Error(r.err); return r.out; };
const DB = 'uob_sov';
const KEY = 'k'.repeat(40);
const HASH = (await import('node:crypto')).createHash('sha256').update(KEY).digest('hex');
const OWNER = '11111111-1111-1111-1111-111111111111', ORG = '22222222-2222-2222-2222-222222222222';
const asRole = (role: string, claims: Record<string, unknown>, sql: string) => `begin; set local role ${role}; select set_config('request.jwt.claims', '${JSON.stringify(claims)}', true); select set_config('request.jwt.claim.sub', '${claims.sub ?? ''}', true); ${sql}; commit;`;

describe.skipIf(!PG)('armazenamento reserva em Postgres real (sov_rpc, RLS, privilégios)', () => {
  it('prepara banco', () => {
    psql('postgres', `drop database if exists ${DB}`); must('postgres', `create database ${DB}`);
    const r = spawnSync('psql', [...PG!, '-d', DB, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', 'packages/connectors/test/auth-stub.sql'], { encoding: 'utf8' }); expect(r.status).toBe(0);
    for (const m of MIGRATIONS) must(DB, m.sql);
    must(DB, `insert into auth.users values ('${OWNER}'); insert into public.organizations (id, name, owner_id) values ('${ORG}', 'o', '${OWNER}'); insert into public.memberships values ('${ORG}', '${OWNER}', 'owner')`);
  });
  it('sem chave provisionada, ninguém entra (nem com chave qualquer)', () => {
    expect(psql(DB, asRole('anon', {}, `select public.sov_rpc('${KEY}', 'ping')`)).ok).toBe(false);
  });
  it('provisionar: anon NÃO; autenticado sem MFA NÃO; não-dono NÃO; dono aal2 SIM', () => {
    const q = `select public.sov_provision('${HASH}')`;
    expect(psql(DB, asRole('anon', {}, q)).ok).toBe(false);
    expect(psql(DB, asRole('authenticated', { sub: OWNER, aal: 'aal1' }, q)).ok).toBe(false);
    expect(psql(DB, asRole('authenticated', { sub: '33333333-3333-3333-3333-333333333333', aal: 'aal2' }, q)).ok).toBe(false);
    expect(psql(DB, asRole('authenticated', { sub: OWNER, aal: 'aal2' }, `select public.sov_provision('nao-e-hash')`)).ok).toBe(false);
    expect(psql(DB, asRole('authenticated', { sub: OWNER, aal: 'aal2' }, q)).ok).toBe(true);
  });
  it('tabelas do schema sov são invisíveis para anon/authenticated (privilégio e RLS)', () => {
    for (const role of ['anon', 'authenticated']) for (const t of ['sov.kv', 'sov.meta']) {
      expect(psql(DB, asRole(role, { sub: OWNER, aal: 'aal2' }, `select * from ${t}`)).ok).toBe(false);
      expect(psql(DB, asRole(role, { sub: OWNER, aal: 'aal2' }, `insert into ${t} (k, v) values ('x', '1')`)).ok).toBe(false);
    }
    expect(psql(DB, `select has_schema_privilege('anon', 'sov', 'usage'), has_schema_privilege('authenticated', 'sov', 'usage')`).out).toBe('f|f');
    expect(psql(DB, `select relrowsecurity from pg_class where oid in ('sov.kv'::regclass, 'sov.meta'::regclass)`).out).toBe('t\nt');
    expect(psql(DB, `select count(*) from pg_policies where schemaname = 'sov'`).out).toBe('0'); // RLS sem policy = nega tudo
  });
  it('chave errada/ausente é negada; certa funciona; função roda sem search_path perigoso', () => {
    expect(psql(DB, asRole('anon', {}, `select public.sov_rpc('errada', 'ping')`)).ok).toBe(false);
    expect(psql(DB, asRole('anon', {}, `select public.sov_rpc(null, 'ping')`)).ok).toBe(false);
    expect(psql(DB, asRole('anon', {}, `select public.sov_rpc('${KEY}', 'drop-everything')`)).ok).toBe(false);
    expect(psql(DB, asRole('anon', {}, `select public.sov_rpc('${KEY}', 'ping')`)).ok).toBe(true);
    expect(psql(DB, `select prosecdef, proconfig::text from pg_proc where proname in ('sov_rpc') `).out).toContain('search_path=');
  });
  const call = (op, args) => run('psql', [...PG, '-d', DB, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', asRole('anon', {}, `select public.sov_rpc('${KEY}', '${op}', $j$${JSON.stringify(args)}$j$::jsonb)`)]).then((r) => JSON.parse(r.stdout.split('\n').filter((l) => l.startsWith('{')).pop() ?? '{}'));
  it('núcleo soberano sobre o SQL real: CAS, 8 corridas simultâneas ⇒ 1 vencedor, restrict nunca afrouxa', async () => {
    const core = new SovereignCore(new PgStore(call, 30)); await core.init('ACTIVE');
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => core.cas(1, i % 2 ? 'PAUSED' : 'DISABLED', `o${i}`)));
    expect(rs.filter((r) => r.ok).length).toBe(1);
    const cur = await core.read(); expect(cur.version).toBe(2);
    await core.restrict('EMERGENCY_LOCKDOWN', 'auditor'); expect((await core.restrict('ACTIVE', 'auditor')).state).toBe('EMERGENCY_LOCKDOWN');
  }, 60000);
  it('token de uso único sobre SQL real: 6 takes simultâneos ⇒ 1 entrega; limites de tamanho/lote', async () => {
    const core = new SovereignCore(new PgStore(call, 30));
    await dispatch(core, { op: 'once.put', k: 'tk', v: { a: 1 }, exp: Date.now() + 60000 });
    const rs = await Promise.all(Array.from({ length: 6 }, () => dispatch(core, { op: 'once.take', k: 'tk', now: Date.now() })));
    expect(rs.filter(Boolean).length).toBe(1);
    const g = (await call('ping', {})).gen;
    await expect(call('commit', { gen: g, writes: Array.from({ length: 201 }, (_, i) => ({ k: `k${i}`, v: 1 })) })).rejects.toThrow();
    await expect(call('commit', { gen: g, writes: [{ k: 'big', v: 'x'.repeat(70000) }] })).rejects.toThrow();
    await expect(call('commit', { gen: g, writes: [{ k: '', v: 1 }] })).rejects.toThrow();
  }, 60000);
});
