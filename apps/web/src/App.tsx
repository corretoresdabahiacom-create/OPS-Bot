import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Approval, AuditEntry, AutonomyMode, Decision, Environment, Operation, OperationKind, PolicyRule, Provider, ProviderConnection, SupabaseAccount, SystemState } from '@uob/contracts';
import Wizard from './Wizard';
import { Chat, Tasks } from './Chat';
import SupabaseAccounts from './SupabaseAccounts';
import { sb } from './supabase';
import { api } from './api';
import { AuditLog, consumeApproval, createApproval, evaluate, transitionState, validateCommand } from '@uob/security';

/* Estado real desta sessão (sem dados fictícios). Persistência no Supabase entra na Fase 2b. */
const OWNER = { id: 'owner-local', kind: 'owner' as const, strongAuth: true };
const AGENT = { id: 'orchestrator', kind: 'agent' as const };
const audit = new AuditLog();
interface DbAudit { seq: number; at: string; actor: string; action: string; resource: string; result: string; hash: string }

const PHASES: [string, string, 'done' | 'partial' | 'todo'][] = [
  ['0', 'Auditoria e plano', 'done'], ['1', 'Fundação e infraestrutura', 'done'], ['2', 'Segurança, identidade, autorização', 'done'],
  ['3', 'GitHub Connector', 'partial'], ['4', 'Supabase Connector', 'done'], ['5', 'Cloudflare Connector', 'partial'],
  ['6', 'Execution Engine', 'partial'], ['7', 'Runners isolados (LEA: pendente)', 'partial'], ['8', 'Orquestrador (chat)', 'partial'],
  ['9', 'Browser / Computer Use', 'todo'], ['10', 'Dashboard e chat', 'partial'], ['11', 'Auditoria final e produção', 'partial'],
];
const KINDS: OperationKind[] = ['read', 'branch.create', 'code.change', 'test.run', 'migration.create', 'deploy', 'migration.apply', 'dns.change', 'secret.write', 'database.delete', 'repo.delete', 'billing.purchase', 'policy.change', 'permission.self_grant'];
const STATE_COLOR: Record<SystemState, string> = { ACTIVE: 'text-acid', PAUSED: 'text-warn', DISABLED: 'text-alert', EMERGENCY_LOCKDOWN: 'text-alert' };
const RISK_COLOR = { R1: 'text-acid border-acid/40', R2: 'text-neon border-neon/40', R3: 'text-warn border-warn/40', R4: 'text-alert border-alert/40' };

type Tab = 'dash' | 'chat' | 'tasks' | 'wizard' | 'supabase' | 'policy' | 'approvals' | 'lea' | 'audit' | 'sovereign';
type Pending = { op: Operation; decision: Decision; approval?: Approval };

export function Console({ orgId, userId, initialState, onSignOut }: { orgId: string; userId: string; initialState: SystemState; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>('dash');
  const [state, setState] = useState<SystemState>(initialState);
  const [mode, setMode] = useState<AutonomyMode>('advanced');
  const [rules] = useState<PolicyRule[]>([
    { id: 'dev-reversible', effect: 'allow', kinds: ['branch.create', 'code.change', 'test.run', 'migration.create'], environments: ['development', 'local'] },
    { id: 'no-prod-dns', effect: 'deny', kinds: ['dns.change'], environments: ['production'] },
  ]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [log, setLog] = useState<AuditEntry[]>([]);
  const [dbLog, setDbLog] = useState<DbAudit[]>([]);
  const [dbErr, setDbErr] = useState('');
  const loadDb = async () => {
    const { data, error } = await sb.from('audit_log').select('seq,at,actor,action,resource,result,hash').eq('org_id', orgId).order('seq', { ascending: false }).limit(200);
    if (error) setDbErr(error.message); else { setDbErr(''); setDbLog((data ?? []) as DbAudit[]); }
  };
  useEffect(() => { if (tab === 'audit') loadDb(); }, [tab]);
  // Grava no log encadeado do banco (o hash e o ator são definidos pelo Postgres, não pelo navegador).
  const record = async (actor: string, action: string, resource: string, result: AuditEntry['result']) => {
    await audit.append({ actor, action, resource, result }); setLog([...audit.entries]);
    const { error } = await sb.rpc('audit_append', { p_org: orgId, p_action: action, p_resource: resource, p_result: result, p_source: actor === AGENT.id ? 'agent-sim' : 'owner-ui' });
    if (error) setDbErr(error.message);
  };

  const nav: [Tab, string, string][] = [['dash', 'Dashboard', '◈'], ['chat', 'Chat', '❯'], ['tasks', 'Tarefas', '☰'], ['wizard', 'Assistente', '✦'], ['supabase', 'Contas Supabase', '⬡'], ['policy', 'Motor de Políticas', '⌬'], ['approvals', 'Aprovações', '✓'], ['lea', 'Executor Local', '❯_'], ['audit', 'Auditoria', '⛓'], ['sovereign', 'Controle Soberano', '⏻']];

  return (
    <div className="min-h-screen grid-bg scan flex">
      <aside className="w-64 shrink-0 border-r border-neon/10 bg-void/80 backdrop-blur p-5 hidden md:flex flex-col gap-1">
        <div className="mb-8">
          <div className="font-display text-xl font-black tracking-widest text-neon glow">UNIVERSAL</div>
          <div className="font-display text-xs tracking-[.5em] text-plasma">OPS · BOT</div>
        </div>
        {nav.map(([id, label, icon]) => (
          <button key={id} onClick={() => setTab(id)} className={`text-left px-3 py-2.5 rounded-lg font-mono text-sm flex items-center gap-3 transition ${tab === id ? 'bg-neon/10 text-neon border border-neon/30 shadow-[0_0_20px_-5px_#22e4ff]' : 'text-slate-400 hover:text-neon hover:bg-white/5 border border-transparent'}`}>
            <span className="w-5 text-center">{icon}</span>{label}
            {id === 'approvals' && pending.filter((p) => !p.approval?.usedAt).length > 0 && <span className="ml-auto text-[10px] bg-warn text-void rounded px-1.5">{pending.filter((p) => !p.approval?.usedAt).length}</span>}
          </button>
        ))}
        <div className="mt-auto glass rounded-xl p-3 font-mono text-xs">
          <div className="text-slate-500">SISTEMA</div>
          <div className={`flex items-center gap-2 mt-1 ${STATE_COLOR[state]}`}><span className="w-2 h-2 rounded-full bg-current pulse" />{state}</div>
          <button onClick={onSignOut} className="mt-3 w-full text-[11px] text-slate-500 hover:text-alert">Sair</button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 p-4 md:p-10 max-w-7xl">
        <nav className="md:hidden -mx-4 -mt-4 mb-6 px-3 py-2 flex gap-2 overflow-x-auto border-b border-neon/10 bg-void/90 sticky top-0 z-40 backdrop-blur">
          {nav.map(([id, label, icon]) => (
            <button key={id} onClick={() => setTab(id)} className={`shrink-0 px-3 py-2 rounded-lg font-mono text-xs border ${tab === id ? 'bg-neon/10 text-neon border-neon/40' : 'text-slate-400 border-white/10'}`}>{icon} {label}</button>
          ))}
          <button onClick={onSignOut} className="shrink-0 px-3 py-2 rounded-lg font-mono text-xs text-slate-500 border border-white/10">Sair</button>
        </nav>
        <header className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <div className="font-mono text-xs text-plasma tracking-widest">// {nav.find((n) => n[0] === tab)![1].toUpperCase()}</div>
            <h1 className="font-display text-3xl font-bold text-white mt-1">Central de Operações Autônomas</h1>
          </div>
          <div className="flex gap-2 font-mono text-xs">
            {(['conservative', 'advanced', 'policy'] as AutonomyMode[]).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={`px-3 py-1.5 rounded border ${mode === m ? 'border-plasma text-plasma bg-plasma/10' : 'border-white/10 text-slate-500'}`}>
                {{ conservative: 'Conservador', advanced: 'Avançado', policy: 'Políticas' }[m]}
              </button>
            ))}
          </div>
        </header>

        {tab === 'dash' && <Dashboard state={state} pending={pending.length} log={log.length} />}
        {tab === 'chat' && <Chat />}
        {tab === 'tasks' && <Tasks />}
        {tab === 'wizard' && <Wizard />}
        {tab === 'supabase' && <SupabaseAccounts />}
        {tab === 'policy' && <PolicyLab mode={mode} rules={rules} state={state} onSubmit={async (op, d) => {
          await record(AGENT.id, `evaluate:${op.kind}`, op.resource, d.outcome === 'deny' ? 'denied' : 'ok');
          if (d.outcome === 'require_approval') { setPending((p) => [{ op, decision: d }, ...p]); }
        }} />}
        {tab === 'approvals' && <Approvals items={pending} onApprove={async (i) => {
          const it = pending[i]!; const a = await createApproval(it.op, OWNER, 10 * 60_000);
          const r = await consumeApproval(a, it.op);
          await record(OWNER.id, `approve:${it.op.kind}`, it.op.resource, r.ok ? 'ok' : 'denied');
          setPending((p) => p.map((x, j) => (j === i ? { ...x, approval: a } : x)));
        }} onReject={async (i) => { const it = pending[i]!; await record(OWNER.id, `reject:${it.op.kind}`, it.op.resource, 'denied'); setPending((p) => p.filter((_, j) => j !== i)); }} />}
        {tab === 'lea' && <Lea onRun={(cmd, ok) => record(AGENT.id, `lea.validate:${cmd}`, 'local', ok ? 'ok' : 'denied')} />}
        {tab === 'audit' && <Audit log={log} dbLog={dbLog} dbErr={dbErr} orgId={orgId} reload={loadDb} />}
        {tab === 'sovereign' && <Sovereign state={state} onChange={async (next) => {
          const r = transitionState(state, next, OWNER);
          await record(OWNER.id, `state:${r.reason}`, 'system', r.ok ? 'ok' : 'denied');
          if (r.ok) {
            const { data, error } = await sb.from('system_state').update({ state: r.state, changed_by: userId }).eq('org_id', orgId).select('state');
            if (error || !data?.length) { await record(OWNER.id, 'state:persistência negada', 'system', 'denied'); alertBox(error?.message ?? 'Banco recusou (requer MFA/aal2).'); }
            else setState(data[0]!.state as SystemState);
          }
        }} onAgentAttempt={async () => {
          const r = transitionState(state, 'ACTIVE', AGENT);
          await record(AGENT.id, 'state:tentativa de agente', 'system', 'denied');
          alertBox(r.reason);
        }} />}
      </main>
    </div>
  );
}

let alertBox: (s: string) => void = () => {};

function Card({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`glass rounded-2xl p-5 ${className}`}>
      {title && <h2 className="font-display text-xs tracking-[.3em] text-neon/80 mb-4">{title}</h2>}
      {children}
    </section>
  );
}

function Dashboard({ state, pending, log }: { state: SystemState; pending: number; log: number }) {
  const done = PHASES.filter((p) => p[2] === 'done').length;
  const [live, setLive] = useState<{ sb: SupabaseAccount[]; conns: ProviderConnection[] } | null>(null);
  const [liveErr, setLiveErr] = useState('');
  useEffect(() => { (async () => { try { setLive({ sb: await api<SupabaseAccount[]>('/api/supabase/accounts'), conns: await api<ProviderConnection[]>('/api/connections') }); } catch (e) { setLiveErr((e as Error).message); } })(); }, []);
  const act = <T extends { status: string }>(l: T[]) => l.filter((x) => x.status === 'active').length;
  const row = (name: string, n: number | null, todo: string): [string, string, boolean] => [name, n === null ? todo : n > 0 ? `${n} conta(s) conectada(s)` : 'não conectado · use o Assistente', Boolean(n && n > 0)];
  const conns = [
    row('GitHub', live ? act(live.conns.filter((c) => c.provider === 'github')) : null, 'carregando…'),
    row('Supabase (multi-conta)', live ? act(live.sb) : null, 'carregando…'),
    row('Cloudflare', live ? act(live.conns.filter((c) => c.provider === 'cloudflare')) : null, 'carregando…'),
    ['LEA · PowerShell', 'não conectado · Fase 7', false] as [string, string, boolean],
    ['Claude API', 'não conectado · Fase 8', false] as [string, string, boolean],
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {[['ESTADO', state, STATE_COLOR[state]], ['APROVAÇÕES', String(pending), 'text-warn'], ['EVENTOS AUDITADOS', String(log), 'text-plasma']].map(([k, v, c]) => (
        <Card key={k} className="sweep"><div className="font-mono text-xs text-slate-500">{k}</div><div className={`font-display text-3xl font-bold mt-2 ${c}`}>{v}</div></Card>
      ))}
      <Card title="ROADMAP DE IMPLEMENTAÇÃO" className="lg:col-span-2">
        <div className="h-1.5 rounded bg-white/5 mb-5 overflow-hidden"><div className="h-full bg-gradient-to-r from-neon to-plasma" style={{ width: `${(done / PHASES.length) * 100}%` }} /></div>
        <ol className="grid sm:grid-cols-2 gap-2 font-mono text-sm">
          {PHASES.map(([n, name, s]) => (
            <li key={n} className="flex items-center gap-3 rounded-lg border border-white/5 px-3 py-2">
              <span className="font-display text-xs w-6 text-slate-500">{n.padStart(2, '0')}</span>
              <span className="flex-1 text-slate-300">{name}</span>
              <span className={s === 'done' ? 'text-acid' : s === 'partial' ? 'text-warn' : 'text-slate-600'}>{s === 'done' ? '● ok' : s === 'partial' ? '◐ parcial' : '○'}</span>
            </li>
          ))}
        </ol>
      </Card>
      <Card title="CONTAS CONECTADAS">
        <ul className="space-y-2 font-mono text-sm">
          {conns.map(([n, t, ok]) => (
            <li key={n} className="flex justify-between items-center border-b border-white/5 pb-2 gap-3">
              <span>{n}</span><span className={`text-xs text-right ${ok ? 'text-acid' : 'text-slate-500'}`}>{ok ? '● ' : ''}{t}</span>
            </li>
          ))}
        </ul>
        {liveErr && <p className="text-xs text-alert mt-3">✕ {liveErr}</p>}
        <p className="text-xs text-slate-500 mt-4">Tokens ficam cifrados no cofre e nunca voltam ao navegador. Nenhuma senha ou token é solicitado pelo chat.</p>
      </Card>
    </div>
  );
}

function PolicyLab({ mode, rules, state, onSubmit }: { mode: AutonomyMode; rules: PolicyRule[]; state: SystemState; onSubmit: (op: Operation, d: Decision) => void }) {
  const [kind, setKind] = useState<OperationKind>('branch.create');
  const [env, setEnv] = useState<Environment>('development');
  const [provider, setProvider] = useState<Provider>('github');
  const [resource, setResource] = useState('barberflow/main');
  const [cost, setCost] = useState(0);
  const [result, setResult] = useState<Decision | null>(null);
  const op = useMemo<Operation>(() => ({ id: crypto.randomUUID(), kind, provider, environment: env, orgId: 'org', projectId: 'proj', resource, params: { resource }, estimatedCostUsd: cost }), [kind, env, provider, resource, cost]);
  const run = () => { const d = evaluate(op, { actor: AGENT, state, mode, rules }); setResult(d); onSubmit(op, d); };
  return (
    <div className="grid lg:grid-cols-2 gap-5">
      <Card title="PROPOSTA DE OPERAÇÃO (AGENTE)">
        <div className="grid grid-cols-2 gap-3 text-xs font-mono">
          <label className="flex flex-col gap-1">Operação<select value={kind} onChange={(e) => setKind(e.target.value as OperationKind)}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
          <label className="flex flex-col gap-1">Ambiente<select value={env} onChange={(e) => setEnv(e.target.value as Environment)}>{['development', 'staging', 'production', 'local'].map((k) => <option key={k}>{k}</option>)}</select></label>
          <label className="flex flex-col gap-1">Provedor<select value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>{['github', 'supabase', 'cloudflare', 'local'].map((k) => <option key={k}>{k}</option>)}</select></label>
          <label className="flex flex-col gap-1">Custo estimado (USD)<input type="number" min={0} value={cost} onChange={(e) => setCost(Number(e.target.value))} /></label>
          <label className="flex flex-col gap-1 col-span-2">Recurso<input value={resource} onChange={(e) => setResource(e.target.value)} /></label>
        </div>
        <button onClick={run} className="mt-5 w-full font-display text-xs tracking-widest py-3 rounded-lg bg-gradient-to-r from-neon/20 to-plasma/20 border border-neon/40 text-neon hover:shadow-[0_0_30px_-5px_#22e4ff] transition">AVALIAR</button>
      </Card>
      <Card title="DECISÃO DO MOTOR">
        {!result ? <p className="text-slate-500 text-sm font-mono">Aguardando proposta…</p> : (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <span className={`font-display text-sm px-3 py-1 rounded border ${RISK_COLOR[result.risk]}`}>{result.risk}</span>
              <span className={`font-display text-xl ${result.outcome === 'allow' ? 'text-acid' : result.outcome === 'deny' ? 'text-alert' : 'text-warn'}`}>
                {{ allow: 'PERMITIDO', deny: 'BLOQUEADO', require_approval: 'REQUER APROVAÇÃO' }[result.outcome]}
              </span>
            </div>
            <p className="font-mono text-sm text-slate-300">{result.reason}</p>
            {result.outcome === 'require_approval' && <p className="text-xs text-warn">Enviado para a central de aprovações.</p>}
          </div>
        )}
        <h3 className="font-display text-[10px] tracking-[.3em] text-slate-500 mt-8 mb-2">POLÍTICAS ATIVAS</h3>
        <pre className="font-mono text-[11px] text-slate-400 bg-black/30 rounded-lg p-3 overflow-auto">{JSON.stringify(rules, null, 1)}</pre>
      </Card>
    </div>
  );
}

function Approvals({ items, onApprove, onReject }: { items: Pending[]; onApprove: (i: number) => void; onReject: (i: number) => void }) {
  if (!items.length) return <Card><p className="text-slate-500 font-mono text-sm">Nenhuma aprovação pendente. Operações que exigem decisão humana aparecem aqui.</p></Card>;
  return (
    <div className="space-y-3">
      {items.map((it, i) => (
        <Card key={it.op.id}>
          <div className="flex flex-wrap items-center gap-3">
            <span className={`font-display text-xs px-2 py-1 rounded border ${RISK_COLOR[it.decision.risk]}`}>{it.decision.risk}</span>
            <span className="font-mono text-white">{it.op.kind}</span>
            <span className="font-mono text-xs text-slate-500">{it.op.provider} · {it.op.environment} · {it.op.resource}{it.op.estimatedCostUsd ? ` · US$ ${it.op.estimatedCostUsd}` : ''}</span>
            <div className="ml-auto flex gap-2">
              {it.approval ? <span className="font-mono text-xs text-acid">✓ aprovada · vinculada ao fingerprint {it.approval.fingerprint.slice(0, 12)}… · uso único</span> : <>
                <button onClick={() => onReject(i)} className="px-4 py-1.5 rounded border border-alert/40 text-alert text-xs font-mono hover:bg-alert/10">Rejeitar</button>
                <button onClick={() => onApprove(i)} className="px-4 py-1.5 rounded border border-acid/40 text-acid text-xs font-mono hover:bg-acid/10">Aprovar</button>
              </>}
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-2 font-mono">{it.decision.reason}</p>
        </Card>
      ))}
    </div>
  );
}

function Lea({ onRun }: { onRun: (cmd: string, ok: boolean) => void }) {
  const [exe, setExe] = useState('git');
  const [args, setArgs] = useState('status');
  const [cwd, setCwd] = useState('C:\\Projetos\\barberflow');
  const [root, setRoot] = useState('C:\\Projetos');
  const [res, setRes] = useState<{ ok: boolean; reasons: string[] } | null>(null);
  const check = () => { const r = validateCommand({ executable: exe, args: args.split(/\s+/).filter(Boolean), cwd, allowedRoots: [root] }); setRes(r); onRun(`${exe} ${args}`, r.ok); };
  return (
    <div className="grid lg:grid-cols-2 gap-5">
      <Card title="VALIDADOR DE COMANDOS · POWERSHELL">
        <div className="space-y-3 text-xs font-mono">
          <div className="flex items-center gap-2 bg-black/50 rounded-lg p-3 border border-neon/20"><span className="text-plasma">PS&gt;</span><input className="!border-0 !bg-transparent w-20" value={exe} onChange={(e) => setExe(e.target.value)} /><input className="!border-0 !bg-transparent flex-1" value={args} onChange={(e) => setArgs(e.target.value)} /></div>
          <label className="flex flex-col gap-1">Diretório de execução<input value={cwd} onChange={(e) => setCwd(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Raiz autorizada<input value={root} onChange={(e) => setRoot(e.target.value)} /></label>
          <button onClick={check} className="w-full font-display tracking-widest py-3 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10">VALIDAR</button>
        </div>
      </Card>
      <Card title="RESULTADO">
        {!res ? <p className="text-slate-500 text-sm font-mono">O agente local (LEA) ainda não está instalado — Fase 7. Esta validação usa as mesmas regras que ele aplicará.</p> :
          res.ok ? <p className="font-display text-acid text-lg">✓ COMANDO PERMITIDO <span className="block font-mono text-xs text-slate-400 mt-2">Ainda requer aprovação vinculada antes da execução.</span></p> :
            <ul className="space-y-1 font-mono text-sm text-alert">{res.reasons.map((r) => <li key={r}>✕ {r}</li>)}</ul>}
      </Card>
    </div>
  );
}

function Audit({ log, dbLog, dbErr, orgId, reload }: { log: AuditEntry[]; dbLog: DbAudit[]; dbErr: string; orgId: string; reload: () => void }) {
  const [res, setRes] = useState<{ ok: boolean; total: number; broken: number | null } | null>(null);
  const [err, setErr] = useState('');
  const verify = async () => {
    setErr(''); setRes(null);
    const { data, error } = await sb.rpc('audit_verify', { p_org: orgId });
    if (error) return setErr(error.message);
    const r = (data as { ok: boolean; total: number; broken_seq: number | null }[])[0]!;
    setRes({ ok: r.ok, total: Number(r.total), broken: r.broken_seq });
  };
  return (
    <Card title="TRILHA DE AUDITORIA · ENCADEADA E ASSINADA PELO BANCO">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <button onClick={verify} className="px-4 py-2 rounded border border-neon/40 text-neon font-mono text-xs hover:bg-neon/10">Verificar cadeia no banco</button>
        <button onClick={reload} className="px-4 py-2 rounded border border-white/10 font-mono text-xs hover:border-neon/40">↻ Atualizar</button>
        {res && <span className={`font-mono text-sm ${res.ok ? 'text-acid' : 'text-alert'}`}>{res.ok ? `✓ cadeia íntegra (${res.total} eventos)` : `✕ adulteração detectada no evento #${res.broken}`}</span>}
        {err && <span className="font-mono text-sm text-alert">✕ {err}</span>}
      </div>
      {dbErr && <p className="font-mono text-xs text-amber-300 mb-3">⚠ Auditoria no banco indisponível: {dbErr}. Aplique a migration 0004 na aba Assistente (passo 2).</p>}
      {!dbLog.length ? <p className="text-slate-500 font-mono text-sm">Nenhum evento gravado no banco ainda. {log.length > 0 && `(${log.length} nesta sessão, ainda não persistidos)`}</p> : (
        <div className="overflow-auto"><table className="w-full font-mono text-xs">
          <thead className="text-slate-500 text-left"><tr><th className="py-2">#</th><th>Hora</th><th>Ator</th><th>Ação</th><th>Recurso</th><th>Resultado</th><th>Hash</th></tr></thead>
          <tbody>{dbLog.map((e) => (
            <tr key={e.seq} className="border-t border-white/5"><td className="py-2 text-slate-500">{e.seq}</td><td>{new Date(e.at).toLocaleString('pt-BR')}</td><td className="text-plasma">{e.actor.split(':')[1] ?? e.actor}</td><td>{e.action}</td><td className="text-slate-400 max-w-48 truncate">{e.resource}</td>
              <td className={e.result === 'ok' ? 'text-acid' : 'text-alert'}>{e.result}</td><td className="text-slate-500">{e.hash.slice(0, 12)}…</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

function Sovereign({ state, onChange, onAgentAttempt }: { state: SystemState; onChange: (s: SystemState) => void; onAgentAttempt: () => void }) {
  const [msg, setMsg] = useState('');
  alertBox = setMsg;
  const states: [SystemState, string, string][] = [
    ['ACTIVE', 'Ativar', 'border-acid/50 text-acid'], ['PAUSED', 'Pausar', 'border-warn/50 text-warn'],
    ['DISABLED', 'Desativar', 'border-alert/50 text-alert'], ['EMERGENCY_LOCKDOWN', 'Lockdown', 'border-alert text-white bg-alert/20'],
  ];
  return (
    <div className="grid lg:grid-cols-3 gap-5">
      <Card title="KILL SWITCH" className="lg:col-span-2">
        <div className="flex items-center gap-6 mb-6">
          <div className={`w-28 h-28 rounded-full border-4 grid place-items-center font-display text-3xl ${STATE_COLOR[state]} border-current pulse`}>⏻</div>
          <div><div className="font-mono text-xs text-slate-500">ESTADO ATUAL</div><div className={`font-display text-2xl ${STATE_COLOR[state]}`}>{state}</div>
            <p className="text-xs text-slate-400 mt-2 max-w-sm">Fora PAUSED/DISABLED/LOCKDOWN, nenhum agente executa operações. Reativação exige proprietário com autenticação forte.</p></div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {states.map(([s, l, c]) => <button key={s} disabled={s === state} onClick={() => onChange(s)} className={`py-3 rounded-lg border font-display text-xs tracking-widest disabled:opacity-30 hover:brightness-125 ${c}`}>{l}</button>)}
        </div>
      </Card>
      <Card title="TESTE DE CONTORNO">
        <p className="text-sm text-slate-400 mb-4">Simula um agente tentando reativar o sistema. O bloqueio é aplicado no código, não por instrução ao modelo.</p>
        <button onClick={onAgentAttempt} className="w-full py-2.5 rounded border border-plasma/40 text-plasma font-mono text-xs hover:bg-plasma/10">Agente tenta reativar</button>
        {msg && <p className="mt-3 font-mono text-xs text-alert">✕ {msg}</p>}
        <p className="text-[11px] text-slate-600 mt-6">Estado mantido nesta sessão. Persistência + MFA (aal2) no Supabase: Fase 2b (migration 0001 pronta).</p>
      </Card>
    </div>
  );
}
