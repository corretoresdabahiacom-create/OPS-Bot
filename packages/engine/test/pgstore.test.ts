import { describe, expect, it } from 'vitest';
import { PgStore, SovereignCore, verifyLedger } from '../../../apps/api/src/sovereign';
import { fakeRpc } from './helpers/fake-rpc';

describe('PgStore (armazenamento reserva)', () => {
  it('núcleo soberano funciona igual: init, CAS, restrict, ledger íntegro', async () => {
    const f = fakeRpc(); const core = new SovereignCore(new PgStore(f.call));
    const r = await core.init('PAUSED'); expect(r.version).toBe(1);
    expect((await core.cas(1, 'ACTIVE', 'owner')).ok).toBe(true);
    expect((await core.cas(1, 'DISABLED', 'owner')).ok).toBe(false); // versão velha
    expect((await core.restrict('EMERGENCY_LOCKDOWN', 'auditor')).state).toBe('EMERGENCY_LOCKDOWN');
    expect((await core.restrict('ACTIVE', 'auditor')).state).toBe('EMERGENCY_LOCKDOWN'); // nunca afrouxa
    expect((await verifyLedger((await core.ledger(0, 1000)).entries, '0'.repeat(64), 0)).ok).toBe(true);
  });
  it('concorrência: 12 CAS simultâneos com a mesma versão ⇒ exatamente 1 vence', async () => {
    const f = fakeRpc(); f.setLatency(8); const core = new SovereignCore(new PgStore(f.call)); await core.init('ACTIVE');
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => core.cas(1, i % 2 ? 'PAUSED' : 'DISABLED', `o${i}`)));
    expect(rs.filter((r) => r.ok).length).toBe(1);
  });
  it('transação é atômica: erro no meio não grava nada; leitura reflete escritas pendentes', async () => {
    const f = fakeRpc(); const s = new PgStore(f.call);
    await expect(s.transaction(async (t) => { await t.put('a', 1); await t.put('b', 2); throw new Error('x'); })).rejects.toThrow('x');
    expect(f.kv.size).toBe(0);
    await s.transaction(async (t) => { await t.put('p:1', { n: 1 }); await t.put('p:2', { n: 2 }); expect(await t.list('p:')).toHaveLength(2); await t.del('p:1'); expect(await t.list('p:')).toEqual([{ n: 2 }]); expect(await t.get('p:1')).toBeUndefined(); });
    expect([...f.kv.keys()]).toEqual(['p:2']);
  });
  it('tokens de uso único: take concorrente entrega a exatamente um', async () => {
    const f = fakeRpc(); f.setLatency(6); const { dispatch } = await import('../../../apps/api/src/sovereign');
    const core = new SovereignCore(new PgStore(f.call)); await core.init('ACTIVE');
    await dispatch(core, { op: 'once.put', k: 't', v: { x: 1 }, exp: Date.now() + 60_000 });
    const rs = await Promise.all(Array.from({ length: 8 }, () => dispatch(core, { op: 'once.take', k: 't', now: Date.now() })));
    expect(rs.filter((r) => r).length).toBe(1);
  });
  it('conflito persistente falha fechado (erro), nunca grava às cegas', async () => {
    const f = fakeRpc(); const s = new PgStore(async (op, a) => (op === 'commit' ? { ok: false, gen: 99 } : f.call(op, a)), 3);
    await expect(s.transaction(async (t) => { await t.put('k', 1); })).rejects.toThrow(/persistente/); expect(f.kv.size).toBe(0);
  });
  it('erro de rede/negação propaga (o chamador assume LOCKDOWN)', async () => {
    const s = new PgStore(async () => { throw new Error('denied'); });
    await expect(new SovereignCore(s).read()).rejects.toThrow('denied');
  });
});
