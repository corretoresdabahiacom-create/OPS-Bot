import { describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sem tipos
import { lock, unlock, status } from '../../../scripts/breakglass.mjs';

const cfg = { token: 't', account: 'a1', script: 'ops-bot' };
const rec = (fail = false) => { const calls: string[] = []; const f: typeof fetch = async (u, i) => { calls.push(`${i?.method} ${String(u).replace('https://api.cloudflare.com/client/v4/accounts/a1', '')} ${i?.body ?? ''}`); return fail ? new Response(JSON.stringify({ success: false, errors: [{ message: 'no' }] }), { status: 403 }) : new Response(JSON.stringify({ success: true, result: [{ name: 'EXTERNAL_LOCK' }] })); }; return { calls, f }; };
describe('break-glass (administração independente do Worker)', () => {
  it('lock define o secret direto na Cloudflare; --kill também desliga workers.dev e o cron', async () => {
    const a = rec(); await lock(a.f, cfg, { now: new Date('2026-12-01T00:00:00Z') });
    expect(a.calls).toEqual(['PUT /workers/scripts/ops-bot/secrets {"name":"EXTERNAL_LOCK","text":"2026-12-01T00:00:00.000Z","type":"secret_text"}']);
    const b = rec(); await lock(b.f, cfg, { kill: true });
    expect(b.calls.map((c) => c.split(' ').slice(0, 2).join(' '))).toEqual(['PUT /workers/scripts/ops-bot/secrets', 'POST /workers/scripts/ops-bot/subdomain', 'PUT /workers/scripts/ops-bot/schedules']);
  });
  it('unlock só remove a trava e avisa que a reativação exige MFA + integridade no painel', async () => {
    const a = rec(); const msg = await unlock(a.f, cfg); expect(a.calls[0]).toBe('DELETE /workers/scripts/ops-bot/secrets/EXTERNAL_LOCK '); expect(msg.join()).toContain('MFA');
  });
  it('erro da Cloudflare é propagado (nunca finge que travou)', async () => {
    await expect(lock(rec(true).f, cfg)).rejects.toThrow(/Cloudflare 403/);
    expect((await status(rec().f, cfg)).trava).toBe(true);
  });
});
