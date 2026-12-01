import { useCallback, useEffect, useState } from 'react';
import { api, poll } from './api';

interface Health { active: 'do' | 'pg' | 'invalido'; durableObject: { bound: boolean; ok: boolean }; supabase: { ok: boolean } }
const NAME = { do: 'Durable Object', pg: 'Supabase', invalido: 'inválido' } as const;
const btn = 'px-3 py-2 rounded border font-mono text-xs hover:brightness-125';
const Dot = ({ ok }: { ok: boolean }) => <span className={ok ? 'text-acid' : 'text-alert'}>{ok ? '● responde' : '○ não responde'}</span>;

/** Armazenamento do estado soberano: ativo, saúde dos dois, preparar o substituto e trocar (manual, com confirmação). */
export function StorePanel() {
  const [h, setH] = useState<Health | null>(null); const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [ask, setAsk] = useState<'do' | 'pg' | ''>(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setH(await api<Health>('/api/system/store')); setErr(''); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); return poll(() => void load(), 60000); }, [load]);
  const run = async (fn: () => Promise<string>) => { setBusy(true); setErr(''); setMsg(''); try { setMsg(await fn()); } catch (e) { setErr((e as Error).message); } setBusy(false); setAsk(''); await load(); };
  const provision = () => run(async () => { const r = await api<{ ready: boolean }>('/api/system/store/provision', 'POST'); return r.ready ? '✓ Substituto preparado e respondendo.' : 'Chave registrada, mas o banco ainda não responde.'; });
  const sw = (to: 'do' | 'pg') => run(async () => { const r = await api<{ note: string; state: string }>('/api/system/store/switch', 'POST', { to }); return `✓ Agora usando ${NAME[to]}. Estado: ${r.state}. ${r.note}`; });
  const reconcile = () => run(async () => { const r = await api<{ ok: boolean; errors: string[] }>('/api/system/reconcile', 'POST'); return r.ok ? '✓ Índices recalculados: conexões, contas Supabase e tarefas devem reaparecer.' : `Parcial: ${r.errors.join('; ')}`; });
  if (!h) return <p className="font-mono text-xs text-slate-500 mt-4">{err ? `⚠ ${err}` : 'Carregando armazenamento…'}</p>;
  const other: 'do' | 'pg' = h.active === 'pg' ? 'do' : 'pg';
  const activeDown = h.active === 'do' ? !h.durableObject.ok : h.active === 'pg' ? !h.supabase.ok : true;
  return (
    <div className="mt-4 pt-4 border-t border-white/10 font-mono text-xs space-y-2">
      <div className="text-slate-500 tracking-widest">ARMAZENAMENTO DO ESTADO</div>
      <div>Ativo: <b className="text-white">{NAME[h.active]}</b></div>
      <div className="text-slate-400">Durable Object: {h.durableObject.bound ? <Dot ok={h.durableObject.ok} /> : <span className="text-warn">não ligado</span>}</div>
      <div className="text-slate-400">Supabase (reserva): <Dot ok={h.supabase.ok} /></div>
      {activeDown && <p role="alert" className="text-alert">⚠ O armazenamento ativo não responde: o bot está bloqueado por segurança. {h[other === 'pg' ? 'supabase' : 'durableObject'].ok ? `Você pode trocar para ${NAME[other]}.` : ''}</p>}
      <p className="text-slate-500">Se conexões, contas Supabase ou tarefas sumirem do painel sem motivo, a causa provável é a cota diária de list() do KV (plano grátis da Cloudflare): o bot já se protege sozinho e recalcula 1×/dia, mas você pode forçar agora.</p>
      <div className="flex flex-wrap gap-2 pt-1">
        <button disabled={busy} onClick={reconcile} className={`${btn} border-acid/40 text-acid`}>Reconciliar índices agora</button>
        {!h.supabase.ok && <button disabled={busy} onClick={provision} className={`${btn} border-neon/40 text-neon`}>Preparar substituto (Supabase)</button>}
        {ask === other
          ? <><span className="self-center text-warn">Trocar para {NAME[other]}? O sistema fica PAUSADO até você reativar; PCs (LEA) precisam parear de novo.</span><button disabled={busy} onClick={() => sw(other)} className={`${btn} border-warn text-warn`}>Sim, trocar</button><button onClick={() => setAsk('')} className={`${btn} border-white/20 text-slate-300`}>Cancelar</button></>
          : <button disabled={busy || (other === 'pg' ? !h.supabase.ok : !h.durableObject.bound)} onClick={() => setAsk(other)} className={`${btn} border-warn/50 text-warn disabled:opacity-30`}>Trocar para {NAME[other]}</button>}
      </div>
      {msg && <p role="status" className="text-acid">{msg}</p>}{err && <p role="alert" className="text-alert">✕ {err}</p>}
    </div>
  );
}
