import { useEffect, useState } from 'react';
import Wizard from './Wizard';
import { Chat, Tasks } from './Chat';
import SupabaseAccounts from './SupabaseAccounts';
import { Approvals, Card, Dashboard, Settings, Sovereign, STATE_COLOR, useOverview } from './Admin';
import { sb } from './supabase';
import { api } from './api';

interface DbAudit { seq: number; at: string; actor: string; action: string; resource: string; result: string; hash: string }
const PHASES: [string, string, 'done' | 'partial' | 'todo'][] = [
  ['0', 'Auditoria e plano', 'done'], ['1', 'Fundação e infraestrutura', 'done'], ['2', 'Segurança, identidade, autorização', 'done'],
  ['3', 'GitHub Connector', 'partial'], ['4', 'Supabase Connector', 'done'], ['5', 'Cloudflare Connector', 'partial'],
  ['6', 'Execution Engine', 'partial'], ['7', 'Runners isolados (LEA: pendente)', 'partial'], ['8', 'Orquestrador (chat)', 'partial'],
  ['9', 'Navegador autônomo', 'partial'], ['10', 'Dashboard e chat', 'partial'], ['11', 'Auditoria final e produção', 'partial'],
];
type Tab = 'dash' | 'chat' | 'tasks' | 'approvals' | 'wizard' | 'supabase' | 'lea' | 'audit' | 'sovereign' | 'settings';
const NAV: [Tab, string, string][] = [['dash', 'Dashboard', '◈'], ['chat', 'Chat', '❯'], ['tasks', 'Tarefas', '☰'], ['approvals', 'Aprovações', '✓'], ['wizard', 'Conexões', '✦'], ['supabase', 'Contas Supabase', '⬡'], ['lea', 'Executor Local', '❯_'], ['audit', 'Auditoria', '⛓'], ['sovereign', 'Controle Soberano', '■'], ['settings', 'Configurações', '⚙']];

export function Console({ orgId, onSignOut }: { orgId: string; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>('dash');
  const { d } = useOverview(10000);
  const state = d?.state ?? 'ACTIVE';
  const waiting = d?.approvals.length ?? 0;
  const badge = (id: Tab) => id === 'approvals' && waiting > 0 ? <span className="ml-auto text-[10px] bg-warn text-void rounded px-1.5">{waiting}</span> : null;
  return (
    <div className="min-h-screen grid-bg scan flex">
      <aside className="w-64 shrink-0 border-r border-neon/10 bg-void/80 backdrop-blur p-5 hidden md:flex flex-col gap-1" aria-label="Navegação">
        <div className="mb-8"><div className="font-display text-xl font-black tracking-widest text-neon glow">UNIVERSAL</div><div className="font-display text-xs tracking-[.5em] text-plasma">OPS · BOT</div></div>
        {NAV.map(([id, label, icon]) => (
          <button key={id} onClick={() => setTab(id)} aria-current={tab === id} className={`text-left px-3 py-2.5 rounded-lg font-mono text-sm flex items-center gap-3 transition ${tab === id ? 'bg-neon/10 text-neon border border-neon/30 shadow-[0_0_20px_-5px_#22e4ff]' : 'text-slate-400 hover:text-neon hover:bg-white/5 border border-transparent'}`}>
            <span className="w-5 text-center" aria-hidden>{icon}</span>{label}{badge(id)}
          </button>))}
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
        {state !== 'ACTIVE' && <div role="alert" className="mb-5 rounded-xl border border-alert/50 bg-alert/10 p-3 font-mono text-xs text-alert">Sistema {state}: o bot não aceita tarefas nem usa credenciais. Reative em Controle Soberano.</div>}
        <header className="mb-8"><div className="font-mono text-xs text-plasma tracking-widest">// {NAV.find((n) => n[0] === tab)![1].toUpperCase()}</div><h1 className="font-display text-3xl font-bold text-white mt-1">Central de Operações Autônomas</h1></header>
        {tab === 'dash' && <Dashboard phases={PHASES} />}
        {tab === 'chat' && <Chat />}
        {tab === 'tasks' && <Tasks />}
        {tab === 'approvals' && <Approvals />}
        {tab === 'wizard' && <Wizard />}
        {tab === 'supabase' && <SupabaseAccounts />}
        {tab === 'lea' && <Lea />}
        {tab === 'audit' && <Audit orgId={orgId} />}
        {tab === 'sovereign' && <Sovereign onChanged={() => undefined} />}
        {tab === 'settings' && <Settings />}
      </main>
    </div>
  );
}

function Lea() {
  const [exe, setExe] = useState('git'); const [args, setArgs] = useState('status'); const [cwd, setCwd] = useState('C:\\Projetos\\app'); const [root, setRoot] = useState('C:\\Projetos');
  const [res, setRes] = useState<{ ok: boolean; reasons: string[] } | null>(null); const [err, setErr] = useState('');
  const check = async () => { setErr(''); try { setRes(await api('/api/lea/validate', 'POST', { executable: exe, args: args.split(/\s+/).filter(Boolean), cwd, allowedRoots: [root] })); } catch (e) { setErr((e as Error).message); } };
  return (
    <div className="grid lg:grid-cols-2 gap-5">
      <Card title="VALIDADOR DE COMANDOS · POWERSHELL">
        <div className="space-y-3 text-xs font-mono">
          <label className="flex flex-col gap-1">Executável<input value={exe} onChange={(e) => setExe(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Argumentos<input value={args} onChange={(e) => setArgs(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Diretório de execução<input value={cwd} onChange={(e) => setCwd(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Raiz autorizada<input value={root} onChange={(e) => setRoot(e.target.value)} /></label>
          <button onClick={check} className="w-full font-display tracking-widest py-3 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10">VALIDAR</button>
        </div>
      </Card>
      <Card title="RESULTADO">
        {err && <p role="alert" className="text-alert font-mono text-sm">✕ {err}</p>}
        {!res ? <p className="text-slate-500 text-sm font-mono">O agente local (LEA, Windows) ainda não está instalado. Esta validação aplica as mesmas regras que ele aplicará e recusa tudo quando o sistema não está Ativo.</p> :
          res.ok ? <p className="font-display text-acid text-lg">✓ COMANDO PERMITIDO <span className="block font-mono text-xs text-slate-400 mt-2">Ainda exige aprovação vinculada antes de executar.</span></p> :
            <ul className="space-y-1 font-mono text-sm text-alert">{res.reasons.map((r) => <li key={r}>✕ {r}</li>)}</ul>}
      </Card>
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
