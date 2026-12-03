import { useCallback, useEffect, useState } from 'react';
import { api, apiImage } from './api';
import { Chat } from './Chat';

type Status = 'planejado' | 'em_construcao' | 'no_ar' | 'com_problema' | 'arquivado';
interface AppRow { id: string; name: string; repo?: string; githubAccount?: string; localFolder?: string; cloudflareAccount?: string; workerName?: string; supabaseAccount?: string; migrateProvider?: 'supabase' | 'neon' | 'firebase'; migrateTarget?: string; migrateAccount?: string; supabaseRef?: string; siteUrl?: string; status: Status; notes?: string; updatedAt: number }
type Draft = Partial<Omit<AppRow, 'id' | 'updatedAt'>> & { name: string };
const STATUS: [Status, string, string][] = [['planejado', 'Planejado', 'text-slate-400'], ['em_construcao', 'Em construção', 'text-amber-300'], ['no_ar', 'No ar', 'text-acid'], ['com_problema', 'Com problema', 'text-red-400'], ['arquivado', 'Arquivado', 'text-slate-500']];
const stLabel = (s: Status) => STATUS.find((x) => x[0] === s);
const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const inside = (p: string, roots: string[]) => roots.some((r) => norm(p) === norm(r) || norm(p).startsWith(norm(r) + '/'));
export const slugId = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
/** Mesmas regras do servidor, para marcar em vermelho o campo errado antes de enviar. */
export function appErrors(d: Draft): Partial<Record<keyof Draft, string>> {
  const e: Partial<Record<keyof Draft, string>> = {}; const v = (k: keyof Draft) => String(d[k] ?? '').trim();
  if (v('name') && (!/^[\p{L}\p{N}_ .-]{2,60}$/u.test(v('name')) || !slugId(v('name')))) e.name = 'Use de 2 a 60 caracteres: letras, números, espaço, ponto ou hífen.';
  if (v('githubAccount') && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(v('githubAccount') as string)) e.githubAccount = 'Só o nome de usuário do GitHub (letras, números e hífen).';
  if (v('repo') && !/^[\w.-]+(\/[\w.-]+)?$/.test(v('repo'))) e.repo = 'Escreva só o dono (ex.: corretoresdabahiacom-create) ou dono/nome. O bot completa o nome com o nome do app.';
  if (v('supabaseAccount') && !/^[\w .@+-]{2,80}$/.test(v('supabaseAccount'))) e.supabaseAccount = 'Só o rótulo ou e-mail da conta.';
  if (v('cloudflareAccount') && !/^[\w .@+-]{2,80}$/.test(v('cloudflareAccount'))) e.cloudflareAccount = 'Só o rótulo ou e-mail da conta.';
  if (v('siteUrl') && !/^https:\/\/[\w.-]+(\/[\w./?=&%#-]*)?$/.test(v('siteUrl'))) e.siteUrl = 'Precisa começar com https:// e ser um endereço válido.';
  else if (/(^|\.)dash\.cloudflare\.com$/i.test(v('siteUrl').replace(/^https:\/\//, '').split('/')[0] ?? '')) e.siteUrl = 'Este é o painel do Cloudflare, não o site. Deixe vazio: o bot preenche depois de publicar (termina em workers.dev).';
  if (v('migrateTarget') && !/^[\w .-]{2,60}$/.test(v('migrateTarget'))) e.migrateTarget = 'Use letras sem acento, números, espaço, ponto ou hífen.';
  if (v('migrateAccount') && !/^[\w .@+-]{2,80}$/.test(v('migrateAccount'))) e.migrateAccount = 'Só o rótulo ou e-mail da conta.';
  else if (/^[A-Za-z0-9_-]{32,}$/.test(v('migrateAccount'))) e.migrateAccount = 'Isto parece um token. Aqui vai só o rótulo ou e-mail; o token vai no campo de token.';
  return e;
}
const inp = 'w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-slate-200 font-mono text-xs focus:border-neon/50 outline-none';


interface Dev { id: string; label: string; roots: string[]; online?: boolean; revoked?: boolean }
const parentOf = (p: string) => { const n = p.replace(/[\\/]+$/, ''); const i = Math.max(n.lastIndexOf('\\'), n.lastIndexOf('/')); return i > 2 ? n.slice(0, i) : null; };

/** Autoriza a pasta do app com 1 clique no painel e mostra o comando que falta rodar no PC (a autorização do PC continua sendo sua). */
function PcAuth({ folder, devs, reload }: { folder: string; devs: Dev[]; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null); const [done, setDone] = useState<string | null>(null);
  const dev = devs.find((d) => d.online) ?? devs[0]; const parent = parentOf(folder);
  if (!dev) return <div className="font-mono text-[11px] text-amber-300">Nenhum PC pareado ainda. Abra Avançado → Executor Local e pareie o PC (uma única vez, escolhendo uma pasta-mãe como C:\Projetos).</div>;
  const add = async (path: string) => {
    setBusy(true); setMsg(null);
    try { await api(`/api/lea/devices/${dev.id}`, 'POST', { roots: [...new Set([...dev.roots, path])] }); await reload(); setDone(path); setMsg({ ok: true, t: `Autorizada no painel: ${path}` }); }
    catch (e) { setMsg({ ok: false, t: `${(e as Error).message} (o limite é de 5 pastas por PC: autorize uma pasta-mãe).` }); }
    setBusy(false);
  };
  const cmd = `.\\lea.ps1 roots add "${done ?? folder}"`;
  return (
    <div className="rounded-lg border border-amber-300/30 bg-amber-300/5 p-3 space-y-2 font-mono text-[11px]">
      <div className="text-amber-300">Esta pasta ainda não está autorizada no PC "{dev.label}". São 2 passos rápidos:</div>
      <div className="flex flex-wrap gap-2 items-center"><span className="text-slate-400">1) No painel:</span>
        <button disabled={busy} onClick={() => void add(folder)} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">Autorizar esta pasta</button>
        {parent && <button disabled={busy} onClick={() => void add(parent)} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon" title="Vale para todos os apps dentro dela: não precisa repetir nos próximos">Autorizar a pasta-mãe {parent}</button>}</div>
      <div className="flex flex-wrap gap-2 items-center"><span className="text-slate-400">2) No PowerShell do PC:</span><code className="px-2 py-1 rounded bg-black/50 text-slate-200 break-all">{cmd}</code>
        <button onClick={() => { void navigator.clipboard?.writeText(cmd); setMsg({ ok: true, t: 'Comando copiado. Cole no PowerShell e reinicie o LEA (.\\lea.ps1 run).' }); }} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-300">Copiar comando</button></div>
      {msg && <div className={msg.ok ? 'text-acid' : 'text-red-400'}>{msg.ok ? '✓' : '✕'} {msg.t}</div>}
    </div>);
}

/** Mostra o que o token do Cloudflare conectado consegue fazer (leituras; nada é alterado). */
function CfCheck() {
  const [r, setR] = useState<{ account: string; workers: boolean; kv: boolean; zones: boolean; note: string } | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); setErr(''); try { setR(await api('/api/cloudflare/check')); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const mark = (ok: boolean) => <span className={ok ? 'text-acid' : 'text-red-400'}>{ok ? '✓' : '✕'}</span>;
  return (
    <div className="space-y-1 font-mono text-[11px]">
      <button disabled={busy} onClick={() => void run()} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">Verificar permissões do token Cloudflare</button>
      {err && <div className="text-red-400">✕ {err} (conecte o token da Cloudflare no cadastro do app)</div>}
      {r && <div className="text-slate-300">{mark(r.workers)} publicar Workers · {mark(r.kv)} KV · {mark(r.zones)} domínios/DNS (leitura)<div className="text-slate-500">{r.note}</div>{(!r.workers || !r.kv) && <div className="text-amber-300">Falta permissão: crie o token com o modelo "Edit Cloudflare Workers" e reconecte.</div>}</div>}
    </div>);
}

interface Check { id: string; label: string; ok: boolean | null; detail: string; fix?: string }
/** Preparo para o deploy automático: confere (só leitura) repositório, arquivos, fluxo, secrets, Worker e Supabase e diz o próximo passo. */
interface DesignOpt { name: string; description: string; palette: string[]; fonts: string; html: string; at?: number }
/** Direção visual: 3 propostas lado a lado (cada uma num iframe isolado, sem scripts); a escolhida guia a geração das telas. */
function Design({ appId }: { appId: string }) {
  const [cur, setCur] = useState<DesignOpt | null>(null); const [opts, setOpts] = useState<DesignOpt[]>([]); const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { void api<DesignOpt | null>(`/api/apps/${appId}/design`).then(setCur).catch(() => undefined); }, [appId]);
  const gen = async () => { setBusy(true); setErr(''); try { setOpts((await api<{ designs: DesignOpt[] }>(`/api/apps/${appId}/design`, 'POST', { brief })).designs); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const pick = async (d: DesignOpt) => { setBusy(true); setErr(''); try { setCur(await api(`/api/apps/${appId}/design`, 'PUT', d)); setOpts([]); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const clear = async () => { setBusy(true); try { await api(`/api/apps/${appId}/design`, 'DELETE'); setCur(null); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const Frame = ({ d }: { d: DesignOpt }) => <iframe title={`Proposta ${d.name}`} sandbox="" referrerPolicy="no-referrer" srcDoc={d.html} className="w-full h-72 rounded-lg border border-white/10 bg-white" />;
  const Sw = ({ d }: { d: DesignOpt }) => <span className="inline-flex gap-1 align-middle">{d.palette.map((c) => <span key={c} title={c} className="inline-block w-3 h-3 rounded-sm border border-white/20" style={{ background: c }} />)}</span>;
  return (
    <div className="space-y-2 font-mono text-[11px]">
      <p className="text-slate-500">Antes de gerar as telas, escolha o visual. O bot cria 3 propostas da tela inicial; a escolhida vira regra para o chat deste app.</p>
      {cur && <div className="rounded border border-acid/30 p-2 space-y-2"><div className="text-acid">✓ Escolhida: {cur.name} <Sw d={cur} /> <span className="text-slate-400">· {cur.description}</span></div><Frame d={cur} /><button disabled={busy} onClick={() => void clear()} className="px-2 py-1 rounded border border-white/10 text-slate-400">Remover escolha</button></div>}
      <textarea className={`${inp} min-h-[60px]`} value={brief} maxLength={1500} onChange={(e) => setBrief(e.target.value)} placeholder="O que o app faz e para quem (ex.: agenda para salão de beleza; clientes marcam horário pelo celular)" />
      <button disabled={busy || brief.trim().length < 15} onClick={() => void gen()} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon disabled:opacity-40">{busy ? 'Criando propostas…' : 'Criar 3 propostas'}</button>
      {err && <div className="text-red-400">✕ {err}</div>}
      {opts.length > 0 && <div className="grid gap-3 lg:grid-cols-3">{opts.map((d) => (
        <div key={d.name} className="rounded border border-white/10 p-2 space-y-2"><div className="text-slate-200">{d.name} <Sw d={d} /></div><div className="text-slate-500">{d.description}</div><Frame d={d} />
          <button disabled={busy} onClick={() => void pick(d)} className="px-2 py-1 rounded border border-neon/40 text-neon">Escolher esta</button></div>))}</div>}
    </div>);
}

interface Issue { number: number; title: string; body: string; url: string; createdAt: string }
/** Issues do GitHub com o rótulo "ops-bot" abertas por você: "Planejar" leva o texto para o chat do app (nada roda sem a sua aprovação). */
function Issues({ appId, onPlan }: { appId: string; onPlan: (t: string) => void }) {
  const [r, setR] = useState<{ repo: string; ignored: number; issues: Issue[] } | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const load = async () => { setBusy(true); setErr(''); try { setR(await api(`/api/apps/${appId}/issues`)); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  return (
    <div className="space-y-2 font-mono text-[11px]">
      <p className="text-slate-500">Abra uma issue no repositório com o rótulo <span className="text-plasma">ops-bot</span> descrevendo o que quer. Só valem issues abertas por você (de outras pessoas são ignoradas).</p>
      <button disabled={busy} onClick={() => void load()} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">{busy ? 'Carregando…' : r ? '↻ Atualizar' : 'Ver issues'}</button>
      {err && <div className="text-red-400">✕ {err}</div>}
      {r && !r.issues.length && <div className="text-slate-500">Nenhuma issue aberta com o rótulo ops-bot.{r.ignored ? ` (${r.ignored} de outras pessoas ignorada(s))` : ''}</div>}
      {r && <ul className="space-y-1">{r.issues.map((i) => (
        <li key={i.number} className="rounded border border-white/5 p-2 flex flex-wrap items-center gap-2">
          <a href={i.url} target="_blank" rel="noreferrer noopener" className="text-plasma underline">#{i.number}</a><span className="text-slate-200 flex-1 min-w-[12rem]">{i.title}</span>
          <button onClick={() => onPlan(`Issue #${i.number}: ${i.title}\n\n${i.body}`.slice(0, 1900))} className="px-2 py-1 rounded border border-neon/40 text-neon">Planejar no chat</button>
        </li>))}</ul>}
    </div>);
}

/** Testes gravados (tests/ops): rodam na prévia antes de cada publicação. A senha de teste fica só nos secrets do repositório. */
function Testes({ appId, onPlan }: { appId: string; onPlan: (t: string) => void }) {
  const [r, setR] = useState<{ repo: string; secrets: string; tests: { name: string; steps: number; ok: boolean; problem?: string }[] } | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [desc, setDesc] = useState('');
  const load = async () => { setBusy(true); setErr(''); try { setR(await api(`/api/apps/${appId}/tests`)); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  return (
    <div className="space-y-2 font-mono text-[11px]">
      <p className="text-slate-500">Cada teste abre a prévia num navegador e faz o caminho descrito (clicar, preencher, conferir textos). Se falhar, nada vai para o ar.</p>
      <button disabled={busy} onClick={() => void load()} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">{busy ? 'Carregando…' : r ? '↻ Atualizar' : 'Ver testes'}</button>
      {err && <div className="text-red-400">✕ {err}</div>}
      {r && <>
        {!r.tests.length && <div className="text-slate-500">Ainda não há testes gravados.</div>}
        <ul className="space-y-1">{r.tests.map((t) => <li key={t.name} className="rounded border border-white/5 p-2"><span className={t.ok ? 'text-acid' : 'text-red-400'}>{t.ok ? '✓' : '✕'}</span> <span className="text-slate-200">{t.name}</span> <span className="text-slate-500">· {t.steps} passo(s)</span>{t.problem && <div className="text-amber-300">→ {t.problem}</div>}</li>)}</ul>
        <div className="text-slate-400">Testes com login: cadastre <span className="text-plasma">OPS_TEST_EMAIL</span> e <span className="text-plasma">OPS_TEST_PASSWORD</span> (uma conta só de teste) em <a href={r.secrets} target="_blank" rel="noreferrer noopener" className="underline text-plasma">Secrets do repositório</a>. Nunca escreva a senha aqui ou no chat.</div>
      </>}
      <div className="flex flex-wrap gap-2"><input className={`${inp} flex-1 min-w-[14rem]`} value={desc} maxLength={600} onChange={(e) => setDesc(e.target.value)} placeholder="Descreva um teste (ex.: entrar, criar um compromisso e ver ele na lista)" />
        <button disabled={desc.trim().length < 10} onClick={() => onPlan(`Grave um teste do site (site.test.save, branch ops-preview) que faça: ${desc.trim()}`)} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon disabled:opacity-40">Gravar pelo chat</button></div>
    </div>);
}

interface Version { sha: string; short: string; message: string; date: string | null; author: string; deploy: { status: string; conclusion: string | null; url: string } | null }
/** Versões publicadas: cada commit da branch padrão com o resultado do deploy. "Voltar" cria uma tarefa que pede a sua aprovação. */
function Versoes({ appId, name }: { appId: string; name: string }) {
  const [v, setV] = useState<{ repo: string; branch: string; worker: string | null; live: string | null; versions: Version[] } | null>(null);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [ask, setAsk] = useState<Version | null>(null);
  const load = async () => { setBusy(true); setErr(''); try { setV(await api(`/api/apps/${appId}/versions`)); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const back = async (x: Version) => {
    if (!v) return; setBusy(true); setErr(''); setMsg('');
    try {
      await api('/api/tasks', 'POST', { title: `Voltar ${name} para a versão ${x.short}`, idempotencyKey: `rollback:${appId}:${x.sha}:${Math.floor(Date.now() / 60_000)}`, steps: [{ id: 's1', tool: 'site.rollback', params: { repo: v.repo, to: x.sha, ...(v.worker ? { name: v.worker } : {}) } }] });
      setMsg(`Tarefa criada: aprove em Tarefas (ou no chat do app) para voltar à versão ${x.short}. Nada muda antes disso.`);
    } catch (e) { setErr((e as Error).message); }
    setAsk(null); setBusy(false);
  };
  const badge = (x: Version) => x.sha === v?.live ? <span className="text-acid">● no ar</span> : x.deploy?.conclusion === 'success' ? <span className="text-slate-400">publicado antes</span> : x.deploy?.conclusion ? <span className="text-red-400">deploy {x.deploy.conclusion}</span> : x.deploy ? <span className="text-amber-300">publicando…</span> : <span className="text-slate-500">sem deploy</span>;
  return (
    <div className="space-y-2 font-mono text-[11px]">
      <p className="text-slate-500">Cada linha é uma versão do código na branch principal. Voltar cria um commit novo com o conteúdo antigo (nada é apagado; dá para desfazer o desfazer). A pipeline e as chaves atuais continuam.</p>
      <button disabled={busy} onClick={() => void load()} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">{busy ? 'Carregando…' : v ? '↻ Atualizar' : 'Ver versões'}</button>
      {err && <div className="text-red-400">✕ {err}</div>}
      {msg && <div className="text-acid">✓ {msg}</div>}
      {v && <ul className="space-y-1">{v.versions.map((x) => (
        <li key={x.sha} className="rounded border border-white/5 p-2 flex flex-wrap items-center gap-2">
          <span className="text-plasma">{x.short}</span> <span className="text-slate-200 flex-1 min-w-[12rem]">{x.message}</span>
          <span className="text-slate-500">{x.date ? new Date(x.date).toLocaleString('pt-BR') : ''}</span> {badge(x)}
          {x.deploy?.url && <a href={x.deploy.url} target="_blank" rel="noreferrer noopener" className="underline text-slate-400">log</a>}
          {x.sha !== v.live && (ask?.sha === x.sha
            ? <span className="flex gap-1"><button disabled={busy} onClick={() => void back(x)} className="px-2 py-1 rounded border border-amber-400/50 text-amber-300">Confirmar volta</button><button onClick={() => setAsk(null)} className="px-2 py-1 rounded border border-white/10 text-slate-400">Cancelar</button></span>
            : <button disabled={busy} onClick={() => setAsk(x)} className="px-2 py-1 rounded border border-white/10 text-slate-300 hover:border-neon/40">↶ Voltar para esta</button>)}
        </li>))}</ul>}
    </div>);
}

function Preparo({ appId }: { appId: string }) {
  const [r, setR] = useState<{ checks: Check[]; next: string | null } | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); setErr(''); try { setR(await api(`/api/apps/${appId}/checklist`)); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  return (
    <div className="space-y-2 font-mono text-[11px]">
      <button disabled={busy} onClick={() => void run()} className="px-3 py-1.5 rounded-lg border border-neon/40 text-neon">{busy ? 'Verificando…' : r ? '↻ Verificar de novo' : 'Verificar preparo agora'}</button>
      {err && <div className="text-red-400">✕ {err}</div>}
      {r && <ul className="space-y-1">{r.checks.map((c) => <li key={c.id} className="rounded border border-white/5 p-2"><span className={c.ok === true ? 'text-acid' : c.ok === false ? 'text-red-400' : 'text-slate-500'}>{c.ok === true ? '✓' : c.ok === false ? '✕' : '–'}</span> <span className="text-slate-200">{c.label}</span> <span className="text-slate-500">· {c.detail}</span>{c.ok === false && c.fix && <div className="text-amber-300 mt-0.5">→ {c.fix}</div>}</li>)}</ul>}
      {r && <div className={r.next ? 'text-amber-300' : 'text-acid'}>{r.next ? `Próximo passo: ${r.next}` : '✓ Tudo pronto para o deploy automático.'}</div>}
    </div>);
}

interface Book { tools: Record<string, { ok: number; fail: number; lastOkAt?: number; lastFail?: { at: number; error: string } }>; flows: { at: number; tools: string[] }[]; notes: { id: string; at: number; text: string; tool?: string }[] }
/** Caderno de aprendizados: o que deu certo e o que deu errado em cada ferramenta. O chat lê isto antes de planejar. */
function Aprendizados() {
  const [b, setB] = useState<Book | null>(null); const [err, setErr] = useState(''); const [txt, setTxt] = useState('');
  const load = useCallback(async () => { try { setB(await api<Book>('/api/playbook')); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const add = async () => { try { await api('/api/playbook/notes', 'POST', { text: txt }); setTxt(''); await load(); } catch (e) { setErr((e as Error).message); } };
  const del = async (id: string) => { try { await api(`/api/playbook/notes/${id}`, 'DELETE'); await load(); } catch (e) { setErr((e as Error).message); } };
  const tools = b ? Object.entries(b.tools).sort((a, c) => c[1].fail - a[1].fail) : [];
  return (
    <div className="glass rounded-2xl p-4 border border-white/10 space-y-3 font-mono text-xs">
      <p className="text-slate-400">O bot anota o resultado de cada etapa (sem segredos) e lê este caderno antes de planejar, para não repetir o que falhou. Você também pode anotar o que aprendeu.</p>
      {err && <div className="text-red-400">✕ {err}</div>}
      {b && !tools.length && <div className="text-slate-500">Ainda sem registros. Eles aparecem conforme as tarefas rodam.</div>}
      {tools.map(([t, v]) => <div key={t} className="rounded border border-white/5 p-2"><span className="text-neon">{t}</span> <span className="text-acid">✓ {v.ok}</span> <span className={v.fail ? 'text-red-400' : 'text-slate-500'}>✕ {v.fail}</span>{v.lastFail && <div className={`mt-1 ${v.lastOkAt && v.lastOkAt > v.lastFail.at ? 'text-slate-500' : 'text-amber-300'}`}>última falha: {v.lastFail.error}{v.lastOkAt && v.lastOkAt > v.lastFail.at ? ' (depois funcionou)' : ''}</div>}</div>)}
      {b?.flows.length ? <div className="text-slate-400">Sequências que funcionaram: {b.flows.map((f, i) => <div key={i} className="text-acid">{f.tools.join(' → ')}</div>)}</div> : null}
      {b?.notes.map((n) => <div key={n.id} className="flex justify-between gap-2 rounded border border-white/5 p-2"><span>📝 {n.text}</span><button onClick={() => void del(n.id)} className="text-red-400">apagar</button></div>)}
      <div className="flex gap-2"><input aria-label="Nova anotação" value={txt} maxLength={300} onChange={(e) => setTxt(e.target.value)} placeholder="Ex.: o token do GitHub precisa da permissão Secrets" className={inp} />
        <button disabled={txt.trim().length < 3} onClick={() => void add()} className="px-4 rounded-lg border border-neon/40 text-neon disabled:opacity-40 shrink-0">Anotar</button></div>
    </div>);
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return <label className={`block font-mono text-xs ${error ? 'text-red-400' : 'text-slate-400'}`}>{label}{children}{error ? <span role="alert" className="block mt-1 text-[11px] text-red-400">✕ {error}</span> : hint && <span className="block mt-1 text-[11px] text-slate-500">{hint}</span>}</label>;
}

interface Conn { id: string; provider: string; label: string; status: string; details: string[]; warnings: string[] }
interface SbAcc { id: string; label: string; status: string; projectCount: number; projectLimit: number }
const same = (a?: string, b?: string) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
/** Conexões já guardadas no cofre (só metadados, nunca o token). */
function useVault() {
  const [conns, setConns] = useState<Conn[]>([]); const [accs, setAccs] = useState<SbAcc[]>([]);
  const reload = useCallback(async () => { try { const [c, a] = await Promise.all([api<Conn[]>('/api/connections'), api<SbAcc[]>('/api/supabase/accounts')]); setConns(c.filter((x) => x.status === 'active')); setAccs(a.filter((x) => x.status === 'active')); } catch { /* sem login ou offline */ } }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { conns, accs, reload };
}
type Vault = ReturnType<typeof useVault>;
type TokProv = 'github' | 'supabase' | 'cloudflare' | 'neon';
const TOK_HELP: Record<TokProv, [string, string]> = {
  github: ['https://github.com/settings/personal-access-tokens/new', 'Fine-grained token · Repository access: All repositories · Read and write: Administration, Contents, Pull requests, Workflows, Secrets, Actions (Metadata: Read).'],
  supabase: ['https://supabase.com/dashboard/account/tokens', 'Account → Access Tokens → Generate new token (começa com sbp_).'],
  cloudflare: ['https://dash.cloudflare.com/profile/api-tokens', 'Profile → API Tokens → Create Token → modelo "Edit Cloudflare Workers". O bot grava este token nos secrets do GitHub para o deploy automático.'],
  neon: ['https://console.neon.tech/app/settings/api-keys', 'Account settings → API keys → Create new API key.'],
};
/** Campo de token: vai direto para o cofre do bot (cifrado), nunca para o registro, o chat ou o navegador depois de enviado. */
function TokenField({ prov, account, vault }: { prov: TokProv; account?: string; vault: Vault }) {
  const [tok, setTok] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const found = prov === 'supabase' ? vault.accs.find((x) => same(x.label, account)) : vault.conns.find((c) => c.provider === prov && same(c.label, account));
  const anyOf = prov === 'supabase' ? vault.accs : vault.conns.filter((c) => c.provider === prov);
  const send = async () => {
    setBusy(true); setMsg(null);
    try {
      const label = (account ?? '').trim() || ({ github: 'GitHub', supabase: 'Supabase', cloudflare: 'Cloudflare', neon: 'Neon' } as const)[prov];
      if (prov === 'supabase') { const r = await api<SbAcc>('/api/supabase/accounts', 'POST', { label, token: tok.trim(), projectLimit: 2 }); setMsg({ ok: true, t: `Conectado: ${r.projectCount} projeto(s) nessa conta.` }); }
      else { const r = await api<Conn>(`/api/connections/${prov}`, 'POST', { label, token: tok.trim() }); setMsg({ ok: true, t: `Conectado. ${r.details.join(' · ')}${r.warnings.length ? ` ⚠ ${r.warnings.join(' · ')}` : ''}` }); }
      setTok(''); await vault.reload();
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }); }
    setBusy(false);
  };
  const [url, help] = TOK_HELP[prov];
  return (
    <div className="md:col-span-2 space-y-1">
      <label className={`block font-mono text-xs ${msg && !msg.ok ? 'text-red-400' : 'text-slate-400'}`}>Token de acesso do bot {found ? <span className="text-acid">· ✓ já conectado ({found.label}); só preencha para trocar</span> : anyOf.length ? <span className="text-amber-300">· há {anyOf.length} conexão(ões), mas nenhuma com este nome de conta</span> : null}
        <div className="flex gap-2 mt-1">
          <input type="password" autoComplete="off" spellCheck={false} value={tok} onChange={(e) => setTok(e.target.value)} placeholder="Cole o token aqui (fica cifrado no cofre do bot)" className={`${inp}${msg && !msg.ok ? ' !border-red-500 bg-red-950/30' : ''}`} />
          <button type="button" disabled={busy || tok.trim().length < 20} onClick={() => void send()} className="px-4 rounded-lg border border-plasma/40 text-plasma disabled:opacity-40 shrink-0">{busy ? 'Verificando…' : 'Conectar'}</button>
        </div></label>
      {msg && <div role={msg.ok ? 'status' : 'alert'} className={`font-mono text-[11px] ${msg.ok ? 'text-acid' : 'text-red-400'}`}>{msg.ok ? '✓' : '✕'} {msg.t}</div>}
      <div className="font-mono text-[11px] text-slate-500">Onde criar: <a href={url} target="_blank" rel="noreferrer noopener" className="text-plasma underline">{url.replace('https://', '')}</a> · {help}</div>
    </div>);
}
/** Projetos que a conta já tem (Supabase ou Neon), para o usuário saber quantos e quais. */
function Projects({ prov, account, vault }: { prov: 'supabase' | 'neon'; account?: string; vault: Vault }) {
  const [names, setNames] = useState<string[] | null>(null); const [err, setErr] = useState('');
  const sb = prov === 'supabase' ? vault.accs.find((x) => same(x.label, account)) : undefined;
  const ne = prov === 'neon' ? vault.conns.find((c) => c.provider === 'neon' && same(c.label, account)) : undefined;
  const key = sb?.id ?? ne?.id ?? '';
  useEffect(() => { setNames(null); setErr(''); if (!key) return;
    void (prov === 'supabase' ? api<{ name: string; status: string }[]>(`/api/supabase/accounts/${key}/projects`).then((r) => r.map((p) => `${p.name}${/INACTIVE|PAUSED/i.test(p.status) ? ' (pausado)' : ''}`)) : api<{ projects: { name: string }[] }>(`/api/connections/${key}/targets`).then((r) => r.projects.map((p) => p.name)))
      .then(setNames).catch((e: Error) => setErr(e.message)); }, [key, prov]);
  if (!key) return account ? <div className="md:col-span-2 font-mono text-[11px] text-slate-500">Conecte o token desta conta para ver os projetos que ela já tem.</div> : null;
  if (err) return <div className="md:col-span-2 font-mono text-[11px] text-red-400">✕ {err}</div>;
  if (!names) return <div className="md:col-span-2 font-mono text-[11px] text-slate-500 animate-pulse">Lendo os projetos…</div>;
  const full = prov === 'supabase' && sb && names.length >= sb.projectLimit;
  return <div className={`md:col-span-2 font-mono text-[11px] ${full ? 'text-amber-300' : 'text-acid'}`}>{names.length} projeto(s) nesta conta{names.length ? `: ${names.join(', ')}` : ''}.{full ? ' O plano grátis permite 2: para um app novo, use um destes ou outra conta.' : ''}</div>;
}

/** Migração do banco: DE (o banco atual do app, sem token) → PARA (destino escolhido, com conta e token). */
function MigrateBox({ value, set, vault }: { value: Draft; set: (k: keyof Draft, v: string) => void; vault: Vault }) {
  const er = appErrors(value); const cls = (k: keyof Draft) => `${inp} mt-1${er[k] ? ' !border-red-500 bg-red-950/30' : ''}`;
  const p = value.migrateProvider ?? '';
  const from = value.supabaseRef ? `Supabase · projeto ${value.supabaseRef}${value.supabaseAccount ? ` · conta ${value.supabaseAccount}` : ''}` : value.supabaseAccount ? `Supabase · conta ${value.supabaseAccount} · projeto do app (o bot preenche ao criar)` : 'O banco atual do app (o bot preenche ao criar)';
  return (
    <>
      <Field label="DE: banco de dados atual do app" hint="É o banco do próprio app: o bot já tem acesso, não precisa de token."><input className={`${inp} mt-1`} value={from} disabled /></Field>
      <Field label="PARA: onde o banco vai ficar" hint="Deixe em branco se não quer migrar."><select className={`${inp} mt-1`} value={p} onChange={(e) => set('migrateProvider', e.target.value)}><option value="">Não migrar</option><option value="supabase">Supabase (Postgres, grátis: 2 projetos)</option><option value="neon">Neon (Postgres, grátis)</option><option value="firebase">Firebase (Firestore, grátis)</option></select></Field>
      {p === 'firebase' && <div className="md:col-span-2 rounded-lg border border-amber-400/40 bg-amber-950/20 p-2 font-mono text-[11px] text-amber-300">Firebase guarda os dados em documentos (não em tabelas), então a cópia não é direta, e o acesso do bot é por um arquivo de conta de serviço, não por um token curto. Por isso o bot ainda não migra para o Firebase. Para Postgres grátis, prefira Supabase ou Neon.</div>}
      {(p === 'supabase' || p === 'neon') && <>
        <Field label="PARA: nome do banco (projeto) de destino" hint="Se não existir, o bot propõe criar com este nome." error={er.migrateTarget}><input className={cls('migrateTarget')} value={value.migrateTarget ?? ''} maxLength={60} onChange={(e) => set('migrateTarget', e.target.value)} placeholder={slugId(value.name) || 'meu-app'} /></Field>
        <Field label="PARA: conta de destino (rótulo ou e-mail)" error={er.migrateAccount}><input className={cls('migrateAccount')} value={value.migrateAccount ?? ''} maxLength={80} onChange={(e) => set('migrateAccount', e.target.value)} /></Field>
        <TokenField prov={p} account={value.migrateAccount} vault={vault} />
        <Projects prov={p} account={value.migrateAccount} vault={vault} />
      </>}
    </>);
}

/** Cadastro de um app novo: o nome é a referência para GitHub, Supabase e Cloudflare; cada parte tem o seu token. Tokens vão para o cofre, nunca para o registro. */
function AppForm({ value, onChange }: { value: Draft; onChange: (d: Draft) => void }) {
  const set = (k: keyof Draft, v: string) => onChange({ ...value, [k]: v });
  const er = appErrors(value); const cls = (k: keyof Draft) => `${inp} mt-1${er[k] ? ' !border-red-500 bg-red-950/30' : ''}`;
  const slug = slugId(value.name); const vault = useVault();
  const grp = (t: string) => <h3 className="md:col-span-2 font-mono text-[11px] text-neon/80 tracking-widest pt-3 border-t border-white/5">{t}</h3>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="md:col-span-2"><Field label="Nome do app *" hint={slug ? `Referência para tudo: repositório ${(value.githubAccount || 'seu-usuario')}/${slug} · banco ${slug} · site ${slug}.` : 'Referência para o repositório, o banco e o site.'} error={er.name}><input className={cls('name')} value={value.name} maxLength={60} onChange={(e) => set('name', e.target.value)} placeholder="Ex.: Calendário de Aulas" /></Field></div>
      {grp('GITHUB · REPOSITÓRIO')}
      <Field label="Usuário do GitHub" hint={`O bot cria o repositório ${slug ? `"${slug}"` : 'com o nome do app'} nesta conta.`} error={er.githubAccount}><input className={cls('githubAccount')} value={value.githubAccount ?? ''} maxLength={39} onChange={(e) => set('githubAccount', e.target.value)} placeholder="corretoresdabahiacom-create" /></Field>
      <div />
      <TokenField prov="github" account={value.githubAccount} vault={vault} />
      {grp('SUPABASE · BANCO E LOGIN')}
      <Field label="Conta Supabase (rótulo ou e-mail)" hint="Opcional se o app não usa banco. A senha nunca é guardada." error={er.supabaseAccount}><input className={cls('supabaseAccount')} value={value.supabaseAccount ?? ''} maxLength={80} onChange={(e) => set('supabaseAccount', e.target.value)} /></Field>
      <div />
      <TokenField prov="supabase" account={value.supabaseAccount} vault={vault} />
      <Projects prov="supabase" account={value.supabaseAccount} vault={vault} />
      {grp('CLOUDFLARE · PUBLICAÇÃO DO SITE')}
      <Field label="Conta Cloudflare (rótulo, e-mail ou ID)" hint={`O site sai como ${slug || 'nome-do-app'}.<sua-conta>.workers.dev.`} error={er.cloudflareAccount}><input className={cls('cloudflareAccount')} value={value.cloudflareAccount ?? ''} maxLength={80} onChange={(e) => set('cloudflareAccount', e.target.value)} /></Field>
      <div />
      <TokenField prov="cloudflare" account={value.cloudflareAccount} vault={vault} />
      {grp('BANCO DE DADOS · MIGRAR (OPCIONAL)')}
      <MigrateBox value={value} set={set} vault={vault} />
    </div>);
}

const SECTIONS: [string, string][] = [['registro', 'Registro'], ['banco', 'Banco (Supabase)'], ['pc', 'Pasta no computador'], ['site', 'Cloudflare e publicação'], ['migrar', 'Migrar banco'], ['preparo', 'Preparo para deploy'], ['design', 'Direção visual'], ['issues', 'Issues do GitHub'], ['testes', 'Testes gravados'], ['versoes', 'Versões']];

/** Planilha do app: cabeçalho com botões que expandem/recolhem cada parte do registro e, logo abaixo, o chat só deste app. */
function AppSheet({ row, devs, roots, reload, onSave, onRemove, onClose }: { row: AppRow; devs: Dev[]; roots: string[] | null; reload: () => Promise<void>; onSave: (d: Draft) => Promise<void>; onRemove: () => void; onClose: () => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set(['registro']));
  const [draft, setDraft] = useState<Draft>(row); const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<{ n: number; text: string }>({ n: 0, text: '' });
  const plan = (text: string) => { setAsk((a) => ({ n: a.n + 1, text })); setTimeout(() => document.getElementById(`chat-${row.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); };
  useEffect(() => { setDraft(row); }, [row]);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const all = open.size === SECTIONS.length;
  const dirty = JSON.stringify({ ...draft, id: undefined, updatedAt: undefined }) !== JSON.stringify({ ...row, id: undefined, updatedAt: undefined });
  const st = stLabel(row.status);
  const show = (k: string) => open.has(k);
  return (
    <section className="glass rounded-2xl border border-neon/20 overflow-hidden" aria-label={`Planilha do app ${row.name}`}>
      <header className="bg-white/5 px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm tracking-[.2em] text-neon">{row.name.toUpperCase()} <span className={`ml-2 font-mono text-[11px] tracking-normal ${st?.[2]}`}>● {st?.[1]}</span></h2>
          <div className="flex flex-wrap gap-2 font-mono text-xs">
            <button onClick={() => setOpen(new Set(all ? [] : SECTIONS.map(([k]) => k)))} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">{all ? '▴ Recolher tudo' : '▾ Expandir tudo'}</button>
            <button onClick={onClose} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-400">Fechar</button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 font-mono text-xs" role="group" aria-label="Partes do registro">
          {SECTIONS.map(([k, l]) => <button key={k} onClick={() => toggle(k)} aria-expanded={show(k)} className={`px-3 py-1.5 rounded-lg border ${show(k) ? 'border-neon/50 text-neon bg-neon/10' : 'border-white/10 text-slate-400 hover:text-neon'}`}>{show(k) ? '▾' : '▸'} {l}</button>)}
        </div>
      </header>
      <div className="p-4 space-y-4">
        {open.size > 0 && (
          <div className="space-y-4">
            {show('registro') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">REGISTRO</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Nome"><input className={`${inp} mt-1`} value={draft.name} disabled /></Field>
                <Field label="Status"><select className={`${inp} mt-1`} value={draft.status ?? 'planejado'} onChange={(e) => setDraft({ ...draft, status: e.target.value as Status })}>{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                <Field label="Conta GitHub (usuário)"><input className={`${inp} mt-1`} value={draft.githubAccount ?? ''} maxLength={39} onChange={(e) => setDraft({ ...draft, githubAccount: e.target.value })} /></Field>
                <Field label="Repositório (dono/nome)"><input className={`${inp} mt-1`} value={draft.repo ?? ''} maxLength={120} onChange={(e) => setDraft({ ...draft, repo: e.target.value })} /></Field>
                <div className="md:col-span-2"><Field label="Observações (sem senhas ou chaves)"><input className={`${inp} mt-1`} value={draft.notes ?? ''} maxLength={200} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></Field></div>
              </div></div>}
            {show('banco') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">BANCO (SUPABASE)</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Conta Supabase (rótulo ou e-mail)" hint="Só o rótulo. A senha nunca é guardada aqui."><input className={`${inp} mt-1`} value={draft.supabaseAccount ?? ''} maxLength={80} onChange={(e) => setDraft({ ...draft, supabaseAccount: e.target.value })} /></Field>
                <Field label="Projeto Supabase (ref)" hint="Preenchido pelo bot ao criar o banco."><input className={`${inp} mt-1`} value={draft.supabaseRef ?? ''} maxLength={20} onChange={(e) => setDraft({ ...draft, supabaseRef: e.target.value })} /></Field>
              </div></div>}
            {show('pc') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">PASTA NO COMPUTADOR</h3>
              <AppFormPc draft={draft} setDraft={setDraft} roots={roots} devs={devs} reload={reload} saved={row.localFolder} /></div>}
            {show('site') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">CLOUDFLARE E PUBLICAÇÃO</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Conta Cloudflare (rótulo ou e-mail)" hint="Só o rótulo. O token fica no cofre do bot."><input className={`${inp} mt-1`} value={draft.cloudflareAccount ?? ''} maxLength={80} onChange={(e) => setDraft({ ...draft, cloudflareAccount: e.target.value })} /></Field>
                <Field label="Nome do Worker" hint="Minúsculas, números e hífen. O deploy deste app usa exatamente este nome."><input className={`${inp} mt-1`} value={draft.workerName ?? ''} maxLength={41} onChange={(e) => setDraft({ ...draft, workerName: e.target.value })} /></Field>
              </div>
              <CfCheck />
              <Field label="Endereço do site (https)"><input className={`${inp} mt-1`} value={draft.siteUrl ?? ''} maxLength={200} onChange={(e) => setDraft({ ...draft, siteUrl: e.target.value })} /></Field>
              {row.siteUrl && <a href={row.siteUrl} target="_blank" rel="noreferrer noopener" className="font-mono text-xs text-plasma underline">Abrir o site</a>}</div>}
            {show('migrar') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">BANCO DE DADOS · MIGRAR</h3><div className="grid gap-3 md:grid-cols-2"><MigrateSheet draft={draft} setDraft={setDraft} /></div><p className="font-mono text-[11px] text-slate-500">Salve o registro e peça no chat: "migre o banco". O bot mostra o plano e cada etapa pede a sua aprovação.</p></div>}
            {show('preparo') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">PREPARO PARA DEPLOY AUTOMÁTICO</h3><Preparo appId={row.id} /></div>}
            {show('design') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">DIREÇÃO VISUAL</h3><Design appId={row.id} /></div>}
            {show('issues') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">ISSUES DO GITHUB</h3><Issues appId={row.id} onPlan={plan} /></div>}
            {show('testes') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">TESTES GRAVADOS</h3><Testes appId={row.id} onPlan={plan} /></div>}
            {show('versoes') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">VERSÕES E DESFAZER</h3><Versoes appId={row.id} name={row.name} /></div>}
            <div className="flex flex-wrap gap-2 font-mono text-xs">
              <button disabled={busy || !dirty || Object.keys(appErrors(draft)).length > 0} onClick={() => { setBusy(true); void onSave(draft).finally(() => setBusy(false)); }} className="px-4 py-2 rounded-lg bg-neon/15 border border-neon/40 text-neon disabled:opacity-40">Salvar registro</button>
              <button onClick={onRemove} className="px-3 py-2 rounded-lg border border-red-400/40 text-red-400">Remover do registro</button>
            </div>
          </div>)}
        <div id={`chat-${row.id}`} className="border-t border-white/10 pt-4 space-y-2">
          <h3 className="font-mono text-[11px] text-slate-500 tracking-widest">CHAT DO APP</h3>
          <p className="font-mono text-[11px] text-slate-500">O bot só enxerga este registro e só propõe ações neste repositório, conta GitHub e pasta. Cada alteração pede a sua aprovação aqui mesmo.</p>
          <Chat key={`${row.id}:${ask.n}`} appId={row.id} draft={ask.text || undefined} />
        </div>
      </div>
    </section>);
}

function MigrateSheet({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const vault = useVault();
  return <MigrateBox value={draft} set={(k, v) => setDraft({ ...draft, [k]: v })} vault={vault} />;
}

function AppFormPc({ draft, setDraft, roots, devs, reload, saved }: { draft: Draft; setDraft: (d: Draft) => void; roots: string[] | null; devs: Dev[]; reload: () => Promise<void>; saved?: string }) {
  const covered = draft.localFolder && roots ? inside(draft.localFolder, roots) : null;
  return (
    <div className="space-y-2">
      <Field label="Pasta do projeto no computador" hint="Caminho completo, ex.: C:\Projetos\app. O bot usa o PowerShell (Executor Local) só dentro dela.">
        <input className={`${inp} mt-1`} value={draft.localFolder ?? ''} maxLength={200} onChange={(e) => setDraft({ ...draft, localFolder: e.target.value })} placeholder="C:\Projetos\meu-app" /></Field>
      {covered === true && <div className="font-mono text-[11px] text-acid">✓ Dentro de uma pasta autorizada do Executor Local.</div>}
      {covered === false && draft.localFolder === saved && <PcAuth folder={draft.localFolder!} devs={devs} reload={reload} />}
      {covered === false && draft.localFolder !== saved && <div className="font-mono text-[11px] text-slate-500">Salve o registro para poder autorizar esta pasta.</div>}
    </div>);
}

/** Meus Apps: planilha de todos os apps (dados públicos) + a planilha de cada app com chat. Nunca guarda senhas ou chaves. */
export function Apps() {
  const [rows, setRows] = useState<AppRow[] | null>(null); const [sel, setSel] = useState<string | null>(null);
  const [err, setErr] = useState(''); const [devs, setDevs] = useState<Dev[] | null>(null);
  const [novo, setNovo] = useState<Draft | null>(null); const [busy, setBusy] = useState(false); const [book, setBook] = useState(false); const [list, setList] = useState(false); const [q, setQ] = useState('');
  const load = useCallback(async () => { try { setRows(await api<AppRow[]>('/api/apps')); setErr(''); } catch (e) { setErr((e as Error).message); } }, []);
  const loadDevs = useCallback(async () => { try { setDevs((await api<{ devices: Dev[] }>('/api/lea/devices')).devices.filter((x) => !x.revoked)); } catch { setDevs(null); } }, []);
  useEffect(() => { void load(); void loadDevs(); }, [load, loadDevs]);
  const roots = devs ? devs.flatMap((x) => x.roots) : null;
  const save = async (d: Draft) => { setErr(''); try { await api('/api/apps', 'POST', d); await load(); } catch (e) { setErr((e as Error).message); throw e; } };
  const remove = async (id: string) => { if (!confirm('Remover este app do registro? (não apaga repositório, banco, site nem arquivos)')) return; try { await api(`/api/apps/${id}`, 'DELETE'); setSel(null); await load(); } catch (e) { setErr((e as Error).message); } };
  const download = async () => { try { const u = await apiImage('/api/apps/export'); const a = document.createElement('a'); a.href = u; a.download = 'registro-de-apps.csv'; a.click(); } catch (e) { setErr((e as Error).message); } };
  const cur = rows?.find((r) => r.id === sel);
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const shown = (rows ?? []).filter((r) => !q.trim() || norm([r.name, r.githubAccount, r.repo, r.supabaseAccount, r.cloudflareAccount, r.workerName, r.siteUrl, r.status].filter(Boolean).join(' ')).includes(norm(q.trim())));
  return (
    <div className="space-y-4">
      <div className="glass rounded-xl p-3 font-mono text-xs text-slate-400">Cada app tem a sua planilha e o seu chat. O registro guarda só dados públicos: <span className="text-acid">senhas, chaves e tokens nunca entram aqui</span>; ficam nos secrets do GitHub/Cloudflare e no cofre do bot.</div>
      <div className="flex flex-wrap gap-2 font-mono text-xs">
        <button onClick={() => setNovo(novo ? null : { name: '', status: 'planejado' })} className="px-4 py-2 rounded-lg bg-neon/15 border border-neon/40 text-neon">{novo ? '✕ Cancelar' : '+ Adicionar App'}</button>
        <button onClick={() => void download()} className="px-4 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">⭳ Baixar para Excel (.csv)</button>
        <button onClick={() => setList(!list)} aria-expanded={list} className="px-4 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">{list ? '▾' : '▸'} Listar apps{rows ? ` (${rows.length})` : ''}</button>
        <button onClick={() => setBook(!book)} aria-expanded={book} className="px-4 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">{book ? '▾' : '▸'} Aprendizados do bot</button>
      </div>
      {book && <Aprendizados />}
      {novo && (
        <section className="glass rounded-2xl p-4 border border-neon/30 space-y-4" aria-label="Cadastro de app novo">
          <h2 className="font-display text-sm tracking-[.2em] text-neon">ADICIONAR APP</h2>
          <AppForm value={novo} onChange={setNovo} />
          <div className="flex gap-2 font-mono text-xs">
            <button disabled={busy || novo.name.trim().length < 2 || Object.keys(appErrors(novo)).length > 0} onClick={() => { setBusy(true); void save({ ...novo, name: novo.name.trim() }).then(() => { setSel(slugId(novo.name.trim())); setNovo(null); }).catch(() => undefined).finally(() => setBusy(false)); }} className="px-4 py-2 rounded-lg bg-acid/20 border border-acid/50 text-acid disabled:opacity-40">Salvar e abrir o app</button>
            {Object.keys(appErrors(novo)).length > 0 && <span role="alert" className="self-center text-red-400">✕ Corrija os campos em vermelho para salvar.</span>}
          </div>
          <p className="font-mono text-[11px] text-slate-400">Cada token vai direto para o cofre do bot, cifrado, quando você clica em Conectar. Ele não fica no registro do app nem no chat. </p>
          <p className="font-mono text-[11px] text-slate-500">Depois de salvar, abre a tela própria do app: lá você completa os dados, conecta os tokens e pede no chat para o bot criar repositório, banco e site. Cada etapa pede a sua aprovação.</p>
        </section>)}
      {err && <div role="alert" className="font-mono text-xs text-red-400">{err}</div>}
      {!rows && !err && <div aria-busy="true" className="font-mono text-xs text-slate-400 animate-pulse">Carregando…</div>}
      {rows && list && <input aria-label="Buscar app" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome, conta, repositório, site…" className={inp} />}
      {rows && list && <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full font-mono text-xs min-w-[980px]">
          <thead className="bg-white/5 text-slate-400 text-left"><tr><th className="px-3 py-2 w-8">#</th>{['App', 'Conta GitHub', 'Repositório', 'Conta Supabase', 'Conta Cloudflare', 'Pasta no PC', 'Site', 'Status'].map((l) => <th key={l} className="px-3 py-2">{l}</th>)}</tr></thead>
          <tbody>{shown.map((r, i) => (
            <tr key={r.id} onClick={() => setSel(r.id)} className={`cursor-pointer border-t border-white/5 hover:bg-neon/5 ${sel === r.id ? 'bg-neon/10' : ''}`}>
              <td className="px-3 py-2 text-slate-500">{i + 1}</td><td className="px-3 py-2 text-white">{r.name}</td><td className="px-3 py-2">{r.githubAccount ?? '—'}</td><td className="px-3 py-2">{r.repo ?? '—'}</td><td className="px-3 py-2">{r.supabaseAccount ?? '—'}</td><td className="px-3 py-2">{r.cloudflareAccount ?? '—'}</td><td className="px-3 py-2 max-w-[220px] truncate" title={r.localFolder}>{r.localFolder ?? '—'}</td>
              <td className="px-3 py-2">{r.siteUrl ? <a href={r.siteUrl} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="text-plasma underline">abrir</a> : '—'}</td>
              <td className={`px-3 py-2 ${stLabel(r.status)?.[2]}`}>{stLabel(r.status)?.[1]}</td>
            </tr>))}
            {!shown.length && <tr><td colSpan={9} className="px-3 py-6 text-slate-500">{rows.length ? 'Nenhum app encontrado nessa busca.' : 'Nenhum app ainda. Clique em "+ Adicionar App".'}</td></tr>}
          </tbody>
        </table></div>}
      {cur && <AppSheet row={cur} devs={devs ?? []} roots={roots} reload={loadDevs} onSave={save} onRemove={() => void remove(cur.id)} onClose={() => setSel(null)} />}
    </div>
  );
}
