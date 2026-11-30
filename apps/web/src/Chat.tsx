import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderConnection } from '@uob/contracts';
import { api, apiImage } from './api';

interface Step { id: string; tool: string; params: Record<string, unknown>; status: string; risk?: string; reason?: string; error?: string; attempts: number; result?: unknown; evidence: { summary: string }[]; dependsOn: string[] }
export interface TaskView { id: string; title: string; state: string; steps: Step[]; createdAt: number; deadLetter?: boolean }
const LIVE = ['running', 'awaiting_approval', 'intervention_required'];
const BADGE: Record<string, string> = { done: 'text-acid border-acid/40', running: 'text-neon border-neon/40', pending: 'text-slate-400 border-white/10', awaiting_approval: 'text-amber-300 border-amber-300/50', failed: 'text-red-400 border-red-400/40', blocked: 'text-slate-500 border-white/10', cancelled: 'text-slate-500 border-white/10', intervention_required: 'text-amber-300 border-amber-300/50' };
const LABEL: Record<string, string> = { done: 'concluída', running: 'em andamento', pending: 'na fila', awaiting_approval: 'aguarda sua aprovação', failed: 'falhou', blocked: 'bloqueada', cancelled: 'cancelada', intervention_required: 'precisa de você' };
function Shot({ id }: { id: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { apiImage(`/api/evidence/${id}`).then(setSrc).catch(() => setSrc('')); }, [id]);
  return src ? <a href={src} target="_blank" rel="noreferrer noopener"><img src={src} alt="evidência" className="rounded-lg border border-white/10 max-h-48" /></a> : null;
}
const fmt = (v: unknown) => (typeof v === 'string' ? (v.length > 60 ? `${v.slice(0, 60)}…(${v.length} car.)` : v) : JSON.stringify(v).slice(0, 400));
const Badge = ({ s }: { s: string }) => <span className={`px-2 py-0.5 rounded border text-[10px] ${BADGE[s] ?? ''}`}>{LABEL[s] ?? s}</span>;

export function TaskCard({ initial, onChange }: { initial: TaskView; onChange?: () => void }) {
  const [t, setT] = useState(initial); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const act = async (path: string) => { setBusy(true); setErr(''); try { setT(await api<TaskView>(`/api/tasks/${t.id}${path}`, 'POST')); onChange?.(); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  useEffect(() => { // acompanha tarefas vivas (deploy longo etc.); o cron do servidor também as retoma
    if (!LIVE.includes(t.state) || t.state === 'awaiting_approval') return;
    const i = setInterval(async () => { try { setT(await api<TaskView>(`/api/tasks/${t.id}`)); } catch { /* tenta de novo */ } }, 6000);
    return () => clearInterval(i);
  }, [t.id, t.state]);
  return (
    <div className="glass rounded-xl p-4 border border-white/10 space-y-3 font-mono text-xs">
      <div className="flex flex-wrap items-center gap-2 justify-between"><span className="text-neon">{t.title}</span><Badge s={t.state} /></div>
      {t.steps.map((s) => (
        <div key={s.id} className={`rounded-lg border p-3 space-y-1.5 ${s.status === 'awaiting_approval' ? 'border-amber-300/50 bg-amber-300/5' : 'border-white/5'}`}>
          <div className="flex flex-wrap items-center gap-2 justify-between"><span><span className="text-slate-500">{s.id}</span> · {s.tool}{s.risk && <span className="ml-2 text-slate-500">{s.risk}</span>}</span><Badge s={s.status} /></div>
          <div className="text-slate-400 break-all">{Object.entries(s.params).map(([k, v]) => `${k}=${fmt(v)}`).join('  ')}</div>
          {s.reason && s.status === 'awaiting_approval' && <div className="text-amber-300">{s.reason}</div>}
          {s.error && <div className="text-red-400">{s.error}</div>}
          {s.status === 'done' && (s.result as { shots?: string[] } | undefined)?.shots?.map((k) => <Shot key={k} id={k} />)}
          {s.status === 'done' && s.evidence[0] && <div className="text-acid/80 break-all">✓ {s.evidence[0].summary.slice(0, 160)}</div>}
          {s.status === 'awaiting_approval' && (
            <div className="flex gap-2 pt-1">
              <button disabled={busy} onClick={() => act(`/steps/${s.id}/approve`)} className="px-4 py-2 rounded-lg bg-acid/20 border border-acid/50 text-acid hover:bg-acid/30">✓ Aprovar</button>
              <button disabled={busy} onClick={() => act(`/steps/${s.id}/reject`)} className="px-4 py-2 rounded-lg border border-red-400/40 text-red-400 hover:bg-red-400/10">✕ Rejeitar</button>
            </div>)}
        </div>))}
      {err && <div className="text-red-400">{err}</div>}
      {LIVE.includes(t.state) && <div className="flex gap-2">
        <button disabled={busy} onClick={() => act('/run')} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">↻ Retomar</button>
        <button disabled={busy} onClick={() => act('/cancel')} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-400">Cancelar tarefa</button></div>}
    </div>
  );
}

interface Msg { role: 'user' | 'assistant'; content: string; task?: TaskView }
const SUGGEST = ['Quais projetos Supabase eu tenho e quantas vagas sobram?', 'Mostre o estado das migrations do meu projeto Supabase', 'Me dê o endereço do projeto na Cloudflare', 'Publique a versão atual do bot', 'Abra https://example.com e me diga o título da página'];

export function Chat() {
  const [conns, setConns] = useState<ProviderConnection[] | null>(null);
  const [key, setKey] = useState(''); const [msgs, setMsgs] = useState<Msg[]>([]); const [text, setText] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const end = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api<ProviderConnection[]>('/api/connections').then(setConns).catch((e) => setErr((e as Error).message)), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);
  const has = conns?.some((c) => c.provider === 'anthropic' && c.status === 'active');

  const send = async (m: string) => {
    if (!m.trim() || busy) return; setBusy(true); setErr(''); setText('');
    const history = msgs.map(({ role, content }) => ({ role, content }));
    setMsgs((x) => [...x, { role: 'user', content: m }]);
    try { const r = await api<{ reply: string; task: TaskView | null }>('/api/chat', 'POST', { message: m, history }); setMsgs((x) => [...x, { role: 'assistant', content: r.reply, ...(r.task ? { task: r.task } : {}) }]); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const connect = async () => { setBusy(true); setErr(''); try { await api('/api/connections/anthropic', 'POST', { token: key, label: 'Claude API' }); setKey(''); await load(); } catch (e) { setErr((e as Error).message); } setBusy(false); };

  if (conns && !has) return (
    <section className="glass rounded-2xl p-5 max-w-xl space-y-3 font-mono text-xs">
      <h2 className="font-display text-xs tracking-[.25em] text-neon/80">CONECTAR A CLAUDE API</h2>
      <p className="text-slate-400">O chat usa a Claude API para entender seus pedidos. Crie uma chave em <a className="text-plasma underline" target="_blank" rel="noreferrer noopener" href="https://console.anthropic.com/settings/keys">console.anthropic.com → API Keys</a> e cole abaixo. Ela vai direto para o cofre cifrado do bot; nunca a cole em conversas. Defina também um limite de gasto mensal lá.</p>
      <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2" />
      <button disabled={busy || key.length < 20} onClick={connect} className="px-4 py-2 rounded-lg bg-neon/15 border border-neon/40 text-neon disabled:opacity-40">Conectar</button>
      {err && <div className="text-red-400">{err}</div>}
    </section>);

  return (
    <div className="flex flex-col gap-4 max-w-3xl">
      {!msgs.length && <div className="glass rounded-2xl p-5 space-y-3 font-mono text-xs"><p className="text-slate-400">Diga o que quer em português. Leituras o bot faz sozinho; qualquer alteração aparece aqui com o botão <span className="text-acid">Aprovar</span>.</p>
        <div className="flex flex-wrap gap-2">{SUGGEST.map((s) => <button key={s} onClick={() => send(s)} className="px-3 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40 hover:text-neon text-left">{s}</button>)}</div></div>}
      {msgs.map((m, i) => (
        <div key={i} className={`space-y-2 ${m.role === 'user' ? 'self-end max-w-[85%]' : ''}`}>
          <div className={`rounded-xl px-4 py-3 text-sm whitespace-pre-wrap ${m.role === 'user' ? 'bg-neon/10 border border-neon/30 text-slate-100' : 'glass border border-white/10 text-slate-200'}`}>{m.content}</div>
          {m.task && <TaskCard initial={m.task} />}
        </div>))}
      {busy && <div className="font-mono text-xs text-neon animate-pulse">pensando…</div>}
      {err && <div className="font-mono text-xs text-red-400">{err}</div>}
      <div ref={end} />
      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="sticky bottom-0 flex gap-2 bg-void/80 backdrop-blur py-2">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex.: crie uma branch feat/login no repositório e abra um PR" className="flex-1 bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-sm focus:border-neon/50 outline-none" />
        <button disabled={busy || !text.trim()} className="px-5 rounded-xl bg-neon/15 border border-neon/40 text-neon disabled:opacity-40">Enviar</button>
      </form>
    </div>
  );
}

export function Tasks() {
  const [tasks, setTasks] = useState<TaskView[] | null>(null); const [sys, setSys] = useState<{ state: string; mode: string } | null>(null); const [err, setErr] = useState('');
  const load = useCallback(async () => { try { setTasks(await api<TaskView[]>('/api/tasks')); setSys(await api('/api/system/state')); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { load(); const i = setInterval(load, 15000); return () => clearInterval(i); }, [load]);
  const set = async (b: { state?: string; mode?: string }) => { try { setSys(await api('/api/system/state', 'POST', b)); } catch (e) { setErr((e as Error).message); } };
  return (
    <div className="space-y-4 max-w-3xl">
      {sys && <section className="glass rounded-2xl p-4 font-mono text-xs flex flex-wrap items-center gap-3 border border-white/10">
        <span>Motor: <b className={sys.state === 'ACTIVE' ? 'text-acid' : 'text-red-400'}>{sys.state === 'ACTIVE' ? 'ativo' : 'PAUSADO'}</b></span>
        <button onClick={() => set({ state: sys.state === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' })} className="px-3 py-1.5 rounded-lg border border-red-400/40 text-red-400">{sys.state === 'ACTIVE' ? '■ Pausar tudo' : '▶ Reativar'}</button>
        <span className="text-slate-500">Modo: {sys.mode === 'conservative' ? 'conservador (toda alteração pede aprovação)' : 'avançado'}</span>
      </section>}
      {err && <div className="font-mono text-xs text-red-400">{err}</div>}
      {tasks && !tasks.length && <div className="font-mono text-xs text-slate-400">Nenhuma tarefa ainda. Peça algo no Chat.</div>}
      {tasks?.map((t) => <TaskCard key={t.id + t.state + t.steps.map((s) => s.status).join()} initial={t} onChange={load} />)}
    </div>
  );
}
