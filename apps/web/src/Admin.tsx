import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ProviderConnection } from '@uob/contracts';
import { StorePanel } from './Store';
import { Providers } from './Providers';
import { Mobile } from './Mobile';
import { Agent } from './Agent';
import { Agents } from './Agents';
import { Media } from './Media';
import { api, poll } from './api';

export function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`glass rounded-2xl p-5 ${className}`}>
      {title && <h2 className="font-display text-xs tracking-[.3em] text-neon/80 mb-4">{title}</h2>}
      {children}
    </section>
  );
}
type St = 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'EMERGENCY_LOCKDOWN';
export const STATE_COLOR: Record<string, string> = { ACTIVE: 'text-acid', PAUSED: 'text-warn', DISABLED: 'text-alert', EMERGENCY_LOCKDOWN: 'text-alert' };
const STATE_LABEL: Record<string, string> = { ACTIVE: 'Ativo', PAUSED: 'Pausado', DISABLED: 'Desativado', EMERGENCY_LOCKDOWN: 'Lockdown de emergência' };

interface Overview {
  state: St; mode: string;
  tasks: { total: number; running: number; awaiting: number; failed: number; done: number };
  approvals: { taskId: string; taskTitle: string; stepId: string; tool: string; risk?: string; reason?: string; params: Record<string, unknown> }[];
  recent: { id: string; title: string; state: string; at: number; origin?: string }[];
  usage: { today: { calls: number; inTok: number; outTok: number }; month: { calls: number; inTok: number; outTok: number }; llm: { enabled: boolean; model: string; dailyCap: number; monthlyTokenCap: number } };
  connections: { id: string; provider: string; label: string; status: string }[];
  accounts: { label: string; status: string; used: number; limit: number }[];
  bindings: { projectId: string; projectRef: string }[];
}
export function useOverview(every = 45000) {
  const [d, setD] = useState<Overview | null>(null); const [err, setErr] = useState('');
  const load = useCallback(async () => { try { setD(await api<Overview>('/api/overview')); setErr(''); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); return poll(() => void load(), every); }, [load, every]);
  return { d, err, load };
}
const fmtN = (n: number) => n.toLocaleString('pt-BR');
const Stat = ({ label, value, tone = 'text-white', hint }: { label: string; value: ReactNode; tone?: string; hint?: string }) => (
  <Card><div className="font-mono text-[11px] text-slate-500 tracking-widest">{label}</div><div className={`font-display text-3xl mt-2 ${tone}`}>{value}</div>{hint && <div className="font-mono text-[11px] text-slate-500 mt-1">{hint}</div>}</Card>
);
const Loading = ({ err }: { err: string }) => err ? <p role="alert" className="font-mono text-sm text-alert">✕ {err}</p> : <p aria-busy="true" className="font-mono text-sm text-slate-400 animate-pulse">Carregando dados reais…</p>;

export function Dashboard({ phases }: { phases: [string, string, string][] }) {
  const { d, err } = useOverview();
  if (!d) return <Loading err={err} />;
  const pct = (a: number, b: number) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
  const tokM = d.usage.month.inTok + d.usage.month.outTok;
  return (
    <div className="space-y-5">
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="ESTADO" value={STATE_LABEL[d.state]} tone={STATE_COLOR[d.state]} hint={`modo ${d.mode === 'conservative' ? 'conservador' : d.mode}`} />
        <Stat label="APROVAÇÕES PENDENTES" value={d.tasks.awaiting ? d.approvals.length : 0} tone={d.approvals.length ? 'text-warn' : 'text-white'} />
        <Stat label="FALHAS" value={d.tasks.failed} tone={d.tasks.failed ? 'text-alert' : 'text-white'} hint="tarefas que falharam ou pedem você" />
        <Stat label="TAREFAS" value={d.tasks.total} hint={`${d.tasks.done} concluídas · ${d.tasks.running} em andamento`} />
      </div>
      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="CONSUMO DA CLAUDE API">
          <div className="font-mono text-xs space-y-3">
            <div>Modelo: <span className="text-neon">{d.usage.llm.model}</span> {!d.usage.llm.enabled && <span className="text-warn">(desativada)</span>}</div>
            <div>Hoje: {d.usage.today.calls}/{d.usage.llm.dailyCap} mensagens
              <div className="h-1.5 rounded bg-white/5 mt-1"><div className="h-full bg-neon" style={{ width: `${pct(d.usage.today.calls, d.usage.llm.dailyCap)}%` }} /></div></div>
            <div>Mês: {fmtN(tokM)} / {fmtN(d.usage.llm.monthlyTokenCap)} tokens
              <div className="h-1.5 rounded bg-white/5 mt-1"><div className="h-full bg-plasma" style={{ width: `${pct(tokM, d.usage.llm.monthlyTokenCap)}%` }} /></div></div>
            <div className="text-slate-500">Entrada {fmtN(d.usage.month.inTok)} · saída {fmtN(d.usage.month.outTok)} tokens. O valor em reais está no console da Anthropic.</div>
          </div>
        </Card>
        <Card title="CONEXÕES">
          <ul className="font-mono text-xs space-y-1.5">
            {(() => { const seen = new Set<string>(); return d.connections.filter((c) => c.status === 'active').filter((c) => { const k = `${c.provider}|${c.label}`.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); })().map((c) => <li key={c.id} className="flex items-start justify-between gap-2 min-w-0"><span className="min-w-0 truncate" title={`${c.provider} · ${c.label}`}><span className="text-slate-500">{c.provider}</span> · {c.label.replace(/^https?:\/\/(www\.)?/, '').replace(/\.git$/, '')}</span><span className="shrink-0 text-acid">● ativa</span></li>)}
            {d.accounts.map((a) => <li key={a.label} className="flex items-start justify-between gap-2 min-w-0"><span className="min-w-0 truncate" title={a.label}><span className="text-slate-500">supabase</span> · {a.label}</span><span className={`shrink-0 ${a.status === 'active' ? 'text-acid' : 'text-alert'}`}>{a.used}/{a.limit} projetos</span></li>)}
            {d.connections.some((c) => c.status !== 'active') && <li className="text-slate-500 pt-1">{d.connections.filter((c) => c.status !== 'active').length} conexão(ões) revogada(s) ocultas.</li>}
            {!d.connections.length && !d.accounts.length && <li className="text-slate-500">Nada conectado. Cole os tokens ao adicionar um app em Meus Apps.</li>}
          </ul>
        </Card>
        <AppsCard />
      </div>
      <Card title="HISTÓRICO RECENTE">
        <ul className="font-mono text-xs space-y-2">{d.recent.map((t) => <li key={t.id} className="flex flex-wrap justify-between gap-2"><span>{t.title} <span className="text-slate-500">· {t.origin ?? 'api'}</span></span><span className="text-slate-400">{t.state} · {new Date(t.at).toLocaleString('pt-BR')}</span></li>)}{!d.recent.length && <li className="text-slate-500">Nenhuma tarefa ainda. Peça algo no chat de um app (Meus Apps).</li>}</ul>
      </Card>
      <Card title="ROADMAP DE IMPLEMENTAÇÃO">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 font-mono text-xs">{phases.map(([n, name, s]) => <div key={n} className="flex justify-between gap-2 border border-white/5 rounded-lg px-3 py-2"><span>{n} · {name}</span><span className={s === 'done' ? 'text-acid' : s === 'partial' ? 'text-warn' : 'text-slate-500'}>{s === 'done' ? 'ok' : s === 'partial' ? 'parcial' : '—'}</span></div>)}</div>
      </Card>
    </div>
  );
}

export function Approvals() {
  const { d, err, load } = useOverview(20000); const [busy, setBusy] = useState(''); const [msg, setMsg] = useState('');
  const act = async (taskId: string, stepId: string, what: 'approve' | 'reject' | 'plan') => { setBusy(taskId + stepId); setMsg(''); try { await api(what === 'plan' ? `/api/tasks/${taskId}/approve-plan` : `/api/tasks/${taskId}/steps/${stepId}/${what}`, 'POST'); await load(); } catch (e) { setMsg((e as Error).message); } setBusy(''); };
  if (!d) return <Loading err={err} />;
  return (
    <div className="space-y-4 max-w-3xl">
      {msg && <p role="alert" className="font-mono text-xs text-alert">✕ {msg}</p>}
      {!d.approvals.length && <Card><p className="font-mono text-sm text-slate-400">Nada aguardando aprovação.</p></Card>}
      {d.approvals.map((a) => (
        <Card key={a.taskId + a.stepId} className="border border-warn/30">
          <div className="font-mono text-xs space-y-2">
            <div className="text-slate-500">{a.taskTitle}</div>
            <div><span className="text-neon">{a.tool}</span> <span className="text-slate-500">{a.risk}</span></div>
            <pre className="whitespace-pre-wrap break-all text-slate-300 bg-black/30 rounded p-2">{JSON.stringify(a.params, null, 2).slice(0, 900)}</pre>
            {a.reason && <div className="text-warn">{a.reason}</div>}
            <div className="flex flex-wrap gap-2 pt-1">
              <button disabled={busy === a.taskId + a.stepId} onClick={() => act(a.taskId, a.stepId, 'approve')} className="px-4 py-2 rounded-lg bg-acid/20 border border-acid/50 text-acid">✓ Aprovar (uso único)</button>
              <button disabled={busy === a.taskId + a.stepId} onClick={() => act(a.taskId, a.stepId, 'plan')} title="Aprova esta e todas as etapas que faltam deste plano (vale 2 horas; ações soberanas continuam pedindo)" className="px-4 py-2 rounded-lg border-2 border-acid text-acid font-bold">✓✓ Aprovar o plano inteiro</button>
              <button disabled={busy === a.taskId + a.stepId} onClick={() => act(a.taskId, a.stepId, 'reject')} className="px-4 py-2 rounded-lg border border-alert/40 text-alert">✕ Rejeitar</button>
            </div>
          </div>
        </Card>))}
    </div>
  );
}

const STATES: [St, string, string][] = [['ACTIVE', 'Ativar', 'border-acid text-acid bg-acid/15'], ['PAUSED', 'Pausar', 'border-warn text-warn bg-warn/15'], ['DISABLED', 'Desativar', 'border-alert text-alert bg-alert/10'], ['EMERGENCY_LOCKDOWN', 'Lockdown', 'border-alert text-alert bg-alert/25']];
const EXPLAIN: Record<St, string> = {
  ACTIVE: 'Operação autorizada.', PAUSED: 'Nenhuma tarefa ou operação autônoma nova; você ainda administra à mão.',
  DISABLED: 'Tudo bloqueado, inclusive o uso de credenciais do cofre; execuções suspensas.', EMERGENCY_LOCKDOWN: 'Bloqueio imediato e total: credenciais isoladas, execuções suspensas, LEA recusa tudo.',
};
export function Sovereign({ onChanged }: { onChanged: (s: string) => void }) {
  const { d, err, load } = useOverview(30000); const [pending, setPending] = useState<St | null>(null); const [msg, setMsg] = useState<ReactNode>('');
  if (!d) return <Loading err={err} />;
  const go = async (s: St) => {
    setMsg('');
    try { const r = await api<{ state: string; integrity?: { checks: { name: string; ok: boolean; detail: string }[] } }>('/api/system/state', 'POST', { state: s }); onChanged(r.state); setPending(null); await load();
      if (r.integrity) setMsg(<span className="text-acid">✓ Integridade verificada: {r.integrity.checks.map((c) => `${c.name} (${c.detail})`).join('; ')}</span>);
    } catch (e) { setMsg(<span className="text-alert">✕ {(e as Error).message}</span>); setPending(null); }
  };
  return (
    <div className="grid lg:grid-cols-3 gap-5">
      <Card title="KILL SWITCH · INDEPENDENTE DO ORQUESTRADOR E DA IA" className="lg:col-span-2">
        <div className="flex items-center gap-6 mb-6">
          <div aria-hidden className={`w-24 h-24 rounded-full border-4 grid place-items-center font-display text-2xl ${STATE_COLOR[d.state]} border-current pulse`}>■</div>
          <div><div className="font-mono text-xs text-slate-500">ESTADO ATUAL</div><div className={`font-display text-2xl ${STATE_COLOR[d.state]}`}>{STATE_LABEL[d.state]}</div><p className="text-xs text-slate-400 mt-2 max-w-sm">{EXPLAIN[d.state]}</p></div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {STATES.map(([s, l, c]) => <button key={s} disabled={s === d.state} onClick={() => setPending(s)} className={`py-3 rounded-lg border-2 font-display text-xs font-bold tracking-widest hover:brightness-110 disabled:cursor-default ${s === d.state ? 'border-white/10 text-slate-400 bg-transparent' : c}`}>{l}{s === d.state && <span className="block font-mono text-[10px] font-normal tracking-normal mt-0.5">● atual</span>}</button>)}
        </div>
        {pending && (
          <div role="alertdialog" aria-label="Confirmar mudança de estado" className="mt-4 rounded-xl border border-warn/50 bg-warn/5 p-4 font-mono text-xs space-y-3">
            <div>Mudar para <b>{STATE_LABEL[pending]}</b>? {EXPLAIN[pending]} {pending === 'ACTIVE' && 'A reativação verifica a integridade (Constituição e cadeia de auditoria) e é negada se algo não conferir.'}</div>
            <div className="flex gap-2"><button onClick={() => go(pending)} className="px-4 py-2 rounded-lg border border-warn text-warn">Confirmar</button><button onClick={() => setPending(null)} className="px-4 py-2 rounded-lg border border-white/10 text-slate-400">Cancelar</button></div>
          </div>)}
        {msg && <p role="status" className="mt-3 font-mono text-xs">{msg}</p>}
      </Card>
      <Card title="INTEGRIDADE DO ESTADO">
        {(() => { const sv = (d as unknown as { sovereign?: { store: string; version: number | null; externalLock: boolean; auditor: { at: number; headSeq: number } | null; auditorConfigured: boolean } }).sovereign; return sv ? (
          <ul className="font-mono text-xs text-slate-400 space-y-2">
            <li>Armazenamento: <b className={sv.store === 'durable-object' ? 'text-acid' : 'text-warn'}>{sv.store}</b></li>
            <li>Versão do estado: {sv.version ?? '—'}</li>
            <li>Trava externa (break-glass): <b className={sv.externalLock ? 'text-alert' : 'text-slate-300'}>{sv.externalLock ? 'ATIVA' : 'inativa'}</b></li>
            <li>Auditor independente: {!sv.auditorConfigured ? <span className="text-warn">não configurado</span> : sv.auditor ? <span className="text-acid">último contato {new Date(sv.auditor.at).toLocaleString('pt-BR')} (evento #{sv.auditor.headSeq})</span> : <span className="text-warn">sem contato ainda</span>}</li>
          </ul>) : <p className="text-slate-500 font-mono text-xs">Indisponível.</p>; })()}
      </Card>
      <Card title="ARMAZENAMENTO" className="lg:col-span-1"><StorePanel /></Card>
      <Card title="GARANTIAS">
        <ul className="font-mono text-xs text-slate-400 space-y-2 list-disc pl-4">
          <li>Só o proprietário com MFA altera o estado; agentes, o orquestrador e a IA não têm ferramenta para isso.</li>
          <li>Fora de Ativo, o bot não aceita tarefas e não usa credenciais.</li>
          <li>Se o estado não puder ser lido, o bot assume bloqueado.</li>
          <li>Tudo é auditado, inclusive reativações negadas.</li>
          <li>Desativar/Lockdown revoga as sessões de login; a trava externa (breakglass.bat) funciona mesmo sem o painel.</li>
        </ul>
      </Card>
    </div>
  );
}

const MODES: [string, string, string][] = [
  ['conservative', 'Conservador', 'Toda alteração pede sua aprovação. Só leituras rodam sozinhas. Mais seguro; recomendado para começar.'],
  ['advanced', 'Avançado', 'Alterações reversíveis fora de produção (criar branch, gravar arquivos na branch, abrir PR, rodar testes) seguem sem perguntar. Comandos no seu PC, instalar pacotes, deploy, chaves e banco continuam pedindo.'],
  ['policy', 'Por políticas', 'Só segue sem perguntar o que você liberar nas "Regras de política (JSON)" abaixo. Sem regras, funciona como o Conservador.'],
];
interface Policy { mode: string; rules: unknown[]; disabledTools: string[]; llm: { enabled: boolean; model: string; dailyCap: number; monthlyTokenCap: number }; models: string[] }
export function Settings() {
  const [p, setP] = useState<Policy | null>(null); const [tools, setTools] = useState<{ id: string; label: string; kind: string }[]>([]); const [rules, setRules] = useState('[]'); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null); const [err, setErr] = useState('');
  const load = useCallback(async () => { try { const [a, b] = await Promise.all([api<Policy>('/api/policy'), api<{ id: string; label: string; kind: string }[]>('/api/tools')]); setP(a); setTools(b); setRules(JSON.stringify(a.rules, null, 2)); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const save = async (body: unknown, ok: string) => { setMsg(null); try { await api('/api/policy', 'POST', body); setMsg({ ok: true, t: ok }); await load(); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } };
  const mode = async (m: string) => { setMsg(null); try { await api('/api/system/state', 'POST', { mode: m }); await load(); setMsg({ ok: true, t: `Modo alterado para ${MODES.find((x) => x[0] === m)?.[1]}. Vale para as próximas etapas.` }); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } };
  if (!p) return <Loading err={err} />;
  const off = new Set(p.disabledTools);
  return (
    <div className="grid lg:grid-cols-2 gap-5 max-w-6xl">
      <Card title="AUTONOMIA · QUANTO O BOT FAZ SEM PERGUNTAR">
        <div className="grid gap-2 font-mono text-xs" role="radiogroup" aria-label="Modo de autonomia">{MODES.map(([m, l, d]) => <button key={m} role="radio" aria-checked={p.mode === m} onClick={() => p.mode !== m && void mode(m)} className={`text-left rounded-lg border-2 p-3 ${p.mode === m ? 'border-plasma bg-plasma/10' : 'border-white/10 hover:border-plasma/50'}`}>
          <div className={`font-bold ${p.mode === m ? 'text-plasma' : 'text-slate-200'}`}>{p.mode === m ? '◉' : '○'} {l}{p.mode === m && <span className="ml-2 font-normal text-[10px]">ATIVO</span>}</div>
          <div className="text-[11px] text-slate-400 mt-1">{d}</div></button>)}</div>
        <p className="font-mono text-[11px] text-slate-500 mt-3">Em todos os modos: deploy, chaves, DNS, banco em produção e o kill switch sempre pedem sua aprovação, e nada roda com o sistema pausado.</p>
      </Card>
      <Card title="CLAUDE API · LIMITES">
        <div className="font-mono text-xs space-y-3">
          <label className="flex items-center gap-2"><input type="checkbox" checked={p.llm.enabled} onChange={(e) => save({ llm: { enabled: e.target.checked } }, e.target.checked ? 'Claude ativada.' : 'Claude desativada. O restante do bot segue funcionando.')} /> Claude ativada</label>
          <label className="flex flex-col gap-1">Modelo<select value={p.llm.model} onChange={(e) => save({ llm: { model: e.target.value } }, 'Modelo atualizado.')}>{p.models.map((m) => <option key={m}>{m}</option>)}</select></label>
          <label className="flex flex-col gap-1">Mensagens por dia<input type="number" defaultValue={p.llm.dailyCap} onBlur={(e) => Number(e.target.value) !== p.llm.dailyCap && save({ llm: { dailyCap: Number(e.target.value) } }, 'Limite diário salvo.')} /></label>
          <label className="flex flex-col gap-1">Tokens por mês<input type="number" defaultValue={p.llm.monthlyTokenCap} onBlur={(e) => Number(e.target.value) !== p.llm.monthlyTokenCap && save({ llm: { monthlyTokenCap: Number(e.target.value) } }, 'Limite mensal salvo.')} /></label>
        </div>
      </Card>
      <Providers />
      <Mobile />
      <Media />
      <Agent />
      <Agents />
      <Card title="FERRAMENTAS PERMITIDAS">
        <ul className="font-mono text-xs space-y-1.5">{tools.map((t) => <li key={t.id}><label className="flex items-center gap-2"><input type="checkbox" checked={!off.has(t.id)} onChange={(e) => save({ disabledTools: e.target.checked ? p.disabledTools.filter((x) => x !== t.id) : [...p.disabledTools, t.id] }, 'Ferramentas atualizadas.')} /> <span className="text-neon">{t.id}</span> <span className="text-slate-500">{t.kind}</span></label></li>)}</ul>
      </Card>
      <Card title="REGRAS DE POLÍTICA (JSON)">
        <textarea aria-label="Regras de política em JSON" rows={9} value={rules} onChange={(e) => setRules(e.target.value)} className="w-full font-mono text-xs bg-black/40 border border-white/10 rounded p-2" />
        <p className="font-mono text-[11px] text-slate-500 my-2">Ex.: {`{"id":"dev","effect":"allow","kinds":["branch.create"],"environments":["development"]}`}. Regras "allow" nunca cobrem operações soberanas.</p>
        <button onClick={() => { try { void save({ rules: JSON.parse(rules) }, 'Regras salvas.'); } catch { setMsg({ ok: false, t: 'JSON inválido.' }); } }} className="px-4 py-2 rounded border border-neon/40 text-neon font-mono text-xs">Salvar regras</button>
      </Card>
      {msg && <p role="status" className={`lg:col-span-2 font-mono text-xs ${msg.ok ? 'text-acid' : 'text-alert'}`}>{msg.ok ? '✓' : '✕'} {msg.t}</p>}
    </div>
  );
}
export type { ProviderConnection };

/** Resumo de Meus Apps no Dashboard (só dados públicos do registro). */
function AppsCard() {
  const [rows, setRows] = useState<{ id: string; name: string; status: string; siteUrl?: string }[] | null>(null);
  useEffect(() => { void api<{ id: string; name: string; status: string; siteUrl?: string }[]>('/api/apps').then(setRows).catch(() => setRows([])); }, []);
  const lbl: Record<string, [string, string]> = { planejado: ['Planejado', 'text-slate-400'], em_construcao: ['Em construção', 'text-warn'], no_ar: ['No ar', 'text-acid'], com_problema: ['Com problema', 'text-alert'], arquivado: ['Arquivado', 'text-slate-500'] };
  return (
    <Card title={`MEUS APPS${rows ? ` · ${rows.length}` : ''}`}>
      <ul className="font-mono text-xs space-y-1.5">
        {!rows && <li className="text-slate-500 animate-pulse">Carregando…</li>}
        {rows?.slice(0, 8).map((r) => <li key={r.id} className="flex items-start justify-between gap-2 min-w-0"><span className="min-w-0 truncate">{r.siteUrl ? <a href={r.siteUrl} target="_blank" rel="noreferrer noopener" className="hover:text-neon underline-offset-2 hover:underline">{r.name}</a> : r.name}</span><span className={`shrink-0 ${lbl[r.status]?.[1] ?? 'text-slate-400'}`}>{lbl[r.status]?.[0] ?? r.status}</span></li>)}
        {rows && !rows.length && <li className="text-slate-500">Nenhum app ainda. Adicione em Meus Apps.</li>}
        {rows && rows.length > 8 && <li className="text-slate-500">e mais {rows.length - 8}…</li>}
      </ul>
    </Card>);
}
