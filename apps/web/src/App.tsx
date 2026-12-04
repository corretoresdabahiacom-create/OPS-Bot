import { useEffect, useState } from 'react';
import { Chat, Tasks } from './Chat';
import { api } from './api';
import { Apps } from './Apps';
import { Approvals, Card, Dashboard, Settings, Sovereign, STATE_COLOR, useOverview } from './Admin';
import { sb } from './supabase';
import { Lea } from './Lea';
import Wizard from './Wizard';

interface DbAudit { seq: number; at: string; actor: string; action: string; resource: string; result: string; hash: string }
const PHASES: [string, string, 'done' | 'partial' | 'todo'][] = [
  ['0', 'Auditoria e plano', 'done'], ['1', 'Fundação e infraestrutura', 'done'], ['2', 'Segurança, identidade, autorização', 'done'],
  ['3', 'GitHub Connector', 'partial'], ['4', 'Supabase Connector', 'done'], ['5', 'Cloudflare Connector', 'partial'],
  ['6', 'Execution Engine', 'partial'], ['7', 'Runners isolados (LEA: pendente)', 'partial'], ['8', 'Orquestrador (chat)', 'partial'],
  ['9', 'Navegador autônomo', 'partial'], ['10', 'Dashboard e chat', 'partial'], ['11', 'Auditoria final e produção', 'partial'],
];
type Tab = 'dash' | 'chat' | 'apps' | 'tasks' | 'approvals' | 'lea' | 'audit' | 'sovereign' | 'settings';
const NAV: [Tab, string, string][] = [['dash', 'Dashboard', '◈'], ['chat', 'Chat', '✦'], ['apps', 'Meus Apps', '▦'], ['tasks', 'Tarefas', '☰'], ['approvals', 'Aprovações', '✓'], ['lea', 'Executor Local', '❯_'], ['audit', 'Auditoria', '⛓'], ['sovereign', 'Controle Soberano', '■'], ['settings', 'Configurações', '⚙']];

/** Alterna modo claro/escuro e lembra a escolha neste navegador. */
function ThemeToggle({ compact }: { compact?: boolean }) {
  const [light, setLight] = useState(() => document.documentElement.classList.contains('light'));
  const flip = () => { const n = !light; setLight(n); document.documentElement.classList.toggle('light', n); try { localStorage.setItem('uob-theme', n ? 'light' : 'dark'); } catch { /* sem armazenamento */ } };
  return <button onClick={flip} aria-label={light ? 'Usar modo escuro' : 'Usar modo claro'} title={light ? 'Modo escuro' : 'Modo claro'} className={`rounded-lg border border-white/10 font-mono text-xs text-slate-300 hover:border-neon/40 hover:text-neon ${compact ? 'shrink-0 px-3 py-2' : 'w-full px-3 py-2 text-left'}`}>{light ? '☾ Modo escuro' : '☀ Modo claro'}</button>;
}

export function Console({ orgId, onSignOut }: { orgId: string; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>('apps'); const [menu, setMenu] = useState(true);
  const [apps, setApps] = useState<{ id: string; name: string; status: string; repo?: string }[]>([]); const [chatApp, setChatApp] = useState('');
  useEffect(() => { void api<{ id: string; name: string; status: string; repo?: string }[]>('/api/apps').then(setApps).catch(() => undefined); }, [tab]);
  const openChat = (id: string) => { setChatApp(id); setFixText(''); setTab('chat'); };
  const [fixText, setFixText] = useState('');
  useEffect(() => { const on = (e: Event) => { const d = (e as CustomEvent<{ repo?: string; text: string }>).detail; const a = d.repo ? apps.find((x) => x.repo?.toLowerCase() === d.repo!.toLowerCase()) : undefined; setChatApp(a?.id ?? ''); setFixText(d.text); setTab('chat'); };
    window.addEventListener('uob:fix', on); return () => window.removeEventListener('uob:fix', on); }, [apps]);
  const curApp = apps.find((a) => a.id === chatApp);
  const { d } = useOverview(45000);
  const state = d?.state ?? 'ACTIVE';
  const waiting = d?.approvals.length ?? 0;
  const badge = (id: Tab) => id === 'approvals' && waiting > 0 ? <span className="ml-auto text-[10px] bg-warn text-void rounded px-1.5">{waiting}</span> : null;
  return (
    <div className="min-h-screen grid-bg scan flex">
      <aside className="w-64 shrink-0 border-r border-neon/10 bg-void/80 backdrop-blur p-5 hidden md:flex flex-col gap-1 h-screen sticky top-0 overflow-y-auto" aria-label="Navegação">
        <div className="mb-5"><div className="font-display text-xl font-black tracking-widest text-neon glow">UNIVERSAL</div><div className="font-display text-xs tracking-[.5em] text-plasma">OPS · BOT</div></div>
        <button onClick={() => setMenu(!menu)} aria-expanded={menu} className="text-left px-3 py-2.5 rounded-lg font-mono text-sm flex items-center gap-3 text-slate-200 border border-white/10 hover:border-neon/40"><span className="w-5 text-center" aria-hidden>☰</span>Menu<span className="ml-auto text-slate-500">{menu ? '▴' : '▾'}</span></button>
        {menu && <div className="flex flex-col gap-1 pl-1">{NAV.map(([id, label, icon]) => (
          <button key={id} onClick={() => setTab(id)} aria-current={tab === id} className={`text-left px-3 py-2.5 rounded-lg font-mono text-sm flex items-center gap-3 transition ${tab === id ? 'bg-neon/10 text-neon border border-neon/30 shadow-[0_0_20px_-5px_#22e4ff]' : 'text-slate-400 hover:text-neon hover:bg-white/5 border border-transparent'}`}>
            <span className="w-5 text-center" aria-hidden>{icon}</span>{label}{badge(id)}
          </button>))}</div>}
        <div className="mt-4 flex items-center justify-between font-mono text-[11px] text-slate-500 tracking-widest px-1"><span>PROJETOS</span><button onClick={() => setTab('apps')} title="Adicionar App" className="text-neon hover:text-acid text-sm">＋</button></div>
        <div className="flex flex-col gap-0.5 max-h-[40vh] overflow-y-auto pr-1">
          <button onClick={() => openChat('')} className={`text-left px-3 py-2 rounded-lg font-mono text-xs truncate ${tab === 'chat' && !chatApp ? 'bg-neon/10 text-neon' : 'text-slate-400 hover:bg-white/5 hover:text-neon'}`}>✦ Chat geral</button>
          {apps.map((a) => <button key={a.id} onClick={() => openChat(a.id)} title={a.name} className={`text-left px-3 py-2 rounded-lg font-mono text-xs truncate ${tab === 'chat' && chatApp === a.id ? 'bg-neon/10 text-neon' : 'text-slate-300 hover:bg-white/5 hover:text-neon'}`}>▦ {a.name}</button>)}
          {!apps.length && <div className="px-3 py-2 font-mono text-[11px] text-slate-500">Nenhum projeto ainda. Clique em ＋.</div>}
        </div>
        <div className="mt-auto pt-3 space-y-2"><ThemeToggle /><div className="glass rounded-xl p-3 font-mono text-xs">
          <div className="text-slate-500">SISTEMA</div>
          <div className={`flex items-center gap-2 mt-1 ${STATE_COLOR[state]}`}><span className="w-2 h-2 rounded-full bg-current pulse" />{state}</div>
          <button onClick={onSignOut} className="mt-3 w-full text-[11px] text-slate-500 hover:text-alert">Sair</button>
        </div></div>
      </aside>
      <main className="flex-1 min-w-0 p-4 md:p-10 max-w-7xl">
        <nav aria-label="Navegação" className="md:hidden -mx-4 -mt-4 mb-6 px-3 py-2 flex gap-2 overflow-x-auto border-b border-neon/10 bg-void/90 sticky top-0 z-40 backdrop-blur">
          {NAV.map(([id, label, icon]) => <button key={id} onClick={() => setTab(id)} className={`shrink-0 px-3 py-2 rounded-lg font-mono text-xs border ${tab === id ? 'bg-neon/10 text-neon border-neon/40' : 'text-slate-400 border-white/10'}`}>{icon} {label}{id === 'approvals' && waiting > 0 ? ` (${waiting})` : ''}</button>)}
          <ThemeToggle compact />
          <button onClick={onSignOut} className="shrink-0 px-3 py-2 rounded-lg font-mono text-xs text-slate-500 border border-white/10">Sair</button>
        </nav>
        {waiting > 0 && tab !== 'approvals' && <button onClick={() => setTab('approvals')} className="mb-5 w-full text-left rounded-xl border border-warn/50 bg-warn/10 p-3 font-mono text-xs text-warn">✓ {waiting} {waiting === 1 ? 'etapa aguarda' : 'etapas aguardam'} a sua aprovação — clique para revisar</button>}
        {state !== 'ACTIVE' && <div role="alert" className="mb-5 rounded-xl border border-alert/50 bg-alert/10 p-3 font-mono text-xs text-alert">Sistema {state}: o bot não aceita tarefas nem usa credenciais. Reative em Controle Soberano.</div>}
        <header className="mb-6"><h1 className="font-mono text-xs text-plasma tracking-widest">// {NAV.find((n) => n[0] === tab)![1].toUpperCase()}</h1></header>
        {tab === 'dash' && <Dashboard phases={PHASES} />}
        {tab === 'chat' && <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <select aria-label="Projeto do chat" value={chatApp} onChange={(e) => { setChatApp(e.target.value); setFixText(''); }} className="md:hidden bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-slate-200"><option value="">Chat geral</option>{apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            <h2 className="font-display text-sm tracking-[.2em] text-neon">{curApp ? curApp.name.toUpperCase() : 'CHAT GERAL'}</h2>
            <span className="text-slate-500">{curApp ? 'O bot só enxerga este projeto e pede sua aprovação a cada etapa.' : 'Sem projeto: para criar ou mexer num app, escolha o projeto na lista.'}</span>
          </div>
          <Chat key={`${chatApp || 'geral'}|${fixText}`} appId={chatApp || undefined} draft={fixText || undefined} full />
        </div>}
        {tab === 'apps' && <Apps />}
        {tab === 'tasks' && <Tasks />}
        {tab === 'approvals' && <Approvals />}
        {tab === 'lea' && <Lea />}
        {tab === 'audit' && <Audit orgId={orgId} onGoto={setTab} />}
        {tab === 'sovereign' && <Sovereign onChanged={() => undefined} />}
        {tab === 'settings' && <div className="space-y-6"><Settings /><details className="glass rounded-2xl p-4 border border-white/10"><summary className="cursor-pointer font-mono text-xs text-slate-400">Tokens salvos (revogar ou trocar)</summary><div className="mt-4"><Wizard /></div></details></div>}
      </main>
    </div>
  );
}

/** Para onde levar o usuário ao "tentar de novo" uma falha registrada (a auditoria não guarda o pedido original, então ele refaz a ação na tela certa). */
const AUDIT_TAB: [RegExp, Tab][] = [[/\/api\/(apps|supabase|cloudflare|playbook)/, 'apps'], [/\/api\/(connections|publish|policy|llm|media)/, 'settings'], [/\/api\/tasks|^task\.|^engine\./, 'tasks'], [/\/api\/lea|^lea\./, 'lea'], [/\/api\/(chat|chats)|^chat/, 'chat'], [/\/api\/system|sovereign|state\./, 'sovereign']];
function Audit({ orgId, onGoto }: { orgId: string; onGoto: (t: Tab) => void }) {
  const [hidden, setHidden] = useState<number[]>([]); const [showHidden, setShowHidden] = useState(false); const [msg, setMsg] = useState('');
  useEffect(() => { void api<number[]>('/api/audit/hidden').then(setHidden).catch(() => undefined); }, []);
  const hide = async (seqs: number[], show = false) => { try { setHidden(await api<number[]>('/api/audit/hidden', 'POST', show ? { show: seqs } : { seqs })); } catch (e) { setMsg((e as Error).message); } };
  const taskId = (e: DbAudit) => e.resource.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/)?.[1];
  const retry = async (e: DbAudit) => {
    setMsg(''); const id = taskId(e);
    if (id) { try { await api(`/api/tasks/${id}/retry`, 'POST'); setMsg(`Tarefa reenviada. Veja em Tarefas: cada etapa pede sua aprovação.`); } catch (x) { setMsg(`Não deu para repetir a tarefa: ${(x as Error).message}`); } return; }
    const to = AUDIT_TAB.find(([r]) => r.test(e.action))?.[1];
    if (to) onGoto(to); else setMsg('Este evento não tem uma tela para repetir. Use "Corrigir" para o bot analisar.');
  };
  const fix = (e: DbAudit) => window.dispatchEvent(new CustomEvent('uob:fix', { detail: { text: `Na auditoria, o evento #${e.seq} (${new Date(e.at).toLocaleString('pt-BR')}) deu "${e.result}".\nAção: ${e.action}\nDetalhe: ${e.resource}\nExplique a causa em linguagem simples e proponha como corrigir.`.slice(0, 1500) } }));
  const [rows, setRows] = useState<DbAudit[] | null>(null); const [err, setErr] = useState(''); const [res, setRes] = useState<{ ok: boolean; total: number; broken: number | null } | null>(null);
  const load = async () => { const { data, error } = await sb.from('audit_log').select('seq,at,actor,action,resource,result,hash').eq('org_id', orgId).order('seq', { ascending: false }).limit(200); if (error) setErr(error.message); else { setErr(''); setRows((data ?? []) as DbAudit[]); } };
  useEffect(() => { void load(); }, []);
  const verify = async () => { setErr(''); const { data, error } = await sb.rpc('audit_verify', { p_org: orgId }); if (error) return setErr(error.message); const r = (data as { ok: boolean; total: number; broken_seq: number | null }[])[0]!; setRes({ ok: r.ok, total: Number(r.total), broken: r.broken_seq }); };
  return (
    <Card title="TRILHA DE AUDITORIA · ENCADEADA E ASSINADA PELO BANCO">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <button onClick={verify} className="px-4 py-2 rounded border border-neon/40 text-neon font-mono text-xs hover:bg-neon/10">Verificar cadeia no banco</button>
        <button onClick={load} className="px-4 py-2 rounded border border-white/10 font-mono text-xs hover:border-neon/40">↻ Atualizar</button>
        <label className="flex items-center gap-2 font-mono text-xs text-slate-400"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Mostrar limpas ({hidden.length})</label>
        {rows && rows.some((e) => e.result === 'ok' && !hidden.includes(e.seq)) && <button onClick={() => void hide(rows.filter((e) => e.result === 'ok').map((e) => e.seq))} className="px-4 py-2 rounded border border-white/10 font-mono text-xs hover:border-neon/40">🧹 Limpar todos os "ok"</button>}
        {res && <span role="status" className={`font-mono text-sm ${res.ok ? 'text-acid' : 'text-alert'}`}>{res.ok ? `✓ cadeia íntegra (${res.total} eventos)` : `✕ adulteração detectada no evento #${res.broken}`}</span>}
      </div>
      <p className="font-mono text-[11px] text-slate-500 mb-3">Limpar só esconde a linha nesta tela: o registro continua no banco e a verificação da cadeia não muda.</p>
      {msg && <p role="status" className="font-mono text-xs text-neon mb-3">{msg}</p>}
      {err && <p role="alert" className="font-mono text-xs text-amber-300 mb-3">⚠ {err}. Se a tabela não existir, aplique a migration 0004 na aba Conexões.</p>}
      {!rows ? <p aria-busy="true" className="text-slate-500 font-mono text-sm">Carregando…</p> : !rows.length ? <p className="text-slate-500 font-mono text-sm">Nenhum evento gravado ainda.</p> : (
        <div className="overflow-auto"><table className="w-full font-mono text-xs min-w-[980px]">
          <thead className="text-slate-500 text-left"><tr className="[&>th]:px-2 [&>th]:py-2 [&>th]:whitespace-nowrap"><th>#</th><th>Hora</th><th>Ator</th><th>Ação</th><th>Recurso</th><th>Resultado</th><th>Hash</th><th>Opções</th></tr></thead>
          <tbody>{rows.filter((e) => showHidden || !hidden.includes(e.seq)).map((e) => <tr key={e.seq} className={`border-t border-white/5 align-top [&>td]:px-2 [&>td]:py-2 ${hidden.includes(e.seq) ? 'opacity-50' : ''}`}><td className="text-slate-500">{e.seq}</td><td className="whitespace-nowrap">{new Date(e.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td><td className="text-plasma">{e.actor.split(':')[1] ?? e.actor}</td><td className="break-words min-w-[10rem]">{e.action}</td><td className="text-slate-400 break-words min-w-[14rem]">{e.resource}</td><td className={`whitespace-nowrap ${e.result === 'ok' ? 'text-acid' : 'text-alert'}`}>{e.result === 'ok' ? '✓ ok' : `✕ ${e.result}`}</td><td className="text-slate-500 whitespace-nowrap" title={e.hash}>{e.hash.slice(0, 10)}…</td><td className="whitespace-nowrap"><div className="flex gap-1.5">
            {e.result !== 'ok' && <><button onClick={() => void retry(e)} title="Tentar novamente" className="px-2 py-1 rounded border border-warn/50 text-warn">↻ Tentar</button><button onClick={() => fix(e)} title="O bot explica e propõe a correção" className="px-2 py-1 rounded border border-neon/40 text-neon">🛠 Corrigir</button></>}
            {hidden.includes(e.seq) ? <button onClick={() => void hide([e.seq], true)} className="px-2 py-1 rounded border border-white/10 text-slate-400">Mostrar</button> : <button onClick={() => void hide([e.seq])} title="Esconder da tela (não apaga)" className="px-2 py-1 rounded border border-white/10 text-slate-400">🧹 Limpar</button>}
          </div></td></tr>)}</tbody>
        </table></div>)}
    </Card>
  );
}
