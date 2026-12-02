import { useEffect, useState } from 'react';
import { Tasks } from './Chat';
import SupabaseAccounts from './SupabaseAccounts';
import { Apps } from './Apps';
import { Approvals, Card, Dashboard, Settings, Sovereign, STATE_COLOR, useOverview } from './Admin';
import { sb } from './supabase';
import { Lea } from './Lea';

interface DbAudit { seq: number; at: string; actor: string; action: string; resource: string; result: string; hash: string }
const PHASES: [string, string, 'done' | 'partial' | 'todo'][] = [
  ['0', 'Auditoria e plano', 'done'], ['1', 'Fundação e infraestrutura', 'done'], ['2', 'Segurança, identidade, autorização', 'done'],
  ['3', 'GitHub Connector', 'partial'], ['4', 'Supabase Connector', 'done'], ['5', 'Cloudflare Connector', 'partial'],
  ['6', 'Execution Engine', 'partial'], ['7', 'Runners isolados (LEA: pendente)', 'partial'], ['8', 'Orquestrador (chat)', 'partial'],
  ['9', 'Navegador autônomo', 'partial'], ['10', 'Dashboard e chat', 'partial'], ['11', 'Auditoria final e produção', 'partial'],
];
type Tab = 'dash' | 'apps' | 'tasks' | 'approvals' | 'supabase' | 'lea' | 'audit' | 'sovereign' | 'settings';
const NAV: [Tab, string, string][] = [['apps', 'Meus Apps', '▦'], ['tasks', 'Tarefas', '☰'], ['approvals', 'Aprovações', '✓'], ['dash', 'Dashboard', '◈'], ['supabase', 'Contas Supabase', '⬡'], ['lea', 'Executor Local', '❯_'], ['audit', 'Auditoria', '⛓'], ['sovereign', 'Controle Soberano', '■'], ['settings', 'Configurações', '⚙']];
const ADVANCED: Tab[] = ['supabase', 'lea', 'audit', 'sovereign', 'settings'];

export function Console({ orgId, onSignOut }: { orgId: string; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>('apps'); const [adv, setAdv] = useState(false);
  const { d } = useOverview(45000);
  const state = d?.state ?? 'ACTIVE';
  const waiting = d?.approvals.length ?? 0;
  const badge = (id: Tab) => id === 'approvals' && waiting > 0 ? <span className="ml-auto text-[10px] bg-warn text-void rounded px-1.5">{waiting}</span> : null;
  return (
    <div className="min-h-screen grid-bg scan flex">
      <aside className="w-64 shrink-0 border-r border-neon/10 bg-void/80 backdrop-blur p-5 hidden md:flex flex-col gap-1" aria-label="Navegação">
        <div className="mb-8"><div className="font-display text-xl font-black tracking-widest text-neon glow">UNIVERSAL</div><div className="font-display text-xs tracking-[.5em] text-plasma">OPS · BOT</div></div>
        {NAV.filter(([id]) => !ADVANCED.includes(id) || adv || tab === id).map(([id, label, icon]) => (
          <button key={id} onClick={() => setTab(id)} aria-current={tab === id} className={`text-left px-3 py-2.5 rounded-lg font-mono text-sm flex items-center gap-3 transition ${tab === id ? 'bg-neon/10 text-neon border border-neon/30 shadow-[0_0_20px_-5px_#22e4ff]' : 'text-slate-400 hover:text-neon hover:bg-white/5 border border-transparent'}`}>
            <span className="w-5 text-center" aria-hidden>{icon}</span>{label}{badge(id)}
          </button>))}
        <button onClick={() => setAdv(!adv)} aria-expanded={adv} className="text-left px-3 py-2 rounded-lg font-mono text-[11px] text-slate-500 hover:text-neon">{adv || ADVANCED.includes(tab) ? '▾' : '▸'} Avançado</button>
        <div className="mt-auto glass rounded-xl p-3 font-mono text-xs">
          <div className="text-slate-500">SISTEMA</div>
          <div className={`flex items-center gap-2 mt-1 ${STATE_COLOR[state]}`}><span className="w-2 h-2 rounded-full bg-current pulse" />{state}</div>
          <button onClick={onSignOut} className="mt-3 w-full text-[11px] text-slate-500 hover:text-alert">Sair</button>
        </div>
      </aside>
      <main className="flex-1 min-w-0 p-4 md:p-10 max-w-7xl">
        <nav aria-label="Navegação" className="md:hidden -mx-4 -mt-4 mb-6 px-3 py-2 flex gap-2 overflow-x-auto border-b border-neon/10 bg-void/90 sticky top-0 z-40 backdrop-blur">
          {NAV.map(([id, label, icon]) => <button key={id} onClick={() => setTab(id)} className={`shrink-0 px-3 py-2 rounded-lg font-mono text-xs border ${tab === id ? 'bg-neon/10 text-neon border-neon/40' : 'text-slate-400 border-white/10'}`}>{icon} {label}{id === 'approvals' && waiting > 0 ? ` (${waiting})` : ''}</button>)}
          <button onClick={onSignOut} className="shrink-0 px-3 py-2 rounded-lg font-mono text-xs text-slate-500 border border-white/10">Sair</button>
        </nav>
        {waiting > 0 && tab !== 'approvals' && <button onClick={() => setTab('approvals')} className="mb-5 w-full text-left rounded-xl border border-warn/50 bg-warn/10 p-3 font-mono text-xs text-warn">✓ {waiting} {waiting === 1 ? 'etapa aguarda' : 'etapas aguardam'} a sua aprovação — clique para revisar</button>}
        {state !== 'ACTIVE' && <div role="alert" className="mb-5 rounded-xl border border-alert/50 bg-alert/10 p-3 font-mono text-xs text-alert">Sistema {state}: o bot não aceita tarefas nem usa credenciais. Reative em Controle Soberano.</div>}
        <header className="mb-6"><h1 className="font-mono text-xs text-plasma tracking-widest">// {NAV.find((n) => n[0] === tab)![1].toUpperCase()}</h1></header>
        {tab === 'dash' && <Dashboard phases={PHASES} />}
        {tab === 'apps' && <Apps />}
        {tab === 'tasks' && <Tasks />}
        {tab === 'approvals' && <Approvals />}
        {tab === 'supabase' && <SupabaseAccounts />}
        {tab === 'lea' && <Lea />}
        {tab === 'audit' && <Audit orgId={orgId} />}
        {tab === 'sovereign' && <Sovereign onChanged={() => undefined} />}
        {tab === 'settings' && <Settings />}
      </main>
    </div>
  );
}

function Audit({ orgId }: { orgId: string }) {
  const [rows, setRows] = useState<DbAudit[] | null>(null); const [err, setErr] = useState(''); const [res, setRes] = useState<{ ok: boolean; total: number; broken: number | null } | null>(null);
  const load = async () => { const { data, error } = await sb.from('audit_log').select('seq,at,actor,action,resource,result,hash').eq('org_id', orgId).order('seq', { ascending: false }).limit(200); if (error) setErr(error.message); else { setErr(''); setRows((data ?? []) as DbAudit[]); } };
  useEffect(() => { void load(); }, []);
  const verify = async () => { setErr(''); const { data, error } = await sb.rpc('audit_verify', { p_org: orgId }); if (error) return setErr(error.message); const r = (data as { ok: boolean; total: number; broken_seq: number | null }[])[0]!; setRes({ ok: r.ok, total: Number(r.total), broken: r.broken_seq }); };
  return (
    <Card title="TRILHA DE AUDITORIA · ENCADEADA E ASSINADA PELO BANCO">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <button onClick={verify} className="px-4 py-2 rounded border border-neon/40 text-neon font-mono text-xs hover:bg-neon/10">Verificar cadeia no banco</button>
        <button onClick={load} className="px-4 py-2 rounded border border-white/10 font-mono text-xs hover:border-neon/40">↻ Atualizar</button>
        {res && <span role="status" className={`font-mono text-sm ${res.ok ? 'text-acid' : 'text-alert'}`}>{res.ok ? `✓ cadeia íntegra (${res.total} eventos)` : `✕ adulteração detectada no evento #${res.broken}`}</span>}
      </div>
      {err && <p role="alert" className="font-mono text-xs text-amber-300 mb-3">⚠ {err}. Se a tabela não existir, aplique a migration 0004 na aba Conexões.</p>}
      {!rows ? <p aria-busy="true" className="text-slate-500 font-mono text-sm">Carregando…</p> : !rows.length ? <p className="text-slate-500 font-mono text-sm">Nenhum evento gravado ainda.</p> : (
        <div className="overflow-auto"><table className="w-full font-mono text-xs">
          <thead className="text-slate-500 text-left"><tr><th className="py-2">#</th><th>Hora</th><th>Ator</th><th>Ação</th><th>Recurso</th><th>Resultado</th><th>Hash</th></tr></thead>
          <tbody>{rows.map((e) => <tr key={e.seq} className="border-t border-white/5"><td className="py-2 text-slate-500">{e.seq}</td><td>{new Date(e.at).toLocaleString('pt-BR')}</td><td className="text-plasma">{e.actor.split(':')[1] ?? e.actor}</td><td>{e.action}</td><td className="text-slate-400 break-all">{e.resource}</td><td className={e.result === 'ok' ? 'text-acid' : 'text-alert'}>{e.result}</td><td className="text-slate-500">{e.hash.slice(0, 12)}…</td></tr>)}</tbody>
        </table></div>)}
    </Card>
  );
}
