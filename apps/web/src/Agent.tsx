import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Card } from './Admin';

interface Tok { id: string; label: string; createdAt: number; expiresAt: number; revoked: boolean; uses: number; lastUsedAt?: number }
const btn = 'px-3 py-2 rounded border font-mono text-xs hover:brightness-125 disabled:opacity-40';

/** Token que SÓ propõe tarefas (Claude Code etc.). Não aprova, não muda política nem estado. Mostrado uma única vez. */
export function Agent() {
  const [list, setList] = useState<Tok[]>([]); const [label, setLabel] = useState('Claude Code'); const [days, setDays] = useState(7);
  const [fresh, setFresh] = useState(''); const [err, setErr] = useState('');
  const load = useCallback(() => api<Tok[]>('/api/agent/tokens').then(setList).catch((e) => setErr((e as Error).message)), []);
  useEffect(() => { void load(); }, [load]);
  const create = async () => { setErr(''); try { const r = await api<{ token: string }>('/api/agent/tokens', 'POST', { label, days }); setFresh(r.token); await load(); } catch (e) { setErr((e as Error).message); } };
  const revoke = async (id: string) => { setErr(''); try { await api(`/api/agent/tokens/${id}`, 'DELETE'); await load(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Card title="CANAL PARA AGENTES (SÓ PROPOSTA)" className="lg:col-span-2">
      <p className="font-mono text-[11px] text-slate-500 mb-3">O token deixa o Claude Code enviar propostas de tarefa ao bot. Ele nunca aprova nada, não altera política nem estado, e a proposta fica parada até você aceitar em Tarefas. Limite: 30 propostas por dia. O kill switch (DISABLED) invalida todos. Guarde o token só como variável de ambiente; não o cole em chats.</p>
      <div className="flex flex-wrap gap-2 font-mono text-xs mb-2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} className="font-mono text-xs" aria-label="Nome" />
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="font-mono text-xs">{[1, 7, 30].map((d) => <option key={d} value={d}>{d} dia(s)</option>)}</select>
        <button onClick={() => void create()} className={`${btn} border-neon text-neon`}>Criar token</button>
      </div>
      {fresh && <div className="font-mono text-xs border border-amber-300/50 rounded p-2 mb-2 break-all"><div className="text-amber-300 mb-1">Copie agora: ele não será mostrado de novo.</div><code>{fresh}</code><div><button onClick={() => setFresh('')} className={`${btn} border-white/20 text-slate-400 mt-2`}>Já guardei</button></div></div>}
      {list.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center gap-2 justify-between font-mono text-xs border-t border-white/5 py-2">
          <span>{t.label} · {t.id} · expira {new Date(t.expiresAt).toLocaleDateString()} · {t.uses} uso(s){t.revoked ? ' · REVOGADO' : t.expiresAt < Date.now() ? ' · EXPIRADO' : ''}</span>
          {!t.revoked && <button onClick={() => void revoke(t.id)} className={`${btn} border-red-400/40 text-red-400`}>Revogar</button>}
        </div>))}
      {err && <p role="alert" className="font-mono text-xs text-alert mt-2">✕ {err}</p>}
    </Card>
  );
}
