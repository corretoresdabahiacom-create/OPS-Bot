/**
 * AUDITOR INDEPENDENTE — Worker separado do bot, com armazenamento, segredo e verificações próprias.
 * Poderes: OBSERVAR e ENDURECER (pedir EMERGENCY_LOCKDOWN). Não tem como reativar, aprovar, alterar política ou ler o cofre.
 * Não confia no bot: recalcula a cadeia de hash do livro-razão, compara a Constituição com o hash fixado AQUI e vigia reativações sem integridade.
 */
import { hmacHex, safeEqual } from '@uob/security';
import { verifyLedger, type LedgerEntry, type SovRecord } from '../../api/src/sovereign';

export interface AKV { get(k: string): Promise<string | null>; put(k: string, v: string): Promise<void> }
export interface AEnv { MAIN_URL: string; AUDITOR_KEY: string; CONSTITUTION_SHA: string; STORE: AKV }
interface Witness { rec: SovRecord; externalLock: boolean; constitutionSha: string; expectedConstitution: string; ledger: { entries: LedgerEntry[]; head: { seq: number; hash: string } }; at: number }
interface Memory { seq: number; hash: string; version: number; state: string; miss: number; findings: { at: number; text: string }[]; lastRunAt: number }
const GENESIS = '0'.repeat(64);
const ACTORS = new Set(['owner', 'auditor', 'system', 'external-lock']);

export async function audit(env: AEnv, fetcher: typeof fetch = fetch, now = Date.now()): Promise<{ ok: boolean; findings: string[]; locked: boolean }> {
  const raw = await env.STORE.get('mem');
  const mem: Memory = raw ? (JSON.parse(raw) as Memory) : { seq: 0, hash: GENESIS, version: 0, state: 'ACTIVE', miss: 0, findings: [], lastRunAt: 0 };
  const findings: string[] = []; let locked = false; let w: Witness | null = null;
  const sign = async (method: string, path: string, body: string) => ({ 'x-uob-ts': String(now), 'x-uob-sig': await hmacHex(env.AUDITOR_KEY, `${now}.${method}.${path}.${body}`) });
  const path = `/api/auditor/witness?from=${mem.seq}`;
  try {
    const r = await fetcher(`${env.MAIN_URL}${path}`, { headers: await sign('GET', path, '') });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text(); const ts = r.headers.get('x-uob-ts') ?? ''; const sig = r.headers.get('x-uob-sig') ?? '';
    if (!safeEqual(sig, await hmacHex(env.AUDITOR_KEY, `${ts}.${text}`)) || Math.abs(now - Number(ts)) > 120_000) findings.push('Resposta do bot sem assinatura válida (impostor ou adulteração).');
    else w = JSON.parse(text) as Witness;
  } catch (e) { mem.miss++; if (mem.miss >= 3) findings.push(`Bot inacessível há ${mem.miss} verificações (${(e as Error).message}).`); }

  if (w) {
    mem.miss = 0;
    if (w.constitutionSha !== env.CONSTITUTION_SHA || w.expectedConstitution !== env.CONSTITUTION_SHA) findings.push('Constituição divergente do hash fixado no auditor.');
    if (w.ledger.head.seq < mem.seq) findings.push(`Livro-razão regrediu (#${w.ledger.head.seq} < #${mem.seq}).`);
    else {
      const v = await verifyLedger(w.ledger.entries, mem.hash, mem.seq);
      if (!v.ok) findings.push(`Livro-razão adulterado ou com lacuna no evento #${v.broken}.`);
      else if (w.ledger.entries.length === 0 && w.ledger.head.seq === mem.seq && w.ledger.head.hash !== mem.hash) findings.push('Livro-razão reescrito (mesmo número, hash diferente).');
      else {
        mem.seq = v.head.seq; mem.hash = v.head.hash;
        const states = w.ledger.entries.filter((e) => e.type === 'state');
        for (const e of states) {
          if (!ACTORS.has(e.actor)) findings.push(`Mudança de estado por ator desconhecido (${e.actor}) no evento #${e.seq}.`);
          if (e.data.to === 'ACTIVE' && (e.actor !== 'owner' || e.data.integrity !== true)) findings.push(`Reativação sem dono/verificação de integridade no evento #${e.seq}.`);
        }
        const last = states[states.length - 1];
        if (last && last.data.to !== w.rec.state && !w.externalLock) findings.push('Estado atual diverge do último evento do livro-razão.');
      }
    }
    if (w.rec.version < mem.version) findings.push('Versão do estado regrediu.');
    mem.version = Math.max(mem.version, w.rec.version); mem.state = w.rec.state;
    if (findings.length && w.rec.state !== 'EMERGENCY_LOCKDOWN') {
      const p = '/api/auditor/lock'; const body = JSON.stringify({ reason: findings.join(' | ').slice(0, 280) });
      try { locked = (await fetcher(`${env.MAIN_URL}${p}`, { method: 'POST', body, headers: await sign('POST', p, body) })).ok; } catch { locked = false; }
    }
  }
  for (const f of findings) mem.findings.push({ at: now, text: f });
  mem.findings = mem.findings.slice(-30); mem.lastRunAt = now;
  await env.STORE.put('mem', JSON.stringify(mem));
  return { ok: findings.length === 0, findings, locked };
}

export default {
  scheduled: (_e: unknown, env: AEnv, ctx: { waitUntil(p: Promise<unknown>): void }) => ctx.waitUntil(audit(env)),
  fetch: async () => new Response('ops-auditor: sem superfície pública.', { status: 404 }),
};
