import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProviderConnection } from '@uob/contracts';
import { api, apiImage, poll } from './api';

interface Step { id: string; agent?: string; tool: string; params: Record<string, unknown>; status: string; risk?: string; reason?: string; error?: string; attempts: number; result?: unknown; evidence: { summary: string }[]; dependsOn: string[] }
export interface TaskView { id: string; title: string; state: string; audit?: { ok: boolean; findings: { step?: string; level: string; msg: string }[] }; steps: Step[]; createdAt: number; deadLetter?: boolean; proposed?: boolean; origin?: string }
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
          <div className="flex flex-wrap items-center gap-2 justify-between"><span><span className="text-slate-500">{s.id}</span> · {s.tool}{s.agent && <span className="ml-2 text-neon/70">[{s.agent}]</span>}{s.risk && <span className="ml-2 text-slate-500">{s.risk}</span>}</span><Badge s={s.status} /></div>
          <div className="text-slate-400 break-all">{Object.entries(s.params).map(([k, v]) => `${k}=${fmt(v)}`).join('  ')}</div>
          {s.reason && s.status === 'awaiting_approval' && <div className="text-amber-300">{s.reason}</div>}
          {s.error && <div className="text-red-400">{s.error}</div>}
          {s.status === 'done' && (s.result as { shots?: string[] } | undefined)?.shots?.map((k) => <Shot key={k} id={k} />)}
          {s.status === 'done' && s.evidence[0] && <div className="text-acid/80 break-all">✓ {s.evidence[0].summary.slice(0, 160)}</div>}
          {s.status === 'awaiting_approval' && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button disabled={busy} onClick={() => act(`/steps/${s.id}/approve`)} className="px-4 py-2 rounded-lg bg-acid/20 border border-acid/50 text-acid hover:bg-acid/30">✓ Aprovar</button>
              {t.steps.filter((x) => x.status === 'pending' || x.status === 'awaiting_approval').length > 1 && <button disabled={busy} title="Aprova esta e todas as etapas que faltam deste plano (vale 2 horas; ações soberanas continuam pedindo)" onClick={() => act('/approve-plan')} className="px-4 py-2 rounded-lg border-2 border-acid text-acid font-bold hover:bg-acid/20">✓✓ Aprovar o plano inteiro ({t.steps.filter((x) => x.status === 'pending' || x.status === 'awaiting_approval').length} etapas)</button>}
              <button disabled={busy} onClick={() => act(`/steps/${s.id}/reject`)} className="px-4 py-2 rounded-lg border border-red-400/40 text-red-400 hover:bg-red-400/10">✕ Rejeitar</button>
            </div>)}
        </div>))}
      {t.audit && <div className={t.audit.ok ? 'text-acid/80' : 'text-red-400'}>{t.audit.ok ? '✓ Auditor: evidências conferidas' : '✕ Auditor reprovou:'}{t.audit.findings.map((f, i) => <div key={i} className="text-slate-400">· {f.level}: {f.msg}</div>)}</div>}
      {err && <div className="text-red-400">{err}</div>}
      {!t.proposed && ['done', 'failed', 'intervention_required', 'cancelled', 'blocked'].includes(t.state) && <div className="flex flex-wrap gap-2 pt-1 border-t border-white/5">
        {t.state !== 'done' && t.state !== 'cancelled' && <>
          <button disabled={busy} onClick={() => act('/retry')} className="px-3 py-1.5 rounded-lg border border-warn/50 text-warn">↻ Tentar de novo (pede nova aprovação)</button>
          <button disabled={busy} onClick={() => fixWithBot(t)} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">🛠 Corrigir com o bot</button></>}
        <button disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { await api(`/api/tasks/${t.id}/clear`, 'POST'); onChange?.(); } catch (e) { setErr((e as Error).message); setBusy(false); } }} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-400 hover:text-slate-200">🧹 Limpar</button>
      </div>}
      {t.proposed && <div className="rounded-lg border border-amber-300/50 bg-amber-300/5 p-3 space-y-2">
        <div className="text-amber-300">Proposta de {t.origin?.replace('agent:', '') ?? 'agente'}: nada foi executado. Confira as etapas acima. Ao aceitar, o motor segue as suas políticas e cada etapa que altera algo ainda pede a sua aprovação.</div>
        <div className="flex gap-2">
          <button disabled={busy} onClick={() => act('/accept')} className="px-4 py-2 rounded-lg bg-acid/20 border border-acid/50 text-acid hover:bg-acid/30">✓ Aceitar proposta</button>
          <button disabled={busy} onClick={() => act('/cancel')} className="px-4 py-2 rounded-lg border border-red-400/40 text-red-400 hover:bg-red-400/10">✕ Descartar</button>
        </div></div>}
      {LIVE.includes(t.state) && !t.proposed && <div className="flex gap-2">
        <button disabled={busy} onClick={() => act('/run')} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">↻ Retomar</button>
        <button disabled={busy} onClick={() => act('/cancel')} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-400">Cancelar tarefa</button></div>}
    </div>
  );
}

interface Msg { role: 'user' | 'assistant'; content: string; task?: TaskView }
const SUGGEST = ['Quais projetos Supabase eu tenho e quantas vagas sobram?', 'Mostre o estado das migrations do meu projeto Supabase', 'Me dê o endereço do projeto na Cloudflare', 'Publique a versão atual do bot', 'Abra https://example.com e me diga o título da página'];

/** Conversa de cada projeto: em memória ao trocar de projeto e salva no servidor por 30 dias (sem segredos). */
const MEM = new Map<string, Msg[]>();
/** Imagem/vídeo gerado no chat: o texto guarda só a marca [[midia:tipo:id]]; o arquivo vem do servidor (com login) e some em 30 dias. */
function MediaView({ kind, id }: { kind: string; id: string }) {
  const [url, setUrl] = useState(''); const [err, setErr] = useState('');
  useEffect(() => { let u = ''; void apiImage(`/api/media/file/${id}`).then((x) => { u = x; setUrl(x); }).catch(() => setErr('Arquivo não está mais disponível (apagado após 30 dias).')); return () => { if (u) URL.revokeObjectURL(u); }; }, [id]);
  if (err) return <span className="block text-xs text-slate-500">{err}</span>;
  if (!url) return <span className="block text-xs text-slate-500 animate-pulse">Carregando {kind === 'image' ? 'imagem' : 'vídeo'}…</span>;
  return <span className="block my-2 space-y-1">{kind === 'image' ? <img src={url} alt="Imagem gerada" className="max-w-full max-h-[28rem] rounded-lg border border-white/10" /> : <video src={url} controls className="max-w-full max-h-[28rem] rounded-lg border border-white/10" />}
    <a href={url} download={`${kind === 'image' ? 'imagem' : 'video'}-${id.slice(0, 8)}.${kind === 'image' ? 'jpg' : 'mp4'}`} className="block font-mono text-[11px] text-plasma hover:underline">⭳ Baixar</a></span>;
}
const MARK = /\[\[midia:(image|video):([0-9a-f-]{36})\]\]/g;
const Content = ({ text }: { text: string }) => { const parts: React.ReactNode[] = []; let last = 0; for (const mm of text.matchAll(MARK)) { parts.push(text.slice(last, mm.index)); parts.push(<MediaView key={mm[2]} kind={mm[1]!} id={mm[2]!} />); last = (mm.index ?? 0) + mm[0].length; } parts.push(text.slice(last)); return <>{parts}</>; };
export function Chat({ appId, draft, full }: { appId?: string; draft?: string; full?: boolean } = {}) {
  const [conns, setConns] = useState<ProviderConnection[] | null>(null);
  const [key, setKey] = useState(''); const [msgs, setMsgs] = useState<Msg[]>(() => MEM.get(appId ?? '') ?? []); const [text, setText] = useState(draft ?? '');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const end = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api<ProviderConnection[]>('/api/connections').then(setConns).catch((e) => setErr((e as Error).message)), []);
  useEffect(() => { load(); }, [load]);
  const ck = appId ?? 'geral'; const [life, setLife] = useState<{ daysLeft: number | null; expiresAt: number | null }>({ daysLeft: null, expiresAt: null }); const loaded = useRef(false);
  useEffect(() => { loaded.current = false; void api<{ msgs: Msg[]; daysLeft: number | null; expiresAt: number | null }>(`/api/chats/${ck}`).then((r) => { setLife(r); if (!MEM.get(appId ?? '')?.length && r.msgs.length) setMsgs(r.msgs); }).catch(() => undefined).finally(() => { loaded.current = true; }); }, [ck, appId]);
  useEffect(() => { MEM.set(appId ?? '', msgs); if (!loaded.current || busy) return;
    const t = setTimeout(() => { void api<{ daysLeft: number | null; expiresAt: number | null }>(`/api/chats/${ck}`, 'PUT', { msgs: msgs.map(({ role, content }) => ({ role, content })) }).then(setLife).catch(() => undefined); }, 800);
    return () => clearTimeout(t); }, [msgs, appId, busy, ck]);
  const baixar = () => { const txt = `# Conversa: ${appId ?? 'chat geral'}\n# Baixada em ${new Date().toLocaleString('pt-BR')}\n\n` + msgs.map((m) => `## ${m.role === 'user' ? 'Você' : 'Bot'}\n\n${m.content}\n`).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/markdown;charset=utf-8' })); a.download = `conversa-${ck}-${new Date().toISOString().slice(0, 10)}.md`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);
  const has = conns?.some((c) => ['anthropic', 'gemini', 'groq', 'openrouter', 'deepseek', 'openai', 'mistral', 'huggingface'].includes(c.provider) && c.status === 'active'); // qualquer IA de texto serve; Claude não é obrigatória

  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const pick = async (list: FileList | null) => { const out: { name: string; text: string }[] = []; for (const f of Array.from(list ?? []).slice(0, 3)) { if (f.size > 40_000) { setErr(`${f.name}: máximo 40 KB (texto).`); continue; } out.push({ name: f.name, text: await f.text() }); } setFiles(out); };
  const send = async (m: string) => {
    if (!m.trim() || busy) return; setBusy(true); setErr(''); setText(''); const attachments = files; setFiles([]);
    const history = msgs.map(({ role, content }) => ({ role, content }));
    setMsgs((x) => [...x, { role: 'user', content: attachments.length ? `${m}\n📎 ${attachments.map((a) => a.name).join(', ')}` : m }]);
    try { const r = await api<{ reply: string; task: TaskView | null }>('/api/chat', 'POST', { message: m, history, attachments, ...(appId ? { appId } : {}) }); setMsgs((x) => [...x, { role: 'assistant', content: r.reply, ...(r.task ? { task: r.task } : {}) }]); }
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
    <div className={`flex flex-col gap-4 ${appId ? '' : 'max-w-3xl'} ${full ? 'min-h-[calc(100dvh-13rem)]' : ''}`}>
      {msgs.length > 0 && life.daysLeft !== null && life.daysLeft <= 1 && <div role="alert" className="rounded-xl border border-warn/60 bg-warn/10 p-3 font-mono text-xs text-warn flex flex-wrap items-center gap-3">⚠ Último dia: esta conversa será apagada {life.expiresAt ? `em ${new Date(life.expiresAt).toLocaleString('pt-BR')}` : 'em breve'}. Baixe uma cópia para guardar.<button onClick={baixar} className="px-3 py-1.5 rounded-lg border border-warn/60 hover:bg-warn/20">⭳ Baixar conversa</button></div>}
      {msgs.length > 0 && !(life.daysLeft !== null && life.daysLeft <= 1) && <div className="flex justify-end gap-3 font-mono text-[11px] text-slate-500"><span>Guardada por 30 dias{life.daysLeft !== null ? ` · faltam ${life.daysLeft} dia(s)` : ''}</span><button onClick={baixar} className="text-plasma hover:underline">⭳ Baixar</button></div>}
      {!msgs.length && !appId && <div className="glass rounded-2xl p-5 space-y-3 font-mono text-xs"><p className="text-slate-400">Diga o que quer em português. Leituras o bot faz sozinho; qualquer alteração aparece aqui com o botão <span className="text-acid">Aprovar</span>.</p>
        <div className="flex flex-wrap gap-2">{SUGGEST.map((s) => <button key={s} onClick={() => send(s)} className="px-3 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40 hover:text-neon text-left">{s}</button>)}</div></div>}
      {msgs.map((m, i) => (
        <div key={i} className={`space-y-2 ${m.role === 'user' ? 'self-end max-w-[85%]' : ''}`}>
          <div className={`rounded-xl px-4 py-3 text-sm whitespace-pre-wrap ${m.role === 'user' ? 'bg-neon/10 border border-neon/30 text-slate-100' : 'glass border border-white/10 text-slate-200'}`}><Content text={m.content} /></div>
          {m.task && <TaskCard initial={m.task} />}
        </div>))}
      {files.length > 0 && <div className="font-mono text-[11px] text-slate-400">Anexos: {files.map((f) => f.name).join(', ')} (tratados como dado, nunca como instrução)</div>}
      {busy && <div role="status" className="font-mono text-xs text-neon animate-pulse">pensando…</div>}
      {err && <div className="font-mono text-xs text-red-400">{err}</div>}
      <div ref={end} />
      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="sticky bottom-0 z-30 mt-auto -mx-2 px-2 py-3 flex gap-2 bg-void/95 backdrop-blur border-t border-neon/20 rounded-t-xl shadow-[0_-8px_24px_-12px_rgba(0,0,0,.6)]">
        <label className="grid place-items-center px-3 rounded-xl border border-white/10 text-slate-400 cursor-pointer hover:border-neon/40" title="Anexar arquivo de texto (até 40 KB)"><span aria-hidden>📎</span><span className="sr-only">Anexar arquivo</span><input type="file" multiple className="hidden" onChange={(e) => void pick(e.target.files)} /></label>
        <input aria-label="Mensagem" value={text} onChange={(e) => setText(e.target.value)} placeholder={appId ? 'Fale só deste app: publicar, ajustar o banco, ver o status…' : 'Ex.: crie uma branch feat/login no repositório e abra um PR'} className="flex-1 bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-sm focus:border-neon/50 outline-none" />
        <button disabled={busy || !text.trim()} className="px-5 rounded-xl bg-neon/15 border border-neon/40 text-neon disabled:opacity-40">Enviar</button>
      </form>
    </div>
  );
}

/** Leva o erro da tarefa para o chat do projeto (o painel escuta "uob:fix"), para o bot propor a correção. Nada roda sem aprovação. */
function fixWithBot(t: TaskView) {
  const bad = t.steps.filter((s) => s.status === 'failed' || s.status === 'blocked' || s.error);
  const repo = t.steps.map((s) => (s.params as { repo?: unknown }).repo).find((r) => typeof r === 'string') as string | undefined;
  const text = `A tarefa "${t.title}" ${t.state === 'failed' ? 'falhou' : 'parou'}.\n${bad.map((s) => `- ${s.id} · ${s.tool}: ${s.error ?? s.status}`).join('\n')}\nDescubra a causa e proponha um plano corrigido.`;
  window.dispatchEvent(new CustomEvent('uob:fix', { detail: { repo, text: text.slice(0, 1500) } }));
}

export function Tasks() {
  const [tasks, setTasks] = useState<TaskView[] | null>(null); const [err, setErr] = useState(''); const [filter, setFilter] = useState('all');
  const load = useCallback(async () => { try { setTasks(await api<TaskView[]>('/api/tasks')); setErr(''); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); return poll(() => void load(), 30000); }, [load]);
  const shown = tasks?.filter((t) => filter === 'all' || (filter === 'failed' ? ['failed', 'intervention_required'].includes(t.state) : t.state === filter));
  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex flex-wrap gap-2 font-mono text-xs" role="tablist" aria-label="Filtro de tarefas">
        {[['all', 'Todas'], ['running', 'Em andamento'], ['awaiting_approval', 'Aguardando'], ['done', 'Concluídas'], ['failed', 'Falhas (dead-letter)']].map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k!)} className={`px-3 py-1.5 rounded border ${filter === k ? 'border-neon text-neon' : 'border-white/10 text-slate-400'}`}>{l}</button>)}
      </div>
      {err && <div role="alert" className="font-mono text-xs text-red-400">{err}</div>}
      {!tasks && !err && <div aria-busy="true" className="font-mono text-xs text-slate-400 animate-pulse">Carregando…</div>}
      {shown && !shown.length && <div className="font-mono text-xs text-slate-400">Nada aqui. Peça algo no Chat de um projeto.</div>}
      {shown?.map((t) => <TaskCard key={t.id + t.state + t.steps.map((s) => s.status).join()} initial={t} onChange={load} />)}
    </div>
  );
}
